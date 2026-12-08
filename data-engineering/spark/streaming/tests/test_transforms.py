from conftest import T0, debezium
from stream.events import parse_changes
from stream.transforms import deduplicate, movements_by_window, stock_alerts


def changes(kafka_df, messages):
    return parse_changes(kafka_df(messages))


def test_alert_levels_when_stock_drops_to_threshold(kafka_df):
    df = changes(kafka_df, [
        debezium("u", (1, 1, 30), (1, 1, 20), lsn=1),   # baisse mais au-dessus du seuil
        debezium("u", (1, 1, 20), (1, 1, 10), lsn=2),   # = seuil → critique
        debezium("u", (1, 1, 10), (1, 1, 0), lsn=3),    # rupture
        debezium("u", (2, 1, 4), (2, 1, 6), lsn=4),     # remonte sous le seuil : pas d'alerte
        debezium("r", None, (3, 1, 2), lsn=5),          # photo de départ : pas d'alerte
        debezium("d", (4, 1, 7), None, lsn=6),          # ligne supprimée → rupture
    ])
    alerts = {r.event_id: r for r in stock_alerts(df, 10).collect()}
    assert {k: a.level for k, a in alerts.items()} == {"2:1:1": "critique", "3:1:1": "rupture", "6:4:1": "rupture"}
    assert alerts["2:1:1"].threshold == 10


def test_duplicate_message_is_counted_once(kafka_df):
    same = debezium("u", (1, 1, 30), (1, 1, 5), lsn=42)
    df = deduplicate(changes(kafka_df, [same, same]))
    assert df.count() == 1
    assert stock_alerts(df, 10).count() == 1


def test_movements_by_30s_window(kafka_df):
    df = changes(kafka_df, [
        debezium("r", None, (1, 1, 100), lsn=1, ts_ms=T0),
        debezium("u", (1, 1, 100), (1, 1, 90), lsn=2, ts_ms=T0 + 1_000),
        debezium("u", (1, 1, 90), (1, 1, 85), lsn=3, ts_ms=T0 + 2_000),
        debezium("u", (1, 1, 85), (1, 1, 95), lsn=4, ts_ms=T0 + 3_000),
        debezium("u", (1, 1, 95), (1, 1, 94), lsn=5, ts_ms=T0 + 40_000),  # fenêtre suivante
        debezium("u", (2, 1, 10), (2, 1, 9), lsn=6, ts_ms=T0 + 1_000),
    ])
    rows = sorted(movements_by_window(df).collect(), key=lambda r: (r.product_id, r.window_start))
    summary = [(r.product_id, r.units_out, r.units_in, r.events, r.last_quantity) for r in rows]
    assert summary == [(1, 15, 10, 3, 95), (1, 1, 0, 1, 94), (2, 1, 0, 1, 9)]
    assert all((r.window_end - r.window_start).total_seconds() == 30 for r in rows)
