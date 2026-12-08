# MarketOS — Frontend

Console d'exploitation de MarketOS : catalogue, stock, réservations et état de
la plateforme. React 19 + Vite, en français, thème clair / sombre.

## Démarrer

```powershell
cd frontend
npm install
npm run dev
```

L'application tourne sur `http://localhost:5173`. Toutes les API passent par
la gateway **Kong** : en développement, Vite relaie `/api` vers
`http://localhost:8000` (voir `vite.config.js`). Ailleurs, définissez
`VITE_API_URL`.

Lancez d'abord la stack depuis la racine avec `docker compose up -d`. Si un
service est arrêté, l'interface reste utilisable et affiche « Service
indisponible » à la place des données concernées.

### Connexion

L'écran `/connexion` utilise le service Auth (`/v1/auth`), y compris la double
authentification. En développement, les comptes de test sont créés par
`database/postgres/04-users.sh` (admin, catalogue, analyste, logistique,
client `@marketchicken.com`) avec le mot de passe `TEST_USERS_PASSWORD` du
fichier `.env`.

- Le JWT d'accès (15 min) reste en mémoire et se renouvelle automatiquement :
  un 401 déclenche un renouvellement puis une seule nouvelle tentative.
- Le refresh token (7 j, à usage unique) est gardé dans `localStorage` pour
  survivre au rechargement. La déconnexion le révoque et vide le cache.

### Droits par rôle

Les menus, boutons et requêtes s'adaptent au rôle du jeton, d'après
`docs/rbac.md` (`src/lib/auth/permissions.js`). C'est un confort d'affichage :
la vraie vérification reste faite par Kong (401) et par chaque service (403).
Un rôle n'envoie jamais une requête qu'il sait refusée, pour ne pas remplir les
journaux de sécurité des services.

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
| `/commandes`    | Liste, filtres, création (fiche client d'abord pour un client), changement de statut         |
| `/services`     | Santé des services sondée via Kong toutes les 30 s, liens Grafana / Prometheus / Kafka Connect |
| `/connexion`    | Connexion et double authentification                                                         |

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

- Les réservations de stock (`/v1/reservations`) et les `/healthz` ne sont
  volontairement pas exposés par Kong (`docs/rbac.md`, note 5) : le front ne
  les appelle pas. La santé d'un service est déduite d'un appel léger à travers
  la gateway.
- Les commandes ne portent qu'un montant et un statut : le service Commandes
  n'a pas encore de lignes de produits ni de saga vers le Stock et le Paiement.
- Le refresh token est dans `localStorage` faute de cookie `HttpOnly` côté
  service Auth.
