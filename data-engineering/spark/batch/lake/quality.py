"""Contrôle qualité : chaque règle marque les lignes fautives, qui partent dans les rejets.

Une règle = un code (ex. "quantite_invalide") et une condition Spark vraie quand la ligne
est mauvaise. Une ligne peut enfreindre plusieurs règles : on les garde toutes.
Les rejets ne sont jamais supprimés : ils sont rangés dans staging/_rejects.
"""
from dataclasses import dataclass

from pyspark.sql import DataFrame, Window
from pyspark.sql import functions as F

RAW_COLUMN = "_raw"  # la ligne d'origine, gardée pour comprendre un rejet


@dataclass
class QualityResult:
    dataset: str
    valid: DataFrame
    rejects: DataFrame
    report: dict


def is_duplicate(*keys):
    """Vrai pour chaque ligne dont la clé apparaît plusieurs fois (on rejette toutes les copies)."""
    return F.count(F.lit(1)).over(Window.partitionBy(*keys)) > 1


def apply_rules(df, dataset, rules):
    """Sépare df en lignes valides et rejets. rules : {code: condition vraie si mauvaise}."""
    flags = [F.when(condition, F.lit(code)) for code, condition in rules.items()]
    checked = df.withColumn("_reasons", F.array_compact(F.array(*flags))).cache()

    valid = checked.filter(F.size("_reasons") == 0).drop("_reasons", RAW_COLUMN)
    rejects = checked.filter(F.size("_reasons") > 0).select(
        F.lit(dataset).alias("dataset"),
        F.col("_reasons").alias("reasons"),
        F.col(RAW_COLUMN).alias("raw_record"),
    )

    total = checked.count()
    rejected = rejects.count()
    counts = {
        row["reason"]: row["count"]
        for row in checked.select(F.explode("_reasons").alias("reason")).groupBy("reason").count().collect()
    }
    report = {
        "dataset": dataset,
        "total": total,
        "valid": total - rejected,
        "rejected": rejected,
        "rules": {code: counts.get(code, 0) for code in rules},
    }
    return QualityResult(dataset, valid, rejects, report)


def evaluate_gate(results, max_reject_rate):
    """Décide si on publie curated et consumption : aucun jeu vide, et pas trop de rejets."""
    failures = []
    for result in results:
        report = result.report
        if report["valid"] == 0:
            failures.append(f"{report['dataset']} : aucune ligne valide")
        elif report["total"] and report["rejected"] / report["total"] > max_reject_rate:
            rate = report["rejected"] / report["total"]
            failures.append(
                f"{report['dataset']} : {rate:.0%} de rejets (maximum {max_reject_rate:.0%})"
            )
    return {"passed": not failures, "max_reject_rate": max_reject_rate, "failures": failures}
