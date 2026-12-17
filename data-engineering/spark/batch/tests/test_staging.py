import json

from lake.staging import stage_customers, stage_products, stage_stock, stage_warehouses


def product(product_id, **overrides):
    """Un document du catalogue tel que raw-ingestion l'écrit (JSON étendu canonique)."""
    document = {
        "_id": {"$oid": f"6740a1b2c3d4e5f60123456{product_id % 10}"},
        "product_id": {"$numberInt": str(product_id)},
        "name": f"Produit {product_id}",
        "category": "cpu",
        "description": "Processeur",
        "tags": ["cpu"],
        "price_cents": {"$numberInt": "19900"},
        "status": "active",
        "attributes": {"cores": {"$numberInt": "6"}, "boost_ghz": {"$numberDouble": "5.1"}},
    }
    document.update(overrides)
    return json.dumps(document)


def reasons(result):
    return sorted((row["raw_record"], tuple(sorted(row["reasons"]))) for row in result.rejects.collect())


def test_warehouses_are_typed(lines):
    result = stage_warehouses(lines('{"id":1,"name":" Entrepôt Paris ","capacity_units":5000}'))
    assert [row.asDict() for row in result.valid.collect()] == [
        {"id": 1, "name": "Entrepôt Paris", "capacity_units": 5000}
    ]
    assert result.report == {
        "dataset": "warehouses", "total": 1, "valid": 1, "rejected": 0,
        "rules": {"id_invalide": 0, "nom_vide": 0, "capacite_invalide": 0, "doublon_id": 0},
    }


def test_bad_warehouses_are_rejected_with_every_reason(lines):
    zero = '{"id":2,"name":"Lyon","capacity_units":0}'
    unnamed = '{"id":3,"name":"  ","capacity_units":100}'
    decimal = '{"id":"4.5","name":"Lille","capacity_units":100}'
    dup_a = '{"id":5,"name":"Nantes","capacity_units":100}'
    dup_b = '{"id":5,"name":"Nantes bis","capacity_units":100}'
    result = stage_warehouses(lines(zero, unnamed, decimal, dup_a, dup_b))

    assert result.valid.count() == 0
    assert reasons(result) == sorted([
        (zero, ("capacite_invalide",)),
        (unnamed, ("nom_vide",)),
        (decimal, ("id_invalide",)),
        (dup_a, ("doublon_id",)),
        (dup_b, ("doublon_id",)),
    ])
    assert result.report["rules"]["doublon_id"] == 2


def test_products_lose_bson_types(lines):
    result = stage_products(lines(product(1)))
    row = result.valid.collect()[0]
    assert row["product_id"] == 1
    assert row["mongo_id"] == "6740a1b2c3d4e5f601234561"
    assert row["price_cents"] == 19900
    assert row["tags"] == ["cpu"]
    assert json.loads(row["attributes_json"]) == {"cores": 6, "boost_ghz": 5.1}
    assert row["indexed_at"] is None


def test_products_keep_indexed_at_as_timestamp(lines):
    result = stage_products(lines(product(1, indexed_at={"$date": {"$numberLong": "1763028000000"}})))
    assert result.valid.collect()[0]["indexed_at"].isoformat() == "2025-11-13T10:00:00"


def test_bad_products_are_rejected(lines):
    unknown_status = product(1, status="deleted")
    negative_price = product(2, price_cents={"$numberInt": "-1"})
    no_category = product(3, category="")
    broken = "{pas du json"
    result = stage_products(lines(unknown_status, negative_price, no_category, broken, product(4)))

    assert [row["product_id"] for row in result.valid.collect()] == [4]
    assert reasons(result) == sorted([
        (unknown_status, ("statut_inconnu",)),
        (negative_price, ("prix_invalide",)),
        (no_category, ("categorie_vide",)),
        (broken, ("categorie_vide", "nom_vide", "prix_invalide", "product_id_invalide", "statut_inconnu")),
    ])


def test_stock_links_are_checked_against_staging(spark, lines):
    warehouses = spark.createDataFrame([(1, "Paris", 5000)], "id int, name string, capacity_units int")
    products = spark.createDataFrame([(10,), (11,)], "product_id int")
    ok = '{"product_id":10,"warehouse_id":1,"quantity":50}'
    unknown_warehouse = '{"product_id":10,"warehouse_id":9,"quantity":5}'
    unknown_product = '{"product_id":99,"warehouse_id":1,"quantity":5}'
    negative = '{"product_id":11,"warehouse_id":1,"quantity":-3}'
    result = stage_stock(lines(ok, unknown_warehouse, unknown_product, negative), warehouses, products)

    assert [row.asDict() for row in result.valid.collect()] == [
        {"product_id": 10, "warehouse_id": 1, "quantity": 50}
    ]
    assert reasons(result) == sorted([
        (unknown_warehouse, ("entrepot_inconnu",)),
        (unknown_product, ("produit_inconnu",)),
        (negative, ("quantite_invalide",)),
    ])


def test_duplicate_stock_lines_are_rejected(spark, lines):
    warehouses = spark.createDataFrame([(1, "Paris", 5000)], "id int, name string, capacity_units int")
    products = spark.createDataFrame([(10,)], "product_id int")
    line = '{"product_id":10,"warehouse_id":1,"quantity":50}'
    result = stage_stock(lines(line, line), warehouses, products)
    assert result.valid.count() == 0
    assert result.report["rules"]["doublon_cle"] == 2


# ---- clients : pseudonymisation de l'email dès staging ----

KEY = "cle-de-test"


def customer(customer_id, email, name="Jean Dupont", user_id=None):
    return json.dumps({"id": customer_id, "name": name, "email": email, "user_id": user_id})


def test_customers_email_replaced_by_a_code_and_name_dropped(lines):
    result = stage_customers(lines(customer(1, "jean@example.com", user_id=7), customer(2, "marie@example.com")), KEY)
    rows = sorted((row.asDict() for row in result.valid.collect()), key=lambda r: r["customer_id"])

    assert [r["customer_id"] for r in rows] == [1, 2]
    assert [r["has_account"] for r in rows] == [True, False]
    assert set(rows[0]) == {"customer_id", "email_code", "has_account"}  # ni email, ni nom, ni user_id
    assert len(rows[0]["email_code"]) == 64 and rows[0]["email_code"] != rows[1]["email_code"]
    assert "jean" not in json.dumps(rows)


def test_customers_same_email_same_code_but_another_key_gives_another_code(lines):
    code = lambda email, key: stage_customers(lines(customer(1, email)), key).valid.first()["email_code"]

    assert code(" Jean@Example.com ", KEY) == code("jean@example.com", KEY)  # majuscules et espaces ignorés
    assert code("jean@example.com", "autre-cle") != code("jean@example.com", KEY)


def test_customers_rejects_never_contain_email_or_name(lines):
    result = stage_customers(lines(
        customer(1, "pas-un-email", name="Jean Dupont"),
        customer(2, "marie@example.com", name="Marie Martin"),
        customer(3, "marie@example.com", name="Marie Bis"),
    ), KEY)

    assert result.report["rejected"] == 3
    assert result.report["rules"]["email_invalide"] == 1
    assert result.report["rules"]["doublon_email"] == 2
    dump = json.dumps([row["raw_record"] for row in result.rejects.collect()])
    for secret in ("pas-un-email", "marie@example.com", "Jean", "Marie"):
        assert secret not in dump
