# ADR-004 — Data Lake : RustFS, 4 zones, Delta Lake et Spark

**Statut** : Proposée

## Contexte

L'onglet Logistique doit afficher le taux de remplissage de chaque entrepôt
(stock ÷ capacité) et alerter au-dessus de 90 %. Les données passent par un
Data Lake en 4 zones : raw, staging, curated, consumption. Le jury veut voir
les zones, un catalogue de données, un contrôle qualité et un retour à une
version précédente (time-travel).

Contraintes :

- Tout doit tourner en local avec `docker compose`.
- Le stock vient de PostgreSQL et les produits de MongoDB. Il n'y a pas de clé
  étrangère entre les deux.
- On ne doit pas modifier les bases des services pour alimenter le lake.

## Options

| Question | Options étudiées | Choix |
|---|---|---|
| Stockage objet | MinIO, RustFS, disque local | **RustFS** : compatible S3, image légère. Les outils S3 (Spark s3a, AWS SDK) fonctionnent sans modification |
| Format des tables | Parquet seul, **Delta Lake**, Apache Iceberg | **Delta Lake** |
| Moteur de transformation | pandas, **Spark** | **Spark**, comme demandé, et c'est le même moteur que pour le streaming (volet 4) |
| Format de raw | Parquet, NDJSON | **NDJSON** : copie fidèle, lisible, garde les types BSON (JSON étendu) |

**Delta Lake ou Iceberg.** Les deux offrent les transactions ACID et le
time-travel. On choisit Delta pour trois raisons :

- Delta s'installe avec un seul paquet (`delta-spark`) et fonctionne sans
  serveur de catalogue. Iceberg demande un catalogue (REST, Hive ou JDBC), soit
  un service de plus à faire tourner.
- `versionAsOf` et `restoreToVersion` donnent le time-travel en une ligne.
- L'historique enregistre le lancement raw qui a produit chaque version
  (`userMetadata`).

Parquet seul n'a ni transactions ni historique des versions.

## Décision

- **raw** : copie complète des tables `inventory.*`, de `orders.customers` et
  de la collection `catalog`, en NDJSON, avec le compte `lake_ingest_svc`
  (lecture seule sur ces tables uniquement). Elle est écrite par `data/raw-ingestion` et n'est
  jamais modifiée. Un manifeste est écrit en dernier, à la fin de chaque
  lancement.
- **staging** : tables Delta, avec les données typées et contrôlées. Les lignes
  refusées vont dans `staging/_rejects`, avec la raison et la ligne d'origine.
  C'est ici que l'on vérifie que chaque `product_id` du stock existe dans le
  catalogue.
- **Données personnelles** : dès staging, l'email client est remplacé par un
  code HMAC-SHA256 avec une clé secrète (`LAKE_PSEUDONYM_KEY`) et le nom est
  retiré. Les rejets des clients n'ont ni email ni nom. Seule la zone raw
  contient l'email en clair.
- **curated** : stock enrichi (produit, entrepôt, valeur).
- **consumption** : taux de remplissage par entrepôt, alerte au-dessus de
  90 %.
- **Seuil qualité bloquant** : si un jeu est vide, ou si plus de 10 % de ses
  lignes sont rejetées, curated et consumption ne sont pas mis à jour.
- **Catalogue de données** : un fichier JSON régénéré à chaque lancement
  (`_catalog/data_catalog.json`). Il décrit chaque jeu : zone, origine, responsable,
  colonnes, nombre de lignes et version Delta.
- Le job Spark s'exécute en mode local dans un conteneur, lancé à la demande
  (`docker compose --profile data run --rm lake-transform`).

## Conséquences

- Le lake ne lit jamais directement les bases des services. Seul
  `raw-ingestion` les lit, en lecture seule. Les zones suivantes ne lisent que
  le lake.
- Pseudonymiser plutôt qu'effacer : les analystes peuvent compter les clients
  et relier leurs données d'un lancement à l'autre sans les identifier. Si la
  clé fuit, on peut retrouver un email en le testant : elle se garde comme un
  mot de passe, et la changer change tous les codes.
- Le time-travel et la restauration sont disponibles sur toutes les tables
  Delta. Une restauration crée une nouvelle version, sans rien effacer.
- Le catalogue est un simple fichier, pas un outil dédié (Hive Metastore, Unity
  Catalog, DataHub). C'est suffisant pour la taille du projet. On pourra le
  remplacer plus tard.
- Mode batch pour l'instant. Les données de stock et de livraison arriveront
  par Kafka (volet 4) dans la même zone raw, sans changer les zones suivantes.
- Spark en mode local, sans cluster, suffit au volume du projet. Le passage à
  un cluster ne change que `SPARK_MASTER`.
