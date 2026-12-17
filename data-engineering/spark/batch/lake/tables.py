"""Les tables Delta du lake : où elles sont, d'où elles viennent, ce que veut dire chaque colonne.

Sert à écrire les tables, à générer le catalogue de données et aux commandes de time-travel.
"""

# Responsable de chaque jeu (exigence du catalogue : d'où il vient, qui en répond, quand il a changé)
DATA_TEAM = "Équipe Data (job lake-transform)"
STOCK_TEAM = "Équipe Stock (service inventory)"
CATALOG_TEAM = "Équipe Catalogue (service catalog)"
ORDERS_TEAM = "Équipe Commandes (service orders)"

RUN_COLUMNS = {
    "run_id": "Lancement de raw-ingestion dont viennent les données",
    "snapshot_at": "Moment de la copie dans raw (début du lancement raw-ingestion)",
}

TABLES = {
    "staging.warehouses": {
        "zone": "staging",
        "owner": DATA_TEAM,
        "path": "staging/inventory/warehouses",
        "description": "Entrepôts, typés et contrôlés",
        "source": ["raw.warehouses"],
        "columns": {
            "id": "Identifiant de l'entrepôt",
            "name": "Nom de l'entrepôt",
            "capacity_units": "Capacité maximale, en unités",
            **RUN_COLUMNS,
        },
    },
    "staging.products": {
        "zone": "staging",
        "owner": DATA_TEAM,
        "path": "staging/catalog/products",
        "description": "Produits du catalogue MongoDB, sans les types BSON",
        "source": ["raw.catalog"],
        "columns": {
            "product_id": "Identifiant produit partagé avec stock et commandes",
            "mongo_id": "_id du document MongoDB",
            "name": "Nom du produit",
            "category": "Catégorie",
            "price_cents": "Prix en centimes",
            "status": "active (en vente) ou inactive (archivé)",
            "tags": "Mots-clés",
            "description": "Description",
            "attributes_json": "Attributs propres à la catégorie, en JSON",
            "indexed_at": "Dernière mise à jour dans le catalogue",
            **RUN_COLUMNS,
        },
    },
    "staging.stock": {
        "zone": "staging",
        "owner": DATA_TEAM,
        "path": "staging/inventory/stock",
        "description": "Stock par produit et par entrepôt, liens vérifiés (entrepôt et produit existent)",
        "source": ["raw.stock", "staging.warehouses", "staging.products"],
        "columns": {
            "product_id": "Produit (vérifié dans staging.products)",
            "warehouse_id": "Entrepôt (vérifié dans staging.warehouses)",
            "quantity": "Unités disponibles",
            **RUN_COLUMNS,
        },
    },
    "staging.customers": {
        "zone": "staging",
        "owner": DATA_TEAM,
        "path": "staging/orders/customers",
        "description": "Clients pseudonymisés : l'email est remplacé par un code, le nom n'est pas gardé",
        "source": ["raw.customers"],
        "columns": {
            "customer_id": "Identifiant client (orders.customers.id)",
            "email_code": "Code de l'email (HMAC-SHA256, clé secrète LAKE_PSEUDONYM_KEY) : même email = même code",
            "has_account": "Vrai si le client a un compte de connexion",
            **RUN_COLUMNS,
        },
    },
    "staging.rejects": {
        "zone": "staging",
        "owner": DATA_TEAM,
        "path": "staging/_rejects",
        "description": "Lignes refusées par le contrôle qualité, avec la raison. Jamais supprimées",
        "source": ["raw.warehouses", "raw.catalog", "raw.stock", "raw.customers"],
        "columns": {
            "dataset": "Jeu d'origine (warehouses, products, stock, customers)",
            "reasons": "Règles qualité non respectées",
            "raw_record": "Ligne d'origine, telle que dans raw (clients : version pseudonymisée, sans email ni nom)",
            "run_id": RUN_COLUMNS["run_id"],
            "rejected_at": "Moment du contrôle",
        },
    },
    "curated.stock_enriched": {
        "zone": "curated",
        "owner": DATA_TEAM,
        "path": "curated/stock_enriched",
        "description": "Stock avec le nom et la catégorie du produit, le nom de l'entrepôt et la valeur",
        "source": ["staging.stock", "staging.warehouses", "staging.products"],
        "columns": {
            "product_id": "Produit",
            "product_name": "Nom du produit",
            "category": "Catégorie",
            "product_status": "active ou inactive",
            "warehouse_id": "Entrepôt",
            "warehouse_name": "Nom de l'entrepôt",
            "quantity": "Unités disponibles",
            "unit_price_cents": "Prix unitaire en centimes",
            "stock_value_cents": "quantity × unit_price_cents",
            **RUN_COLUMNS,
        },
    },
    "consumption.warehouse_fill_rate": {
        "zone": "consumption",
        "owner": DATA_TEAM,
        "path": "consumption/warehouse_fill_rate",
        "description": "Taux de remplissage de chaque entrepôt, pour l'onglet Logistique (alerte au-dessus de 90 %)",
        "source": ["curated.stock_enriched", "staging.warehouses"],
        "columns": {
            "warehouse_id": "Entrepôt",
            "warehouse_name": "Nom de l'entrepôt",
            "capacity_units": "Capacité maximale, en unités",
            "stored_units": "Unités en stock (somme de quantity)",
            "product_count": "Nombre de produits différents",
            "stock_value_cents": "Valeur du stock en centimes",
            "fill_rate_pct": "stored_units ÷ capacity_units × 100, arrondi à 0,1",
            "alert": "Vrai si le taux dépasse 90 %",
            "status": "« Saturation proche » si alerte, sinon « Nominal »",
            **RUN_COLUMNS,
        },
    },
}


def resolve(name):
    """'consumption.warehouse_fill_rate' → sa définition (erreur lisible si le nom est inconnu)."""
    from .config import LakeError

    if name not in TABLES:
        raise LakeError(f"Table inconnue : {name}. Tables : {', '.join(TABLES)}")
    return TABLES[name]
