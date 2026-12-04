from lake.quality import QualityResult, evaluate_gate
from lake.transforms import build_stock_enriched, build_warehouse_fill_rate

WAREHOUSES = "id int, name string, capacity_units int"
PRODUCTS = "product_id int, name string, category string, status string, price_cents int"
STOCK = "product_id int, warehouse_id int, quantity int"


def frames(spark, warehouses, products, stock):
    return (
        spark.createDataFrame(warehouses, WAREHOUSES),
        spark.createDataFrame(products, PRODUCTS),
        spark.createDataFrame(stock, STOCK),
    )


def test_stock_is_enriched_with_product_and_warehouse(spark):
    warehouses, products, stock = frames(
        spark,
        [(1, "Entrepôt Paris", 5000)],
        [(7, "Carte mère B650", "motherboard", "active", 18900)],
        [(7, 1, 35)],
    )
    rows = build_stock_enriched(stock, warehouses, products).collect()
    assert [row.asDict() for row in rows] == [{
        "product_id": 7,
        "product_name": "Carte mère B650",
        "category": "motherboard",
        "product_status": "active",
        "warehouse_id": 1,
        "warehouse_name": "Entrepôt Paris",
        "quantity": 35,
        "unit_price_cents": 18900,
        "stock_value_cents": 661500,
    }]


def test_fill_rate_alerts_above_90_percent_only(spark):
    warehouses, products, stock = frames(
        spark,
        [(1, "Paris", 5000), (2, "Lyon", 1000), (3, "Lille", 200)],
        [(1, "A", "cpu", "active", 100), (2, "B", "gpu", "active", 200)],
        # Paris : 4600 / 5000 = 92 %, Lyon : 900 / 1000 = 90 % pile, Lille : vide
        [(1, 1, 4000), (2, 1, 600), (1, 2, 900)],
    )
    enriched = build_stock_enriched(stock, warehouses, products)
    rows = {row["warehouse_name"]: row.asDict() for row in build_warehouse_fill_rate(warehouses, enriched).collect()}

    assert rows["Paris"] == {
        "warehouse_id": 1, "warehouse_name": "Paris", "capacity_units": 5000,
        "stored_units": 4600, "product_count": 2, "stock_value_cents": 4000 * 100 + 600 * 200,
        "fill_rate_pct": 92.0, "alert": True, "status": "Saturation proche",
    }
    assert (rows["Lyon"]["fill_rate_pct"], rows["Lyon"]["alert"], rows["Lyon"]["status"]) == (90.0, False, "Nominal")
    assert (rows["Lille"]["stored_units"], rows["Lille"]["fill_rate_pct"], rows["Lille"]["alert"]) == (0, 0.0, False)


def report(dataset, total, rejected):
    return QualityResult(dataset, None, None, {
        "dataset": dataset, "total": total, "valid": total - rejected, "rejected": rejected, "rules": {},
    })


def test_quality_gate_blocks_empty_datasets_and_too_many_rejects():
    assert evaluate_gate([report("stock", 10, 1)], 0.10)["passed"] is True
    gate = evaluate_gate([report("stock", 10, 2), report("warehouses", 3, 3)], 0.10)
    assert gate["passed"] is False
    assert gate["failures"] == ["stock : 20% de rejets (maximum 10%)", "warehouses : aucune ligne valide"]
