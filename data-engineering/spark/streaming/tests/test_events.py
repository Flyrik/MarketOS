from conftest import T0, debezium
from stream.events import parse_changes


def parse(kafka_df, messages):
    return {r.event_id: r for r in parse_changes(kafka_df(messages)).collect()}


def test_update_gives_units_out_and_event_id(kafka_df):
    rows = parse(kafka_df, [debezium("u", (1, 2, 30), (1, 2, 25), lsn=500)])
    r = rows["500:1:2"]
    assert (r.op, r.product_id, r.warehouse_id) == ("u", 1, 2)
    assert (r.quantity_before, r.quantity_after, r.quantity_change) == (30, 25, -5)
    assert (r.units_out, r.units_in) == (5, 0)
    assert int(r.event_time.timestamp() * 1000) == T0


def test_restock_counts_as_units_in(kafka_df):
    r = parse(kafka_df, [debezium("u", (1, 2, 3), (1, 2, 50))])["1000:1:2"]
    assert (r.units_out, r.units_in) == (0, 47)


def test_snapshot_is_not_a_movement(kafka_df):
    r = parse(kafka_df, [debezium("r", None, (1, 2, 40))])["1000:1:2"]
    assert (r.quantity_after, r.quantity_change, r.units_out, r.units_in) == (40, 0, 0, 0)


def test_insert_and_delete(kafka_df):
    rows = parse(kafka_df, [debezium("c", None, (3, 1, 12), lsn=1),
                            debezium("d", (3, 1, 12), None, lsn=2)])
    assert (rows["1:3:1"].units_in, rows["1:3:1"].quantity_after) == (12, 12)
    d = rows["2:3:1"]
    assert (d.product_id, d.quantity_after, d.units_out) == (3, 0, 12)


def test_message_without_envelope_is_read_too(kafka_df):
    r = parse(kafka_df, [debezium("u", (1, 2, 9), (1, 2, 8), envelope=False)])["1000:1:2"]
    assert r.units_out == 1


def test_tombstone_and_garbage_are_ignored(kafka_df):
    rows = parse(kafka_df, [None, {"hello": "world"}, debezium("u", (1, 2, 9), (1, 2, 8))])
    assert list(rows) == ["1000:1:2"]
