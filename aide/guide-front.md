# Tester MarketOS depuis le front (à la souris)

> Fichier local, non commité. Même démos que [guide-commandes.md](guide-commandes.md), mais en cliquant.
> Les seules actions hors du navigateur sont les **pannes volontaires** : on les fait avec les
> boutons **Stop / Start de Docker Desktop** (onglet *Containers*), sans terminal.

---

## 0. Avant de commencer

| Quoi | Où |
|---|---|
| Le front | http://localhost:5173 (pas `127.0.0.1`) |
| Grafana | http://localhost:3000 (compte `admin`, mot de passe `GRAFANA_ADMIN_PASSWORD` du `.env`) |
| Jaeger | http://localhost:16686 |
| Console RustFS (Data Lake) | http://localhost:9101 (identifiant `OBJECT_STORAGE_ACCESS_KEY`, mot de passe `OBJECT_STORAGE_SECRET_KEY`) |

Les liens Grafana / Jaeger / Prometheus sont aussi dans le front : **État des services → Supervision**.

**Comptes de test** (même mot de passe pour tous : `TEST_USERS_PASSWORD` du `.env`) :

| Email | Rôle | Ce qu'il voit |
|---|---|---|
| `admin@marketchicken.com` | admin | tout |
| `logistique@marketchicken.com` | logistics | stock, commandes, logistique (peut modifier stock et statuts) |
| `analyste@marketchicken.com` | analyst | les mêmes écrans, **en lecture seule** |
| `catalogue@marketchicken.com` | catalog_manager | catalogue (peut le modifier), stock en lecture |
| `client@marketchicken.com` | customer | catalogue + **ses** commandes |

**Produits utiles pour les démos** (prix de départ) :

| Produit | Prix | Pour |
|---|---|---|
| SSD 990 Pro (#6) | 119 € | commande **acceptée** (≤ 200 €) |
| Ryzen 5 7600 (#1) | 199 € | commande acceptée |
| RTX 4060 (#3) | 299 € | paiement **refusé** (> 200 €) |
| RX 7800 XT (#4) | 529 € | paiement refusé |

Ouvrir **deux fenêtres** côte à côte aide beaucoup : une normale (admin) et une **navigation privée**
(un autre compte). Chaque fenêtre garde sa propre session.

---

## 1. Les rôles (RBAC) — le menu change selon le compte

1. **Sans être connecté** : seul l'onglet **Catalogue** est visible, comme un visiteur du site.
   → *Montre* : le catalogue est public.
2. Connexion **admin** : tous les onglets apparaissent (Vue d'ensemble, Catalogue, Stock, Commandes,
   Logistique, État des services).
3. Navigation privée, connexion **analyste** : mêmes onglets, mais **pas** de bouton *Nouvelle
   commande*, *Ajuster*, *Nouveau produit*.
   → *Montre* : un analyste lit tout, n'écrit rien.
4. Connexion **client** : seulement Catalogue et Commandes, et dans Commandes **uniquement les siennes**.
5. Connexion **catalogue** : bouton *Nouveau produit* visible, mais pas d'onglet Commandes.

⚠️ À dire au jury : le front **masque** les boutons pour le confort, mais la **vraie** sécurité est côté
serveur (Kong → 401, chaque service → 403). Pour prouver les 401/403, il faut un appel direct à l'API
(voir `guide-commandes.md` 4.1) : un bouton caché ne prouve rien.

---

## 2. Onglet Catalogue — MongoDB + GraphQL

Connecté en **admin** ou **catalogue** :

1. **Rechercher** « RTX » dans la barre de recherche → recherche texte (index texte Mongo sur nom + description).
2. **Filtrer par catégorie** puis par **statut** (actif / archivé).
3. **Cliquer sur un produit** → la fiche s'ouvre : prix, étiquettes, **attributs spécifiques**
   (différents selon la catégorie) et **stock par entrepôt** (appel au service Stock).
   → *Montre* : un document Mongo souple + le lien avec Postgres par `product_id`.
4. **Nouveau produit** : nom, catégorie, prix, étiquettes, **Ajouter un attribut** (ex. `vram` = `8 Go`).
   Valider → il apparaît avec un nouveau numéro (#11…).
   → *Montre* : mutation GraphQL `createProduct`, `product_id` donné par le compteur `sequences`,
   validation de schéma Mongo (essaie un prix vide : refusé).
   ⚠️ Le formulaire **ne contient pas de stock** : c'est voulu (catalogue = Mongo / service Catalogue,
   stock = Postgres / service Stock, deux services séparés). Le stock ne se *voit* qu'en **cliquant
   sur le produit** (rubrique « Disponibilité par entrepôt », en lecture seule). Un produit qui vient
   d'être créé affiche « Aucune ligne de stock pour ce produit ».
   Pour lui en donner : connecté en **admin** ou **logistique**, onglet **Stock → Ajouter une ligne**
   (produit, entrepôt, quantité), puis rouvrir la fiche dans Catalogue.
   Le rôle **catalogue** peut lire le stock mais pas le modifier (pas de bouton *Ajouter une ligne*).
5. **Modifier** le produit (crayon) → change le prix.
6. **Archiver** le produit → il passe en *Archivé* (filtre statut).
   → *Montre* : suppression **logique** (un produit déjà commandé reste lisible).

---

## 3. Onglet Commandes — la Saga

### 3.1 Commande acceptée

Connecté en **client** (le plus naturel) :
1. **Commandes → Nouvelle commande**.
2. Choisir **SSD 990 Pro**, quantité 1. Sous le produit, la rubrique **« Souvent acheté avec »**
   propose d'autres produits (bonus recommandations) : bouton *Ajouter*.
3. Valider → la commande apparaît avec le statut **Payée**.
   → *Montre* : prix demandé au catalogue → stock réservé → paiement → réservation confirmée.
4. Aller dans **Stock** (en admin) : la quantité du SSD a baissé de 1.

> En **admin**, la fenêtre demande un numéro de **fiche client** (ex. `1`) : l'admin commande pour
> le compte d'un client. Le client, lui, commande toujours pour lui-même.

> **Pas de choix d'entrepôt ni de stock dans le formulaire : c'est voulu.** On choisit seulement
> produits + quantités. Le service Commandes demande ensuite au service Stock
> (`GET /v1/stock?productId=…`) et prend **l'entrepôt qui a le plus de stock disponible** pour
> chaque ligne (`findWarehouse` dans `services/order-service/src/clients/inventory-client.js`).
> Si aucun entrepôt n'en a assez → 409 « Stock insuffisant », rien n'est créé.
> Pour voir d'où ça part : onglet **Stock**, regarder quel entrepôt a baissé.
> Limite assumée : une ligne vient d'**un seul** entrepôt (pas de découpage entre deux entrepôts).

### 3.2 Paiement refusé → compensation

1. **Nouvelle commande** avec **RTX 4060** (299 €).
2. Résultat : statut **Paiement refusé** (`payment_failed`).
3. Dans **Stock** : la quantité de la RTX 4060 est **revenue** à sa valeur d'avant.
   → *Montre* : la Saga a réservé le stock, le paiement a refusé (> 200 €), le stock a été **rendu**.

### 3.3 Commande impossible

**Nouvelle commande** avec une quantité énorme (ex. 99999) → message d'erreur, **aucune commande créée**.
→ *Montre* : pas assez de stock dans aucun entrepôt → 409, rien n'est écrit.

### 3.4 Changer le statut

Connecté en **logistique** ou **admin** : **Commandes → Actions** sur une commande payée →
**Nouveau statut** : *En préparation*, puis *Expédiée*, puis *Livrée*.
→ *Montre* : `PUT /v1/orders/{id}`. Chaque changement part aussi dans Kafka (connecteur
`orders-status`) et finit dans le Data Lake (`order_status_daily`).

### 3.5 Un nouveau client

Page de connexion → **Créer un compte** → email + mot de passe → connecté en **client**.
À la première commande, la fenêtre demande d'abord **Votre fiche client** (nom, email de contact).
→ *Montre* : `register` donne toujours le rôle `customer` ; la fiche client est liée au compte (`user_id` = `sub` du JWT).

---

## 4. Onglet Stock — et l'alerte en temps réel

Il faut que **Spark Streaming** tourne (conteneur `market-stock-streaming` démarré dans Docker Desktop).

Connecté en **admin** ou **logistique** :

1. Onglet **Stock** : une ligne par produit × entrepôt, filtres par entrepôt et par **niveau** (stock bas…).
   La carte **Alertes de stock en direct** est en haut (actualisée toutes les 2 s).
2. Sur une ligne (ex. Ryzen 5 7600, Paris) → **Ajuster** → quantité **5** → valider.
3. **Regarde la carte Alertes** : en **moins de 5 secondes**, une alerte **critique** apparaît
   (quantité 5, seuil 19).
4. **Ajuster** à **0** → nouvelle alerte **rupture**.
5. **Ajuster** à **50** → **pas** d'alerte (le stock remonte, ce n'est pas un danger).
   → *Montre* : Postgres → Debezium (lit le journal) → Kafka → Spark (micro-batch 2 s) → table
   `stock_alerts` → API → écran. C'est **la** démo temps réel du sujet.

Autres actions :
- **Ajouter une ligne** : mettre un produit dans un entrepôt où il n'est pas encore.
- **Nouvel entrepôt** : ex. « Entrepôt Marseille », capacité 2000 → il apparaît partout.

---

## 5. Onglet Logistique

Connecté en **logistique** :

- **Remplissage des entrepôts** : stock disponible / capacité, en %, avec l'**alerte au-dessus de 90 %**
  (statut *Saturation proche*).
  Démo : dans **Stock**, **Ajuster** plusieurs lignes de Paris pour dépasser 4500 unités → Paris passe au-dessus de 90 %.
- **Commandes à préparer** et **En cours de livraison** : les commandes payées, les plus anciennes d'abord.
  Passer une commande en *Expédiée* (section 3.4) → elle change de colonne.
- **Alertes de stock en direct** : les mêmes qu'à l'onglet Stock.
- **Prévision des ruptures** (bonus) : pour chaque produit, rythme de vente (28 j / 7 j),
  **date de rupture prévue** et **quantité à commander** pour tenir 30 jours.
  Passer quelques commandes du même produit → sa prévision se rapproche.

---

## 6. Vue d'ensemble

Connecté en **admin**, **analyste** ou **logistique** (actualisé toutes les 30 s) :
- **Commandes du jour**, **chiffre d'affaires**, **panier moyen**, **taux de rupture**, **stock à réassortir** ;
- **Commandes du jour par heure** (graphique) ;
- **Valeur du stock par catégorie** (quantité × prix catalogue) ;
- produits bientôt en rupture, dernières commandes, état des services.

Démo : passer une commande (section 3.1) → au prochain rafraîchissement, le compteur et le graphique bougent.
→ *Montre* : les chiffres viennent des vraies bases, pas de valeurs écrites à la main (le jury le vérifie).

---

## 7. État des services + pannes volontaires (Docker Desktop)

Onglet **État des services** : chaque service (gateway, auth, catalog, inventory, orders) est sondé
**à travers Kong** avec son temps de réponse. Payment est listé dans **Services internes** : il n'est pas
exposé par Kong, donc « non vérifiable » depuis le navigateur (c'est voulu).

### 7.1 Un service en panne

1. Docker Desktop → **Stop** sur `market-catalog`.
2. Le front : **État des services** → catalog passe en erreur ; **Catalogue** affiche une erreur ;
   **Stock** affiche « Catalogue indisponible : noms et valeurs partiels » mais **continue de marcher**.
   → *Montre* : une panne ne fait pas tout tomber (isolation des services).
3. **Start** sur `market-catalog` → tout revient.

### 7.2 Le disjoncteur (circuit breaker)

1. Ouvrir **Grafana → dossier Market → « Market : temps réel »**, panneau **État des disjoncteurs**.
2. Docker Desktop → **Stop** sur `market-payment`.
3. Front (client) : passer **5 commandes** de SSD → chacune échoue après quelques secondes (les nouvelles tentatives),
   la commande finit **Annulée** et le stock est rendu.
4. Grafana : le disjoncteur `payment` passe **ouvert** (rouge) ; les commandes suivantes échouent **tout de suite**
   (le disjoncteur ne tente même plus). L'alerte *orders : disjoncteur ouvert* passe en *Firing* (Alerting → Alert rules).
5. **Start** sur `market-payment`, attendre **30 s**, repasser une commande → **Payée**, le disjoncteur se referme.

### 7.3 Spark tombe et repart sans rien perdre (checkpoint)

1. Docker Desktop → **Stop** sur `market-stock-streaming`.
2. Front : **Ajuster** un stock à **3** → **aucune alerte** n'apparaît (personne ne lit Kafka).
3. Grafana : l'alerte *Spark Streaming arrêté* se déclenche après ~1 min.
4. **Start** sur `market-stock-streaming` → après son démarrage (~30 s), l'alerte **apparaît** quand même,
   **une seule fois**.
   → *Montre* : le message attendait dans Kafka ; Spark reprend **là où il s'était arrêté** (checkpoint),
   sans perte **ni doublon** (exactly-once). C'est la « panne volontaire en direct » demandée par le sujet.

---

## 8. Grafana, Jaeger, RustFS (dans le navigateur)

**Grafana** (http://localhost:3000) :
- *Market : plateforme* : requêtes, erreurs, refus 401/403/429, temps de réponse, par service (vu par Kong).
- *Market : temps réel* : messages Kafka, **retard (lag)** de Spark, débit, issues de la Saga
  (payée / refusée / annulée), compensations, disjoncteurs.
- *Alerting → Alert rules* : les 6 alertes.

**Jaeger** (http://localhost:16686) : Service **orders** → Operation **POST** → *Find Traces*.
Une commande = **une seule trace** orders → catalog → inventory → payment. Après la démo 7.2,
filtrer sur `error=true` : la trace est rouge, on voit les tentatives vers payment puis la compensation.

**Console RustFS** (http://localhost:9101) : bucket **`market-data`** → dossiers `raw/`, `staging/`
(+ `_rejects`), `curated/`, `consumption/`, `_catalog/`, `_quality/`, et `raw/streaming/` (écrit par Spark).
Dans une table Delta, le dossier `_delta_log/` contient une version par écriture (c'est ce qui permet
le time-travel).
→ Les jobs batch eux-mêmes (`raw-ingestion`, `lake-transform`, `history`, `show --version 0`) n'ont pas
de bouton : ils se lancent dans le terminal (`guide-commandes.md` 4.5).

---

## 9. Bonus : double authentification

⚠️ À faire avec un compte **créé pour l'occasion** (Créer un compte) ou `client@`, **pas admin** :
une fois activée, il faudra le code de l'appli à chaque connexion.

1. Barre latérale → **Activer la double authentification**.
2. Scanner le **QR code** avec Google Authenticator (ou saisir la clé à la main).
3. Saisir le code à 6 chiffres → 2FA activée.
4. **Se déconnecter**, se reconnecter : après le mot de passe, la page demande le **code de vérification**.
   → *Montre* : le login renvoie d'abord un `mfaToken` (5 min, sans rôle, refusé par Kong) ; les vrais
   jetons ne sont donnés qu'après le bon code.

---

## 10. Ordre conseillé pour une démo de 15 minutes

1. Rôles (1) : 1 min — visiteur, admin, analyste.
2. Commande acceptée puis refusée + stock rendu (3.1, 3.2) : 3 min.
3. **Alerte temps réel** (4) : 2 min.
4. **Disjoncteur** (7.2) avec Grafana : 3 min.
5. **Spark arrêté puis reprise** (7.3) : 2 min.
6. Logistique + prévision (5) : 1 min.
7. Jaeger, une trace (8) : 1 min.
8. RustFS : les 4 zones (8) : 1 min.

Avant d'entrer dans la salle : tout lancé, Spark démarré, Grafana et Jaeger ouverts dans des onglets,
Docker Desktop ouvert sur *Containers*, une fenêtre privée prête avec un autre compte.
