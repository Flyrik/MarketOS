# Matrice des droits (RBAC)

**L** = lire · **E** = écrire (créer / modifier) · **—** = interdit (403) · **Public** = sans jeton

| Action (API) | Kong (401) | admin | catalog_manager | analyst | logistics | service_account | customer |
|---|---|---|---|---|---|---|---|
| **AUTH** — `services/auth-service` | | | | | | | |
| `POST /v1/auth/register` | Public | — | — | — | — | — | Public ¹ |
| `POST /v1/auth/login` | Public | Public | Public | Public | Public | — ² | Public |
| `POST /v1/auth/refresh`, `/v1/auth/logout` (avec le refresh token) | Public | Public | Public | Public | Public | — ² | Public |
| `POST /v1/admin/users`, `/v1/admin/roles` *(à venir)* | Jeton | E | — | — | — | — | — |
| **CATALOGUE** — `services/catalog` (GraphQL) | | | | | | | |
| `query` : lire le catalogue | Public | L | L | L | L | L | L (même sans jeton) |
| `mutation` : créer / modifier / archiver un produit | Public ³ | E | E | — | — | — | — |
| **COMMANDES** — `services/order-service` | | | | | | | |
| `GET /v1/orders` | Jeton | L | — | L | L | L | L (les siennes) ⁴ |
| `GET /v1/orders/{id}` | Jeton | L | — | L | L | L | L (la sienne) ⁴ |
| `POST /v1/orders` | Jeton | E | — | — | — | E | E (pour lui-même) ⁴ |
| `PUT /v1/orders/{id}` (changer le statut) | Jeton | E | — | — | E | E | — |
| `POST /v1/customers/me` (créer sa fiche client) | Jeton | — | — | — | — | — | E (la sienne) |
| **STOCK** — `services/inventory` | | | | | | | |
| `GET /v1/warehouses` | Jeton | L | — | L | L | — | — |
| `POST /v1/warehouses` | Jeton | E | — | — | E | — | — |
| `GET /v1/stock` | Jeton | L | L | L | L | L | — |
| `PUT /v1/stock` | Jeton | E | — | — | E | E | — |
| `/v1/reservations…` (réserver, confirmer, rendre) | non exposé ⁵ | E | — | — | — | E | — |
| **À VENIR** | | | | | | | |
| Paiement (`services/payment`) | non exposé ⁵ | — | — | — | — | E | — |
| `GET /v1/dashboard/summary` (Vue d'ensemble) | Jeton | L | L | L | L | — | — |

## Notes

1. **register** crée toujours un compte avec le rôle `customer`, jamais un autre rôle choisi par l'appelant. Les comptes internes (admin, analyst…) sont créés par un admin.
2. **service_account** ne se connecte pas à l'écran : il utilise une clé d'API technique, avec un rôle limité aux appels dont son service a besoin.
3. **`/graphql` est public dans Kong** pour que les clients consultent le catalogue sans compte. Les mutations sont donc contrôlées **dans le service catalog** : sans jeton 401, mauvais rôle 403.
4. **customer** ne voit et ne crée que ses propres commandes : le service orders relie le `sub` du jeton au client (`orders.customers.user_id`) et filtre dessus.
5. **Appels entre services** (Commandes → Stock, Commandes → Paiement) : ils passent par le réseau Docker, pas par Kong. Le service appelé vérifie lui-même la clé du `service_account`.

## Où chaque contrôle est fait

| Contrôle | Où | Code HTTP |
|---|---|---|
| Jeton présent, signature valide, non expiré | Kong (plugin `jwt`) | 401 |
| Trop d'appels | Kong (plugin `rate-limiting`) | 429 |
| Le rôle a le droit sur cette action | Chaque service (`requireRole`) | 403 |
| La ressource appartient à l'appelant (customer) | Service orders | 404 (comme si elle n'existait pas) |

Principe du moindre droit : un rôle n'a que ce dont il a besoin. En cas de doute, on refuse. Chaque refus 401 ou 403 est écrit dans les logs (date, utilisateur, action).
