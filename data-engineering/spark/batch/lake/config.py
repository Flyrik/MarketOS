"""Configuration lue dans les variables d'environnement, session Spark (Delta + S3A) et client S3."""
import os
from dataclasses import dataclass

import boto3
from botocore.config import Config


class LakeError(Exception):
    """Erreur attendue (manifeste absent, qualité insuffisante…) : message lisible, pas de trace Java."""


def _required(name):
    value = os.environ.get(name)
    if not value:
        raise LakeError(f"Variable d'environnement manquante : {name}")
    return value


@dataclass(frozen=True)
class Settings:
    endpoint: str
    bucket: str
    region: str
    access_key: str
    secret_key: str
    max_reject_rate: float
    pseudonym_key: str

    @classmethod
    def from_env(cls):
        return cls(
            endpoint=os.environ.get("OBJECT_STORAGE_ENDPOINT", "http://localhost:9100"),
            bucket=os.environ.get("OBJECT_STORAGE_BUCKET", "market-data"),
            region=os.environ.get("OBJECT_STORAGE_REGION", "us-east-1"),
            access_key=_required("OBJECT_STORAGE_ACCESS_KEY"),
            secret_key=_required("OBJECT_STORAGE_SECRET_KEY"),
            # au-delà de 10 % de lignes rejetées dans un jeu, on ne publie pas curated / consumption
            max_reject_rate=float(os.environ.get("QUALITY_MAX_REJECT_RATE", "0.10")),
            # clé secrète de la pseudonymisation (email → code) : sans elle, on ne copie pas les clients
            pseudonym_key=_required("LAKE_PSEUDONYM_KEY"),
        )

    def uri(self, key):
        return f"s3a://{self.bucket}/{key}"


def build_spark(settings, commit_metadata=None):
    # Import ici : les tests unitaires créent leur propre session, sans Delta ni S3
    from pyspark.sql import SparkSession

    builder = (
        SparkSession.builder.appName("market-lake-transform")
        .master(os.environ.get("SPARK_MASTER", "local[*]"))
        .config("spark.driver.memory", os.environ.get("SPARK_DRIVER_MEMORY", "1g"))
        .config("spark.sql.extensions", "io.delta.sql.DeltaSparkSessionExtension")
        .config("spark.sql.catalog.spark_catalog", "org.apache.spark.sql.delta.catalog.DeltaCatalog")
        .config("spark.hadoop.fs.s3a.impl", "org.apache.hadoop.fs.s3a.S3AFileSystem")
        .config("spark.hadoop.fs.s3a.endpoint", settings.endpoint)
        .config("spark.hadoop.fs.s3a.endpoint.region", settings.region)
        .config("spark.hadoop.fs.s3a.path.style.access", "true")
        .config("spark.hadoop.fs.s3a.connection.ssl.enabled", str(settings.endpoint.startswith("https")).lower())
        .config("spark.hadoop.fs.s3a.aws.credentials.provider",
                "org.apache.hadoop.fs.s3a.SimpleAWSCredentialsProvider")
        .config("spark.hadoop.fs.s3a.access.key", settings.access_key)
        .config("spark.hadoop.fs.s3a.secret.key", settings.secret_key)
        .config("spark.sql.session.timeZone", "UTC")
        .config("spark.sql.shuffle.partitions", "4")
        .config("spark.ui.enabled", "false")
        .config("spark.ui.showConsoleProgress", "false")
    )
    if commit_metadata:
        # Visible dans l'historique Delta (colonne userMetadata) : quel lancement raw a produit la version
        builder = builder.config("spark.databricks.delta.commitInfo.userMetadata", commit_metadata)
    spark = builder.getOrCreate()
    spark.sparkContext.setLogLevel("WARN")
    return spark


def s3_client(settings):
    return boto3.client(
        "s3",
        endpoint_url=settings.endpoint,
        region_name=settings.region,
        aws_access_key_id=settings.access_key,
        aws_secret_access_key=settings.secret_key,
        config=Config(s3={"addressing_style": "path"}, retries={"max_attempts": 3}),
    )
