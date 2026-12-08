import json
from datetime import datetime, timezone

import pytest
from pyspark.sql import SparkSession
from pyspark.sql.types import BinaryType, IntegerType, LongType, StringType, StructField, StructType, TimestampType

KAFKA_ROW = StructType([
    StructField("value", BinaryType()),
    StructField("topic", StringType()),
    StructField("partition", IntegerType()),
    StructField("offset", LongType()),
    StructField("timestamp", TimestampType()),
])

T0 = 1_767_000_000_000  # ms, heure de base des changements de test


@pytest.fixture(scope="session")
def spark():
    session = (SparkSession.builder.master("local[1]").appName("tests")
               .config("spark.sql.session.timeZone", "UTC")
               .config("spark.sql.shuffle.partitions", "1")
               .config("spark.ui.enabled", "false")
               .getOrCreate())
    session.sparkContext.setLogLevel("ERROR")
    yield session
    session.stop()


def debezium(op, before=None, after=None, lsn=1000, ts_ms=T0, envelope=True):
    """Message comme Debezium l'écrit dans Kafka (row = (product_id, warehouse_id, quantity))."""
    def row(r):
        return None if r is None else {"product_id": r[0], "warehouse_id": r[1], "quantity": r[2]}
    payload = {"before": row(before), "after": row(after), "op": op, "ts_ms": ts_ms + 5,
               "source": {"lsn": lsn, "ts_ms": ts_ms, "table": "stock"}}
    return {"schema": {"type": "struct"}, "payload": payload} if envelope else payload


@pytest.fixture
def kafka_df(spark):
    def make(messages):
        rows = [(None if m is None else json.dumps(m).encode(), "market.inventory.stock", 0, i,
                 datetime.fromtimestamp(T0 / 1000, timezone.utc)) for i, m in enumerate(messages)]
        return spark.createDataFrame(rows, KAFKA_ROW)
    return make
