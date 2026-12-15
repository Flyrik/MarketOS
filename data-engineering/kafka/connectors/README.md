# Connecteurs Debezium : stock et commandes → Kafka

| Fichier | Table suivie | Topic | Pour |
|---|---|---|---|
| `inventory-stock.json` | `inventory.stock` | `market.inventory.stock` | alertes de stock bas, mouvements |
| `orders-status.json` | `orders.orders` (4 colonnes : id, statut, montant, date) | `market.orders.orders` | livraisons : statut des commandes dans le Data Lake |

Les deux sont enregistrés au démarrage par `kafka-connect-init` (un connecteur par fichier `.json` de ce dossier).

`inventory-stock.json` configure Debezium (CDC, *Change Data Capture*) : chaque
modification de la table `inventory.stock` (PostgreSQL) est envoyée dans le
topic Kafka `market.inventory.stock`. Spark Structured Streaming lit ce topic
pour détecter les ruptures de stock proches.

```
UPDATE stock → journal Postgres (WAL) → Debezium (Kafka Connect) → topic market.inventory.stock → Spark
```



| Clé | Rôle |
|---|---|
| `connector.class` | le connecteur Debezium pour PostgreSQL |
| `plugin.name: pgoutput` | la façon de lire le journal : celle intégrée à Postgres, rien à installer |
| `publication.name` | la publication créée par [06-debezium.sh](../../../database/postgres/06-debezium.sh) (seule la table `inventory.stock` y est) |
| `publication.autocreate.mode: disabled` | Debezium ne crée pas de publication lui-même : il utilise celle du script |
| `slot.name` | le « marque-page » que Postgres garde pour Debezium dans son journal |
| `database.hostname` / `port` / `dbname` | où se trouve la base (le service `postgres` du réseau Docker) |
| `database.user` / `database.password` | le compte `debezium_svc`. Le mot de passe est lu dans l'environnement (`${env:DEBEZIUM_DB_PASSWORD}`), jamais écrit ici |
| `table.include.list` | la table suivie |
| `topic.prefix: market` | donne le nom du topic : `market.inventory.stock` |
| `topic.creation.default.*` | crée le topic (1 partition, 1 copie : un seul serveur Kafka en local) |

## Le connecteur des commandes (`orders-status.json`)

Mêmes clés que ci-dessus, avec quelques différences :

| Clé | Pourquoi |
|---|---|
| `publication.name: dbz_orders_publication`, `slot.name: dbz_orders_status` | une publication et un slot à lui, créés par [10-orders-cdc.sh](../../../database/postgres/10-orders-cdc.sh) |
| `column.include.list` | seulement `id`, `status`, `total_cents`, `created_at` : aucune donnée client ne part dans Kafka |
| `snapshot.mode: no_data` | pas de photo de départ des commandes : on suit les changements de statut à partir de maintenant |
| `topic.prefix: market-orders` + `transforms.topic` (RegexRouter) | deux connecteurs ne peuvent pas avoir le même `topic.prefix` (nom de leurs métriques JMX) ; le RegexRouter renomme `market-orders.orders.orders` en `market.orders.orders` |

`orders.orders` est partitionnée par mois : la publication a `publish_via_partition_root = true`, les
changements de chaque morceau arrivent au nom de `orders.orders`. Pas de `REPLICA IDENTITY FULL` :
le `before` est vide, chaque message donne le **nouveau** statut.

Base créée avant ce connecteur (le script ne tourne tout seul que sur une base vide), une seule fois :

```powershell
docker compose exec -T postgres bash -c 'bash -s' < database/postgres/10-orders-cdc.sh
docker compose up -d kafka-connect-init    # enregistre aussi orders-status
```

## Enregistrer le connecteur

**Automatique** : au `docker compose up`, le service `kafka-connect-init` attend que
`kafka-connect` soit prêt (healthcheck), envoie ce fichier, puis s'arrête.

À la main (après une modification du JSON, sans tout relancer), depuis la racine du projet :

```powershell
docker compose up -d kafka-connect
curl.exe -X PUT -H "Content-Type: application/json" --data-binary "@data-engineering/kafka/connectors/inventory-stock.json" http://localhost:8083/connectors/inventory-stock/config
curl.exe http://localhost:8083/connectors/inventory-stock/status    # doit afficher RUNNING deux fois
```

Le `PUT` crée le connecteur ou met à jour sa configuration : on peut le relancer
sans risque. Si la tâche est `FAILED`, le champ `trace` du statut donne l'erreur ;
après correction : `curl.exe -X POST http://localhost:8083/connectors/inventory-stock/tasks/0/restart`.

## Voir les messages

```powershell
docker exec market-kafka /opt/kafka/bin/kafka-console-consumer.sh --bootstrap-server kafka:9092 --topic market.inventory.stock --from-beginning --timeout-ms 5000
```

Chaque message contient `before` (la ligne avant), `after` (la ligne après),
`op` (`r` photo de départ, `c` insert, `u` update, `d` delete) et `source`
(dont `ts_ms`, l'heure du changement, et `lsn`, sa position dans le journal).
