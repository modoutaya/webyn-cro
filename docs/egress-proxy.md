# Proxy de sortie : protection contre le SSRF

Code : [`apps/api/src/security/egress-proxy.ts`](../apps/api/src/security/egress-proxy.ts) et
[`apps/api/src/security/address-policy.ts`](../apps/api/src/security/address-policy.ts).

## En une phrase

Tout le trafic du navigateur qui capture les pages passe par un petit proxy local qui refuse les
adresses internes : notre serveur ne peut pas être utilisé pour atteindre des services qui ne
sont pas publics.

## Le problème : le SSRF

**SSRF** (_Server-Side Request Forgery_, « falsification de requête côté serveur ») : pousser un
serveur à appeler une adresse qu'il ne devrait pas appeler.

Dans ce produit, c'est **notre serveur** qui ouvre l'URL collée par l'utilisateur, avec un vrai
navigateur (Chromium, piloté par Playwright). L'énoncé précise que la page analysée est un
contenu non fiable. Sans protection, on pourrait faire charger à notre navigateur :

- `http://169.254.169.254/…` : l'adresse où un serveur cloud récupère ses identifiants secrets ;
- `http://10.0.0.5/admin`, `http://127.0.0.1:6379` : des services internes (administration,
  base de données, cache), invisibles depuis Internet mais accessibles depuis notre serveur.

## Pourquoi un contrôle de l'URL au départ ne suffit pas

Trois contournements classiques :

1. **Un nom qui pointe vers une adresse interne.** `boutique-piege.com` a l'air public mais pointe
   vers `127.0.0.1`. Il faut juger l'adresse IP réelle, obtenue par résolution DNS (la traduction
   « nom → adresse IP »), pas le nom.
2. **Une redirection.** Une page publique répond « va plutôt sur `http://10.0.0.5/admin` » (code
   HTTP 302) et le navigateur suit tout seul. Il faut contrôler chaque saut.
3. **Le DNS rebinding.** Le nom répond une adresse publique au moment du contrôle, puis une
   adresse interne une seconde plus tard, au moment de la connexion. Le contrôle et la connexion
   doivent utiliser la même résolution DNS.

## Les solutions plus simples, testées et écartées

| Solution | Résultat de l'essai |
| --- | --- |
| Interception de requêtes de Playwright (`page.route`) | Les images et appels secondaires sont bien vus, mais **la redirection de la page principale passe sans être vue** : la page interne s'est chargée avec un statut 200. Même résultat en renvoyant soi-même la redirection au navigateur. |
| Option `lookup` de Node (remplacer la résolution DNS) | **Non appelée quand l'hôte est une adresse IP** : `127.0.0.1` passerait sans contrôle. Appelée sous une forme spéciale (`all: true`) qu'il faut gérer. |
| Bibliothèque `proxy-chain` | Permet de refuser des destinations, mais sa documentation n'offre aucun moyen de fixer l'adresse IP de connexion : la protection contre le DNS rebinding serait perdue. |

## Entrant ou sortant ?

**C'est un proxy sortant** (_forward proxy_, ou _egress proxy_ ; _egress_ veut dire « sortie »).

| | Proxy entrant (_reverse proxy_) | Proxy sortant (_forward proxy_) |
| --- | --- | --- |
| Placé devant | un serveur | des clients |
| Reçoit les requêtes de | l'extérieur (Internet) | nos propres clients |
| Les envoie vers | notre serveur | l'extérieur (Internet) |
| Exemple | Nginx devant notre API | **notre proxy devant Chromium** |
| Sert à | répartir la charge, terminer le TLS, protéger le serveur | **contrôler où nos clients ont le droit d'aller** |

Ici, le « client » est le navigateur de capture, et le proxy contrôle ce qui **sort** vers
Internet. Il n'est pas exposé à l'extérieur : il n'écoute que sur `127.0.0.1`.

## Qui appelle le proxy ?

**Chromium**, et uniquement lui. Notre code ne fait que démarrer le proxy et dire à Chromium de
l'utiliser.

```mermaid
sequenceDiagram
    participant API as API (POST /analyses)
    participant Capture as capturePage
    participant Proxy as Proxy de sortie (127.0.0.1, port aléatoire)
    participant Chromium
    participant Site as Site visé

    API->>Capture: capturePage(url)
    Capture->>Proxy: startEgressProxy()
    Capture->>Chromium: chromium.launch({ proxy: url du proxy })
    Capture->>Chromium: page.goto(url)
    loop Chaque connexion (page, redirections, images, iframes, scripts)
        Chromium->>Proxy: CONNECT hôte:443 (HTTPS) ou GET http://… (HTTP)
        Proxy->>Proxy: résolution DNS + politique d'adresses
        alt destination autorisée
            Proxy->>Site: connexion à l'adresse vérifiée
            Site-->>Chromium: réponse (relayée par le proxy)
        else destination refusée
            Proxy-->>Chromium: connexion coupée, le site n'est jamais contacté
        end
    end
    Capture->>Proxy: lecture du journal (events)
    Capture->>Chromium: fermeture
    Capture->>Proxy: close()
```

Concrètement, dans [`capture.ts`](../apps/api/src/capture/capture.ts) :

1. **Un proxy par capture.** `capturePage` démarre un proxy neuf (`startEgressProxy`), sur un port
   libre choisi au hasard, puis l'arrête dans le bloc `finally`, quoi qu'il arrive. Deux analyses
   en parallèle ont donc chacune leur proxy et leur journal.
2. **Chromium est lancé avec ce proxy** (`chromium.launch({ proxy: { server: proxy.url } })`) et
   ces options :
   - `--proxy-bypass-list=<-loopback>` : par défaut, Chromium contourne les proxys pour les
     adresses locales comme `127.0.0.1`. Ce serait une porte ouverte ; cette option supprime
     l'exception.
   - `--force-webrtc-ip-handling-policy=disable_non_proxied_udp` et
     `--webrtc-ip-handling-policy=disable_non_proxied_udp` : empêchent WebRTC (la technologie
     d'appel audio/vidéo du navigateur) d'envoyer du trafic UDP en dehors du proxy. Il faut les
     deux : testé, le _headless shell_ (le Chromium allégé que Playwright utilise par défaut) ne
     respecte que la première, le Chromium complet que la seconde. Avec une seule, une page
     hostile pouvait envoyer des paquets UDP vers une adresse interne.
3. **Le journal du proxy décide de l'erreur.** `capture.ts` note les navigations de la page
   principale qui **échouent** (événement `requestfailed` : URL demandée, redirection, ou
   redirection JavaScript plus tardive), puis regarde ce que le proxy a noté pour ces
   destinations (hôte **et** port) : destination refusée → `BLOCKED_URL` ; nom introuvable ou
   site injoignable → `UNREACHABLE`. Ce contrôle a lieu juste après le chargement, puis à nouveau
   après l'attente de stabilisation, car la page peut rediriger entre les deux. Une ressource
   bloquée ou en échec (image, script), même sur le même site, ne fait pas échouer une page qui
   s'est chargée.
4. **Jamais de page d'erreur analysée.** Si la page finit sur la page d'erreur de Chromium
   (`chrome-error://…`, par exemple un port que Chromium refuse lui-même avant le proxy), la
   capture échoue (`CAPTURE_FAILED`) au lieu d'envoyer ce texte au modèle.

## Ce que fait le proxy, pour chaque connexion

1. **Il résout lui-même le nom** en adresses IP, toutes les adresses (contournement 1).
2. **Il applique la politique d'adresses** : adresses publiques seulement, ports 80 et 443
   seulement (les autres ports servent surtout à cartographier un réseau).
3. **S'il refuse**, il coupe la connexion avec le navigateur et note l'événement. Le site n'est
   jamais contacté. Pourquoi couper plutôt que répondre `403` : testé, le _headless shell_
   affiche une réponse d'erreur du proxy comme si c'était la page, alors que le Chromium complet
   fait échouer la navigation. Une connexion coupée fait échouer la navigation dans les deux cas.
   Même règle quand le site est injoignable (au lieu d'un `502`).
4. **S'il accepte**, il se connecte **à l'adresse qu'il vient de vérifier**, sans nouvelle
   résolution DNS (contournement 3). Quand le nom a plusieurs adresses (toutes vérifiées), il
   prend l'adresse IPv4 en priorité : beaucoup de serveurs, dont Docker par défaut, n'ont pas
   d'IPv6.

Une redirection est, pour le navigateur, une nouvelle connexion : elle repasse forcément par le
proxy (contournement 2).

Le proxy traite les deux façons dont un navigateur l'utilise :

- **HTTPS** : le navigateur demande un tunnel (`CONNECT boutique.fr:443`). Le proxy contrôle la
  destination avant d'ouvrir le tunnel, puis fait passer des données chiffrées qu'il ne lit pas.
- **HTTP** : le navigateur envoie la requête avec l'URL complète. Le proxy la contrôle puis la
  refait lui-même vers l'adresse vérifiée.

## La politique d'adresses

Principales plages refusées (liste complète dans `address-policy.ts`) :

| Plage | Ce que c'est |
| --- | --- |
| `127.0.0.0/8`, `::1` | La machine elle-même (bouclage) |
| `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `fc00::/7` | Réseaux privés |
| `169.254.0.0/16`, `fe80::/10` | Adresses locales de lien, dont les métadonnées cloud |
| `100.64.0.0/10` | Réseau partagé des opérateurs |
| `::ffff:127.0.0.1`, `::127.0.0.1`, `64:ff9b::/96` | Adresses IPv6 qui contiennent une adresse IPv4 (dont des formes anciennes) |
| `fec0::/10` | Ancien réseau privé IPv6 (« site-local ») |

Le `/8` indique la taille de la plage : `127.0.0.0/8` couvre `127.0.0.0` à `127.255.255.255`.

## Comment c'est vérifié

- **Tests du proxy, sans navigateur** (`egress-proxy.test.ts`) : relais des destinations
  autorisées, refus des autres, nom public qui pointe vers `169.254.169.254`, une seule résolution
  DNS par connexion, port 80 bien lu dans une demande `CONNECT`, fermeture des tunnels dans tous
  les cas (y compris par `close()`), adresse IPv4 préférée, aucune connexion ouverte après
  `close()`.
- **Tests avec le vrai navigateur** (`capture.test.ts`) : un serveur « public » et un serveur
  « interne » qui compte ses visites. Redirection (immédiate ou JavaScript tardive), image, iframe
  et `fetch` JavaScript vers le serveur interne : le test exige **zéro** visite, ce qui prouve que
  l'appel n'a jamais eu lieu. Aussi : zéro paquet UDP envoyé par WebRTC, page d'erreur de Chromium
  jamais analysée, page gardée quand un script du même site échoue.
- **Les deux binaires de Chromium** : toute la suite passe avec le Chromium complet et avec le
  _headless shell_ (utilisé en production). `CHROMIUM_EXECUTABLE_PATH` choisit le binaire.

## Limites connues

- **Pas encore essayé sur de vrais sites publics** : l'environnement de développement de l'agent
  n'avait pas accès à Internet. À confirmer avec les 3 pages cibles.
- **Le script de diagnostic `capture:check` n'utilise pas le proxy.** C'est un outil local de
  vérification, jamais exposé derrière l'API ; il ne doit pas le devenir.
- **Deux codes d'erreur distincts, choix assumé.** `BLOCKED_URL` (adresse interdite) et
  `UNREACHABLE` (nom introuvable ou site injoignable) restent séparés : le marchand sait ainsi
  s'il a fait une faute de frappe ou si l'adresse est refusée. Contrepartie : en soumettant un nom
  interne, quelqu'un peut savoir s'il existe dans le DNS du serveur (`BLOCKED_URL` s'il existe,
  `UNREACHABLE` sinon). Aucun contenu interne n'est jamais atteint pour autant.
- **Défense en profondeur (recommandation, non mise en place)** : en production, isoler aussi le
  conteneur de capture au niveau réseau (aucun accès au réseau interne), pour qu'une erreur dans
  le proxy ne suffise pas à ouvrir une faille.

## Le compromis

Pour un exercice qui tourne en local dans Docker, le risque réel est faible. Une version minimale
(vérifier l'adresse résolue de l'URL de départ, documenter la limite sur les redirections) serait
défendable. Le proxy a été retenu parce que l'énoncé insiste sur le contenu non fiable, et parce
qu'il couvre les trois contournements, preuves à l'appui, pour environ 250 lignes de code testées.
