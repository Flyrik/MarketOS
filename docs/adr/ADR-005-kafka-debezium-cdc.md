# ADR-005 — Kafka et Debezium (CDC) pour les événements de stock

**Statut** : Acceptée — la lecture du flux par Spark est décrite dans l'[ADR-006](ADR-006-spark-structured-streaming.md)
**Volet** : 4 — Temps réel

## Contexte

L'onglet Logistique doit alerter quand un stock approche de la rupture, sans attendre un traitement par lot. Le cahier des charges impose Kafka, puis Spark Structured Streaming pour lire le flux. Il faut donc faire arriver **chaque changement du stock** (`inventory.stock`, PostgreSQL) dans un topic Kafka.

Contraintes :
- le stock change à plusieurs endroits : `PUT /v1/stock`, réservations, confirmations, libérations (Saga)
- aucun changement ne doit être perdu, même si Kafka ou le pipeline tombe
- ne pas multiplier le code dans le service inventory
- tout doit démarrer avec `docker compose up`

## Options

| Option | Points forts | Points faibles |
|---|---|---|
| **Le service publie** (inventory envoie un message après chaque `UPDATE`) | Simple ; message avec un sens métier clair | Double écriture : si la base est modifiée mais que l'envoi échoue, l'événement est perdu ; code à ajouter aux 4 endroits qui modifient le stock |
| **Pattern outbox** (l'événement est écrit dans une table, dans la même transaction, puis recopié vers Kafka) | Aucune perte | Une table et un programme de recopie à écrire et maintenir |
| **CDC avec Debezium** (lecture du journal de PostgreSQL) | Aucune perte ; aucun code dans inventory ; capte toute modification, même faite en SQL | Plus d'infrastructure (Kafka Connect) ; PostgreSQL en `wal_level=logical` ; messages au format technique (`before` / `after`) |
| **Relire la table en boucle** (polling) | Rien à installer | Lent ; relit toute la table ; les états intermédiaires entre deux lectures sont perdus |

## Décision

**Kafka en mode KRaft** (un seul conteneur, sans ZooKeeper) et **Debezium** dans Kafka Connect, qui lit le journal de PostgreSQL et écrit dans le topic `market.inventory.stock`.

- PostgreSQL : `wal_level=logical`, compte `debezium_svc` limité à la lecture du journal et de `inventory.stock`, publication restreinte à cette table, `REPLICA IDENTITY FULL` pour que `before` contienne l'ancienne quantité
- Le mot de passe du connecteur est lu dans l'environnement (`${env:...}`), jamais écrit dans le dépôt
- Le connecteur est enregistré automatiquement au démarrage (`kafka-connect-init`)
- **Ajout (livraisons)** : un 2e connecteur suit `orders.orders` vers `market.orders.orders`, avec sa propre publication et son propre slot. Il ne publie que 4 colonnes (id, statut, montant, date) : aucune donnée client dans Kafka. La table étant partitionnée par mois, la publication utilise `publish_via_partition_root = true`. Pas de `REPLICA IDENTITY FULL` ici : seul le nouveau statut compte

**CAP / BASE** : on accepte une cohérence à terme (le message arrive dans Kafka quelques millisecondes après la modification en base) en échange d'un pipeline qui reste disponible et ne perd rien. La base reste la source de vérité ; Kafka en est une copie à jour, presque immédiate.

## Conséquences

- **Garantie : au moins une fois.** Aucune perte (le slot de réplication de PostgreSQL garde les changements non lus ; Kafka Connect reprend à sa dernière position enregistrée). Après un arrêt brutal, les derniers messages peuvent être renvoyés. Testé : Kafka Connect arrêté, 3 modifications du stock, redémarrage → les 3 arrivent, dans l'ordre, sans doublon
- **Exactly-once côté Spark** : le checkpoint mémorise ce qui est traité, et le `lsn` (position unique dans le journal) permet d'ignorer un doublon. L'alerte « stock bas » est idempotente : elle utilise la quantité **après** le changement, un doublon ne la modifie pas
- Si Debezium reste arrêté longtemps, PostgreSQL conserve le journal non lu : le disque peut se remplir. À surveiller (lag dans Grafana)
- En local : 1 serveur Kafka, 1 partition, 1 copie. En production : 3 serveurs et une réplication de 3, pour ne rien perdre si un serveur tombe
- Plan B si Debezium pose problème : le pattern outbox, qui garde la garantie « aucune perte » sans Kafka Connect
