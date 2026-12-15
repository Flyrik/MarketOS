"""Livraisons : messages Debezium du topic market.orders.orders → statut des commandes, par jour."""
from datetime import date

from conftest import T0
from stream.events import parse_order_changes
from stream.transforms import deduplicate, order_status_by_day

DAY_MS = 86_400_000


def order(op, after, lsn=1000, ts_ms=T0, envelope=True):
    """Message comme le connecteur orders-status l'écrit (4 colonnes, pas de "before")."""
    row = None if after is None else {"id": after[0], "status": after[1], "total_cents": after[2],
                                      "created_at": "2026-12-15T00:56:35.149828Z"}
    before = {"id": 9, "status": None, "total_cents": None, "created_at": None} if op == "d" else None
    payload = {"before": before, "after": row, "op": op, "ts_ms": ts_ms + 5,
               "source": {"lsn": lsn, "ts_ms": ts_ms, "table": "orders"}}
    return {"schema": {"type": "struct"}, "payload": payload} if envelope else payload


def test_status_change_gives_one_line(kafka_df):
    rows = parse_order_changes(kafka_df([order("u", (10, "shipped", 19900), lsn=77)])).collect()
    assert len(rows) == 1
    r = rows[0]
    assert (r.event_id, r.op, r.order_id, r.status, r.total_cents) == ("77:10", "u", 10, "shipped", 19900)
    assert r.order_created_at.year == 2026
    assert int(r.event_time.timestamp() * 1000) == T0


def test_delete_keeps_order_id_without_status(kafka_df):
    r = parse_order_changes(kafka_df([order("d", None, lsn=5)])).collect()[0]
    assert (r.order_id, r.status) == (9, None)


def test_daily_counts_by_status(kafka_df):
    df = parse_order_changes(kafka_df([
        order("c", (1, "pending", 9900), lsn=1),
        order("u", (1, "paid", 9900), lsn=2),
        order("u", (1, "shipped", 9900), lsn=3),
        order("u", (2, "shipped", 5000), lsn=4),
        order("u", (2, "shipped", 5000), lsn=4),               # même message renvoyé : compté une fois
        order("u", (2, "delivered", 5000), lsn=5, ts_ms=T0 + DAY_MS),  # le lendemain
        order("d", None, lsn=6),                                # suppression : pas de statut
        order("u", (3, "paid", 1000), lsn=7, envelope=False),
    ]))
    days = {(r.day, r.status): (r.orders, r.total_cents) for r in order_status_by_day(deduplicate(df)).collect()}
    first = date.fromtimestamp(T0 / 1000)
    assert days[(first, "shipped")] == (2, 14900)
    assert days[(first, "paid")] == (2, 10900)
    assert days[(first, "pending")] == (1, 9900)
    assert (first, "delivered") not in days
    assert len([k for k in days if k[1] == "delivered"]) == 1
