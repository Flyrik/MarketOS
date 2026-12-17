# ADR-006 : Spark Structured Streaming pour les alertes de stock

**Statut** : Acceptée
**Volet** : 4 (Temps réel), suite de l'[ADR-005](ADR-005-kafka-debezium-cdc.md)

## Contexte

Depuis l'ADR-005, chaque changement de `inventory.stock` arrive dans le topic Kafka `market.inventory.stock` (format Debezium : `before`, `after`, `op`, `source.lsn`). Il reste à lire ce flux pour :
- signaler tout de suite un stock qui tombe au seuil ou à zéro (onglet Logistique) ;
- compter les sorties et les entrées de stock sur des fenêtres de 30 secondes ;
- garder chaque message reçu dans la zone raw du Data Lake.

Le cahier des charges impose Spark Structured Streaming. Debezium garantit « au moins une fois » : après une panne, un message peut arriver deux fois. Le résultat, lui, ne doit compter chaque changement **qu'une seule fois** et ne rien perdre si le job s'arrête.

## Options

| Option | Points forts | Points faibles |
|---|---|---|
| **Spark Structured Streaming, micro-batchs** (retenu) | Imposé par le sujet ; même moteur et même format (Delta) que le batch du Data Lake ; checkpoint et watermark fournis | Latence de quelques secondes (un micro-batch toutes les 2 s) ; JVM lourde pour un petit volume |
| Spark, mode continu | Latence en millisecondes | Expérimental ; pas d'agrégation ni de fenêtre |
| Kafka Streams / Flink | Vrai flux événement par événement | Hors du sujet ; une technologie de plus à apprendre et à opérer |
| Consommateur Kafka dans le service inventory | Rien de plus à déployer | Mélange métier et analytique ; la reprise sans doublon serait à coder soi-même |

## Décision

Un job PySpark (`data-engineering/spark/streaming`, service compose `stock-streaming`) lit les deux topics et lance **cinq requêtes**, chacune avec son checkpoint dans un volume Docker. Les trois requêtes du stock :

| Requête | Sortie (Delta, bucket `market-data`) | Garantie |
|---|---|---|
| `stock-events` | `raw/streaming/inventory_stock_events` : chaque message, tel quel, avec topic, partition et offset | Sink Delta + checkpoint : exactly-once (chaque offset écrit une seule fois) |
| `stock-alerts` | `consumption/stock_alerts` : `critique` (quantité ≤ seuil, 19 par défaut : sous 20, le même seuil que la page Stock du front) ou `rupture` (0), seulement quand le stock **baisse** | `foreachBatch` avec écriture Delta idempotente (`txnAppId` + `txnVersion` = numéro du micro-batch) ; doublons Debezium écartés sur `event_id` |
| `stock-movements` | `consumption/stock_movements_30s` : unités sorties / entrées, nombre de changements, dernière quantité, par produit, entrepôt et fenêtre fixe de 30 s | Mode `update` + `MERGE` sur (fenêtre, produit, entrepôt) : rejouer un micro-batch réécrit les mêmes valeurs ; doublons écartés sur `event_id` |

Les deux autres suivent les commandes (topic `market.orders.orders`) : `raw/streaming/order_events` (chaque changement de statut) et `consumption/order_status_daily` (nombre et montant des commandes par jour et par statut).

- **Identifiant d'un changement** : `event_id = lsn:produit:entrepôt`. Le `lsn` est la position du changement dans le journal PostgreSQL : un message renvoyé par Debezium a le même.
- **Watermark de 1 minute** sur l'heure du changement en base (`source.ts_ms`). Il borne la mémoire de la déduplication et des fenêtres. Un changement qui arrive avec plus d'une minute de retard est ignoré dans les fenêtres, mais il reste dans la table raw.
- La photo de départ de Debezium (`op = r`) n'est ni un mouvement ni une alerte : elle donne seulement la quantité de départ.
- Une ligne de stock supprimée (`op = d`) compte comme une quantité qui tombe à 0.
- Le job écrit une ligne JSON par micro-batch (débit, `offsets_behind_latest` = retard sur Kafka) et une ligne `ALERTE STOCK` par alerte. Ces lignes serviront au monitoring Grafana.
- **Alertes à l'écran** : ni le navigateur ni l'API ne savent lire une table Delta dans RustFS. `stock-alerts` copie donc chaque alerte, avant l'écriture Delta (qui prend ~2 s), dans la table Postgres `inventory.stock_alerts` (`INSERT … ON CONFLICT DO NOTHING` sur `event_id` : un micro-batch rejoué n'ajoute rien). Spark se connecte avec le compte `streaming_svc`, qui peut seulement ajouter des lignes dans cette table. Le service inventory les expose (`GET /v1/stock/alerts`) et la Vue d'ensemble les affiche. Si Postgres ne répond pas, le job s'arrête, Docker le relance et le micro-batch est rejoué : rien n'est perdu.

## Conséquences

- **Exactly-once de bout en bout** pour les trois tables, malgré le « au moins une fois » de Debezium. Le checkpoint évite la perte ; l'`event_id` et les écritures idempotentes évitent le doublon. Si le conteneur s'arrête, Docker le relance (`restart: unless-stopped`) et il reprend au dernier offset traité.
- **Testé** avec PostgreSQL, Debezium, Kafka et RustFS :
  - 2 `UPDATE` font apparaître une alerte `critique` et une alerte `rupture` environ 3 s plus tard ;
  - job arrêté, 3 changements, redémarrage : chaque requête lit exactement les 3 messages manqués, sans perte ni doublon (produit 5 : 120 → 8, soit 112 unités sorties en 3 changements) ;
  - dernier message Debezium renvoyé à la main dans le topic : il est ajouté à la table raw (17 lignes) mais ne crée pas d'alerte en plus ; la table des mouvements garde 4 lignes (même déduplication que les alertes).
- Latence d'une alerte, mesurée en local (4 essais) : de 0,6 à 4 s entre le changement de stock et l'API, plus jusqu'à 2 s avant que l'écran relise l'API. Le plus souvent sous les 5 s demandées pour la logistique, sans garantie stricte (p95 non mesuré sur un vrai volume). Au départ le micro-batch était de 5 s : avec la relecture de l'écran, on pouvait atteindre 10 s.
- Supprimer le volume `stream_checkpoints` fait tout relire depuis le début du topic. La table raw reçoit alors les messages une seconde fois, mais les alertes et les fenêtres restent justes (déduplication et `MERGE`), sauf pour les doublons plus vieux que le watermark.
- `failOnDataLoss=false` : si Kafka a déjà effacé des messages (rétention de 7 jours par défaut), le job continue au lieu de s'arrêter. Le trou se voit dans les offsets de la table raw.
- Un seul `local[2]` Spark avec 1 Go de mémoire suffit en local. En production, il faudrait un cluster et un topic à plusieurs partitions. Le code ne change pas.

## Où on n'utilise pas le streaming (choix, pas oubli)

Le streaming coûte plus cher qu'une requête classique : un job à faire tourner en permanence, des checkpoints, du monitoring de lag. On l'a gardé pour les rôles où attendre coûte quelque chose.

| Rôle | Besoin du cahier des charges | Streaming ? | Ce qu'on fait à la place, et pourquoi ça suffit |
|---|---|---|---|
| logistics | Voir une rupture **avant** qu'elle arrive | Oui | Ce job : alerte en 5 à 10 s |
| admin | Savoir en quelques secondes qu'un service ou Kafka est dégradé | Oui (monitoring) | Métriques Prometheus, lag du job dans Grafana |
| analyst | Ventes du jour, fraîcheur < 60 s | **Non** | `GET /v1/dashboard/summary` calcule les chiffres du jour en SQL à la demande, et la page se rafraîchit toutes les 30 s : la fraîcheur est déjà < 60 s, sans job à opérer |
| catalog_manager | Voir un prix pris en compte en < 1 min | **Non** | La mutation GraphQL écrit directement dans MongoDB : le nouveau prix est lu dès la requête suivante. Le cahier des charges le dit : « une API classique suffit » |

Si l'analyste demande un jour les paniers abandonnés (fenêtre de session de 30 min), on les calculera **en batch** dans le Data Lake : la réponse n'est utile qu'après 30 min d'inactivité, donc gagner quelques secondes avec du streaming n'apporterait rien.
