"""Métriques Prometheus du job : ce que Grafana affiche (retard sur Kafka, débit, alertes)."""
from prometheus_client import REGISTRY

from stream import metrics


def value(name, **labels):
    return REGISTRY.get_sample_value(name, labels)


def test_progress_gives_lag_throughput_and_duration():
    metrics.query_started("id-1", "q-progress")
    metrics.record_progress("q-progress", 12, 40.5, 1500, {"maxOffsetsBehindLatest": "7"})
    metrics.record_progress("q-progress", 3, 10.0, 200, {"maxOffsetsBehindLatest": "0"})

    assert value("market_stream_query_active", query="q-progress") == 1
    assert value("market_stream_input_rows_total", query="q-progress") == 15
    assert value("market_stream_processed_rows_per_second", query="q-progress") == 10.0
    assert value("market_stream_batch_duration_seconds", query="q-progress") == 0.2
    assert value("market_stream_offsets_behind_latest", query="q-progress") == 0


def test_missing_source_metric_keeps_last_lag():
    metrics.record_progress("q-lag", 5, 1.0, 100, {"maxOffsetsBehindLatest": "30"})
    metrics.record_progress("q-lag", 0, 0.0, 50, {})  # Spark n'a pas encore d'offset à comparer
    assert value("market_stream_offsets_behind_latest", query="q-lag") == 30


def test_idle_means_up_to_date_and_terminated_means_stopped():
    metrics.query_started("id-2", "q-idle")
    metrics.record_progress("q-idle", 4, 8.0, 100, {"maxOffsetsBehindLatest": "9"})
    metrics.query_idle("id-2")
    assert value("market_stream_offsets_behind_latest", query="q-idle") == 0
    assert value("market_stream_processed_rows_per_second", query="q-idle") == 0
    metrics.query_terminated("id-2")
    assert value("market_stream_query_active", query="q-idle") == 0


def test_alerts_are_counted_by_level():
    before = value("market_stream_alerts_total", level="rupture") or 0
    metrics.record_alerts(["rupture", "critique", "rupture"])
    assert value("market_stream_alerts_total", level="rupture") == before + 2
    assert value("market_stream_alerts_total", level="critique") >= 1
