"""Catalogue : chaque jeu a un responsable (exigence du cahier des charges)."""
from types import SimpleNamespace

from lake.catalog import UNKNOWN_OWNER, describe_raw
from lake.tables import TABLES


def test_chaque_table_delta_a_un_responsable():
    for name, definition in TABLES.items():
        assert definition.get("owner"), f"{name} n'a pas de responsable"


def test_raw_responsable_du_service_source_et_jeu_inconnu_marque():
    settings = SimpleNamespace(uri=lambda key: f"s3a://market-data/{key}")
    manifest = {
        "completedAt": "2026-12-17T10:00:00Z",
        "exports": [
            {"dataset": "stock", "source": "postgres", "key": "raw/stock.ndjson", "recordCount": 10},
            {"dataset": "catalog", "source": "mongodb", "key": "raw/catalog.ndjson", "recordCount": 10},
            {"dataset": "customers", "source": "postgres", "key": "raw/customers.ndjson", "recordCount": 6},
            {"dataset": "nouveau", "source": "postgres", "key": "raw/nouveau.ndjson", "recordCount": 1},
        ],
    }

    owners = {entry["name"]: entry["owner"] for entry in describe_raw(settings, manifest)}

    assert owners["raw.stock"] == "Équipe Stock (service inventory)"
    assert owners["raw.catalog"] == "Équipe Catalogue (service catalog)"
    assert owners["raw.customers"] == "Équipe Commandes (service orders)"
    assert owners["raw.nouveau"] == UNKNOWN_OWNER
