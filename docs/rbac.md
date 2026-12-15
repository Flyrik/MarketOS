# Matrice des droits (RBAC)

**L** = lire · **E** = écrire (créer / modifier) · **—** = interdit (403) · **Public** = sans jeton

| Action (API) | Kong (401) | admin | catalog_manager | analyst | logistics | service_account | customer |
|---|---|---|---|---|---|---|---|
| **AUTH** — `services/auth-service` | | | | | | | |
| `POST /v1/auth/register` | Public | — | — | — | — | — | Public ¹ |
| `POST /v1/auth/login` | Public | Public | Public | Public | Public | — ² | Public |
| `POST /v1/auth/refresh`, `/v1/auth/logout` (avec le refresh token) | Public | Public | Public | Public | Public | — ² | Public |
| `POST /v1/auth/2fa/setup`, `/v1/auth/2fa/enable` : activer la 2FA ⁹ | Public ¹⁰ | E (la sienne) | E (la sienne) | E (la sienne) | E (la sienne) | — | E (la sienne) |
| `POST /v1/auth/2fa/verify` : code 2FA au login (avec le `mfaToken`) | Public | Public | Public | Public | Public | — ² | Public |
| `POST /v1/admin/users`, `/v1/admin/roles` *(à venir)* | Jeton | E | — | — | — | — | — |
| **CATALOGUE** — `services/catalog` (GraphQL, `POST /graphql`) | | | | | | | |
| `query products`, `query product` : lire le catalogue | Public | L | L | L | L | L | L (même sans jeton) |
| `mutation createProduct` | Public ³ | E | E | — | — | — | — |
| `mutation updateProduct` | Public ³ | E | E | — | — | — | — |
| `mutation archiveProduct`, `mutation deleteProduct` ⁶ | Public ³ | E | E | — | — | — | — |
| **COMMANDES** — `services/order-service` | | | | | | | |
| `GET /v1/dashboard/summary` (Vue d'ensemble : chiffres du jour) | Jeton | L | L | L | L | — | — |
| `GET /v1/recommendations?productId=` (souvent achetés ensemble, bonus) | Jeton | L | L | L | L | — | L |
| `GET /v1/forecast/stockouts` (prévision des ruptures, bonus) | Jeton | L | L | L | L | — | — |
| `GET /v1/orders` | Jeton | L | — | L | L | L | L (les siennes) ⁴ |
| `GET /v1/orders/{id}` | Jeton | L | — | L | L | L | L (la sienne) ⁴ |
| `POST /v1/orders` | Jeton | E | — | — | — | E | E (pour lui-même) ⁴ |
| `PUT /v1/orders/{id}` (changer le statut) | Jeton | E | — | — | E | E | — |
| `POST /v1/customers/me` (créer sa fiche client) | Jeton | — | — | — | — | — | E (la sienne) |
| **STOCK** — `services/inventory` (REST) | | | | | | | |
| `GET /v1/warehouses` | Jeton | L | — | L | L | — | — |
| `POST /v1/warehouses` | Jeton | E | — | — | E | — | — |
| `GET /v1/stock` ⁷ | Jeton | L | L | L | L | L | — |
| `GET /v1/stock/alerts` (alertes de stock bas en direct, écrites par Spark Streaming) | Jeton | L | L | L | L | — | — |
| `PUT /v1/stock` | Jeton | E | — | — | E | E | — |
| `POST /v1/reservations` (réserver, avec `Idempotency-Key`) | non exposé ⁵ | E | — | — | — | E | — |
| `GET /v1/reservations/{id}` | non exposé ⁵ | L | — | — | — | L | — |
| `POST /v1/reservations/{id}/confirm` (paiement réussi) | non exposé ⁵ | E | — | — | — | E | — |
| `POST /v1/reservations/{id}/release` (Saga : rendre le stock) | non exposé ⁵ | E | — | — | — | E | — |
| **PAIEMENT** — `services/payment` (REST) | | | | | | | |
| `POST /v1/payments` (avec `Idempotency-Key`, refusé au-dessus de 200 €) | non exposé ⁵ | — ⁸ | — | — | — | E | — |
| `GET /v1/payments/{id}` | non exposé ⁵ | — | — | — | — | L | — |

## Notes

1. **register** crée toujours un compte avec le rôle `customer`, jamais un autre rôle choisi par l'appelant. Les comptes internes (admin, analyst…) sont créés par un admin.
2. **service_account** est le compte d'un programme, pas d'une personne. Le service orders a son compte technique `svc-orders@marketchicken.com` (créé par `04-users.sh`), avec **son propre mot de passe** `SVC_ORDERS_PASSWORD` dans `.env` : c'est sa clé d'API, séparée des comptes de test. orders se connecte seul (`POST /v1/auth/login` sur le réseau Docker, `clients/auth-client.js`), garde le jeton et le renouvelle 1 min avant ses 15 min. Le rôle est limité aux appels de la Saga : réserver ou rendre du stock, payer.
3. **`/graphql` est public dans Kong** pour que les clients consultent le catalogue sans compte. Les mutations sont donc contrôlées **dans le service catalog** : sans jeton 401, mauvais rôle 403.
4. **customer** ne voit et ne crée que ses propres commandes : le service orders relie le `sub` du jeton au client (`orders.customers.user_id`) et filtre dessus.
5. **Appels entre services** (Commandes → Stock, Commandes → Paiement) : ils passent par le réseau Docker, pas par Kong. Le service appelé vérifie lui-même la clé du `service_account`.
6. **deleteProduct** archive le produit (statut `inactive`) au lieu de l'effacer : un produit déjà commandé doit rester lisible depuis les commandes passées.
7. **Lire le stock** : `catalog_manager` en a besoin pour afficher le stock dans l'onglet Catalogue, `service_account` pour le consommateur Kafka qui détecte les ruptures. Le client du site n'y a pas accès.
8. **Enregistrer un paiement** est réservé à `service_account` (slide 11), même pour `admin` : un paiement n'existe qu'à l'intérieur d'une commande, donc seul le service orders l'enregistre.
9. **Double authentification (bonus)** : tout utilisateur humain peut l'activer, **uniquement sur son propre compte** (l'id vient du `sub` du JWT, jamais du body). Une fois active, le login renvoie un `mfaToken` (5 min, sans rôle, `iss` différent : refusé par Kong) au lieu des jetons ; les vrais jetons ne sont donnés qu'après un code valide sur `/2fa/verify`. `service_account` est exclu : un programme n'a pas de téléphone.
10. **`/v1/auth` est public dans Kong** (il faut pouvoir se connecter sans jeton). Pour `/2fa/setup` et `/2fa/enable`, c'est donc **auth-service** qui vérifie le JWT (`requireRole`) : sans jeton 401, `mfaToken` ou `service_account` 403.

## Où chaque contrôle est fait

| Contrôle | Où | Code HTTP |
|---|---|---|
| Jeton présent, signature valide, non expiré | Kong (plugin `jwt`) | 401 |
| Trop d'appels | Kong (plugin `rate-limiting`) | 429 |
| Le rôle a le droit sur cette action | Chaque service (`requireRole`) | 403 |
| La ressource appartient à l'appelant (customer) | Service orders | 404 (comme si elle n'existait pas) |

Principe du moindre droit : un rôle n'a que ce dont il a besoin. En cas de doute, on refuse. Chaque refus 401 ou 403 est écrit dans les logs (date, utilisateur, action).
