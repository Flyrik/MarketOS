"""Catalogue de données : la liste des jeux du lake, leur zone, leurs colonnes, leur origine.

Regénéré à chaque lancement dans s3://market-data/_catalog/data_catalog.json
(lecture : python -m lake.cli catalog).
"""
from datetime import datetime, timezone

from .tables import TABLES

CATALOG_KEY = "_catalog/data_catalog.json"

RAW_SOURCES = {
    "warehouses": "PostgreSQL market.inventory.warehouses",
    "stock": "PostgreSQL market.inventory.stock",
    "reservations": "PostgreSQL market.inventory.reservations",
    "reservation_items": "PostgreSQL market.inventory.reservation_items",
    "catalog": "MongoDB market_catalog.catalog",
}


def describe_raw(settings, manifest):
    return [
        {
            "name": f"raw.{export['dataset']}",
            "zone": "raw",
            "format": "ndjson",
            "path": settings.uri(export["key"]),
            "description": "Copie complète de la source, telle quelle, une par lancement",
            "source": [RAW_SOURCES.get(export["dataset"], export["source"])],
            "rows": export["recordCount"],
            "updated_at": manifest["completedAt"],
        }
        for export in manifest["exports"]
    ]


def describe_delta(spark, settings, name, definition):
    from delta.tables import DeltaTable

    path = settings.uri(definition["path"])
    if not DeltaTable.isDeltaTable(spark, path):
        return None
    table = DeltaTable.forPath(spark, path)
    last = table.history(1).collect()[0]
    df = table.toDF()
    return {
        "name": name,
        "zone": definition["zone"],
        "format": "delta",
        "path": path,
        "description": definition["description"],
        "source": definition["source"],
        "rows": df.count(),
        "version": last["version"],
        "updated_at": last["timestamp"].replace(tzinfo=timezone.utc).isoformat(),
        "columns": [
            {
                "name": field.name,
                "type": field.dataType.simpleString(),
                "description": definition["columns"].get(field.name, ""),
            }
            for field in df.schema.fields
        ],
    }


def build_catalog(spark, settings, manifest, quality):
    delta_tables = [describe_delta(spark, settings, name, d) for name, d in TABLES.items()]
    return {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "bucket": settings.bucket,
        "run_id": manifest["runId"],
        "zones": {
            "raw": "Copie brute des bases, jamais modifiée (NDJSON)",
            "staging": "Données typées et contrôlées ; lignes refusées dans staging.rejects (Delta)",
            "curated": "Données jointes et enrichies, prêtes pour l'analyse (Delta)",
            "consumption": "Indicateurs prêts à afficher dans le tableau de bord (Delta)",
        },
        "quality": quality,
        "tables": describe_raw(settings, manifest) + [t for t in delta_tables if t],
    }
