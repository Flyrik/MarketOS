"""Les mêmes calculs, lancés comme une vraie requête de streaming (source fichiers au lieu de Kafka)."""
from conftest import KAFKA_ROW, T0, debezium
from stream.events import parse_changes
from stream.transforms import deduplicate, movements_by_window, stock_alerts


def run_stream(spark, tmp_path, kafka_df, batches, build, mode):
    """Écrit chaque lot de messages dans un fichier, lance la requête jusqu'au bout, rend les lignes produites."""
    source = tmp_path / "source"
    out = []
    for i, messages in enumerate(batches):
        kafka_df(messages).write.mode("append").parquet(str(source))
        stream = spark.readStream.schema(KAFKA_ROW).parquet(str(source))
        query = (build(parse_changes(stream)).writeStream.outputMode(mode)
                 .option("checkpointLocation", str(tmp_path / "checkpoint"))
                 .foreachBatch(lambda df, _: out.extend(df.collect()))
                 .trigger(availableNow=True).start())
        query.awaitTermination()
    return out


def test_duplicate_after_restart_gives_one_alert(spark, tmp_path, kafka_df):
    drop = debezium("u", (1, 1, 30), (1, 1, 5), lsn=42)
    # 2e lancement = redémarrage sur le même checkpoint, avec Debezium qui renvoie le même message
    alerts = run_stream(spark, tmp_path, kafka_df,
                        [[drop, drop], [drop, debezium("u", (1, 1, 5), (1, 1, 0), lsn=43, ts_ms=T0 + 1_000)]],
                        lambda c: stock_alerts(deduplicate(c), 10), "append")
    assert sorted((a.event_id, a.level) for a in alerts) == [("42:1:1", "critique"), ("43:1:1", "rupture")]


def test_window_totals_are_updated_across_batches(spark, tmp_path, kafka_df):
    first = debezium("u", (1, 1, 50), (1, 1, 45), lsn=1, ts_ms=T0)
    rows = run_stream(spark, tmp_path, kafka_df,
                      [[first], [first, debezium("u", (1, 1, 45), (1, 1, 40), lsn=2, ts_ms=T0 + 2_000)]],
                      lambda c: movements_by_window(deduplicate(c)), "update")
    # mode update : la même fenêtre est renvoyée avec son total à jour, sans recompter le doublon
    assert [(r.units_out, r.events, r.last_quantity) for r in rows] == [(5, 1, 45), (10, 2, 40)]
