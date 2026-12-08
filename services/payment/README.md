# Service Paiement (Payment)

Le service Paiement enregistre le paiement d'une commande. Il n'utilise que le
schéma PostgreSQL `payments`, avec le rôle `payments_svc`. `orderId` est une
référence vers le service Commandes, pas une clé étrangère : le paiement ne lit
jamais la base des commandes.

## Règles

| Cas | Réponse |
|---|---|
| Montant ≤ 200 € (20 000 centimes) | **201**, `status: "completed"` |
| Montant > 200 € | **201**, `status: "refused"`, `refusalReason: "AMOUNT_ABOVE_LIMIT"` |
| Même `Idempotency-Key` et même demande rejouées | **200**, le même paiement : rien n'est payé deux fois |
| Même `Idempotency-Key` avec une autre demande | **409** `IDEMPOTENCY_KEY_REUSED` |
| Commande déjà payée, nouvelle clé | **409** `ORDER_ALREADY_PAID` |

**Pourquoi un refus est un 201 et pas une erreur.** Orders doit faire la
différence entre deux situations :

- « paiement refusé » : il déclenche la Saga et rend le stock ;
- « service paiement en panne » (timeout, 5xx) : il réessaie, puis le circuit
  breaker s'ouvre.

Les refus restent aussi en base. Ils serviront à l'alerte « taux d'échec de
paiement ». Chaque décision est écrite en une ligne JSON dans les logs
(`event: "payment"`).

**Une commande payée une seule fois.** Un index unique partiel
(`order_id WHERE status = 'completed'`) l'impose dans PostgreSQL. Il tient même
si deux requêtes arrivent en même temps. Une commande refusée peut, elle, être
retentée avec une nouvelle clé.

## Accès

| Route | Rôle |
|---|---|
| `POST /v1/payments` (avec `Idempotency-Key`) | `service_account` uniquement |
| `GET /v1/payments/{id}` | `service_account` uniquement |
| `GET /healthz` | sans jeton (healthcheck Docker) |

Même `admin` reçoit 403 (note 8 de [docs/rbac.md](../../docs/rbac.md)) : un
paiement n'existe qu'à l'intérieur d'une commande. Le service n'a **pas de route
dans Kong**. Seul le service Commandes l'appelle, sur le réseau Docker
(`http://payment:4004`), avec un jeton court `service_account`.

Contrat : [openapi.yaml](./openapi.yaml).

Exemple, depuis un conteneur du réseau Docker :

```bash
curl -X POST http://payment:4004/v1/payments \
  -H "Authorization: Bearer $SERVICE_TOKEN" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: order-42-payment" \
  -d '{"orderId": 42, "amountCents": 11900}'
```

Pour la clé, orders peut utiliser `order-<id>-payment` : s'il ne reçoit pas la
réponse (timeout), il renvoie exactement la même requête et récupère le même
paiement.

## Démarrer

```bash
docker compose up --build -d payment
```

Le script [`database/postgres/07-payments.sql`](../../database/postgres/07-payments.sql)
ajoute à `payments.payments` la clé d'idempotence, l'empreinte de la demande, la
raison du refus, la liste des statuts autorisés et l'index « une seule fois ».

Les scripts d'initialisation ne s'exécutent que sur un volume vide. Sur une base
déjà créée, appliquez-le une fois :

```bash
docker compose exec -T postgres psql -U market -d market -v ON_ERROR_STOP=1 \
  -f /docker-entrypoint-initdb.d/07-payments.sql
```

## Organisation du code

Même découpage que les services inventory et orders :

```
src/
  server.js                         routes + contrôle du rôle avant chaque route
  controllers/payment-controller.js lit la requête, valide, répond (201 / 200)
  services/payment-service.js       règles : plafond 200 €, idempotence, une seule fois
  repositories/payment-repository.js requêtes SQL (schéma payments)
  dto/validation.js                 contrôle des entrées (montant entier en centimes, clé)
  security/require-role.js          vérification du JWT et du rôle (401 / 403)
  exceptions/http-error.js          erreur HTTP { error: { code, message } }
  config/db.js                      connexion PostgreSQL (rôle payments_svc)
```

## Tests

```bash
cd services/payment
npm install
npm test
```

Les 13 tests couvrent :

- le plafond (200 € pile accepté, 200,01 € refusé et enregistré) ;
- le rejeu de la même clé, la même clé réutilisée pour une autre demande, une
  commande déjà payée, et une commande refusée puis repayée ;
- la validation des entrées ;
- les 401 et 403 pour chaque rôle, y compris `admin` ;
- les logs.

Les mêmes cas, plus 10 envois simultanés de la même clé (un seul paiement
créé), ont aussi été vérifiés contre un vrai PostgreSQL.
