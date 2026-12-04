"""Transforme le JSON étendu canonique de MongoDB (écrit par raw-ingestion) en JSON simple.

raw-ingestion garde les types BSON : {"product_id": {"$numberInt": "7"}}.
Pour Spark, on veut {"product_id": 7}. La zone raw, elle, n'est jamais modifiée.
"""
import json
import math
from datetime import datetime, timezone

_NUMBERS = {
    "$numberInt": int,
    "$numberLong": int,
    "$numberDouble": float,
    "$numberDecimal": str,  # gardé en texte pour ne pas perdre de précision
}


def _date_to_iso(value):
    # {"$date": {"$numberLong": "1731500000000"}} ou {"$date": "2026-11-13T10:00:00Z"}
    if isinstance(value, dict) and "$numberLong" in value:
        millis = int(value["$numberLong"])
        moment = datetime.fromtimestamp(millis / 1000, tz=timezone.utc)
        return moment.isoformat(timespec="milliseconds").replace("+00:00", "Z")
    return value


def relax(value):
    """Enlève les enveloppes BSON ($numberInt, $oid, $date…) de façon récursive."""
    if isinstance(value, list):
        return [relax(item) for item in value]
    if not isinstance(value, dict):
        return value
    if len(value) == 1:
        (key, inner), = value.items()
        if key in _NUMBERS:
            try:
                number = _NUMBERS[key](inner)
            except ValueError:
                return None
            # "NaN", "Infinity" : pas de valeur exploitable (et interdit en JSON)
            return None if isinstance(number, float) and not math.isfinite(number) else number
        if key == "$oid":
            return inner
        if key == "$date":
            return _date_to_iso(inner)
    return {key: relax(inner) for key, inner in value.items()}


def relax_line(line):
    """Une ligne NDJSON en JSON étendu → la même ligne en JSON simple (None si illisible)."""
    try:
        return json.dumps(relax(json.loads(line)), ensure_ascii=False)
    except (TypeError, ValueError):
        return None
