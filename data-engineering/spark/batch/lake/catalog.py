"""Catalogue de données : la liste des jeux du lake, leur zone, leurs colonnes, leur origine.

Regénéré à chaque lancement dans s3://market-data/_catalog/data_catalog.json
(lecture : python -m lake.cli catalog).
"""
from datetime import datetime, timezone

from .tables import CATALOG_TEAM, ORDERS_TEAM, STOCK_TEAM, TABLES

CATALOG_KEY = "_catalog/data_catalog.json"
UNKNOWN_OWNER = "Non attribué"

# raw : source → (base d'origine, responsable). Une copie brute appartient à l'équipe du service source.
RAW_SOURCES = {
    "warehouses": ("PostgreSQL market.inventory.warehouses", STOCK_TEAM),
    "stock": ("PostgreSQL market.inventory.stock", STOCK_TEAM),
    "reservations": ("PostgreSQL market.inventory.reservations", STOCK_TEAM),
    "reservation_items": ("PostgreSQL market.inventory.reservation_items", STOCK_TEAM),
    "catalog": ("MongoDB market_catalog.catalog", CATALOG_TEAM),
    # email en clair : seule la zone raw le contient, staging.customers n'a que son code
    "customers": ("PostgreSQL market.orders.customers", ORDERS_TEAM),
}


def describe_raw(settings, manifest):
    entries = []
    for export in manifest["exports"]:
        # un jeu inconnu (ajouté dans raw-ingestion sans être déclaré ici) reste visible, marqué « Non attribué »
        source, owner = RAW_SOURCES.get(export["dataset"], (export["source"], UNKNOWN_OWNER))
        entries.append({
            "name": f"raw.{export['dataset']}",
            "zone": "raw",
            "format": "ndjson",
            "path": settings.uri(export["key"]),
            "description": "Copie complète de la source, telle quelle, une par lancement",
            "source": [source],
            "owner": owner,
            "rows": export["recordCount"],
            "updated_at": manifest["completedAt"],
        })
    return entries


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
        "owner": definition["owner"],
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
