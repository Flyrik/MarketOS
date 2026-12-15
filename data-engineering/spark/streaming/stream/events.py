"""Lit les messages Debezium du topic market.inventory.stock et en fait une ligne par changement de stock.

Un message Debezium (JSON) contient :
  before / after : la ligne de inventory.stock avant et après le changement
  op             : r (photo de départ), c (insert), u (update), d (delete)
  source.lsn     : la position du changement dans le journal PostgreSQL (unique)
  source.ts_ms   : l'heure du changement en base
Avec le convertisseur JSON par défaut, tout est dans une enveloppe {"schema": ..., "payload": ...}.
"""
from pyspark.sql import functions as F
from pyspark.sql.types import IntegerType, LongType, StringType, StructField, StructType

STOCK_ROW = StructType([
    StructField("product_id", IntegerType()),
    StructField("warehouse_id", IntegerType()),
    StructField("quantity", IntegerType()),
])

CHANGE = StructType([
    StructField("before", STOCK_ROW),
    StructField("after", STOCK_ROW),
    StructField("op", StringType()),
    StructField("ts_ms", LongType()),
    StructField("source", StructType([
        StructField("lsn", LongType()),
        StructField("ts_ms", LongType()),
    ])),
])


def parse_changes(kafka_rows):
    """kafka_rows : colonnes value, topic, partition, offset, timestamp (format de la source Kafka de Spark)."""
    value = F.col("value").cast("string")
    # avec ou sans l'enveloppe "schema/payload" (selon le convertisseur de Kafka Connect)
    payload = F.coalesce(F.get_json_object(value, "$.payload"), value)

    changes = (
        kafka_rows
        .where(F.col("value").isNotNull())  # après un delete, Debezium envoie un message vide (tombstone)
        .select(
            value.alias("raw_value"),
            "topic", "partition", "offset",
            F.col("timestamp").alias("kafka_timestamp"),
            F.from_json(payload, CHANGE).alias("c"),
        )
        .where(F.col("c.op").isNotNull())
    )

    op = F.col("c.op")
    product_id = F.coalesce(F.col("c.after.product_id"), F.col("c.before.product_id"))
    warehouse_id = F.coalesce(F.col("c.after.warehouse_id"), F.col("c.before.warehouse_id"))
    before = F.col("c.before.quantity")
    after = F.when(op == "d", F.lit(0)).otherwise(F.col("c.after.quantity"))  # ligne supprimée = plus de stock
    # La photo de départ (r) n'est pas un mouvement : elle donne seulement la quantité
    change = F.when(op == "r", F.lit(0)).otherwise(F.coalesce(after, F.lit(0)) - F.coalesce(before, F.lit(0)))
    lsn = F.col("c.source.lsn")

    return changes.select(
        # même changement renvoyé deux fois par Debezium = même event_id (sert à ignorer le doublon)
        F.when(lsn.isNotNull(), F.concat_ws(":", lsn.cast("string"), product_id.cast("string"), warehouse_id.cast("string")))
         .otherwise(F.concat_ws(":", "topic", F.col("partition").cast("string"), F.col("offset").cast("string")))
         .alias("event_id"),
        op.alias("op"),
        product_id.alias("product_id"),
        warehouse_id.alias("warehouse_id"),
        before.alias("quantity_before"),
        after.alias("quantity_after"),
        change.alias("quantity_change"),
        F.greatest(-change, F.lit(0)).alias("units_out"),   # sorties : réservations, ventes
        F.greatest(change, F.lit(0)).alias("units_in"),     # entrées : réassort, stock rendu (Saga)
        F.timestamp_millis(F.coalesce(F.col("c.source.ts_ms"), F.col("c.ts_ms"))).alias("event_time"),
        lsn.alias("lsn"),
        "topic", "partition", "offset", "kafka_timestamp", "raw_value",
    )


# ── Commandes (topic market.orders.orders) : statut de chaque commande, pour suivre les livraisons ──
# Le connecteur orders-status n'envoie que 4 colonnes (aucune donnée client) et pas de "before"
# (REPLICA IDENTITY par défaut) : chaque message donne le NOUVEAU statut de la commande.

ORDER_ROW = StructType([
    StructField("id", IntegerType()),
    StructField("status", StringType()),
    StructField("total_cents", IntegerType()),
    StructField("created_at", StringType()),  # timestamptz en texte ISO (ZonedTimestamp de Debezium)
])

ORDER_CHANGE = StructType([
    StructField("before", ORDER_ROW),
    StructField("after", ORDER_ROW),
    StructField("op", StringType()),
    StructField("ts_ms", LongType()),
    StructField("source", StructType([
        StructField("lsn", LongType()),
        StructField("ts_ms", LongType()),
    ])),
])


def parse_order_changes(kafka_rows):
    """Une ligne par changement d'une commande : son id, son nouveau statut (vide si supprimée), son montant."""
    value = F.col("value").cast("string")
    payload = F.coalesce(F.get_json_object(value, "$.payload"), value)

    changes = (
        kafka_rows
        .where(F.col("value").isNotNull())
        .select(
            value.alias("raw_value"),
            "topic", "partition", "offset",
            F.col("timestamp").alias("kafka_timestamp"),
            F.from_json(payload, ORDER_CHANGE).alias("c"),
        )
        .where(F.col("c.op").isNotNull())
    )

    order_id = F.coalesce(F.col("c.after.id"), F.col("c.before.id"))
    lsn = F.col("c.source.lsn")
    return changes.select(
        F.when(lsn.isNotNull(), F.concat_ws(":", lsn.cast("string"), order_id.cast("string")))
         .otherwise(F.concat_ws(":", "topic", F.col("partition").cast("string"), F.col("offset").cast("string")))
         .alias("event_id"),
        F.col("c.op").alias("op"),
        order_id.alias("order_id"),
        F.col("c.after.status").alias("status"),
        F.coalesce(F.col("c.after.total_cents"), F.col("c.before.total_cents")).alias("total_cents"),
        F.to_timestamp(F.coalesce(F.col("c.after.created_at"), F.col("c.before.created_at"))).alias("order_created_at"),
        F.timestamp_millis(F.coalesce(F.col("c.source.ts_ms"), F.col("c.ts_ms"))).alias("event_time"),
        lsn.alias("lsn"),
        "topic", "partition", "offset", "kafka_timestamp", "raw_value",
    )
