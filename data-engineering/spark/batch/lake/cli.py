"""Point d'entrée : python -m lake.cli <commande>

  run                      raw → staging → curated → consumption (dernier lancement raw)
  catalog                  affiche le catalogue de données
  history <table>          versions Delta d'une table (time-travel)
  show <table> [--version N | --timestamp T]   lire une table, éventuellement à une version passée
  restore <table> --version N                  revenir à une version passée (crée une nouvelle version)
"""
import argparse
import json
import sys

from .config import LakeError, Settings, build_spark, s3_client
from .tables import TABLES, resolve


def cmd_run(settings, args):
    from .pipeline import run

    run(settings, args.raw_run_id)


def cmd_catalog(settings, args):
    from .catalog import CATALOG_KEY

    s3 = s3_client(settings)
    try:
        catalog = json.loads(s3.get_object(Bucket=settings.bucket, Key=CATALOG_KEY)["Body"].read())
    except s3.exceptions.NoSuchKey:
        raise LakeError("Pas encore de catalogue : lancez d'abord la commande run") from None
    if args.json:
        print(json.dumps(catalog, indent=2, ensure_ascii=False))
        return
    print(f"Catalogue généré le {catalog['generated_at']} (lancement raw {catalog['run_id']})")
    print(f"Qualité : {'OK' if catalog['quality']['passed'] else 'NON PASSÉE'}")
    for table in catalog["tables"]:
        version = f"v{table['version']}" if "version" in table else ""
        print(f"\n{table['name']:<34} {table['zone']:<12} {table['format']:<7} {table['rows']:>6} lignes {version}")
        print(f"  {table['description']}")
        print(f"  source : {', '.join(table['source'])}")
        # .get : un catalogue généré avant l'ajout du responsable n'a pas ce champ
        print(f"  responsable : {table.get('owner', 'Non renseigné')} · mis à jour : {table['updated_at']}")
        for column in table.get("columns", []):
            print(f"    - {column['name']} ({column['type']}) : {column['description']}")


def _delta_table(settings, name):
    from delta.tables import DeltaTable

    spark = build_spark(settings)
    path = settings.uri(resolve(name)["path"])
    if not DeltaTable.isDeltaTable(spark, path):
        raise LakeError(f"{name} n'existe pas encore : lancez d'abord la commande run")
    return spark, path, DeltaTable.forPath(spark, path)


def cmd_history(settings, args):
    _, _, table = _delta_table(settings, args.table)
    table.history().select("version", "timestamp", "operation", "userMetadata") \
        .orderBy("version", ascending=False).show(args.limit, truncate=False)


def cmd_show(settings, args):
    spark, path, _ = _delta_table(settings, args.table)
    reader = spark.read.format("delta")
    if args.version is not None:
        reader = reader.option("versionAsOf", args.version)
    elif args.timestamp:
        reader = reader.option("timestampAsOf", args.timestamp)
    reader.load(path).show(args.limit, truncate=False)


def cmd_restore(settings, args):
    _, _, table = _delta_table(settings, args.table)
    table.restoreToVersion(args.version)
    print(f"{args.table} restaurée à la version {args.version} (enregistré comme une nouvelle version)")
    table.history(1).select("version", "timestamp", "operation").show(truncate=False)


def parser():
    root = argparse.ArgumentParser(prog="python -m lake.cli", description="Data Lake Market")
    commands = root.add_subparsers(dest="command", required=True)

    run = commands.add_parser("run", help="raw → staging → curated → consumption")
    run.add_argument("--raw-run-id", help="lancement raw à traiter (défaut : le dernier)")
    run.set_defaults(handler=cmd_run)

    catalog = commands.add_parser("catalog", help="afficher le catalogue de données")
    catalog.add_argument("--json", action="store_true", help="le catalogue complet en JSON")
    catalog.set_defaults(handler=cmd_catalog)

    tables = f"une de : {', '.join(TABLES)}"
    history = commands.add_parser("history", help="versions Delta d'une table")
    history.add_argument("table", help=tables)
    history.add_argument("--limit", type=int, default=20)
    history.set_defaults(handler=cmd_history)

    show = commands.add_parser("show", help="lire une table (time-travel avec --version)")
    show.add_argument("table", help=tables)
    when = show.add_mutually_exclusive_group()
    when.add_argument("--version", type=int)
    when.add_argument("--timestamp", help="ex. 2026-12-05T10:00:00Z")
    show.add_argument("--limit", type=int, default=50)
    show.set_defaults(handler=cmd_show)

    restore = commands.add_parser("restore", help="revenir à une version passée")
    restore.add_argument("table", help=tables)
    restore.add_argument("--version", type=int, required=True)
    restore.set_defaults(handler=cmd_restore)
    return root


def main(argv=None):
    args = parser().parse_args(argv)
    try:
        args.handler(Settings.from_env(), args)
    except LakeError as error:
        from .pipeline import QualityGateError

        print(f"ERREUR : {error}", file=sys.stderr)
        return 2 if isinstance(error, QualityGateError) else 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
