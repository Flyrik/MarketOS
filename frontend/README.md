# MarketOS — Frontend

Console d'exploitation de MarketOS : catalogue, stock, réservations et état de
la plateforme. React 19 + Vite, en français, thème clair / sombre.

## Démarrer

```powershell
cd frontend
npm install
npm run dev
```

L'application tourne sur `http://localhost:5173`. En développement, Vite relaie
les appels vers les services (voir `vite.config.js`) :

| Préfixe front     | Service             | Cible                   |
|-------------------|---------------------|-------------------------|
| `/api/catalog`    | Catalogue (GraphQL) | `http://localhost:4000` |
| `/api/inventory`  | Stock (REST)        | `http://localhost:4001` |

Les services se lancent depuis la racine avec `docker compose up -d`. Si un
service est arrêté, l'interface reste utilisable et affiche un état « Service
indisponible » à la place des données concernées.

Pour viser d'autres adresses (gateway, recette), définissez
`VITE_CATALOG_API_URL` et `VITE_INVENTORY_API_URL`.

## Scripts

| Commande          | Rôle                                  |
|-------------------|---------------------------------------|
| `npm run dev`     | Serveur de développement avec HMR     |
| `npm run build`   | Build de production dans `dist/`      |
| `npm run lint`    | ESLint (règles React Hooks comprises) |
| `npm run preview` | Sert le build de production           |

## Écrans

| Route           | Contenu                                                                                      |
|-----------------|----------------------------------------------------------------------------------------------|
| `/`             | Vue d'ensemble : indicateurs, valeur du stock par catégorie, occupation, alertes, services   |
| `/catalogue`    | Tableau filtrable et triable, fiche produit, création, modification, archivage               |
| `/stock`        | Occupation des entrepôts, lignes de stock, ajustement des quantités, création d'entrepôt     |
| `/reservations` | Création multi-lignes atomique (`Idempotency-Key`), confirmation, libération                 |
| `/services`     | Contrôles `/healthz` toutes les 15 s, feuille de route des briques non livrées               |

Les filtres et la fiche ouverte sont dans l'URL (`/catalogue?statut=all&produit=3`) :
une vue se partage par simple lien. `Ctrl+K` (`⌘K` sur Mac) ouvre la palette de
commandes : pages, produits, actions, thème.

## Architecture

```
src/
├── app/            Fournisseurs (thème, cache de données, notifications), routes, navigation
├── components/
│   ├── layout/     Coque de l'application : barre latérale, barre du haut, palette de commandes
│   └── ui/         Design system : Button, Badge, Card, Form, Dialog, Table, Feedback, Display, Toast
├── features/       Un dossier par écran métier (page + dialogues + styles)
├── lib/
│   ├── api/        Clients HTTP par service ; erreurs normalisées en ApiError
│   ├── queries.js  Hooks TanStack Query et clés de cache centralisées
│   └── …           Formatage fr-FR, seuils de stock, tri, état d'URL
└── styles/         Jetons de design (tokens.css) et styles de base
```

Principes :

- **Les données serveur passent par TanStack Query** (cache, invalidation après
  mutation, états de chargement et d'erreur). Aucun `fetch` dans les composants.
- **Un service = un client** dans `lib/api/`. Le croisement stock × catalogue
  se fait côté front (`useInventoryOverview`) : on ne lit jamais la base d'un
  autre service, conformément à `aide/architecture.md`.
- **Le design passe par les jetons** de `styles/tokens.css`. Les composants
  n'écrivent aucune couleur en dur ; le thème sombre redéfinit les mêmes jetons.
- **CSS Modules** : chaque composant a sa feuille, sans collision de noms.
- **Accessibilité** : modales sur l'élément natif `<dialog>` (focus piégé,
  Échap), libellés reliés aux champs, tri annoncé (`aria-sort`), état jamais
  porté par la seule couleur, respect de `prefers-reduced-motion`.

## Limites connues

- Pas encore d'authentification : les contrôles JWT/RBAC viendront avec la
  Gateway (Phase 2).
- Le service Stock n'a pas de route de liste des réservations : l'écran
  Réservations suit les identifiants créés ou retrouvés depuis ce navigateur
  (`localStorage`) et relit chacun depuis l'API.
- Les modules Commandes et Paiements apparaissent dans la navigation comme
  « Phase 2 » tant que leurs services n'existent pas.
