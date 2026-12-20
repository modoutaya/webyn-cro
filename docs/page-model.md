# De la page web au PageModel

Code : [`apps/api/src/capture/page-model.ts`](../apps/api/src/capture/page-model.ts) (lecture de
la page), [`apps/api/src/capture/capture.ts`](../apps/api/src/capture/capture.ts) (pilotage du
navigateur) et [`apps/api/src/llm/prompt.ts`](../apps/api/src/llm/prompt.ts) (mise en forme pour
le modèle).

## En une phrase

Le PageModel est la version lisible et vérifiable d'une fiche produit, en mobile et sur
ordinateur : le texte visible par le client, découpé en sections nommées, chaque élément avec un
identifiant, un rôle et sa position à l'écran.

## Pourquoi on en a besoin

Le modèle peut analyser une capture d'écran, mais elle ne suffit pas, et le HTML brut non plus.

- **Le HTML brut est trop gros et trop bruité** : des centaines de kilo-octets de scripts et de
  styles pour quelques milliers de caractères de vrai texte. Il contient aussi du texte caché
  (menus fermés, texte transparent, éventuellement une injection du type « ignore tes
  instructions »).
- **Une capture d'écran** ne donne pas le texte exact (erreurs de lecture possibles) et ne se
  vérifie pas par le code. Sur toute la hauteur d'une page mobile, elle devient une image trop
  longue pour que le petit texte reste lisible.
- **Le code doit vérifier chaque suggestion.** Quand le modèle propose « réécrire `e35` », le
  code contrôle que `e35` existe et que le texte cité est bien le sien. Il faut des identifiants.
- **Le marchand ne peut que réécrire un texte, modifier un bouton ou réordonner des sections.**
  Le PageModel découpe la page exactement en ces termes.

La capture d'écran (étape 5 de la phase 2b) complète le PageModel : elle montre ce que le texte ne
dit pas, comme la mise en page, les couleurs et les images.

## À quoi ça ressemble

Extrait réel, Le Slip Français en mobile, tel que le modèle le reçoit. Les lignes `…` remplacent
des lignes retirées pour raccourcir ; les prix sont en francs CFA, car le site choisit la devise
selon l'adresse IP du navigateur utilisé pour l'essai.

```
# Mobile (phone screen)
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
[e28 text] Taille | [e29 button] Trouver ma taille idéale
…
# Desktop (computer screen)
…
```

- `# Mobile` et `# Desktop` séparent les deux tailles d'écran.
- `## s4 "…"` ouvre une section, avec son nom.
- `[e13 heading]` : identifiant de l'élément et son rôle (`heading` titre, `button` bouton,
  `link` lien, `option` choix dans un sélecteur, `text` texte).
- `|` sépare des éléments **côte à côte à l'écran**. C'est ce qui montre au modèle que S, M, L…
  sont les options d'un même choix.

## Le chemin, étape par étape

```mermaid
flowchart TD
    A[URL] --> B[1. Rendu dans Chromium<br/>mobile et ordinateur en parallèle,<br/>derrière le proxy de sortie]
    B --> C[2. Défilement jusqu'en bas<br/>puis retour en haut]
    C --> D[3. Blocs de texte visibles<br/>un seul passage, ordre de lecture]
    D --> E[4. Sections<br/>ouvrir main et ce qui l'enveloppe]
    E --> F[5. Noms, rôles, positions]
    F --> G[PageModel<br/>les deux tailles, identifiants continus]
    G --> H[6. Mise en forme pour le modèle<br/>une ligne par rangée visuelle]
```

Les étapes 1 et 2 sont dans `capture.ts`, les étapes 3 à 5 dans `page-model.ts` (fonction
`readRenderedPage`, exécutée dans le navigateur), l'étape 6 dans `prompt.ts`.

### 1. Rendu, à deux tailles d'écran

Chromium ouvre la page **deux fois en parallèle** : en mobile (profil iPhone 13) et sur ordinateur
(profil Desktop Chrome de Playwright), en langue française, avec tout le trafic contrôlé par le
[proxy de sortie](egress-proxy.md). Pour chaque taille, on attend que le réseau se calme (10 s au
plus).

**Pourquoi deux tailles :** les textes et une partie du contenu changent selon l'écran. Mesuré
sur Le Slip Français : la même remise s'écrit « -5% supp. dès 2 » sur ordinateur et « -5% dès 2 »
en mobile ; l'ordinateur affiche en plus un menu, un fil d'Ariane, 11 photos au lieu d'1 et des
listes de liens dépliées.

Correction : une première mesure semblait montrer le module d'avis seulement sur ordinateur.
C'était une erreur de capture : ce module se charge quand il entre à l'écran, et l'ancien
défilement (un écran toutes les 150 ms) passait trop vite. Avec le défilement actuel, une analyse
réelle l'a lu en mobile (« 4,4/5 », « Basé sur 709 avis soumis à un contrôle »). Les nombres de
blocs mesurés à ce moment-là (environ 300 sur ordinateur contre 122 en mobile) sont faussés pour
la même raison.

**Pourquoi en parallèle :** l'une après l'autre, les deux captures ne tiendraient pas dans le
budget de 45 s.

### 2. Défilement

La page défile d'un **demi-écran** toutes les **300 ms** jusqu'en bas (40 pas au plus, soit
20 écrans, pour les pages sans fin), puis remonte en haut.

**Pourquoi :** beaucoup de thèmes font apparaître le contenu quand il entre à l'écran (opacité 0
jusque-là) ou le chargent à ce moment-là. Testé sur Allbirds : sans défilement, 4 sections sur 10
étaient invisibles.

**Pourquoi ce pas et cette pause :** mesuré sur Le Slip Français (23 éléments animés), un écran
toutes les 150 ms n'en faisait apparaître aucun : l'animation ne démarre que si l'élément reste
assez longtemps bien dans l'écran. Un demi-écran toutes les 300 ms les a fait apparaître tous à
un chargement, 16 sur 18 à un autre. Le défilement prend environ 5 s en mobile sur cette page.

### 3. Les blocs de texte

Un **bloc** est un morceau de texte que le client voit comme un tout : un titre, un prix, un
paragraphe, un bouton.

Le code parcourt la page **une seule fois**, dans l'ordre de lecture. Pour chaque texte visible,
il remonte jusqu'au premier élément qui **occupe sa propre place** à l'écran, et non un simple
morceau de ligne. Le texte est rangé dans ce bloc.

Un morceau de ligne, c'est un affichage `inline`, `inline-block`, `inline-flex`… (tout ce qui
commence par `inline`), **et aussi un bloc placé à l'intérieur d'un tel morceau**. Ce second cas
vient des titres animés mot par mot : sur Le Slip Français, chaque mot de « Top ventes de la
semaine » est un bloc enveloppé dans un `inline-flex`. Sans cette règle, on obtenait cinq blocs
d'un mot.

**Pourquoi cette règle, plutôt qu'une liste de balises (`p`, `h1`, `li`…) :** sur les 3 pages
cibles, une liste de balises perdait 9 à 12 % du texte visible, **dont le prix sur les trois
pages**, car les prix, les libellés « Taille » ou « Couleur » et les notes d'avis sont dans des
`<span>` et des `<div>`. C'est l'affichage réel qui décide, pas le nom de la balise.

Règles complémentaires, chacune pour un cas observé :

| Règle | Cas réel |
| --- | --- |
| Un bouton ou une option de sélecteur (`<label>`) est toujours un seul bloc, quelle que soit sa structure interne | `<button><div>Ajouter</div></button>` sur Cabaïa ; tailles S, M, L… en `inline-block` sur Le Slip Français |
| Un lien affiché comme une boîte (`inline-block`) est un bloc | pastilles de couleur |
| Un lien au milieu d'une phrase reste dans la phrase | « Voir le guide des tailles inclus » |
| Un `<br>`, ou un texte fait seulement d'espaces entre deux mots, compte comme une espace | « TOP<br>VENTES », titres animés mot par mot |
| Le texte garde ses espaces d'origine ; une espace est ajoutée si un autre bloc s'intercale | « code. » reste collé |
| Un contrôle sans texte visible prend son libellé (`aria-label`, `title`, texte de son image, texte réservé aux lecteurs d'écran), jamais une adresse ni du code | icônes de l'en-tête, pastilles de couleur ; une image encodée (« data:image/svg+xml;base64,… ») écartée ; sur Cabaïa, le CSS d'un bouton encore en chargement écarté |

**Ce qui est exclu** (invisible pour le client) : `display:none`, `visibility:hidden`,
opacité 0, éléments de 1 pixel (texte réservé aux lecteurs d'écran), éléments hors de l'écran
sur le côté (tiroirs fermés), scripts et styles, champs de saisie, et **ce qu'un parent découpe
entièrement** : un parent qui coupe ce qui dépasse de lui (`overflow` autre que `visible`) et
dont l'élément sort complètement. Mesuré sur les 3 pages, aux deux tailles d'écran, cela ne
retire que des textes invisibles : la fenêtre de recherche fermée de Cabaïa (hauteur 0,
20 textes), la fin d'une description repliée à 130 px sur Le Slip Français (visible après
« Lire la suite »), des diapositives de carrousel hors cadre. Deux exceptions vérifiées :
`<body>` ne découpe pas (son `overflow` s'applique à la fenêtre ; sans cette exception, 75 textes
du pied de page du Slip Français disparaissaient), et un élément `fixed` échappe à ses parents.

Le texte est lu **brut**, tel qu'il est écrit dans la page, sans la mise en majuscules faite par
le CSS. C'est le texte que le marchand retrouve dans son interface d'administration.

### 4. Les sections

Une **section** est une grande partie de la page que le marchand peut déplacer.

Règle : on part de `<body>` et on **ouvre** `<main>`, tout élément qui contient `<main>`, et
l'enveloppe unique qui entoure toute la page (applications JavaScript). Chaque autre enfant
visible est une section.

Sur les 3 pages, cette règle retrouve exactement les sections du thème Shopify, celles que le
marchand réordonne dans l'éditeur de thème :

| Page | Où sont les sections | Sans la règle |
| --- | --- | --- |
| Le Slip Français | `body > div#PageContainer > main > sections` | une seule section : la cause des « 9 suggestions sur 9 dans la même section » |
| Allbirds | `body > main > sections` | correct |
| Cabaïa | `body > sections` (pas de `<main>`) | correct |

Une section sans aucun texte (une image seule, une vidéo) est écartée. Les sections restantes
sont numérotées `s1`, `s2`… dans l'ordre de la page.

### 5. Noms, rôles et positions

**Nom d'une section**, dans l'ordre de préférence :

1. « En-tête » ou « Pied de page » si la section est, ou enveloppe directement, l'en-tête
   (`<header>`) ou le pied de page (`<footer>`) du site ;
2. le texte de son premier titre (`h1` à `h3`) ;
3. le texte de son premier bloc. Les titres visuels sont souvent des paragraphes stylés, comme
   « COMPOSITION » ou « TOUJOURS PAS CONVAINCU ? » sur Le Slip Français, et non de vrais `<h2>`.

Le nom reprend toujours le texte d'un bloc : le nom et le bloc dont il vient se lisent donc de la
même façon.

**Rôle d'un bloc**, d'après l'élément qui l'entoure : `button`, `heading`, `option` (`<label>`,
bouton radio, liste de choix), `link`, sinon `text`. Le rôle vient de l'élément englobant, car
un `<h1>` contient parfois un `<div>`. Un bloc dont tout le texte est un seul lien est aussi un
`link` (`<li><a href="/cgv">CGV</a></li>` dans un pied de page).

**Identifiants** : les deux tailles sont numérotées à la suite, mobile d'abord. En mobile `e1` à
`e122`, sur ordinateur à partir de `e123`, et de même pour les sections. Un identifiant désigne
donc un seul élément, sur une seule taille d'écran : le code sait toujours à quel écran se
rapporte une suggestion.

**Position** : la boîte de chaque bloc et de chaque section (x, y, largeur, hauteur, en pixels
depuis le haut de la page).

### 6. Mise en forme pour le modèle

`renderPageContent` écrit la page en deux parties, `# Mobile (phone screen)` puis
`# Desktop (computer screen)`, chacune section par section. Deux blocs consécutifs vont sur la
même ligne quand ils sont **côte à côte** : leurs hauteurs se chevauchent et le second commence là
où le premier finit.

Consigne donnée au modèle : viser l'élément mobile, sauf si le problème n'existe que sur
ordinateur, et ne jamais faire deux fois la même suggestion (une par taille d'écran).

Les noms de section et les textes viennent de la page, donc de tiers. Ils sont placés dans un
bloc de données délimité et marqué comme non fiable : la page ne peut pas en sortir.

## Les limites

Aucune limite ne fait échouer une analyse, mais chacune peut dégrader une suggestion.

- **Un texte, un bloc** : 300 caractères au plus par bloc, 400 blocs au plus par taille d'écran
  (indiqué au modèle si la page est coupée), 80 caractères pour un nom de section.
- **Le prompt double environ** avec la taille ordinateur (plus sur Le Slip Français), et la capture
  s'allonge du défilement (environ 5 s par taille d'écran sur Le Slip Français, en parallèle).
  Coût et durée réels à mesurer sur les 3 pages.
- **Une part d'aléa** : une animation qui démarre trop tard peut laisser un élément invisible
  (2 éléments sur 18 à un chargement de mesure). Deux captures de la même page peuvent donc
  différer un peu.
- **Deux liens collés** sans espace dans le HTML, séparés seulement par une marge CSS, se lisent
  comme un seul mot (« Shop MenShop Women »). Cas rare, gardé tel quel pour ne pas compliquer le
  code.
- **Les fenêtres qui couvrent la page** (bannière de cookies, choix du pays) sont capturées comme
  une section. Leur fermeture est prévue à l'étape 5 de la phase 2b.
- **L'en-tête de Cabaïa** produisait 34 blocs. En partie expliqué : la fenêtre de recherche
  fermée y était lue (20 textes), corrigé. Nombre de blocs restant à recompter.

## Comment c'est vérifié

- **Tests** (`page-model.test.ts`) : des pages HTML locales qui reproduisent les structures
  observées sur les 3 sites. On y vérifie le prix dans des `<span>`, la section enveloppée, le
  titre `<h1>` qui contient un `<div>`, les options sur une même ligne, les icônes sans texte, le
  texte caché sous toutes ses formes, les `<br>` et la limite de 400 blocs.
- **Défilement** (`capture.test.ts`) : un texte qui n'apparaît qu'en entrant à l'écran. Le test
  échoue si on retire le défilement (vérifié).
- **Sur les vraies pages** : le même code a tourné sur Le Slip Français, Allbirds et Cabaïa dans
  le navigateur intégré de l'application Claude (pas encore dans le Chromium du conteneur
  Docker).
