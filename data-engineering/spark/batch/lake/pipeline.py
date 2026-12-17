"""Le lancement complet : raw → staging (+ qualité) → curated → consumption → catalogue."""
import json
import re
from functools import reduce

from pyspark.sql import functions as F

from .catalog import CATALOG_KEY, build_catalog
from .config import LakeError, build_spark, s3_client
from .quality import evaluate_gate
from .staging import stage_customers, stage_products, stage_stock, stage_warehouses
from .tables import TABLES
from .transforms import FILL_RATE_ALERT_PCT, build_stock_enriched, build_warehouse_fill_rate

MANIFEST_PREFIX = "raw/_manifests/"
REQUIRED_DATASETS = ("warehouses", "stock", "catalog")


class QualityGateError(LakeError):
    """Trop de rejets : staging et les rejets sont écrits, mais curated et consumption ne changent pas."""


def load_manifest(s3, bucket, run_id=None):
    """Le manifeste d'un lancement raw-ingestion : le dernier, ou celui demandé."""
    if run_id:
        key = f"{MANIFEST_PREFIX}{run_id}.json"
    else:
        keys = []
        for page in s3.get_paginator("list_objects_v2").paginate(Bucket=bucket, Prefix=MANIFEST_PREFIX):
            keys += [item["Key"] for item in page.get("Contents", []) if item["Key"].endswith(".json")]
        if not keys:
            raise LakeError("Aucun manifeste dans raw/_manifests : lancez d'abord raw-ingestion")
        key = max(keys)  # les run_id sont des dates ISO : le plus grand est le plus récent
    try:
        return json.loads(s3.get_object(Bucket=bucket, Key=key)["Body"].read())
    except s3.exceptions.NoSuchKey:
        raise LakeError(f"Manifeste introuvable : {key}") from None


def put_json(s3, bucket, key, document):
    s3.put_object(
        Bucket=bucket,
        Key=key,
        Body=json.dumps(document, indent=2, ensure_ascii=False, default=str).encode("utf-8"),
        ContentType="application/json",
    )


def write_delta(df, uri, replace_where=None):
    writer = df.write.format("delta").mode("overwrite")
    if replace_where:
        writer = writer.option("replaceWhere", replace_where)
    else:
        writer = writer.option("overwriteSchema", "true")
    writer.save(uri)


def run(settings, raw_run_id=None):
    s3 = s3_client(settings)
    manifest = load_manifest(s3, settings.bucket, raw_run_id)
    run_id = manifest["runId"]
    if not re.fullmatch(r"[0-9A-Za-z]+", run_id):  # il finit dans un filtre SQL (replaceWhere)
        raise LakeError(f"run_id inattendu dans le manifeste : {run_id!r}")
    print(f"Lancement raw {run_id} (copie du {manifest['startedAt']})")

    paths = {export["dataset"]: settings.uri(export["key"]) for export in manifest["exports"]}
    missing = [name for name in REQUIRED_DATASETS if name not in paths]
    if missing:
        raise LakeError(f"Le manifeste {run_id} ne contient pas : {', '.join(missing)}")

    spark = build_spark(settings, commit_metadata=f"run_id={run_id}")
    uri = {name: settings.uri(table["path"]) for name, table in TABLES.items()}
    run_columns = [
        F.lit(run_id).alias("run_id"),
        F.lit(manifest["startedAt"]).cast("timestamp").alias("snapshot_at"),
    ]

    # ---- staging : typer, contrôler, mettre de côté les lignes refusées ----
    warehouses = stage_warehouses(spark.read.text(paths["warehouses"]))
    products = stage_products(spark.read.text(paths["catalog"]))
    stock = stage_stock(spark.read.text(paths["stock"]), warehouses.valid, products.valid)
    results = [warehouses, products, stock]
    # clients : seulement si ce lancement raw les contient (les anciens lancements n'en ont pas)
    customers = stage_customers(spark.read.text(paths["customers"]), settings.pseudonym_key) \
        if "customers" in paths else None
    if customers is not None:
        results.append(customers)

    gate = evaluate_gate(results, settings.max_reject_rate)
    quality = {"run_id": run_id, **gate, "datasets": [r.report for r in results]}
    for report in quality["datasets"]:
        print(f"Qualité {report['dataset']} : {report['valid']} valides, {report['rejected']} rejetées"
              + "".join(f", {code}={n}" for code, n in report["rules"].items() if n))

    rejects = reduce(lambda a, b: a.unionByName(b), [r.rejects for r in results])
    # replaceWhere : relancer le même run remplace ses rejets au lieu de les doubler
    write_delta(
        rejects.select("*", F.lit(run_id).alias("run_id"), F.current_timestamp().alias("rejected_at")),
        uri["staging.rejects"],
        replace_where=f"run_id = '{run_id}'",
    )
    put_json(s3, settings.bucket, f"_quality/run_id={run_id}.json", quality)

    if not gate["passed"]:
        raise QualityGateError("Contrôle qualité non passé : " + " ; ".join(gate["failures"]))

    write_delta(warehouses.valid.select("*", *run_columns), uri["staging.warehouses"])
    write_delta(products.valid.select("*", *run_columns), uri["staging.products"])
    write_delta(stock.valid.select("*", *run_columns), uri["staging.stock"])
    if customers is not None:
        write_delta(customers.valid.select("*", *run_columns), uri["staging.customers"])

    # ---- curated et consumption : relus depuis staging (chaque zone ne lit que la précédente) ----
    staged = {name: spark.read.format("delta").load(uri[f"staging.{name}"])
              for name in ("warehouses", "products", "stock")}
    enriched = build_stock_enriched(staged["stock"], staged["warehouses"], staged["products"])
    write_delta(enriched.select("*", *run_columns), uri["curated.stock_enriched"])

    curated = spark.read.format("delta").load(uri["curated.stock_enriched"])
    fill_rate = build_warehouse_fill_rate(staged["warehouses"], curated)
    write_delta(fill_rate.select("*", *run_columns), uri["consumption.warehouse_fill_rate"])

    rows = spark.read.format("delta").load(uri["consumption.warehouse_fill_rate"]).orderBy("warehouse_id").collect()
    print("Taux de remplissage des entrepôts :")
    for row in rows:
        print(f"  {row['warehouse_name']:<30} {row['stored_units']:>7} / {row['capacity_units']:<7}"
              f" {row['fill_rate_pct']:>5} %  {row['status']}")
    for row in rows:
        if row["alert"]:
            print(f"ALERTE : {row['warehouse_name']} est rempli à {row['fill_rate_pct']} %"
                  f" (seuil {FILL_RATE_ALERT_PCT:g} %)")

    catalog = build_catalog(spark, settings, manifest, quality)
    put_json(s3, settings.bucket, CATALOG_KEY, catalog)
    print(f"Catalogue de données : s3://{settings.bucket}/{CATALOG_KEY} ({len(catalog['tables'])} jeux)")
    return {"run_id": run_id, "quality": quality, "fill_rate": [row.asDict() for row in rows]}
