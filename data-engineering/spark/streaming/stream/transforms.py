"""Calculs du flux : alertes de stock bas et mouvements par fenêtre de 30 secondes.

Ces fonctions prennent et rendent des DataFrames : elles marchent en streaming (job) comme en batch (tests).
"""
from pyspark.sql import functions as F

WINDOW = "30 seconds"
# Un changement qui arrive plus d'une minute après les plus récents déjà vus est ignoré dans les fenêtres
WATERMARK = "1 minute"
MOVEMENT_OPS = ["c", "u", "d"]  # "r" = photo de départ de la table, pas un mouvement


def deduplicate(changes):
    """Ignore un changement déjà reçu (Debezium peut renvoyer un message après un redémarrage).

    En streaming, Spark ne garde en mémoire les event_id que pendant le watermark (1 minute).
    """
    if not changes.isStreaming:  # lecture ponctuelle d'une table : déduplication simple
        return changes.dropDuplicates(["event_id"])
    return changes.withWatermark("event_time", WATERMARK).dropDuplicatesWithinWatermark(["event_id"])


def stock_alerts(changes, threshold):
    """Une alerte quand le stock baisse et arrive au seuil ou en dessous : « rupture » à 0, sinon « critique »."""
    return (
        changes
        .where(F.col("op").isin(MOVEMENT_OPS))
        .where(F.col("quantity_change") < 0)
        .where(F.col("quantity_after") <= threshold)
        .select(
            "event_id",
            F.when(F.col("quantity_after") == 0, F.lit("rupture")).otherwise(F.lit("critique")).alias("level"),
            "product_id", "warehouse_id",
            "quantity_before", "quantity_after",
            F.lit(threshold).alias("threshold"),
            "event_time",
            F.current_timestamp().alias("detected_at"),
        )
    )


def movements_by_window(changes):
    """Unités sorties / entrées par produit, entrepôt et fenêtre de 30 s (fenêtres fixes, sans chevauchement)."""
    return (
        changes
        .where(F.col("op").isin(MOVEMENT_OPS))
        .groupBy(F.window("event_time", WINDOW), "product_id", "warehouse_id")
        .agg(
            F.sum("units_out").cast("int").alias("units_out"),
            F.sum("units_in").cast("int").alias("units_in"),
            F.count(F.lit(1)).cast("int").alias("events"),
            # quantité après le dernier changement de la fenêtre (le lsn grandit avec le temps)
            F.max_by("quantity_after", "lsn").alias("last_quantity"),
        )
        .select(
            F.col("window.start").alias("window_start"),
            F.col("window.end").alias("window_end"),
            "product_id", "warehouse_id",
            "units_out", "units_in", "events", "last_quantity",
        )
    )
