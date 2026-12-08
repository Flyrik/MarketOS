import pytest
from pyspark.sql import SparkSession


@pytest.fixture(scope="session")
def spark():
    # Session locale simple : les transformations se testent sans Delta ni stockage objet
    session = (
        SparkSession.builder.master("local[1]")
        .appName("lake-tests")
        .config("spark.sql.shuffle.partitions", "1")
        .config("spark.sql.session.timeZone", "UTC")
        .config("spark.ui.enabled", "false")
        .getOrCreate()
    )
    session.sparkContext.setLogLevel("ERROR")
    yield session
    session.stop()


@pytest.fixture
def lines(spark):
    """lines('{"a":1}', ...) → DataFrame comme spark.read.text sur un fichier NDJSON de raw."""
    def make(*values):
        return spark.createDataFrame([(value,) for value in values], "value string")
    return make
