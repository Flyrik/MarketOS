"""Zones curated et consumption : calculées uniquement à partir de staging."""
from pyspark.sql import functions as F

FILL_RATE_ALERT_PCT = 90.0  # slide Logistique : alerter au-dessus de 90 %


def build_stock_enriched(stock, warehouses, products):
    """curated : une ligne par produit et par entrepôt, avec le nom, la catégorie et la valeur du stock.

    Les jointures sont internes : staging a déjà rejeté le stock d'un entrepôt ou d'un produit inconnu.
    """
    return (
        stock.alias("s")
        .join(warehouses.alias("w"), F.col("s.warehouse_id") == F.col("w.id"))
        .join(products.alias("p"), "product_id")
        .select(
            "product_id",
            F.col("p.name").alias("product_name"),
            F.col("p.category").alias("category"),
            F.col("p.status").alias("product_status"),
            F.col("s.warehouse_id").alias("warehouse_id"),
            F.col("w.name").alias("warehouse_name"),
            F.col("s.quantity").alias("quantity"),
            F.col("p.price_cents").alias("unit_price_cents"),
            (F.col("s.quantity").cast("long") * F.col("p.price_cents")).alias("stock_value_cents"),
        )
    )


def build_warehouse_fill_rate(warehouses, stock_enriched, threshold_pct=FILL_RATE_ALERT_PCT):
    """consumption : taux de remplissage de chaque entrepôt (unités stockées ÷ capacité).

    Un entrepôt vide apparaît quand même, à 0 %.
    """
    stored = stock_enriched.groupBy("warehouse_id").agg(
        F.sum("quantity").cast("long").alias("stored_units"),
        F.countDistinct("product_id").alias("product_count"),
        F.sum("stock_value_cents").alias("stock_value_cents"),
    )
    rate = F.col("stored_units") * 100.0 / F.col("capacity_units")
    alert = rate > threshold_pct
    return (
        warehouses.select(
            F.col("id").alias("warehouse_id"),
            F.col("name").alias("warehouse_name"),
            "capacity_units",
        )
        .join(stored, "warehouse_id", "left")
        .fillna(0, subset=["stored_units", "product_count", "stock_value_cents"])
        .select(
            "warehouse_id",
            "warehouse_name",
            "capacity_units",
            "stored_units",
            "product_count",
            "stock_value_cents",
            F.round(rate, 1).alias("fill_rate_pct"),
            alert.alias("alert"),
            F.when(alert, "Saturation proche").otherwise("Nominal").alias("status"),
        )
        .orderBy("warehouse_id")
    )
