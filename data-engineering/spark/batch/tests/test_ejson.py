import json

from lake.ejson import relax, relax_line


def test_numbers_lose_their_bson_wrapper():
    assert relax({"$numberInt": "7"}) == 7
    assert relax({"$numberLong": "9000000000"}) == 9000000000
    assert relax({"$numberDouble": "5.1"}) == 5.1
    assert relax({"$numberDecimal": "19.90"}) == "19.90"


def test_unusable_doubles_become_null():
    assert relax({"$numberDouble": "NaN"}) is None


def test_object_id_and_dates_become_text():
    assert relax({"$oid": "6740a1b2c3d4e5f601234567"}) == "6740a1b2c3d4e5f601234567"
    assert relax({"$date": {"$numberLong": "1763028000000"}}) == "2025-11-13T10:00:00.000Z"
    assert relax({"$date": "2026-11-13T10:00:00Z"}) == "2026-11-13T10:00:00Z"


def test_nested_documents_and_arrays_are_relaxed():
    document = {
        "product_id": {"$numberInt": "1"},
        "tags": ["cpu", "amd"],
        "attributes": {"cores": {"$numberInt": "6"}, "sizes": [{"$numberInt": "40"}]},
    }
    assert relax(document) == {
        "product_id": 1,
        "tags": ["cpu", "amd"],
        "attributes": {"cores": 6, "sizes": [40]},
    }


def test_relax_line_keeps_accents_and_rejects_broken_json():
    assert json.loads(relax_line('{"name": "Entrepôt", "n": {"$numberInt": "2"}}')) == {"name": "Entrepôt", "n": 2}
    assert relax_line("{pas du json") is None
