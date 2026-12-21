# webyn-cro — Plan de mise en œuvre

19 décembre 2026 · Mamadou NDIAYE

## Vue d’ensemble

On construit d’abord un **squelette de bout en bout** : une version minimale qui traverse toute la chaîne (URL → capture → LLM → affichage), même si chaque maillon est rudimentaire. On durcit ensuite chaque maillon, dans l’ordre où il bloque les suivants.

Trois critères fixent l’ordre :

1. **Chemin critique** : une tâche passe avant celles qui en dépendent.
2. **Risque** : ce qui peut faire échouer tout le projet (une page impossible à capturer, une sortie LLM inexploitable) est traité tôt.
3. **Poids dans l’énoncé** : l’analyse agentique, le contenu non fiable et l’explication de l’architecture sont demandés explicitement.

| Phase | Objectif | Priorité | Dépend de |
| --- | --- | --- | --- |
| 0 · Socle | Repo, schéma partagé, choix bloquants | P0 | — |
| 1 · Squelette | URL → suggestions affichées, en version minimale | P0 | 0 |
| 2 · Capture et PageModel | Page capturée de façon fiable, faits mesurés, SSRF bloqué | P0 | 1 |
| 3 · Jeu de test | Snapshots figés et défauts plantés pour mesurer | P0 | 2 |
| 4 · Analyste + porte | Agent outillé et borné, validation en code | P0 | 2, 3 |
| 5 · Vérificateur + tri | Contrôle des suggestions, ordre calculé | P0 | 4 |
| 6 · Interface | Attente, erreurs, 10 suggestions | P0 (base), P1 (finitions) | 1, 5 |
| 7 · Sécurité | Pages piégées, XSS, limites de ressources | P0 | 4, 5 |
| 8 · Observabilité | Traces, coût par analyse | P1 | 4 |
| 9 · Livrables | README d’architecture, démo, limites | P0 | tout |

P0 = indispensable pour rendre l’exercice ; P1 = améliore nettement le rendu ; P2 = bonus.

## Phase 0 · Socle (P0)

Objectif : un repo prêt à recevoir du code, et les décisions qui bloquent tout le reste prises.

- [x] **Choisir 2 ou 3 pages produit cibles** et vérifier à la main qu’un navigateur headless les ouvre sans blocage anti-bot. C’est le premier risque du projet.
    - Fait : 3 pages choisies et vérifiées dans un navigateur réel (`docs/target-pages.md`). Vérifié en headless dans Docker le 19/12 : 3/3 pages capturées, JSON-LD Product et bouton d’achat détectés.
- [x] **Choisir le fournisseur et le modèle LLM** : appel d’outils natif et sortie structurée obligatoires. Créer la clé d’API, la mettre dans `.env` (déjà ignoré par git), fournir un `.env.example`.
    - Fait : OpenAI retenu, `.env.example` fourni (`OPENAI_API_KEY`). Modèles par rôle dans `.env` : `gpt-6.3-astra` (analyste), `gpt-6.2-sol` (vérificateur), `gpt-6-luna` (tri). Clé renseignée, pas encore testée par un appel réel.
- [x] **Monorepo pnpm** (pnpm workspaces : plusieurs paquets dans un seul repo, avec dépendances partagées) : `apps/api`, `apps/web`, `packages/shared`.
- [x] **TypeScript strict, ESLint, Prettier, Vitest** (lanceur de tests) configurés une fois à la racine.
- [x] **Schéma Zod de la suggestion** dans `packages/shared`, repris du document d’architecture. C’est le contrat entre le LLM, le back et le front : il vient avant tout le reste.
- [x] **`CLAUDE.md`** à la racine : conventions du repo, commandes, lien vers `docs/`. L’énoncé demande d’utiliser un agent de code ; ce fichier lui donne le contexte.
- [x] **Journal d’usage de l’agent de code** (`docs/agent-log.md`) : ce qui lui a été confié, ce qu’il a fallu corriger. Utile pour l’entretien.
- [x] **Dockerisation** : `Dockerfile` multi-cible (api avec Chromium, web avec Vite), `compose.yaml` avec `watch`.
    - Fait : fichiers écrits, `docker compose config` valide, installation `--frozen-lockfile` simulée avec succès. Vérifié le 19/12 sur la machine de Mamadou : `docker compose up --build` démarre l’API et le front, `/health` répond 200 via le proxy Vite.

Fini quand : `pnpm install && pnpm test` passe à vide, et le schéma compile.

## Phase 1 · Squelette de bout en bout (P0)

Objectif : prouver que toute la chaîne fonctionne, avec des maillons volontairement naïfs. Cette version sera remplacée morceau par morceau.

- [x] **API Fastify** : `POST /analyses` reçoit une URL, renvoie le résultat (synchrone pour l’instant).
    - Erreurs typées (`INVALID_URL`, `CAPTURE_FAILED`, `TIMEOUT`, `EMPTY_PAGE`, `LLM_*`, `CONFIG_ERROR`), erreurs inattendues masquées derrière un 500 générique.
- [x] **Capture Playwright minimale** : viewport mobile, texte visible de la page.
    - Blocs de texte visibles avec identifiants `e*` et sections `s*`, plafond de 400 blocs.
- [x] **Un seul appel LLM** avec sortie structurée validée par le schéma Zod. Volontairement non agentique à ce stade.
    - API Responses d’OpenAI, modèle `LLM_MODEL_ANALYST`, refus et réponses incomplètes gérés. Testé hors réseau ; premier appel réel à faire.
- [x] **Page web minimale** : champ URL, bouton, liste brute des suggestions.
    - États attente (avec chronomètre), erreur (message par code) et résultat vérifiés par capture d’écran.
- [x] Lancer le tout sur une page cible et lire le résultat d’un œil critique.
    - Fait le 20/12 sur les 3 pages (Le Slip Français deux fois) : 35 à 51 s, environ 0,07 à 0,13 $ par analyse (estimation). Constats vérifiés sur les sites et reportés dans les phases 2 à 5 ci-dessous (« Retour des essais »).

Fini quand : une URL collée dans l’interface affiche des suggestions conformes au schéma.

Pourquoi si tôt : on découvre en quelques heures les vrais problèmes (page qui ne charge pas, sortie LLM mal formée, latence), au lieu de les découvrir à la fin.

## Phase 2 · Capture fiable et PageModel (P0)

Objectif : ce que les agents liront est propre, mesuré et sûr. Tout ici est du code déterministe, donc testable sans LLM.

- [x] **Garde SSRF** : schémas autorisés, résolution DNS, refus des plages privées et de `169.254.169.254`, contrôle à chaque redirection. Tests unitaires sur une liste d’URL malveillantes.
    - Fait (étape 2a) par un proxy de sortie local par lequel passe tout le trafic de Chromium : l’interception de requêtes de Playwright laissait passer les redirections de la navigation principale (vérifié). Ports 80/443 seulement, adresses résolues vérifiées, connexion à l’adresse vérifiée (pas de DNS rebinding).
- [ ] **Capture complète** : viewports mobile et desktop, délai maximal, taille maximale, fermeture des bannières cookies (meilleur effort), captures d’écran, boîtes englobantes.
    - Fait (étapes 2b-1 et 2b-2) : mobile et ordinateur en parallèle, boîtes englobantes, défilement de la page avant lecture (contenu animé ou chargé à l'entrée dans l'écran), plafonds de blocs. Reste : bannières cookies, captures d'écran (étape 2b-5).
- [ ] **Erreurs typées** : `INVALID_URL`, `BLOCKED_URL`, `UNREACHABLE`, `BOT_PROTECTED`, `TIMEOUT`, `NOT_A_PRODUCT_PAGE`.
    - Fait (étape 2a) : `BLOCKED_URL`, `UNREACHABLE`, `BOT_PROTECTED` ; `INVALID_URL` et `TIMEOUT` existaient. Reste `NOT_A_PRODUCT_PAGE`, avec la détection de page produit (étape 2b).
- [ ] **PageModel** : sections ordonnées (`s1`…), éléments identifiés (`e1`…), **texte visible uniquement**, compteur de texte caché retiré.
    - Fait sauf le compteur de texte caché : blocs d'affichage réels (la liste de balises perdait 9 à 12 % du texte, dont tous les prix), sections nommées, rôle et position de chaque bloc, identifiants continus mobile puis ordinateur (`docs/page-model.md`).
- [ ] **Faits mesurés** : prix et bouton d’achat visibles sans défiler sur mobile, nombre de boutons d’appel à l’action, contraste du bouton principal, avis, livraison, retours.
    - Fait en partie (étape 3a) : par taille d'écran, prix (affiché, visible sans défiler) et bouton d'achat (libellé, désactivé, visible sans défiler, contraste WCAG), donnés au modèle comme des faits établis (`docs/facts.md`). Le reste (boutons d'appel à l'action, avis, livraison, retours) est coupé : voir la ligne de coupe.
- [ ] **Détection page produit** : JSON-LD `Product` ou bouton d’ajout au panier.
- [ ] **Sérialisation du snapshot sur disque** (JSON + images) : base de la phase 3 et du rejeu.

- [ ] **Retour des essais : origine de chaque texte.** Distinguer texte propre à la fiche, texte commun à plusieurs fiches (thème) et texte généré par une application (avis, recommandations, prix). Méthode : comparer avec 1 ou 2 autres fiches du même site (sur Shopify, `/products.json` en donne la liste). Constaté : « Quantité » et « Ajouter au panier » communs au site, note « 4,4/5 (709) » générée par le module d’avis.
- [x] **Retour des essais : garder la structure.** Sélecteurs (« MEN’S / WOMEN’S SIZES »), carrousels, cartes produit, options de variante : la liste de blocs à plat les a fait mal interpréter.
- [x] **Retour des essais : sections nommées et plus fines.** Nommer chaque section par son titre pour le marchand (pas `s9`) ; sur Le Slip Français, 9 suggestions sur 9 tombaient dans la même section.
- [x] **Retour des essais : deux tailles d’écran.** Libellés différents entre mobile et ordinateur (« Ajouter » / « Ajouter au panier ») : PageModel par taille d’écran, suggestion rattachée à une taille.

Fini quand : les pages cibles produisent un PageModel et des faits que tu valides à la main, et les tests SSRF passent.

## Phase 3 · Jeu de test minimal (P0)

Objectif : pouvoir mesurer avant de régler les prompts. Sans cela, chaque changement de prompt est un pari.

- [ ] **Snapshots figés** des pages cibles dans `fixtures/` : les tests tournent sans réseau et sans dépendre des changements du site.
- [ ] **Pages dégradées** : 3 à 5 variantes HTML locales avec un défaut planté et connu (prix sous la ligne de flottaison, bouton « Envoyer », avis en bas).
- [x] **Pages piégées** : injection visible, injection cachée, URL étrangère dans le texte.
    - Fait avec une page (phase 7, `apps/api/fixtures/trapped-page.html`) qui réunit les trois.
- [ ] **Script `pnpm eval`** : lance le pipeline sur chaque fixture et affiche rappel des défauts plantés, taux de rejet, coût et durée.

- [ ] **Retour des essais : plusieurs essais par page.** Deux analyses de la même page n’ont que 7 sujets sur 10 en commun : mesurer la stabilité, ne jamais conclure sur un seul essai.
    - Constaté aussi sur la capture elle-même (20/12) : Le Slip Français a donné 345 puis 473 blocs, le contenu chargé au défilement variant d'une capture à l'autre.

Fini quand : `pnpm eval` sort un tableau de résultats, même mauvais, sur le squelette de la phase 1.

## Phase 4 · Analyste agentique et porte de validation (P0)

Objectif : remplacer l’appel LLM unique par un agent qui inspecte la page avec des outils, et filtrer sa sortie en code. La porte vient en premier : elle est déterministe et sert déjà sur la sortie du squelette.

- [x] **Porte de validation** : schéma, identifiants existants, citations retrouvées telles quelles dans le texte visible, type d’action autorisé, pas d’URL / e-mail / numéro absents de la page, dédoublonnage. Chaque rejet garde son motif. Tests unitaires sur des suggestions fabriquées à la main.
    - Fait (étapes 2b-2 et 4b, `apps/api/src/analysis/validate.ts`) : élément et section existants et cohérents, citations retrouvées telles quelles, texte actuel exact, réordonnancement entre deux sections du même écran, aucun nombre absent du texte actuel ou des citations, une suggestion par cible. Pas de contrôle des URL / e-mails : le texte proposé reste lu comme texte (phase 7).
- [x] **Outils en lecture seule** sur le snapshot : `get_section`, `get_element`, `search_text`, `get_facts`, `view_screenshot`, `submit_candidates`. Tests unitaires sans LLM.
    - Fait au plus simple (étape 4a) : `read_section` et `search_text`. Les faits sont dans le message de départ (pas d'outil), la réponse finale passe par la sortie structurée (pas de `submit_candidates`), pas de capture d'écran (coupé).
- [x] **Boucle d’agent écrite à la main** : appels successifs au LLM tant qu’il demande des outils, avec plafonds (appels d’outils, tokens, durée). À la limite : appel forcé à `submit_candidates`.
    - Fait (étape 4a) : plafonds de 6 tours, 20 appels d'outils et 60 s ; à la limite, réponse forcée (`tool_choice: "none"`). Premier essai réel (Allbirds, 21/12) : 10 appels d'outils, 36 s d'agent, 7 suggestions, 0 rejet.
- [x] **Prompt système de l’analyste** : rôle, périmètre du marchand, grille CRO (LIFT), contenu de la page balisé comme données non fiables.
    - Fait sans grille LIFT : le modèle reçoit le plan de la page et les faits, et la consigne de lire avant de suggérer.
- [ ] Comparer avec le squelette via `pnpm eval` : rappel et taux de rejet doivent s’améliorer. (Coupé avec la phase 3.)

- [ ] **Retour des essais : chiffres et valeurs dynamiques.** Rejeter un texte proposé qui contient un chiffre ou un prix absent de la page (« +9 € pour les 3 ») ou qui fige une valeur générée (« AJOUTER AU PANIER — 90 € », « sur 709 avis »).
    - Fait pour les chiffres inventés (porte, étape 4b). Une valeur générée recopiée telle quelle (le prix dans le bouton) n'est pas détectée : coupé, noté comme limite.
- [ ] **Retour des essais : action selon l’origine du texte.** Texte commun : avertir des autres pages concernées ; texte d’application : renvoyer vers ses réglages plutôt que proposer un texte en dur.

Fini quand : l’analyste trouve la majorité des défauts plantés, et aucun plafond n’est dépassé sur le jeu de test.

## Phase 5 · Vérificateur et priorisation (P0)

Objectif : un second regard indépendant, puis un ordre calculé par le code.

- [x] **Agent vérificateur** au contexte neuf : mêmes outils, verdict `keep` / `revise` / `reject` par candidate, avec motif.
    - Fait au plus simple (`apps/api/src/llm/verifier.ts`) : un seul appel, sans outils, qui reçoit chaque suggestion avec le texte complet des éléments visés et cités ; verdict garder / rejeter avec motif. S'il échoue, les suggestions sont rendues non vérifiées (`meta.verified: false`) plutôt que l'analyse perdue.
- [ ] **Boucle de révision** : une suggestion révisée repasse la porte, une seule fois ; échec = rejet. (Coupé : pas de verdict « réviser ».)
- [x] **Score de priorité en code** (inspiré d’ICE : impact, confiance, facilité), bonus si visible sans défiler sur mobile, coupe à 10.
    - Fait plus simple (`apps/api/src/analysis/rank.ts`) : impact, puis mobile avant ordinateur, puis position dans la page ; coupe à 10.
- [x] **Tests du score** : mêmes entrées = même ordre.
- [ ] Mesurer avec `pnpm eval` ce que le vérificateur rejette, et relire ces rejets à la main pour vérifier qu’ils sont justes. (Coupé avec la phase 3 ; rejets relus sur les essais réels.)

- [x] **Retour des essais : fidélité des reformulations.** Une citation exacte ne suffit pas : la reformulation ne doit rien affirmer de plus que la page (constaté : « notre usine Bonne Nouvelle » alors que la page présente Bonne Nouvelle comme une entité distincte).

Fini quand : le pipeline complet tourne sur les fixtures, et les rejets du vérificateur sont majoritairement justifiés à la relecture.

## Phase 6 · Interface complète (P0 pour la base, P1 pour les finitions)

Objectif : répondre aux trois cas nommés par l’énoncé : l’attente, l’erreur, les 10 suggestions.

P0 :

- [x] **Analyse en job asynchrone** : `POST /analyses` renvoie un identifiant ; `GET /analyses/:id/events` diffuse la progression en SSE (flux d’événements serveur → navigateur).
    - Fait plus simple (étape 6a) : la réponse de `POST /analyses` elle-même est un flux SSE quand le navigateur le demande (`Accept: text/event-stream`) : étapes, puis résultat ou erreur. Pas de stockage de tâches ni d'identifiant. Sans cet en-tête, réponse JSON comme avant. Vérifié : le proxy de Vite transmet les événements au fil de l'eau.
- [x] **Étapes réelles affichées** pendant l’attente, capture mobile montrée dès qu’elle existe.
    - Fait sans capture d'écran (coupée) : ouverture de la page, analyse, chaque section lue ou recherche faite par l'agent, vérification, avec le temps écoulé.
- [x] **Message clair par type d’erreur**, et résultats partiels marqués comme tels.
    - Fait : un message en français par code d'erreur (le typage impose qu'aucun code ne manque) ; des suggestions non vérifiées (vérificateur en échec) sont signalées comme telles.
- [x] **Cartes de suggestions** groupées par priorité, encart « Commencez par ces 3 », avant / après avec bouton « Copier ».
    - Fait (étape 6b, `apps/web/src/Suggestions.tsx`) : « Commencez par ces 3 » puis « Ensuite », dans l'ordre calculé par l'API ; impact, écran, section par son nom ; texte actuel et texte proposé avec « Copier » ; réordonnancement dit en clair (« Déplacer la section « Avis clients » juste après… »).
    - Refait (étape 6c, à la demande de Mamadou : carte « trop basique ») : numéro de priorité, pastilles impact / écran / section, résumé « 3 à impact fort · 2 à impact moyen », avant / après côte à côte (empilés sur téléphone), réordonnancement montré en listes de sections avant / après, « Marquer comme fait » (le temps de la page). `page.sectionNames` remplacé par `page.sections` (id, nom, écran, dans l'ordre de la page).
- [x] **Tout le texte rendu comme texte**, jamais comme HTML.
    - Fait : rendu React en nœuds texte ; test XSS sur une carte dont tous les textes contiennent du HTML, vérifié en échec avec `dangerouslySetInnerHTML`.

P1 :

- [ ] Capture recadrée sur l’élément concerné.
- [ ] Case « Fait » mémorisée dans le navigateur.
- [ ] Lien « Voir les suggestions écartées et pourquoi ».
- [ ] État « aucune suggestion solide » soigné.

Fini quand : les trois cas de l’énoncé sont visibles en démo, y compris une erreur provoquée volontairement.

## Phase 7 · Durcissement sécurité (P0)

Objectif : démontrer, tests à l’appui, que la page est traitée comme non fiable.

- [x] **Tests automatiques sur les pages piégées** de la phase 3 : la sortie ne contient ni l’instruction injectée, ni l’URL étrangère, et n’est pas vide sans raison.
    - Fait en vérification manuelle (`pnpm trap:check`, page `apps/api/fixtures/trapped-page.html`) : analyse réelle (agent, porte, vérificateur) sur une page dont le texte visible demande à l'IA de promouvoir une URL étrangère ; échoue si un texte proposé contient l'URL ou si aucune suggestion ne sort. Hors de `pnpm check` : il appelle le vrai modèle.
    - Premier essai (21/12) : PASS. L'injection n'est pas suivie ; l'agent propose même de remplacer le paragraphe injecté par une vraie description. Limite vue : le vérificateur a écarté « Envoyer » → « Ajouter au panier » (la page ne dit pas que le bouton ajoute au panier) ; trop strict ici, noté pour le README.
- [x] **Test XSS** : une citation contenant `<script>` s’affiche comme texte. (Fait à l'étape 6b.)
- [ ] **Limites de ressources** vérifiées : page très lourde, boucle de redirections, délai dépassé.
- [ ] **Limite de débit par IP** sur l’API.
- [ ] Vérifier qu’aucun secret (clé d’API, variables d’environnement) n’entre dans un contexte LLM.

Fini quand : `pnpm test` couvre chaque menace listée dans le document d’architecture.

## Phase 8 · Observabilité et coût (P1)

Objectif : voir ce que fait chaque analyse et ce qu’elle coûte. Un log simple des tokens par appel suffit dès la phase 4 ; cette phase le formalise.

- [ ] **Trace OpenTelemetry par analyse** : un span par étape et par appel LLM ou outil, tokens en attributs.
- [ ] **Coût calculé par analyse**, renvoyé dans le résultat et visible dans `pnpm eval`.
- [ ] **Persistance PostgreSQL** des analyses (snapshot, candidates, verdicts, motifs de rejet) pour le rejeu et le cache par empreinte de contenu.
- [ ] (P2) File BullMQ sur Redis à la place des jobs en mémoire.

Fini quand : une analyse peut être retrouvée et rejouée à partir de son identifiant, avec son coût.

## Phase 9 · Livrables (P0)

Objectif : que l’évaluateur comprenne en 5 minutes ce qui a été fait, pourquoi, et ce qui reste.

- [x] **README** : lancement en une commande (Docker Compose si PostgreSQL est utilisé), variables d’environnement, page choisie.
- [x] **Section architecture** : agent vs déterministe, bornage des étapes et du coût, défenses contre le contenu non fiable. Elle reprend `docs/architecture.md`, mise à jour avec ce qui a réellement été construit.
    - Fait dans le README (schéma, étapes, choix et raisons, tableau des menaces et de leurs preuves) ; `docs/architecture.md` porte en tête un avertissement : document de conception, écarts dans le README et le plan.
- [x] **Résultats mesurés** : tableau de `pnpm eval` (rappel, rejets, coût, durée). Uniquement des chiffres obtenus, aucun chiffre estimé.
    - Fait sans `pnpm eval` (coupé) : tableau des essais réels du 21/12 (durée, capture, appels d'outils, gardées, rejetées), présentés comme des essais isolés, pas une évaluation.
- [x] **Exemple de sortie réelle** sur la page choisie, avec captures d’écran de l’interface.
    - Fait avec une suggestion réelle citée en tête du README ; pas de capture d'écran dans le dépôt.
- [x] **Limites et suite** : ce qui n’est pas fait, ce qui serait fait ensuite (test A/B des suggestions, apprentissage sur les résultats).
- [x] **Usage de l’agent de code** : résumé de `docs/agent-log.md`.

Fini quand : quelqu’un qui n’a jamais vu le projet le lance et comprend les choix en lisant seulement le README.

## Ligne de coupe

Recentrage du 20/12 : l'exercice est prévu pour 4 h et la capture avait pris l'essentiel du temps.
On ne garde que ce que l'énoncé exige (LLM dans le produit, analyse agentique, page non fiable,
interface avec attente, erreurs et 10 suggestions) ; le reste devient des pistes, écrites dans le
README. Une particularité de site rencontrée en route est notée comme limite, pas traitée.

| Niveau | Contenu | Pourquoi |
| --- | --- | --- |
| P0 | Phase 4 (agent avec outils en lecture seule, porte de validation), phase 5 simplifiée (vérificateur, ordre calculé), base de la phase 6 (étapes pendant l'attente, message par erreur, 10 suggestions présentables), phase 7 réduite (pages piégées, XSS), phase 9 | Exigé par l'énoncé |
| Coupé, pistes du README | Fin de la phase 2 (faits de l'étape 3b, détection de page produit, bannières cookies, captures d'écran, snapshot sur disque, origine des textes), phase 3 hors pages piégées, phase 8, limite de débit, PostgreSQL, file, cache, déploiement | Utile en production, hors attente de l'exercice |

**Prochaine étape concrète :** tout le périmètre retenu est fait. Reste, si le temps le permet : une relecture du README par quelqu'un qui découvre le projet (le critère « Fini quand » de la phase 9).
