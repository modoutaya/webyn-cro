# De la page web au PageModel

Code : [`apps/api/src/capture/page-model.ts`](../apps/api/src/capture/page-model.ts) (lecture de
la page), [`apps/api/src/capture/capture.ts`](../apps/api/src/capture/capture.ts) (pilotage du
navigateur) et [`apps/api/src/llm/prompt.ts`](../apps/api/src/llm/prompt.ts) (mise en forme pour
le modèle).

## En une phrase

Le PageModel est la version lisible et vérifiable d'une fiche produit vue sur un téléphone : le
texte visible par le client, découpé en sections nommées, chaque élément avec un identifiant, un
rôle et sa position à l'écran.

## Pourquoi on en a besoin

- **Le HTML brut est trop gros et trop bruité** : des centaines de kilo-octets de scripts et de
  styles pour quelques milliers de caractères de vrai texte, plus du texte caché (menus fermés,
  texte transparent, éventuellement une injection du type « ignore tes instructions »).
- **Une capture d'écran** ne donne pas le texte exact et ne se vérifie pas par le code.
- **Le code doit vérifier chaque suggestion.** Quand le modèle propose « réécrire `e35` », le
  code contrôle que `e35` existe et que le texte cité est bien le sien. Il faut des identifiants.
- **Le marchand ne peut que réécrire un texte, modifier un bouton ou réordonner des sections.**
  Le PageModel découpe la page exactement en ces termes.

## À quoi ça ressemble

Extrait réel de Le Slip Français, tel que le modèle le reçoit (lignes `…` retirées pour
raccourcir ; les prix sont en francs CFA, le site choisissant la devise selon l'adresse IP).

```
## s3 "En-tête"
[e4 button] Navigation | [e5 button] 7 | [e6 link] Logo Le Slip Français- Fabriqué En France (Bleu Marine) | [e7 link] Rechercher
[e8 button] Connexion | [e9 link] Panier 0
## s4 "Lot de 3 boxers en coton"
[e10 button] Ouvrir le média 1 dans une fenêtre modale
[e11 link] 4,4/5 | [e12 link] (709)
[e13 heading] Lot de 3 boxers en coton
[e14 text] Boxers Marine Bleu Jean Noir
[e15 text] CFA46,800 | [e16 text] CFA55,800
[e17 button] Livraison Noël Garantie en France *i
[e18 text] -5% dès 2 | [e19 text] -10% dès 3 | [e20 text] -15% dès 4 | [e21 text] -20% dès 5
…
```

- `## s4 "…"` ouvre une section, avec son nom.
- `[e13 heading]` : identifiant de l'élément et son rôle (`heading` titre, `button` bouton,
  `link` lien, `option` choix dans un sélecteur, `text` texte).
- `|` sépare des éléments **côte à côte à l'écran** : c'est ce qui montre au modèle que S, M, L…
  sont les options d'un même choix.

## Le chemin, étape par étape

```mermaid
flowchart TD
    A[URL] --> B[1. Rendu dans Chromium<br/>profil téléphone,<br/>après vérification de l'adresse]
    B --> C[2. Défilement jusqu'en bas<br/>puis retour en haut]
    C --> D[3. Blocs de texte visibles<br/>un seul passage, ordre de lecture]
    D --> E[4. Sections<br/>ouvrir main et ce qui l'enveloppe]
    E --> F[5. Noms, rôles, positions, identifiants]
    F --> G[6. Mise en forme pour le modèle<br/>une ligne par rangée visuelle]
```

Les étapes 1 et 2 sont dans `capture.ts`, les étapes 3 à 5 dans `page-model.ts` (fonction
`readRenderedPage`, exécutée dans le navigateur), l'étape 6 dans `prompt.ts`.

### 1. Rendu

Le code vérifie d'abord que l'adresse demandée est publique (pas une adresse interne) et sur un
port web. Chromium ouvre ensuite la page avec le profil iPhone 13 de Playwright, en langue
française, puis attend que le réseau se calme (10 s au plus). Seul l'écran de téléphone est lu : la plupart des clients achètent sur
téléphone, et lire aussi l'écran d'ordinateur doublait la capture et le texte envoyé au modèle,
avec les mêmes textes sous deux identifiants.

### 2. Défilement

La page défile d'un **demi-écran** toutes les **300 ms** jusqu'en bas (40 pas au plus, pour les
pages sans fin), puis remonte en haut.

**Pourquoi :** beaucoup de thèmes font apparaître le contenu quand il entre à l'écran, ou le
chargent à ce moment-là. Sur Allbirds, sans défilement, 4 sections sur 10 étaient invisibles.

**Pourquoi ce pas et cette pause :** sur Le Slip Français (23 éléments animés), un écran toutes
les 150 ms n'en faisait apparaître aucun, car l'animation ne démarre que si l'élément reste assez
longtemps dans l'écran. Un demi-écran toutes les 300 ms les fait apparaître presque tous (16 à
18 sur 18 selon le chargement). Le défilement prend environ 5 s sur cette page.

### 3. Les blocs de texte

Un **bloc** est un morceau de texte que le client voit comme un tout : un titre, un prix, un
paragraphe, un bouton.

Le code parcourt la page **une seule fois**, dans l'ordre de lecture. Chaque texte visible est
rangé dans le premier élément au-dessus de lui qui **occupe sa propre place** à l'écran, et non
un simple morceau de ligne (affichage `inline…`, ou bloc placé dans un tel morceau, comme les
titres animés mot par mot du Slip Français).

**Pourquoi l'affichage réel plutôt qu'une liste de balises (`p`, `h1`, `li`…) :** sur les 3 pages
cibles, une liste de balises perdait 9 à 12 % du texte visible, **dont le prix sur les trois
pages**, car les prix, les libellés « Taille » et les notes d'avis sont dans des `<span>` et des
`<div>`.

Règles complémentaires, chacune pour un cas observé :

| Règle | Cas réel |
| --- | --- |
| Un bouton ou une option de sélecteur (`<label>`) est toujours un seul bloc | `<button><div>Ajouter</div></button>` sur Cabaïa ; tailles S, M, L… sur Le Slip Français |
| Un lien affiché comme une boîte est un bloc ; un lien dans une phrase reste dans la phrase | pastilles de couleur ; « Voir le guide des tailles inclus » |
| Un `<br>` compte comme une espace | « TOP<br>VENTES » |
| Un contrôle sans texte visible prend son libellé (`aria-label`, `title`, texte de son image), jamais une adresse ni du code | icônes de l'en-tête ; une image encodée et le CSS d'un bouton en chargement écartés (Cabaïa) |

**Ce qui est exclu**, car invisible pour le client : `display:none`, `visibility:hidden`,
opacité 0, éléments de 1 pixel, éléments hors de l'écran sur le côté (tiroirs fermés), scripts,
styles, champs de saisie, et **ce qu'un parent découpe entièrement** (un parent dont `overflow`
coupe ce qui dépasse, et dont l'élément sort complètement). Cette dernière règle retire la
fenêtre de recherche fermée de Cabaïa (20 textes), la fin d'une description repliée sur Le Slip
Français et les diapositives de carrousel hors cadre. Deux exceptions vérifiées : `<body>` ne
découpe pas (sans cette exception, 75 textes du pied de page du Slip Français disparaissaient),
et un élément `fixed` échappe à ses parents.

Le texte est lu **tel qu'il est écrit** dans la page, sans la mise en majuscules faite par le CSS :
c'est le texte que le marchand retrouve dans son interface d'administration.

### 4. Les sections

Une **section** est une grande partie de la page que le marchand peut déplacer.

Règle : on part de `<body>` et on **ouvre** `<main>`, tout élément qui contient `<main>`, et
l'enveloppe unique qui entoure toute la page. Chaque autre enfant visible est une section. Sur
les 3 pages, cette règle retrouve exactement les sections du thème Shopify, celles que le
marchand réordonne dans l'éditeur de thème :

| Page | Où sont les sections | Sans la règle |
| --- | --- | --- |
| Le Slip Français | `body > div#PageContainer > main > sections` | une seule section : « 9 suggestions sur 9 dans la même section » |
| Allbirds | `body > main > sections` | correct |
| Cabaïa | `body > sections` (pas de `<main>`) | correct |

Une section sans aucun texte (une image seule, une vidéo) est écartée.

### 5. Noms, rôles, positions et identifiants

**Nom d'une section**, dans l'ordre de préférence : « En-tête » ou « Pied de page » pour l'en-tête
(`<header>`) et le pied de page (`<footer>`) du site ; le texte de son premier titre (`h1` à
`h3`) ; sinon le texte de son premier bloc, car les titres visuels sont souvent des paragraphes
stylés (« COMPOSITION » sur Le Slip Français).

**Rôle d'un bloc**, d'après l'élément qui l'entoure : `button`, `heading`, `option` (`<label>`,
bouton radio, liste de choix), `link`, sinon `text`. Un bloc dont tout le texte est un seul lien
est aussi un `link`.

**Position** : la boîte de chaque bloc et de chaque section, en pixels depuis le haut de la page,
mesurée page remise tout en haut.

**Premier écran** : un bloc est marqué « premier écran » quand il est entièrement visible sans
défiler (390 × 664 pixels). Comme la position est mesurée page en haut, un élément fixé à l'écran
garde sa place à l'écran, où qu'il soit dans le code de la page : une barre d'achat fixée en bas
de l'écran, comme celle du Slip Français, est marquée même si elle vient en dernier dans le HTML
(vérifié par un test). C'est
pour cela que chaque bloc porte sa marque, plutôt qu'une seule ligne « fin du premier écran »
insérée dans le texte, qui dépendrait de l'ordre.

**Bouton désactivé** : un bouton qu'on ne peut pas encore cliquer est marqué, par exemple « Select
a size » sur Allbirds tant qu'aucune taille n'est choisie.

Le modèle reconnaît lui-même le prix et le bouton d'achat dans le texte : le code lui dit ce qui
est visible, pas ce qui est le prix.

**Identifiants** : `e1`, `e2`… pour les blocs, `s1`, `s2`… pour les sections, dans l'ordre de la
page.

### 6. Mise en forme pour le modèle

`renderPageContent` écrit la page section par section, chaque bloc avec son étiquette :
`[e13 text, first screen]`, `[e20 button, disabled]`. Le plan de la page indique les sections qui
ont au moins un bloc sur le premier écran. Deux blocs consécutifs vont sur la même
ligne quand ils sont **côte à côte** : leurs hauteurs se chevauchent et le second commence là où
le premier finit. Les noms et les textes viennent de la page, donc de tiers : ils sont placés dans
un bloc de données délimité et marqué comme non fiable, dont la page ne peut pas sortir.

## Les limites

Aucune ne fait échouer une analyse, mais chacune peut dégrader une suggestion.

- **Tailles maximales** : 300 caractères par bloc, 400 blocs par page (le modèle est prévenu si la
  page est coupée), 80 caractères par nom de section.
- **Une part d'aléa** : une animation qui démarre trop tard peut laisser un élément invisible.
  Deux captures de la même page peuvent donc différer un peu.
- **Deux liens collés** sans espace dans le HTML se lisent comme un seul mot (« Shop MenShop
  Women »). Cas rare, gardé tel quel pour ne pas compliquer le code.
- **Les fenêtres qui couvrent la page** (bannière de cookies, choix du pays) ne sont pas fermées :
  elles sont lues comme une section.
- **L'écran d'ordinateur n'est pas lu** : un problème qui n'existe que là n'est pas vu.
- **Un seul écran de référence** (390 × 664) : sur un téléphone plus grand ou plus petit, la
  limite du premier écran est ailleurs. Un élément caché par une bannière reste marqué visible.

## Comment c'est vérifié

- **Tests** (`page-model.test.ts`) : des pages HTML locales qui reproduisent les structures
  observées sur les 3 sites (prix dans des `<span>`, section enveloppée, `<h1>` qui contient un
  `<div>`, options sur une même ligne, icônes sans texte, texte caché sous toutes ses formes,
  limite de 400 blocs).
- **Défilement** (`capture.test.ts`) : un texte qui n'apparaît qu'en entrant à l'écran ; le test
  échoue si on retire le défilement.
- **Sur les vraies pages** : `pnpm capture:check` sur les [pages cibles](target-pages.md).
