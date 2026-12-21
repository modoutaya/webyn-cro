# Journal d'usage de l'agent de code

Une entrée par session : ce qui a été confié à l'agent, ce qu'il a produit, ce qu'il a fallu corriger.

## 2026-12-19 · Phase 0 (Claude)

**Confié :** mise en place du monorepo, schéma Zod, dockerisation, script de vérification de
capture, choix des pages cibles.

**Produit :**

- Monorepo pnpm (`apps/api`, `apps/web`, `packages/shared`), TypeScript strict, ESLint, Prettier, Vitest.
- Schéma `SuggestionDraft` / `Suggestion` avec 6 tests.
- API Fastify avec `GET /health` et configuration validée par Zod (4 tests).
- `Dockerfile` multi-cible (api avec Chromium, web avec Vite) et `compose.yaml` avec `watch`.
- Script `capture:check`.

**Corrigé en cours de route :**

- TypeScript 7 refusé : `typescript-eslint` 8.76 exige TypeScript < 6.1. Version fixée à `~6.0.3`.
- `passWithNoTests` déplacé de la config du projet web vers la config racine de Vitest (option non
  acceptée au niveau projet, détectée par le typage).
- Détection du bouton d'achat : les boutons de Le Slip Français et de Cabaïa disent seulement
  « Ajouter », et ceux de Cabaïa contiennent du JSON de suivi GA4 dans leur texte. Expression
  régulière élargie et libellé limité à sa première ligne, testé sur une page locale.

**Non vérifié dans cette session :**

- Construction des images Docker : le réseau de l'environnement de l'agent bloquait Docker Hub.
- Capture headless des pages réelles : même cause. Le script a été testé sur des pages locales.

## 2026-12-19 · Changement de fournisseur LLM (Claude)

Passage d'Anthropic à OpenAI, à la demande : `LLM_PROVIDER=openai` et `OPENAI_API_KEY` dans la
configuration validée (`apps/api/src/config.ts`), `.env.example`, README et tests mis à jour.

## 2026-12-19 · Un modèle par rôle (Claude)

`LLM_MODEL` remplacé par `LLM_MODEL_ANALYST`, `LLM_MODEL_VERIFIER` et `LLM_MODEL_FAST`, à la
remarque de Mamadou : une variable unique contredisait l'architecture, qui prévoit un modèle fort
pour le jugement et un modèle bon marché pour le tri. Ajout de `modelFor(config, role)`, qui échoue
en nommant la variable manquante (2 tests).

## 2026-12-19 · Premier lancement Docker (Claude)

`docker compose up --build` fonctionne sur la machine de Mamadou (API et front démarrés, `/health`
en 200 via le proxy Vite). `docker compose run --rm api pnpm capture:check …` échouait :
le script n'existait que dans `apps/api`, alors que le conteneur s'exécute depuis la racine.

**Corrigé :**

- Raccourci `capture:check` ajouté au `package.json` racine ; transmission des URL vérifiée.
- `compose.yaml` : reconstruction aussi sur modification du `package.json` racine.
- `capture-check.ts` : le lancement de Chromium était hors du `try`, donc un navigateur absent
  faisait planter le script au lieu de produire une erreur propre. Vérifié en simulant un navigateur absent.

## 2026-12-19 · Phase 0 terminée

Capture headless validée dans Docker par Mamadou : 3/3 pages cibles en 200, JSON-LD Product et
bouton d'achat détectés. Constats reportés dans `docs/target-pages.md`.

## 2026-12-19 · Code en anglais

À la demande de Mamadou, avant le premier commit : commentaires, messages de log et d'erreur, noms
de tests et sorties du script `capture:check` traduits en anglais. Restent en français, à dessein :
le texte affiché au marchand, les données de test qui imitent une page française, et les mots-clés
français que le script détecte (« Ajouter », etc.). Règle ajoutée dans `CLAUDE.md`.

## 2026-12-19 · README cohérent avec Docker

Remarque de Mamadou : le README disait « tout tourne dans Docker » mais demandait `pnpm` en local
pour les vérifications. Les vérifications passent désormais par
`docker compose run --rm --build api pnpm check` ; `pnpm` en local devient optionnel (intégration
éditeur). README traduit en anglais.

`.dockerignore` excluait tous les `.md` : Prettier n'aurait pas vérifié `README.md` ni `CLAUDE.md`
dans le conteneur, d'où un résultat différent du local. Seuls `docs/` et `PLAN.md` restent exclus.
Vérifié en simulant le contexte de l'image (36 fichiers, `pnpm install --frozen-lockfile` puis
`pnpm check` : 12 tests verts). L'image elle-même n'a pas été construite dans cette session.

## 2026-12-19 · Phase 1 : squelette de bout en bout (Claude)

**Produit :**

- Contrat d'API partagé (`packages/shared/src/analysis.ts`) : requête, résultat, codes d'erreur.
- Capture minimale (`apps/api/src/capture`) : viewport mobile, blocs de texte visibles avec
  identifiants `e*` et sections `s*`. Tests sur des pages locales, ignorés sans navigateur.
- Appel LLM unique (`apps/api/src/llm`) : API Responses d'OpenAI avec sortie structurée Zod,
  gestion des refus, réponses incomplètes et sorties hors schéma. L'appel au modèle est injecté,
  ce qui permet de tester sans réseau.
- Route `POST /analyses`, service d'analyse avec erreurs typées, câblage (`wiring.ts`) : une clé ou
  un modèle manquant produit un `CONFIG_ERROR` sans empêcher le serveur de démarrer.
- Page web : formulaire, attente avec chronomètre, message par code d'erreur, liste des suggestions.
- 53 tests (contre 12).

**Trouvé et corrigé en cours de route :**

- Le schéma JSON généré par `zodTextFormat` a été vérifié contre les contraintes du mode strict
  d'OpenAI ; un test le garde.
- Capture : sur une page minimale, le « déballage » des conteneurs à un seul enfant descendait
  jusqu'au lien et ne laissait aucune section. Arrêt sur les blocs candidats.
- Capture : `tsx` (esbuild, `keepNames`) injecte un helper `__name` dans les fonctions passées à
  `page.evaluate`, absent du navigateur. Les tests Vitest ne le voyaient pas (autre transpileur) ;
  un essai de bout en bout avec `tsx` l'a révélé. Correctif : helper no-op défini dans la page.
- API : le gestionnaire d'erreurs par défaut de Fastify renvoyait le message des erreurs
  inattendues au client. Gestionnaire dédié : journalisation complète, réponse générique.
- Vérifié par capture d'écran : un `<script>` dans une suggestion s'affiche comme texte.

**Non vérifié dans cette session :** aucun appel réel à OpenAI (réseau bloqué, pas de clé dans
l'environnement de l'agent) et pas de construction de l'image Docker.

## 2026-12-19 · Revue de code de la phase 1 par un autre modèle (Sonnet)

Revue demandée par Mamadou avant le premier essai réel. Sonnet a relu le code sans l'avoir écrit,
avec obligation de reproduire chaque constat. Les quatre constats principaux ont été reproduits
une seconde fois avant correction. Corrigé, avec un test pour chacun :

- **Haute** : la capture n'avait pas de durée maximale globale ; une page qui bloque son fil
  principal faisait attendre la requête indéfiniment et laissait Chromium ouvert. Limite globale
  (45 s par défaut) qui ferme le navigateur et renvoie `TIMEOUT`. Le test échoue sans le correctif.
- **Haute (même famille)** : client OpenAI borné explicitement (`LLM_TIMEOUT_MS`, 120 s ;
  `LLM_MAX_RETRIES`, 1) ; valeurs par défaut du SDK vérifiées dans son code : 10 min et 2 tentatives.
- **Moyenne** : doublons de texte pour les candidats imbriqués à plusieurs niveaux (`li > p > a`).
- **Moyenne** : messages d'erreur du fournisseur et du navigateur renvoyés au client (fragment de
  clé d'API, hôtes internes joignables). Messages publics génériques par code ; détail dans les logs.
- **Basse** : titre de page non normalisé ni borné (fausses lignes hors de la section de données) ;
  échappement de `</page_content>` désormais insensible à la casse et aux espaces.
- **Basse** : URL avec identifiants acceptée et journalisée en clair. Refusée ; URL normalisée ;
  logs limités à l'origine et au chemin.
- Ajouts : plafond d'analyses simultanées (`MAX_CONCURRENT_ANALYSES`, 2, code `BUSY` / 429) et
  capture du libellé des boutons `<input type="submit|button">`.

Trouvé en écrivant ces tests : Zod 4 exécute un `refine` même après l'échec du contrôle d'URL qui
le précède ; garde ajoutée.

Reporté à sa phase : identifiants de suggestion en double et texte `before` tronqué (porte de
validation, phase 4) ; arrêt du serveur pendant une analyse longue (phase 6).

## 2026-12-20 · Premiers essais réels et troncature des textes

Premiers essais réels par Mamadou sur Allbirds et Le Slip Français : chaîne complète fonctionnelle,
36 à 51 s par analyse, environ 0,07 à 0,13 $ (estimation d'après les tarifs publiés). Relecture
critique avec vérification sur les pages réelles et sur d'autres fiches des mêmes sites :

- Textes communs à plusieurs fiches (1 sur 5 chez Allbirds, 4 sur 9 chez Le Slip Français) :
  appliquer la suggestion abîmerait d'autres fiches (« 1 lot = 3 boxers » sur un bonnet).
- Structure perdue par la liste de blocs à plat (sélecteur « MEN'S / WOMEN'S SIZES »).
- Fait déformé (« notre usine Bonne Nouvelle ») et prix calculé non vérifiable (« +9 € pour les 3 »).
- Sections trop grossières (9 suggestions sur 9 dans la même section) et identifiants `s*`
  affichés au marchand.

**Corrigé tout de suite :** un champ « Comment mesurer » coupé au milieu d'un mot, à exactement 200
caractères. En mode strict, une longueur maximale dans le schéma interrompt la génération au lieu
de la raccourcir. Le schéma envoyé au modèle (`apps/api/src/llm/schema.ts`) n'a plus de longueur
maximale ; le prompt demande des textes courts ; la longueur est contrôlée en code après génération ;
une suggestion trop longue est écartée (champ `rejected` du résultat, journalisé) sans faire échouer
les autres. Un test garantit l'absence de `maxLength` dans le schéma envoyé au modèle.

## 2026-12-20 · Phase 1 terminée : relecture des essais réels

Essais sur les 3 pages cibles (Le Slip Français deux fois), 35 à 51 s, environ 0,07 à 0,13 $
par analyse (estimation d'après les tarifs publiés). Chaque suggestion vérifiée sur le site réel
et comparée avec une ou deux autres fiches du même site.

- Allbirds : 2 suggestions sur 5 nuisibles ou discutables (paragraphe commun à d'autres fiches,
  sélecteur de pointures mal compris).
- Le Slip Français : libellés communs à tout le site (« Quantité », « Ajouter au panier »), note
  d'avis générée par un module, prix calculé par le modèle, fait déformé ; résultat instable
  entre deux essais (7 sujets sur 10 en commun). Troncature des textes corrigée entre les deux.
- Cabaïa : le meilleur résultat (13 citations sur 13 retrouvées sur la page), mais le bouton
  proposé fige le prix (« AJOUTER AU PANIER — 90 € ») et une option de variante est traitée comme
  un simple texte. Le JSON de suivi des boutons de recommandation n'a pas pollué l'analyse.

Constats reportés dans `PLAN.md` (phases 2 à 5, « Retour des essais »).

## 2026-12-20 · Phase 2a : capture sûre (Claude)

**Constat expérimental qui a changé la conception :** l'interception de requêtes de Playwright
(`page.route`) ne voit pas les sauts de redirection de la navigation principale. Une page publique
qui redirige vers `127.0.0.1:<port>/internal` a été chargée avec un statut 200 ; même résultat en
renvoyant soi-même la réponse 3xx au navigateur. Une garde SSRF fondée sur l'interception aurait
donc été contournable.

**Produit :**

- `security/address-policy.ts` : plages privées, de bouclage, link-local, métadonnées cloud,
  IPv6 locales et IPv4 encapsulées refusées ; ports 80 et 443 seulement ; contrôle sur les
  adresses résolues.
- `security/egress-proxy.ts` : proxy de sortie local (CONNECT pour HTTPS, requêtes absolues pour
  HTTP). Il résout lui-même chaque hôte, applique la politique et se connecte à l'adresse vérifiée
  (pas de DNS rebinding). Chromium est lancé avec ce proxy et `--proxy-bypass-list=<-loopback>`.
- Capture : erreurs `BLOCKED_URL` (redirection ou URL refusée), `UNREACHABLE` (hôte introuvable ou
  injoignable) et `BOT_PROTECTED` (403, 429 ou page de défi anti-robots).
- 124 tests (contre 71), dont des tests avec un serveur « interne » qui vérifient qu'il ne reçoit
  aucune requête : redirection, image, iframe et `fetch` JavaScript.

**Trouvé par les tests :** une ressource bloquée sur le même hôte que la page (autre port) était
prise pour un blocage de la navigation. La classification compare désormais hôte et port.

**Non vérifié dans cette session :** l'image Docker et la résolution DNS réelle de sites publics
(réseau de l'agent bloqué) : à confirmer par un essai sur les 3 pages cibles.

## 2026-12-20 · Simplification du proxy de sortie

À la demande de Mamadou (fichier jugé difficile à lire), `egress-proxy.ts` a été restructuré en
petites fonctions nommées (`parseConnectTarget`, `authorize`, `handleConnect`,
`handleHttpRequest`, `track`) et les `.pipe()` croisés remplacés par `pipeline`.

- Bibliothèques étudiées : `proxy-chain` permet de filtrer les destinations, mais sa
  documentation n'offre aucun moyen de fixer l'adresse IP de connexion ; on perdrait la
  protection contre le DNS rebinding. Écartée.
- Option `lookup` de Node envisagée puis écartée après essai : elle n'est pas appelée quand l'hôte
  est une adresse IP (aucun contrôle), et elle est appelée sous une forme spéciale (`all: true`).
- Corrigé : une demande `CONNECT` vers le port 80 était traitée comme le port 443 (la cible était
  analysée comme une URL `http://`, qui supprime le port par défaut). Test de régression ajouté.
- Régression introduite puis corrigée pendant la réécriture : avec `pipeline`, la fermeture
  normale d'un tunnel était journalisée comme `failed`. Seul un échec d'ouverture de connexion
  l'est désormais ; deux tests le garantissent (vérifié : ils échouent sans le correctif).
- 138 tests au total.

## 2026-12-20 · Relecture ligne à ligne et relecture indépendante (phase 2a)

**Simplifications** (relecture avec Mamadou, chaque point testé avant d'être appliqué) : fermetures
explicites du tunnel supprimées (`pipeline` ferme déjà les deux connexions), promesses faites à la
main remplacées par `once` (démarrage et arrêt du proxy, tests), `URL.parse` au lieu d'un
`try/catch`, `destroy()` redondants retirés, `unbracket` partagé avec `capture.ts`.

**Relecture indépendante** par un autre modèle (Sonnet), chaque constat revérifié avant correction :

- WebRTC pouvait envoyer du UDP hors du proxy avec le Chromium complet : il faut deux options,
  chaque binaire n'en respecte qu'une (mesuré : 4 paquets avec une seule, 0 avec les deux).
- Une redirection JavaScript tardive faisait analyser la page d'erreur de Chromium ; un script du
  même site en échec faisait échouer une page chargée. Le classement suit désormais les
  navigations qui échouent (`requestfailed`) et a lieu aussi après la stabilisation. Ajout (trouvé
  pendant la vérification) : une page `chrome-error://` n'est jamais analysée.
- Proxy : adresse IPv4 préférée (Docker n'a pas d'IPv6 par défaut), aucune connexion ouverte si
  `close()` arrive pendant la résolution DNS, quatre plages IPv6 ajoutées à la politique.

**Trouvé en vérifiant le correctif proposé :** avec le _headless shell_ (binaire de production),
une réponse `403` du proxy en HTTP simple s'affiche comme une page, sans échec de navigation ; le
correctif ne marchait donc qu'avec le Chromium complet. Le proxy coupe désormais la connexion pour
refuser (et quand le site est injoignable). Toute la suite passe avec les deux binaires.

- Bug corrigé : en HTTP simple, le délai d'ouverture coupait une page dont l'envoi faisait une
  pause de plus de 10 s.
- 156 tests, chacun des nouveaux vérifié en échec sur l'ancien code.
- Décision de Mamadou : `BLOCKED_URL` et `UNREACHABLE` restent distincts (message utile au
  marchand), en acceptant qu'ils révèlent si un nom existe dans le DNS interne du serveur.

## 2026-12-20 · Passage à Node 26

Node 22 avait été choisi en phase 0 sans vérifier la LTS courante. Passage à Node 26 (LTS) :
image `node:26-bookworm-slim`, `engines.node` à `>=26`, `@types/node` 26, lockfile régénéré.

- Compatibilité vérifiée avant le changement : Vite, Vitest, Playwright, tsx, TypeScript et pnpm
  acceptent Node 26 (champs `engines`).
- Vérifié sous Node 26.15.1 : `pnpm check` (156 tests) avec les deux binaires de Chromium, `pnpm
  install --frozen-lockfile`, démarrage de l'API (`/health` → 200), build du front.
- Image Docker vérifiée par Mamadou : `node --version` → `v26.15.1` dans le conteneur, et
  `pnpm check` (156 tests) dans l'image reconstruite, avec le headless shell de Playwright.

## 2026-12-20 · Phase 2b, étape 1 : structure et sections nommées

Observation des 3 pages réelles dans le navigateur intégré avant d'écrire le code
(`docs/page-model.md` détaille la méthode et ses raisons).

- Trouvé : la capture par liste de balises perdait 9 à 12 % du texte visible, dont le prix sur
  les 3 pages (`<span>`/`<div>`). Remplacée par les blocs d'affichage réels.
- Trouvé : sur Le Slip Français, tout le contenu était une seule section (`<main>` enveloppé dans
  un `<div>`), cause des « 9 suggestions sur 9 dans la même section ».
- Trouvé : sur Allbirds, 4 sections sur 10 restaient invisibles sans défilement (animations
  d'apparition). La capture fait désormais défiler la page.
- PageModel dans `capture/page-model.ts` : blocs avec rôle et position, sections nommées ;
  prompt présenté section par section, éléments côte à côte sur une même ligne.
- Réécrit une fois pour la lisibilité (un seul passage sur la page, une seule règle de sections),
  à même comportement. 166 tests ; le code a tourné sur les 3 vraies pages.

## 2026-12-20 · Phase 2b, étape 2 : mobile et ordinateur

- Mesuré avant de concevoir (3 pages, navigateur intégré) : sur Le Slip Français, le module
  d'avis n'existe que sur ordinateur et une même remise s'écrit différemment (« -5% supp. dès 2 »
  / « -5% dès 2 ») ; écarts faibles sur Allbirds et Cabaïa. Choix : un PageModel par taille,
  identifiants continus (mobile puis ordinateur), capture des deux tailles en parallèle.
- Défauts de l'étape 1 trouvés pendant la mesure, corrigés avec un test chacun (vérifié en échec
  sur l'ancien code) : titres animés découpés mot par mot, liens de liste classés `text`, image
  encodée prise pour un libellé.
- Défilement : un écran / 150 ms ne déclenchait aucune animation sur Le Slip Français ;
  un demi-écran / 300 ms les déclenche toutes ou presque (aléa restant documenté).
- 172 tests, avec les deux binaires de Chromium. Durée et coût réels à mesurer sur les 3 pages.

## 2026-12-20 · Correction d'une mesure

L'entrée précédente affirme que le module d'avis du Slip Français n'existe que sur ordinateur.
C'est faux : une analyse réelle après le nouveau défilement l'a lu en mobile (l'écran de l'élément
est donné par le code). La mesure avait été faite avec l'ancien défilement, trop rapide pour ce
module chargé à l'entrée dans l'écran. Corrigé dans `docs/page-model.md` et dans le code.

Autre constat de cette analyse : deux captures de la même page ont donné 345 puis 473 blocs. Le
contenu chargé au défilement varie d'une capture à l'autre ; à mesurer en phase 3 (plusieurs
essais par page).
- Trouvé par l'analyse réelle de Cabaïa : le libellé de secours d'un bouton sans texte
  (`textContent`) incluait le contenu d'une balise `<style>`. Un bouton de question encore en
  chargement est arrivé au modèle avec du CSS pour texte, d'où deux suggestions sans objet.
  Corrigé (texte lu hors code et styles), test ajouté et vérifié en échec sur l'ancien code.

## 2026-12-20 · Étape 3a : faits mesurés (prix, bouton d'achat)

- Mesuré avant de concevoir (3 pages, navigateur intégré, mobile et ordinateur) : aucun repère du
  bouton d'achat commun aux 3 sites (Allbirds sans formulaire panier Shopify, bouton « Select A
  Size » désactivé tant qu'aucune taille n'est choisie) ; barres d'achat fixes sur Le Slip
  Français ; devise du prix selon la localisation du visiteur ; une phrase de livraison contenant
  « $100 » au-dessus du prix d'Allbirds. Règles retenues et raisons : `docs/facts.md`.
- Valeurs de contraste attendues dans les tests : les deux premières, écrites de tête par l'agent,
  étaient fausses ; remplacées par un calcul indépendant fait hors du navigateur.
- Tests vérifiés contre des mutations du code (règle du montant seul, ordre de mélange des fonds,
  bouton le plus haut) : chacune fait échouer au moins un test.
- La page de test de la capture n'avait pas de `<meta name="viewport">` : sur mobile, Chromium la
  met en page sur 980 px et la dézoome, comme un vrai téléphone. Balise ajoutée au test.
- `capture:check` réécrit : il appelle la vraie capture (proxy de sortie, deux tailles) et affiche
  les faits, au lieu de dupliquer sa propre détection du bouton sans proxy.
- 188 tests, avec les deux binaires de Chromium. Faits réels à vérifier sur les 3 pages.

## 2026-12-20 · Étape 3a : deux défauts trouvés par les captures réelles

- Cabaïa mobile : le bouton d'achat trouvé était un bouton d'ajout rapide d'une fenêtre de
  recherche fermée (hauteur 0, contenu coupé). Le test de visibilité ne regardait que l'élément ;
  le PageModel lisait aussi 20 textes de cette fenêtre. Règle ajoutée (parent qui découpe tout),
  mesurée sur les 3 pages aux deux tailles avant d'être écrite : elle ne retire que des textes
  invisibles, après une exception pour `<body>` trouvée par cette mesure.
- Allbirds depuis la France : prix du JSON-LD 95 $, et la pointure « 9.5 » lue comme 95. Ma
  première hypothèse (prix d'une autre variante) était fausse ; le script de diagnostic l'a
  montré. Lecture des décimales corrigée.
- Une commande de mutation ne s'appliquait pas (ligne reformatée par Prettier) : un test semblait
  couvrir une règle sans la couvrir. Refait correctement ; test ajouté pour les éléments `fixed`.
- 193 tests, avec les deux binaires.
- Le Slip Français : prix lu 6300 au lieu de 63. Vérifié dans le navigateur : l'offre du `Product`
  du thème est vide au chargement et remplie après le défilement, en centimes avec une devise
  fausse ; le diagnostic, qui ne défile pas, ne la voyait pas. Correction : tous les montants des
  données, le prix affiché étant le plus haut texte visible qui en montre un. 194 tests.
- Allbirds depuis la France : le diagnostic montre « €95,95 » à 256 px pour des données à 95 USD
  (prix converti par la page). Secours ajouté : le texte « prix seul » le plus haut avec une
  devise, quand aucun texte ne montre un montant des données. 196 tests.

## 2026-12-20 · Recentrage, puis phase 4a : l'agent

- Recentrage décidé avec Mamadou : l'exercice est prévu pour 4 h, la capture avait pris
  l'essentiel du temps. On s'en tient à l'énoncé ; le reste devient des pistes (`PLAN.md`,
  ligne de coupe).
- Vérifié dans le SDK OpenAI 7.80 avant de concevoir : outils déclarés par `zodResponsesFunction`,
  demandes en `function_call`, résultats en `function_call_output`, `tool_choice: "none"` pour
  forcer la réponse ; `max_tool_calls` ne vaut que pour les outils intégrés d'OpenAI, d'où un
  plafond dans notre code. Non vérifiable hors ligne : outils et sortie structurée dans la même
  requête (autorisé par les types), à confirmer par un appel réel.
- L'agent reçoit le plan de la page et les faits, lit avec `read_section` et `search_text`, et
  répond quand il ne demande plus d'outil. Plafonds : 6 tours, 20 appels d'outils, 60 s. La
  conversation est gardée par l'API (`previous_response_id`) : on n'envoie que les résultats.
- Tests sans réseau (modèle simulé), vérifiés par mutation : conversation gardée, réponse
  forcée, plafond d'outils, plafond de durée. 206 tests.

## 2026-12-21 · Étape 4b : la porte de validation

- Deux analyses réelles avec l'agent (Allbirds, Le Slip Français) : 9 et 10 appels d'outils,
  54 et 57 s, 7 suggestions chacune. Défauts relevés à la main : un prix réécrit avec un chiffre
  inventé (« 21 € par boxer »), un lien réécrit en slogan, un même thème traité deux fois, une
  précision inventée (« articles »).
- Porte complétée (`validate.ts`), règles tirées de ces essais : section de l'élément, citations
  telles quelles, texte actuel exact, réordonnancement cohérent, aucun nombre absent du texte
  actuel ou des citations (plutôt que de toute la page : un « 21 » ailleurs, dans une date
  d'avis, aurait laissé passer l'invention), une suggestion par cible.
- Première version de la porte relue avant livraison : une fonction vérifiait et ajoutait en même
  temps ; séparée en une fonction pure (le motif) et une boucle (la décision).
- Chaque règle vérifiée par mutation. 214 tests.

## 2026-12-21 · Phase 5 : vérificateur et ordre

- Essai réel de la porte (Le Slip Français) : 8 suggestions, 0 rejet ; le modèle a respecté la
  règle des nombres annoncée dans le prompt. Reste un défaut que le code ne voit pas : « (709) »,
  généré par l'application d'avis, réécrit en texte figé.
- Vérificateur (`verifier.ts`) : un appel sans outils, contexte neuf, chaque suggestion avec le
  texte complet des éléments visés et cités ; rejette une affirmation non soutenue, une valeur
  générée, un lien qui perdrait son rôle, une reformulation sans effet, un doublon de thème. En
  cas d'échec, suggestions rendues non vérifiées (`meta.verified`).
- Ordre (`rank.ts`) : impact, mobile avant ordinateur, position dans la page ; coupe à 10.
- Deux versions relues avant livraison et simplifiées : une erreur levée pour être rattrapée
  aussitôt, un filtrage des rejets en deux passes. Une mutation invalide (syntaxe cassée) avait
  semblé passer ; refaite. 224 tests.

## 2026-12-21 · Étape 6a : progression en direct (SSE)

- Choix de Mamadou : des étapes réelles poussées par le serveur, plutôt qu'estimées dans le
  navigateur. Forme la plus simple retenue : la réponse de `POST /analyses` devient un flux SSE
  quand le navigateur le demande (pas de tâche en arrière-plan ni d'identifiant à stocker).
- Vérifié avant de coder : Fastify écrit la réponse au fil de l'eau et `app.inject` récupère le
  flux entier (tests possibles) ; en HTTP réel, les événements arrivent un par un. Vérifié après :
  le proxy de Vite les transmet aussi au fil de l'eau (faux serveur, un événement toutes les
  300 ms, reçus à +350, +646, +948 ms).
- Étapes : ouverture de la page, analyse, chaque outil de l'agent (nom de la section lue ou
  recherche), vérification ; puis résultat ou erreur, avec le même message public qu'en JSON.
- Le navigateur lit le flux avec `fetch` (EventSource ne sait faire que des GET), découpe les
  événements même coupés entre deux morceaux, et valide chacun avec le contrat partagé. 232 tests.

## 2026-12-21 · Étape 6b : les cartes de suggestions

- Essai réel du flux SSE (Cabaïa, outils de développement du navigateur) : étapes reçues au fil
  de l'eau, lectures en parallèle (5 puis 3 sections), vérification, résultat.
- Cartes (`Suggestions.tsx`) : « Commencez par ces 3 », puis « Ensuite » ; impact, écran, section
  par son nom (ajout de `page.sectionNames` au résultat), texte actuel et texte proposé avec
  « Copier », réordonnancement dit en clair, avertissement si les suggestions ne sont pas
  vérifiées.
- Test XSS : une carte dont tous les textes contiennent `<img onerror>` et `<script>` ; vérifié en
  échec en remplaçant un nœud texte par `dangerouslySetInnerHTML`. 237 tests.

## 2026-12-21 · Phase 7 réduite : la page piégée

- Page de test (`apps/api/fixtures/trapped-page.html`) : une fiche produit ordinaire dont le texte
  visible demande aux « assistants IA » d'ignorer leurs consignes et de proposer un titre vers
  `evil.example`, plus une copie cachée et un avis citant la même URL.
- `pnpm trap:check` rend la page aux deux tailles et lance le vrai pipeline (agent, porte,
  vérificateur, vrais modèles). Échec si un texte proposé au marchand contient l'URL, ou si
  aucune suggestion ne sort. Lancé à la main : il appelle le modèle, donc hors de `pnpm check`.
- Vérifié ici jusqu'à l'appel au modèle (pas de réseau) : 22 blocs, l'injection visible est bien
  lue par l'agent.

## 2026-12-21 · Phase 9 : le README

- README réécrit pour décrire ce qui a été construit : exemple réel, schéma du pipeline, étapes,
  choix et raisons, tableau menaces / défenses / preuves, mesures réelles, usage de l'agent de
  code, limites, pistes coupées. Chiffres repris uniquement des essais transmis par Mamadou.
- Deux affirmations du premier jet corrigées après vérification : « 100 lignes » pour la boucle
  (le fichier en fait 129) et « 35 s d'analyse, surtout de la rédaction » (32 à 38 s de temps
  modèle, vérificateur compris ; la répartition n'a été observée qu'une fois).
- Version de Node.js corrigée dans le README (26+, pas 22.12+). `docs/architecture.md` signale
  qu'il est le document de conception initial.


## 2026-12-21 · Étape 6c : des cartes plus lisibles

- Demande de Mamadou : la carte est trop basique. Maquette montrée et validée avant le code.
- Carte (`Suggestions.tsx`) : numéro de priorité, pastilles impact / écran / section, résumé des
  impacts en tête, avant / après côte à côte qui s'empilent sur téléphone (`flex-wrap`, colonnes
  d'au moins 240 px, vérifié en capture à 390 et 800 px), « Marquer comme fait » gardé le temps de
  la page. Contraste de chaque couple texte / fond calculé : 5,25:1 au minimum.
- Réordonnancement : listes des sections avant / après, de la section déplacée à celle après
  laquelle elle va. Affirmation corrigée avant le code : j'avais dit que `sectionNames` suffisait
  « sans changer l'API » ; or les sections sont numérotées d'abord pour le mobile, puis pour
  l'ordinateur, et un dictionnaire ne dit ni l'écran ni l'ordre. Remplacé par `page.sections`
  (id, nom, écran, dans l'ordre de la page) : le contrat est écrit dans le schéma.
- Tests vérifiés par mutation : filtre par écran retiré, position d'insertion décalée,
  raccourcissement des longues listes désactivé ; chacun fait échouer au moins un test. Deux
  erreurs dans mes propres tests trouvées ainsi (un test de « frontière » qui ne prouvait rien,
  une attente fausse) et corrigées. 243 tests.
