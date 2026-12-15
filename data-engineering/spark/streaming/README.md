# Spark Structured Streaming : stock en temps réel

Lit en continu le topic Kafka `market.inventory.stock` (changements de `inventory.stock` envoyés par Debezium, voir [ADR-005](../../../docs/adr/ADR-005-kafka-debezium-cdc.md)) et alimente trois tables Delta dans le bucket `market-data` :

| Table | Contenu |
|---|---|
| `raw/streaming/inventory_stock_events` | chaque message reçu, tel quel (+ topic, partition, offset, heure de réception) |
| `consumption/stock_alerts` | une alerte quand le stock **baisse** jusqu'au seuil : `critique` si la quantité est ≤ `LOW_STOCK_THRESHOLD` (19 par défaut, soit sous 20 comme la page Stock), `rupture` à 0 |
| `consumption/stock_movements_30s` | par produit, entrepôt et fenêtre fixe de 30 s : unités sorties, unités entrées, nombre de changements, dernière quantité |

Choix et garanties : [ADR-006](../../../docs/adr/ADR-006-spark-structured-streaming.md).

```
PostgreSQL ─ Debezium ─▶ Kafka market.inventory.stock ─▶ Spark (micro-batch toutes les 2 s)
                                                           ├─▶ raw/streaming/inventory_stock_events
                                                           ├─▶ consumption/stock_alerts        (+ log « ALERTE STOCK » + copie dans Postgres inventory.stock_alerts)
                                                           └─▶ consumption/stock_movements_30s
```

## Lancer

Kafka, Debezium et RustFS doivent tourner (stack de base). Le job est dans le profil `streaming` :

```bash
docker compose --profile streaming up -d --build stock-streaming
docker compose logs -f stock-streaming          # lignes JSON : started, batch, ALERTE STOCK
```

Faire baisser un stock pour voir une alerte :

```bash
docker compose exec postgres psql -U market -d market \
  -c "UPDATE inventory.stock SET quantity = 3 WHERE product_id = 1 AND warehouse_id = 1;"
```

Quelques secondes plus tard, une ligne `ALERTE STOCK` (`critique`, quantité 3) apparaît dans les logs.

Lire les tables :

```bash
docker compose run --rm stock-streaming count
docker compose run --rm stock-streaming show alerts
docker compose run --rm stock-streaming show movements --limit 10
docker compose run --rm stock-streaming show events
```

## Garanties

- **Rien n'est perdu.** Chaque requête a un checkpoint dans le volume `stream_checkpoints` (offsets Kafka traités, état des fenêtres). Après un arrêt ou un plantage, Docker relance le conteneur et le job reprend là où il s'était arrêté.
- **Rien n'est compté deux fois.** Chaque changement a un `event_id` (`lsn:produit:entrepôt`, le `lsn` étant sa position dans le journal PostgreSQL). Un message renvoyé par Debezium est ignoré (watermark de 1 minute). Les alertes sont écrites avec `txnAppId` / `txnVersion` et les fenêtres avec un `MERGE` : rejouer un micro-batch ne crée pas de doublon.
- La photo de départ de Debezium (`op = r`) donne seulement la quantité : ce n'est ni un mouvement ni une alerte.

## Configuration

| Variable | Défaut | Rôle |
|---|---|---|
| `KAFKA_BOOTSTRAP_SERVERS` | `localhost:9094` (`kafka:9092` dans compose) | serveur Kafka |
| `STOCK_TOPIC` | `market.inventory.stock` | topic lu |
| `LOW_STOCK_THRESHOLD` | `19` | seuil de l'alerte `critique` |
| `TRIGGER_SECONDS` | `2` | un micro-batch toutes les N secondes |
| `CHECKPOINT_DIR` | `/checkpoints` | dossier des checkpoints |
| `METRICS_PORT` | `9108` | port de `/metrics` pour Prometheus |
| `OBJECT_STORAGE_*` | | RustFS (endpoint, bucket, clés) ; le bucket est créé s'il n'existe pas |
| `PGHOST`, `PGDATABASE`, `PGUSER`, `PGPASSWORD` | | Postgres où copier les alertes (compte `streaming_svc`, qui peut seulement y ajouter des lignes) |

## Métriques (Prometheus / Grafana)

Spark range ses offsets Kafka dans son checkpoint, pas dans un *consumer group* : le lag habituel de
Kafka ne voit pas ce job. Le job publie donc ce que Spark mesure à chaque micro-batch sur
`http://stock-streaming:9108/metrics` (réseau Docker seulement) :

| Métrique | Sens |
|---|---|
| `market_stream_offsets_behind_latest{query}` | retard sur Kafka : messages dans le topic pas encore traités (0 = à jour) |
| `market_stream_processed_rows_per_second{query}` | débit du dernier micro-batch |
| `market_stream_batch_duration_seconds{query}` | durée du dernier micro-batch (doit rester sous 2 s) |
| `market_stream_input_rows_total{query}` | messages lus depuis le démarrage |
| `market_stream_last_progress_timestamp_seconds{query}` | dernier signe de vie (micro-batch ou attente sans message) |
| `market_stream_query_active{query}` | 1 si la requête tourne |
| `market_stream_alerts_total{level}` | alertes `critique` / `rupture` levées |

Grafana les affiche dans le dashboard « Market : temps réel » ; les alertes « Spark Streaming arrêté »
et « en retard sur Kafka » s'appuient dessus.

## Tests

```bash
docker build -t market-stock-streaming:dev .
docker run --rm --read-only --tmpfs /tmp:exec --entrypoint python market-stock-streaming:dev -m pytest
```

Les tests lisent de faux messages Debezium (avec ou sans enveloppe `schema/payload`, tombstone, doublon) et vérifient :
- le calcul des mouvements ;
- les niveaux d'alerte ;
- la déduplication ;
- les fenêtres de 30 s ;
- les métriques Prometheus (retard, débit, alertes comptées par niveau).

## Fichiers

```
stream/config.py      variables d'environnement, session Spark (Kafka + Delta + S3A), création du bucket
stream/events.py      message Debezium → une ligne par changement (event_id, quantités, sorties / entrées)
stream/transforms.py  déduplication, alertes, fenêtres de 30 s
stream/job.py         les trois requêtes, leurs checkpoints, les logs JSON
stream/metrics.py     métriques Prometheus (retard sur Kafka, débit, alertes)
stream/cli.py         run | show TABLE | count
```
