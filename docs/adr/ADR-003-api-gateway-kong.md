# ADR-003 — Kong comme API gateway

**Statut** : Acceptée
**Volet** : 3 — Plateforme & API

## Contexte

La plateforme expose plusieurs services (auth, orders, inventory, catalog). Sans point d'entrée unique, chaque service doit vérifier lui-même le jeton, limiter les appels et gérer CORS. Le cahier des charges demande une gateway qui :
- est la seule porte d'entrée de la plateforme
- vérifie le JWT (signature + expiration) → 401 sinon
- limite le nombre d'appels → 429 au-delà
- fournit des métriques pour l'observabilité

## Options

| Option | Points forts | Points faibles |
|---|---|---|
| **Kong (OSS, sans base)** | Plugins JWT, rate-limiting, Prometheus et CORS inclus ; configuration déclarative dans un fichier versionné | Un conteneur de plus ; le secret JWT doit être injecté au démarrage |
| **Traefik** | Léger, découverte automatique des conteneurs Docker, métriques Prometheus intégrées | Pas de vérification JWT native (plugin tiers ou forwardAuth vers un service) |
| **NGINX** | Très performant, très répandu | Vérification JWT réservée à NGINX Plus (payant) ; métriques via module externe |
| **Gateway maison (Node)** | Contrôle total, facile à lire | Tout à coder et tester soi-même (JWT, limite, métriques) ; risque de bugs de sécurité |

## Décision

Kong en mode sans base de données (`kong.yml`). C'est la seule option qui couvre toutes les exigences par configuration, sans code : JWT avec vérification de `exp`, limite de 100 appels/min par IP, métriques Prometheus par service, CORS pour le front.

Répartition des contrôles :
- **Kong** : authentification (401), limite d'appels (429), route inconnue (404)
- **Chaque service** : autorisation par rôle (403), comme demandé par le cahier des charges

## Conséquences

- Les services ne sont plus exposés sur la machine : seul Kong l'est (`localhost:8000`), les services sont joints par le réseau Docker
- Kong et le service auth partagent le même `JWT_SECRET` (lu dans `.env`, jamais dans le dépôt) ; le jeton doit contenir `iss: market-auth`
- Kong ne voit que le trafic entrant : les appels entre services (orders → inventory, orders → payments) ne passent pas par lui et devront publier leurs propres métriques
- Kong devient un point de passage unique : s'il tombe, toute l'API est inaccessible. Plan B : plusieurs instances derrière un load balancer (la limite d'appels passerait alors en `policy: redis`)
- Limite connue : la limite d'appels ne compte que les requêtes authentifiées sur les routes protégées (le plugin JWT s'exécute avant)