# Data Lake : raw → staging → curated → consumption

Job Spark (PySpark 3.5 et Delta Lake 3.3). Il lit la zone **raw** écrite par
[`data/raw-ingestion`](../../../data/raw-ingestion), puis construit les trois autres
zones dans le même bucket RustFS `market-data`. Il calcule le taux de
remplissage de chaque entrepôt pour l'onglet **Logistique** et lève une alerte
au-dessus de 90 %.

## Les 4 zones

| Zone | Emplacement dans `market-data` | Format | Contenu |
|---|---|---|---|
| raw | `raw/...` | NDJSON | Copie brute des bases, une par lancement de raw-ingestion, jamais modifiée |
| staging | `staging/inventory/warehouses`, `staging/inventory/stock`, `staging/catalog/products` | Delta | Données typées et contrôlées |
| staging | `staging/orders/customers` | Delta | Clients pseudonymisés : email remplacé par un code, sans le nom |
| staging | `staging/_rejects` | Delta | Lignes refusées, avec la raison et la ligne d'origine, jamais supprimées |
| curated | `curated/stock_enriched` | Delta | Stock avec le nom et la catégorie du produit, le nom de l'entrepôt et la valeur |
| consumption | `consumption/warehouse_fill_rate` | Delta | Taux de remplissage par entrepôt, alerte, statut « Nominal » ou « Saturation proche » |

Chaque zone est calculée **uniquement à partir de la précédente**. curated
relit les tables Delta de staging, et consumption relit celles de curated.

À côté des zones :

- `_quality/run_id=<id>.json` : le rapport qualité de chaque lancement ;
- `_catalog/data_catalog.json` : le catalogue de données. Il décrit chaque jeu
  (zone, format, origine, responsable, date de mise à jour, nombre de lignes,
  version Delta, colonnes avec leur
  description).

## Lancer

Il faut d'abord une copie dans raw :

```bash
docker compose --profile data run --rm raw-ingestion
docker compose --profile data run --rm lake-transform
```

Le job traite le dernier lancement raw. Pour en traiter un autre :
`run --raw-run-id 20261204T223312127Z`.

Exemple de sortie :

```
Qualité warehouses : 2 valides, 0 rejetées
Qualité products : 10 valides, 0 rejetées
Qualité stock : 10 valides, 1 rejetées, produit_inconnu=1
Taux de remplissage des entrepôts :
  Entrepôt Paris                    4635 / 5000     92.7 %  Saturation proche
  Entrepôt Lyon                      265 / 3000      8.8 %  Nominal
ALERTE : Entrepôt Paris est rempli à 92.7 % (seuil 90 %)
```

## Contrôle qualité

| Jeu | Règles (code du rejet) |
|---|---|
| warehouses | `id_invalide`, `nom_vide`, `capacite_invalide` (absente ou ≤ 0), `doublon_id` |
| products | `product_id_invalide`, `nom_vide`, `categorie_vide`, `prix_invalide` (< 0), `statut_inconnu` (ni active ni inactive), `doublon_product_id` |
| stock | `product_id_invalide`, `warehouse_id_invalide`, `quantite_invalide` (< 0), `doublon_cle`, `entrepot_inconnu`, `produit_inconnu` |
| customers | `id_invalide`, `email_invalide`, `doublon_id`, `doublon_email` |

`produit_inconnu` vérifie que le `product_id` du stock (PostgreSQL) existe dans
le catalogue (MongoDB). Il n'y a pas de clé étrangère entre les deux bases :
c'est ici que le lien est contrôlé.

Une valeur du mauvais type (`"12.5"` pour un entier, par exemple) est rejetée,
elle n'est pas transformée en null en silence.

**Seuil bloquant.** Le job s'arrête avec le code de sortie 2 sans toucher à
curated ni à consumption dans deux cas :

- un jeu n'a aucune ligne valide ;
- plus de 10 % des lignes d'un jeu sont rejetées (variable
  `QUALITY_MAX_REJECT_RATE`).

Les rejets et le rapport qualité sont tout de même écrits. L'écran continue
d'afficher les derniers chiffres fiables.

## Time-travel (Delta Lake)

Chaque écriture crée une nouvelle version de la table. La colonne
`userMetadata` indique le lancement raw dont elle vient.

```bash
# les versions d'une table
docker compose --profile data run --rm lake-transform history consumption.warehouse_fill_rate

# relire une version passée (ou --timestamp 2026-12-05T10:00:00Z)
docker compose --profile data run --rm lake-transform show consumption.warehouse_fill_rate --version 0

# revenir à une version passée : enregistré comme une nouvelle version, rien n'est effacé
docker compose --profile data run --rm lake-transform restore consumption.warehouse_fill_rate --version 0
```

Tables disponibles : `staging.warehouses`, `staging.products`, `staging.stock`,
`staging.rejects`, `curated.stock_enriched`, `consumption.warehouse_fill_rate`.

## Catalogue de données

```bash
docker compose --profile data run --rm lake-transform catalog          # lisible
docker compose --profile data run --rm lake-transform catalog --json   # complet
```

Les descriptions des tables et des colonnes sont dans
[`lake/tables.py`](lake/tables.py). Il faut les compléter quand on ajoute une
colonne.

## Démo pour le jury

1. Lancer `raw-ingestion` puis `lake-transform` : les entrepôts sont « Nominal ».
2. Remplir un entrepôt avec l'API inventory (`PUT /v1/stock`, rôle `logistics`),
   par exemple 4500 unités dans Paris.
3. Relancer `raw-ingestion` puis `lake-transform` : l'alerte apparaît pour Paris.
4. `history` montre les deux versions. `show --version 0` montre l'état
   d'avant : c'est le time-travel.
5. `catalog` montre les 4 zones et l'origine de chaque table.

## Organisation du code

```
lake/
  cli.py         commandes run, catalog, history, show, restore
  pipeline.py    enchaîne les zones, applique le seuil qualité, écrit les tables
  staging.py     lecture de raw, typage et règles qualité par jeu
  quality.py     moteur des règles, rejets, seuil bloquant
  transforms.py  curated (stock enrichi) et consumption (taux de remplissage)
  ejson.py       JSON étendu MongoDB → JSON simple
  tables.py      emplacement et description de chaque table (catalogue)
  config.py      variables d'environnement, session Spark (Delta + S3A), client S3
tests/           tests unitaires (Spark local, sans Delta ni RustFS)
```

## Tests

```bash
docker compose --profile data run --rm --build --entrypoint python lake-transform -m pytest
```

Les tests vérifient : la conversion du JSON étendu, chaque règle qualité, les
liens entre stock, entrepôts et produits, le calcul du taux de remplissage
(90 % pile ne déclenche pas d'alerte, 92 % oui, entrepôt vide à 0 %), et le
seuil bloquant.

## Données personnelles

Le Data Lake copie les clients (`orders.customers`) pour pouvoir les compter
sans savoir qui ils sont :

- **raw** garde l'email en clair : c'est une copie fidèle de la base, lue
  seulement par le job (clés S3 du `.env`).
- **dès staging**, l'email est remplacé par un code HMAC-SHA256 calculé avec
  une clé secrète (`LAKE_PSEUDONYM_KEY`, dans `.env`). Même email = même code,
  mais on ne peut pas retrouver l'email sans la clé (un simple hash se
  casserait en hachant une liste d'emails connus). Le nom n'est pas gardé.
- les **rejets** des clients ne contiennent pas l'email ni le nom : leur ligne
  d'origine est réécrite avec le code avant le contrôle.
- la copie se fait avec le compte `lake_ingest_svc` (lecture seule, créé par
  `database/postgres/11-lake-ingestion.sh`), pas avec le compte d'un service.

Changer la clé change tous les codes : les codes de deux lancements faits avec
des clés différentes ne se comparent plus.

## Limites connues

- Le taux de remplissage compte le stock **disponible**
  (`inventory.stock.quantity`). Les unités réservées par une commande non
  encore expédiée en sont déjà retirées.
- Les réservations sont copiées dans raw mais ne sont pas encore transformées.
- Le job traite une copie complète à chaque lancement (batch). L'arrivée du
  stock et des livraisons par Kafka (volet 4) alimentera la même zone raw.
