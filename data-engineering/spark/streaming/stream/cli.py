"""Point d'entrée : python -m stream.cli run | show TABLE | count."""
import argparse
import sys

from . import metrics
from .config import Settings, StreamError, build_spark, ensure_bucket
from .job import TABLES, log, start


def main(argv=None):
    parser = argparse.ArgumentParser(prog="stream", description="Spark Streaming du stock MarketChicken")
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("run", help="lance le job en continu")
    show = sub.add_parser("show", help="affiche les dernières lignes d'une table")
    show.add_argument("table", choices=sorted(TABLES))
    show.add_argument("--limit", type=int, default=20)
    sub.add_parser("count", help="nombre de lignes de chaque table")
    args = parser.parse_args(argv)

    try:
        settings = Settings.from_env()
        if args.command == "run":
            ensure_bucket(settings)
            # /metrics pour Prometheus (retard sur Kafka, débit, alertes) : voir stream/metrics.py
            metrics.start_server(settings.metrics_port)
        spark = build_spark(settings)
        if args.command == "run":
            start(spark, settings)
        elif args.command == "show":
            order = {"events": "lsn", "alerts": "event_time", "movements": "window_start",
                     "order_events": "lsn", "order_status": "day"}[args.table]
            df = spark.read.format("delta").load(settings.uri(TABLES[args.table]))
            if args.table in ("events", "order_events"):
                df = df.drop("raw_value")
            df.orderBy(df[order].desc()).show(args.limit, truncate=False)
        else:
            for name, key in sorted(TABLES.items()):
                try:
                    n = spark.read.format("delta").load(settings.uri(key)).count()
                except Exception:  # table pas encore écrite par le job
                    n = 0
                print(f"{name:<10} {n:>8}  {key}")
    except StreamError as err:
        log("error", message=str(err))
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
