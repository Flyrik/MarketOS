"""Zone staging : les données de raw, typées, nettoyées et contrôlées.

Chaque fonction reçoit les lignes NDJSON brutes (spark.read.text → colonne "value")
et renvoie un QualityResult : les lignes valides et les rejets avec leur raison.
Les noms de colonnes restent ceux de la source (warehouses.id, stock.quantity…).
"""
import hashlib
import hmac

from pyspark.sql import functions as F
from pyspark.sql.types import ArrayType, StringType, StructField, StructType

from .ejson import relax_line
from .quality import RAW_COLUMN, apply_rules, is_duplicate

STATUSES = ["active", "inactive"]

relax_udf = F.udf(relax_line, StringType())


def _as_strings(*names):
    # Tout est lu en texte d'abord : une valeur du mauvais type devient un rejet, pas un null silencieux
    return StructType([StructField(name, StringType()) for name in names])


def _parse(lines, schema, json_column="value"):
    parsed = F.from_json(F.col(json_column), schema)
    return lines.select(F.col("value").alias(RAW_COLUMN), parsed.alias("_row")).select(RAW_COLUMN, "_row.*")


def strict_int(column):
    """Entier seulement si le texte est un entier ("12"), sinon null ("12.5", "abc", absent)."""
    return F.when(F.col(column).rlike(r"^-?[0-9]{1,10}$"), F.col(column).cast("int"))


def _blank(column):
    return F.col(column).isNull() | (F.col(column) == "")


def stage_warehouses(lines):
    rows = _parse(lines, _as_strings("id", "name", "capacity_units")).select(
        RAW_COLUMN,
        strict_int("id").alias("id"),
        F.trim("name").alias("name"),
        strict_int("capacity_units").alias("capacity_units"),
    )
    return apply_rules(rows, "warehouses", {
        "id_invalide": F.col("id").isNull() | (F.col("id") < 1),
        "nom_vide": _blank("name"),
        # capacité 0 : le taux de remplissage n'aurait pas de sens (division par zéro)
        "capacite_invalide": F.col("capacity_units").isNull() | (F.col("capacity_units") <= 0),
        "doublon_id": is_duplicate("id"),
    })


def stage_products(lines):
    schema = StructType([
        StructField("_id", StringType()),
        StructField("product_id", StringType()),
        StructField("name", StringType()),
        StructField("category", StringType()),
        StructField("price_cents", StringType()),
        StructField("status", StringType()),
        StructField("tags", ArrayType(StringType())),
        StructField("description", StringType()),
        StructField("indexed_at", StringType()),
    ])
    relaxed = lines.withColumn("_relaxed", relax_udf("value"))
    rows = relaxed.select(
        F.col("value").alias(RAW_COLUMN),
        F.from_json("_relaxed", schema).alias("_row"),
        # attributes varie selon la catégorie : on le garde en texte JSON
        F.get_json_object("_relaxed", "$.attributes").alias("attributes_json"),
    ).select(
        RAW_COLUMN,
        strict_int("_row.product_id").alias("product_id"),
        F.col("_row._id").alias("mongo_id"),
        F.trim("_row.name").alias("name"),
        F.trim("_row.category").alias("category"),
        strict_int("_row.price_cents").alias("price_cents"),
        F.col("_row.status").alias("status"),
        F.coalesce(F.col("_row.tags"), F.array().cast("array<string>")).alias("tags"),
        F.coalesce(F.col("_row.description"), F.lit("")).alias("description"),
        "attributes_json",
        F.col("_row.indexed_at").cast("timestamp").alias("indexed_at"),
    )
    return apply_rules(rows, "products", {
        "product_id_invalide": F.col("product_id").isNull() | (F.col("product_id") < 1),
        "nom_vide": _blank("name"),
        "categorie_vide": _blank("category"),
        "prix_invalide": F.col("price_cents").isNull() | (F.col("price_cents") < 0),
        "statut_inconnu": F.col("status").isNull() | ~F.col("status").isin(STATUSES),
        "doublon_product_id": is_duplicate("product_id"),
    })


def stage_stock(lines, warehouses, products):
    """warehouses et products : les lignes VALIDES de staging, pour vérifier les liens.

    Il n'y a pas de clé étrangère entre MongoDB et PostgreSQL : c'est ici que l'on vérifie
    que chaque product_id du stock existe bien dans le catalogue.
    """
    rows = _parse(lines, _as_strings("product_id", "warehouse_id", "quantity")).select(
        RAW_COLUMN,
        strict_int("product_id").alias("product_id"),
        strict_int("warehouse_id").alias("warehouse_id"),
        strict_int("quantity").alias("quantity"),
    )
    known_warehouses = warehouses.select(F.col("id").alias("warehouse_id")).distinct() \
        .withColumn("_warehouse_known", F.lit(True))
    known_products = products.select("product_id").distinct() \
        .withColumn("_product_known", F.lit(True))
    rows = rows.join(known_warehouses, "warehouse_id", "left").join(known_products, "product_id", "left")

    result = apply_rules(rows, "stock", {
        "product_id_invalide": F.col("product_id").isNull() | (F.col("product_id") < 1),
        "warehouse_id_invalide": F.col("warehouse_id").isNull() | (F.col("warehouse_id") < 1),
        "quantite_invalide": F.col("quantity").isNull() | (F.col("quantity") < 0),
        "doublon_cle": is_duplicate("product_id", "warehouse_id"),
        "entrepot_inconnu": F.col("warehouse_id").isNotNull() & F.col("_warehouse_known").isNull(),
        "produit_inconnu": F.col("product_id").isNotNull() & F.col("_product_known").isNull(),
    })
    result.valid = result.valid.select("product_id", "warehouse_id", "quantity")
    return result


def pseudonymize(key):
    """email → code (HMAC-SHA256 avec une clé secrète). Même email = même code, mais impossible à retrouver
    sans la clé : un simple hash se casserait en hachant une liste d'emails connus."""
    def code(email):
        return hmac.new(key.encode(), email.encode(), hashlib.sha256).hexdigest() if email else None
    return F.udf(code, StringType())


def stage_customers(lines, key):
    """Clients : l'email est remplacé par un code dès ici, le nom n'est pas gardé (protection des données).

    Même les rejets ne contiennent ni email ni nom : leur ligne d'origine est réécrite avec le code.
    """
    rows = _parse(lines, _as_strings("id", "name", "email", "user_id"))
    email = F.lower(F.trim("email"))  # " Jean@X.com" et "jean@x.com" : même client, même code
    rows = rows.select(
        F.col("id").alias("_id_text"),
        strict_int("id").alias("customer_id"),
        F.when(email.rlike(r"^[^@\s]+@[^@\s]+\.[^@\s]+$"), pseudonymize(key)(email)).alias("email_code"),
        F.col("user_id").isNotNull().alias("has_account"),
    )
    # la ligne d'origine (avec email et nom en clair) est remplacée par sa version pseudonymisée
    rows = rows.withColumn(RAW_COLUMN, F.to_json(F.struct(
        F.col("_id_text").alias("id"), "email_code", "has_account")))

    result = apply_rules(rows, "customers", {
        "id_invalide": F.col("customer_id").isNull() | (F.col("customer_id") < 1),
        "email_invalide": F.col("email_code").isNull(),
        "doublon_id": is_duplicate("customer_id"),
        "doublon_email": F.col("email_code").isNotNull() & is_duplicate("email_code"),
    })
    result.valid = result.valid.select("customer_id", "email_code", "has_account")
    return result
