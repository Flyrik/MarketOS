"""Configuration lue dans les variables d'environnement et session Spark (Kafka + Delta + S3A)."""
import os
from dataclasses import dataclass


class StreamError(Exception):
    """Erreur attendue (variable manquante, table pas encore créée…) : message lisible, sans trace Java."""


def _required(name):
    value = os.environ.get(name)
    if not value:
        raise StreamError(f"Variable d'environnement manquante : {name}")
    return value


@dataclass(frozen=True)
class Settings:
    bootstrap_servers: str
    topic: str
    orders_topic: str
    low_stock_threshold: int
    trigger_seconds: int
    checkpoint_dir: str
    metrics_port: int
    endpoint: str
    bucket: str
    region: str
    access_key: str
    secret_key: str

    @classmethod
    def from_env(cls):
        return cls(
            bootstrap_servers=os.environ.get("KAFKA_BOOTSTRAP_SERVERS", "localhost:9094"),
            topic=os.environ.get("STOCK_TOPIC", "market.inventory.stock"),
            orders_topic=os.environ.get("ORDERS_TOPIC", "market.orders.orders"),
            # en dessous ou égal à ce nombre d'unités, une baisse du stock déclenche une alerte
            low_stock_threshold=int(os.environ.get("LOW_STOCK_THRESHOLD", "19")),  # sous 20, comme la page Stock
            trigger_seconds=int(os.environ.get("TRIGGER_SECONDS", "2")),  # 2 s : alerte à l'écran en moins de 5 s (slide Logistique)
            checkpoint_dir=os.environ.get("CHECKPOINT_DIR", "/checkpoints"),
            metrics_port=int(os.environ.get("METRICS_PORT", "9108")),  # /metrics lu par Prometheus
            endpoint=os.environ.get("OBJECT_STORAGE_ENDPOINT", "http://localhost:9100"),
            bucket=os.environ.get("OBJECT_STORAGE_BUCKET", "market-data"),
            region=os.environ.get("OBJECT_STORAGE_REGION", "us-east-1"),
            access_key=_required("OBJECT_STORAGE_ACCESS_KEY"),
            secret_key=_required("OBJECT_STORAGE_SECRET_KEY"),
        )

    def uri(self, key):
        return f"s3a://{self.bucket}/{key}"


def build_spark(settings):
    from pyspark.sql import SparkSession

    spark = (
        SparkSession.builder.appName("market-stock-streaming")
        .master(os.environ.get("SPARK_MASTER", "local[2]"))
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
        .config("spark.sql.shuffle.partitions", "2")  # petit volume : peu de partitions = micro-batchs rapides
        .config("spark.ui.enabled", "false")
        .config("spark.ui.showConsoleProgress", "false")
        .getOrCreate()
    )
    spark.sparkContext.setLogLevel("WARN")
    return spark


def ensure_bucket(settings):
    """Crée le bucket s'il n'existe pas : le job peut démarrer avant l'ingestion raw qui le crée aussi."""
    import boto3
    from botocore.config import Config
    from botocore.exceptions import BotoCoreError, ClientError

    s3 = boto3.client(
        "s3",
        endpoint_url=settings.endpoint,
        region_name=settings.region,
        aws_access_key_id=settings.access_key,
        aws_secret_access_key=settings.secret_key,
        config=Config(s3={"addressing_style": "path"}, retries={"max_attempts": 5}),
    )
    try:
        s3.head_bucket(Bucket=settings.bucket)
    except ClientError as err:
        if err.response.get("Error", {}).get("Code") not in ("404", "NoSuchBucket", "NotFound"):
            raise StreamError(f"Accès refusé au bucket {settings.bucket} : {err}") from err
        s3.create_bucket(Bucket=settings.bucket)
    except BotoCoreError as err:
        raise StreamError(f"Stockage objet injoignable ({settings.endpoint}) : {err}") from err
