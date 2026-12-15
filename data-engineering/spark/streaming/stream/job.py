"""Le job : lit deux topics Kafka en continu et alimente cinq tables Delta.

Stock (market.inventory.stock) :
  1. raw/streaming/inventory_stock_events   chaque message reçu, tel quel (zone raw du Data Lake)
  2. consumption/stock_alerts               une ligne par alerte de stock bas
  3. consumption/stock_movements_30s        unités sorties / entrées par fenêtre de 30 s
Commandes (market.orders.orders) : les livraisons
  4. raw/streaming/order_events             chaque changement de statut d'une commande
  5. consumption/order_status_daily         commandes arrivées à chaque statut, par jour (expédiées, livrées…)

Chaque requête a son checkpoint : après un arrêt, elle reprend au dernier offset Kafka traité,
sans perdre ni écrire deux fois un message.
"""
import json
import os
import re
from datetime import datetime, timezone

from pyspark.sql import functions as F
from pyspark.sql.streaming import StreamingQueryListener
from pyspark.sql.types import DateType, IntegerType, LongType, StringType, StructField, StructType, TimestampType

from . import metrics
from .events import parse_changes, parse_order_changes
from .transforms import deduplicate, movements_by_window, order_status_by_day, stock_alerts

TABLES = {
    "events": "raw/streaming/inventory_stock_events",
    "alerts": "consumption/stock_alerts",
    "movements": "consumption/stock_movements_30s",
    "order_events": "raw/streaming/order_events",
    "order_status": "consumption/order_status_daily",
}

MOVEMENTS_SCHEMA = StructType([
    StructField("window_start", TimestampType()),
    StructField("window_end", TimestampType()),
    StructField("product_id", IntegerType()),
    StructField("warehouse_id", IntegerType()),
    StructField("units_out", IntegerType()),
    StructField("units_in", IntegerType()),
    StructField("events", IntegerType()),
    StructField("last_quantity", IntegerType()),
])

ORDER_STATUS_SCHEMA = StructType([
    StructField("day", DateType()),
    StructField("status", StringType()),
    StructField("orders", IntegerType()),
    StructField("total_cents", LongType()),
])


def log(event, **fields):
    print(json.dumps({"time": datetime.now(timezone.utc).isoformat(timespec="seconds"), "event": event, **fields},
                     ensure_ascii=False, default=str), flush=True)


class ProgressLogger(StreamingQueryListener):
    """Une ligne JSON par micro-batch non vide (débit et retard sur Kafka), et les mêmes chiffres pour Prometheus."""

    def onQueryStarted(self, event):
        metrics.query_started(event.id, event.name)
        log("query_started", query=event.name)

    def onQueryProgress(self, event):
        p = event.progress
        source_metrics = p.sources[0].metrics if p.sources else {}
        metrics.record_progress(p.name, p.numInputRows, p.processedRowsPerSecond,
                                p.durationMs.get("triggerExecution"), source_metrics)
        if p.numInputRows == 0:
            return
        log("batch", query=p.name, batch_id=p.batchId, rows=p.numInputRows,
            rows_per_second=round(p.processedRowsPerSecond or 0, 1),
            duration_ms=p.durationMs.get("triggerExecution"),
            offsets_behind_latest=source_metrics.get("maxOffsetsBehindLatest"))

    def onQueryIdle(self, event):
        metrics.query_idle(event.id)

    def onQueryTerminated(self, event):
        metrics.query_terminated(event.id)
        log("query_terminated", query_id=str(event.id), error=event.exception)


def read_kafka(spark, settings, topic):
    return (
        spark.readStream.format("kafka")
        .option("kafka.bootstrap.servers", settings.bootstrap_servers)
        # Motif (nom exact échappé) plutôt que "subscribe" : un topic pas encore créé (aucune commande n'a
        # encore changé, ou Debezium n'a pas fini sa photo de départ) n'arrête pas le job, il est lu dès qu'il existe
        .option("subscribePattern", re.escape(topic))
        .option("startingOffsets", "earliest")  # premier démarrage : on relit tout le topic
        .option("maxOffsetsPerTrigger", "10000")
        # si Kafka a déjà effacé des messages (rétention), on continue au lieu d'arrêter le job
        .option("failOnDataLoss", "false")
        .load()
    )


INSERT_ALERT = """
    INSERT INTO inventory.stock_alerts (event_id, level, product_id, warehouse_id, quantity_before,
                                        quantity_after, threshold, event_time, detected_at)
    VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)
    ON CONFLICT DO NOTHING
"""


def save_alerts_to_postgres(rows):
    """Copie les alertes dans inventory.stock_alerts pour l'écran. ON CONFLICT : un micro-batch rejoué
    après une panne renvoie les mêmes event_id, Postgres les ignore (pas de doublon à l'écran)."""
    import psycopg

    # connexion lue dans PGHOST, PGUSER, PGPASSWORD, PGDATABASE (compte streaming_svc, voir compose.yaml) ;
    # heures en UTC comme la session Spark
    with psycopg.connect(connect_timeout=5, options="-c timezone=UTC") as conn, conn.cursor() as cur:
        cur.executemany(INSERT_ALERT, [
            (r.event_id, r.level, r.product_id, r.warehouse_id, r.quantity_before, r.quantity_after,
             r.threshold, r.event_time, r.detected_at)
            for r in rows
        ])


def write_alerts(settings):
    path = settings.uri(TABLES["alerts"])

    def handle(batch, batch_id):
        batch.persist()
        try:
            # shortcut: toutes les alertes du micro-batch passent par le driver (quelques lignes) ;
            # à revoir si un micro-batch en produit des milliers
            rows = batch.collect()
            for row in rows[:100]:
                log("ALERTE STOCK", level=row.level, product_id=row.product_id, warehouse_id=row.warehouse_id,
                    quantity=row.quantity_after, threshold=row.threshold)
            # Postgres d'abord : l'écriture Delta prend ~2 s, l'écran n'a pas à l'attendre.
            # Les deux écritures ignorent un micro-batch rejoué, l'ordre ne change donc rien au résultat.
            # Si Postgres ne répond pas, l'erreur arrête le job : Docker le relance et le micro-batch est rejoué.
            if rows:
                save_alerts_to_postgres(rows)
                metrics.record_alerts(row.level for row in rows)
            # txnAppId + txnVersion : si Spark rejoue ce micro-batch après une panne, Delta ne l'écrit pas deux fois
            (batch.write.format("delta").mode("append")
             .option("txnAppId", "stock-alerts").option("txnVersion", batch_id)
             .option("userMetadata", f"stream=stock-alerts batch={batch_id}")
             .save(path))
        finally:
            batch.unpersist()

    return handle


def write_merge(spark, settings, table, schema, keys):
    """Table d'agrégats : mode "update", Spark envoie le total à jour des fenêtres qui ont bougé → on remplace la ligne."""
    from delta.tables import DeltaTable

    path = settings.uri(TABLES[table])
    DeltaTable.createIfNotExists(spark).location(path).addColumns(schema).execute()
    condition = " AND ".join(f"t.{key} = s.{key}" for key in keys)

    def handle(batch, batch_id):
        (DeltaTable.forPath(spark, path).alias("t")
         .merge(batch.alias("s"), condition)
         .whenMatchedUpdateAll()
         .whenNotMatchedInsertAll()
         .execute())

    return handle


def start(spark, settings):
    spark.streams.addListener(ProgressLogger())
    changes = parse_changes(read_kafka(spark, settings, settings.topic))
    trigger = {"processingTime": f"{settings.trigger_seconds} seconds"}
    checkpoint = lambda name: os.path.join(settings.checkpoint_dir, name)  # noqa: E731

    (changes.withColumn("ingested_at", F.current_timestamp())
     .writeStream.queryName("stock-events").format("delta").outputMode("append")
     .option("checkpointLocation", checkpoint("events"))
     .trigger(**trigger)
     .start(settings.uri(TABLES["events"])))

    (stock_alerts(deduplicate(changes), settings.low_stock_threshold)
     .writeStream.queryName("stock-alerts").outputMode("append")
     .option("checkpointLocation", checkpoint("alerts"))
     .trigger(**trigger)
     .foreachBatch(write_alerts(settings))
     .start())

    (movements_by_window(deduplicate(changes))
     .writeStream.queryName("stock-movements").outputMode("update")
     .option("checkpointLocation", checkpoint("movements"))
     .trigger(**trigger)
     .foreachBatch(write_merge(spark, settings, "movements", MOVEMENTS_SCHEMA,
                               ["window_start", "product_id", "warehouse_id"]))
     .start())

    # Livraisons : statuts des commandes (connecteur orders-status). Le topic n'existe qu'après le 1er
    # changement d'une commande : en attendant, la requête attend sans erreur.
    orders = parse_order_changes(read_kafka(spark, settings, settings.orders_topic))

    (orders.withColumn("ingested_at", F.current_timestamp())
     .writeStream.queryName("order-events").format("delta").outputMode("append")
     .option("checkpointLocation", checkpoint("order_events"))
     .trigger(**trigger)
     .start(settings.uri(TABLES["order_events"])))

    (order_status_by_day(deduplicate(orders))
     .writeStream.queryName("order-status-daily").outputMode("update")
     .option("checkpointLocation", checkpoint("order_status"))
     .trigger(**trigger)
     .foreachBatch(write_merge(spark, settings, "order_status", ORDER_STATUS_SCHEMA, ["day", "status"]))
     .start())

    log("started", topics=[settings.topic, settings.orders_topic], bootstrap=settings.bootstrap_servers,
        threshold=settings.low_stock_threshold, tables=list(TABLES.values()))
    # si une requête s'arrête sur une erreur, le job s'arrête aussi (Docker le relance, reprise au checkpoint)
    spark.streams.awaitAnyTermination()
