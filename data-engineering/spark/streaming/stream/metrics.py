"""Métriques Prometheus du job (lues par Prometheus sur http://stock-streaming:9108/metrics).

Spark ne range pas ses offsets Kafka dans un « consumer group » (ils sont dans le checkpoint) :
le lag classique de Kafka ne voit donc pas ce job. On publie nous-mêmes ce que Spark mesure
à chaque micro-batch : retard sur Kafka, débit, durée, et le nombre d'alertes levées.
"""
import time

from prometheus_client import Counter, Gauge, start_http_server

QUERY_ACTIVE = Gauge(
    "market_stream_query_active", "1 si la requête de streaming tourne, 0 si elle s'est arrêtée", ["query"])
INPUT_ROWS = Counter(
    "market_stream_input_rows", "Messages Kafka lus par la requête (total depuis le démarrage)", ["query"])
ROWS_PER_SECOND = Gauge(
    "market_stream_processed_rows_per_second", "Débit du dernier micro-batch (lignes par seconde)", ["query"])
BATCH_DURATION = Gauge(
    "market_stream_batch_duration_seconds", "Durée du dernier micro-batch", ["query"])
OFFSETS_BEHIND = Gauge(
    "market_stream_offsets_behind_latest",
    "Retard sur Kafka : messages déjà dans le topic mais pas encore traités (max sur les partitions)", ["query"])
LAST_PROGRESS = Gauge(
    "market_stream_last_progress_timestamp_seconds",
    "Heure (epoch) du dernier signe de vie de la requête : micro-batch ou attente sans message", ["query"])
ALERTS = Counter(
    "market_stream_alerts", "Alertes de stock levées par le job", ["level"])

_names = {}  # id de requête Spark → nom (l'événement « idle » ne donne que l'id)


def start_server(port):
    start_http_server(port)


def _number(value):
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def query_started(query_id, name):
    _names[str(query_id)] = name
    QUERY_ACTIVE.labels(name).set(1)
    LAST_PROGRESS.labels(name).set(time.time())


def query_terminated(query_id):
    name = _names.get(str(query_id))
    if name:
        QUERY_ACTIVE.labels(name).set(0)


def query_idle(query_id):
    """Pas de nouveau message : la requête est vivante, à jour, et ne traite rien."""
    name = _names.get(str(query_id))
    if name:
        ROWS_PER_SECOND.labels(name).set(0)
        OFFSETS_BEHIND.labels(name).set(0)
        LAST_PROGRESS.labels(name).set(time.time())


def record_progress(name, rows, rows_per_second, duration_ms, source_metrics):
    """Un micro-batch vient de finir (valeurs de StreamingQueryProgress)."""
    INPUT_ROWS.labels(name).inc(rows or 0)
    ROWS_PER_SECOND.labels(name).set(rows_per_second or 0)
    if duration_ms is not None:
        BATCH_DURATION.labels(name).set(duration_ms / 1000)
    # Spark donne ses métriques de source en texte ("12") ; absentes tant qu'aucun offset n'est connu
    behind = _number((source_metrics or {}).get("maxOffsetsBehindLatest"))
    if behind is not None:
        OFFSETS_BEHIND.labels(name).set(behind)
    LAST_PROGRESS.labels(name).set(time.time())


def record_alerts(levels):
    for level in levels:
        ALERTS.labels(level).inc()
