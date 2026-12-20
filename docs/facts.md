# Faits mesurés

Les faits sont ce que le code établit exactement sur la page rendue, pour que le modèle les
interprète au lieu de les deviner (principe 2 de `architecture.md`). Ils sont mesurés à chaque
taille d'écran, la page remise tout en haut, par `apps/api/src/capture/facts.ts`, puis donnés au
modèle dans une section « Measured facts », avant le contenu de la page, avec la consigne de ne
jamais les contredire.

## Les faits (étape 3a)

| Fait | Ce que le code mesure |
| --- | --- |
| Prix | Le montant donné par la page, s'il est affiché, et s'il est entièrement visible sans défiler |
| Bouton d'achat | Son libellé, s'il est désactivé, s'il est entièrement visible sans défiler, et le contraste de son texte |

« Visible sans défiler » : l'élément est entièrement dans le premier écran, page tout en haut.

Exemple de ce que reçoit le modèle :

```text
## Mobile (screen 390x664 px)
- Price: 90 EUR, shown on the page, fully visible without scrolling.
- Buy button "AJOUTER — 90€": NOT fully visible without scrolling; text/background contrast 11.45:1 (WCAG asks at least 4.5:1).
```

## Les règles, et pourquoi

Vérifiées le 20/12/2026 sur les 3 pages cibles, dans un navigateur réel, sur mobile (375×812) et
ordinateur (1280×720) :

| Page | Écran | Prix (haut, en px) | Bouton d'achat | Bouton visible sans défiler |
| --- | --- | --- | --- | --- |
| Allbirds | mobile | 256 | « SELECT A SIZE », désactivé, haut à 1350 | non |
| Allbirds | ordinateur | 246 | même bouton, bas à 874 | non |
| Le Slip Français | mobile | 545 | barre fixe en bas d'écran, bas à 795 | oui |
| Le Slip Français | ordinateur | 352 | barre fixe, bas à 683 | oui |
| Cabaïa | mobile | 555 | « AJOUTER — 90€ », haut à 923 | non |
| Cabaïa | ordinateur | 222 | même bouton, bas à 668 | oui |

- **Prix.** Les montants viennent du JSON-LD `Product` (les données produit que la page fournit
  aux moteurs de recherche ; pour un `ProductGroup`, sur ses variantes). On les garde **tous** :
  sur Le Slip Français, un script remplit après le défilement l'offre du `Product` du thème avec
  le prix en centimes et une devise fausse (6300 « EUR » pour 63,00 €), avant les vrais prix des
  variantes. Le prix affiché est le texte visible le plus haut qui contient l'un de ces montants
  **seul**, avec au plus une devise. En secours, si aucun texte ne montre un montant des données,
  on prend le texte visible le plus haut qui n'est qu'un prix avec un symbole ou un code de
  devise : la page peut convertir le prix dans la devise du visiteur sans changer ses données
  (Allbirds depuis la France : données 95 USD, page « €95,95 » à 256 px). S'il n'y a toujours
  rien, on rapporte le montant le plus fréquent des données, comme « non affiché ».
  - On compare le montant, pas la devise : la devise suit la localisation du visiteur (« CFA46,800 »
    sur Le Slip Français vu du Sénégal).
  - « Seul » : sinon « Free ground shipping on orders over $100 » passerait pour le prix d'Allbirds.
  - Formats lus : « 46,800 », « 1 299,99 € », « EUR 1,299.99 », « $100 ». Un séparateur suivi de
    1 ou 2 chiffres est une virgule décimale ; seuls 3 chiffres font un groupe de milliers. Vu
    sur Allbirds depuis la France : la pointure « 9.5 », lue 95, passait pour le prix de 95 $.
- **Bouton d'achat.** Aucun repère n'est commun aux 3 sites (Allbirds n'a pas de formulaire panier
  Shopify). C'est le **bouton visible le plus haut dont le libellé est un libellé d'achat** :
  « add to cart / bag / basket », « buy now », « ajouter », « acheter », « select a size »,
  « choisir / sélectionner une taille ».
  - « Select a size » est le bouton d'achat d'Allbirds tant qu'aucune taille n'est choisie ; sans
    lui, on prendrait l'« ADD TO CART » d'un produit recommandé, à 4 682 px.
  - Une barre d'achat fixée à l'écran compte : sur Le Slip Français, elle rend le bouton visible
    sans défiler.
- **Contraste.** Rapport WCAG 2 entre la couleur du texte et ce qu'il y a derrière : le fond du
  bouton, mélangé avec celui de ses parents tant qu'il est transparent (blanc tout au fond). Les
  couleurs sont converties par le navigateur lui-même (un canvas), ce qui couvre `rgb()`,
  `oklch()` (bouton d'Allbirds) et les autres notations. WCAG demande au moins 4,5:1 pour un texte
  normal.

## Limites connues

- **Popups et bannières cookies** : un élément peut être « visible sans défiler » mais caché sous
  une bannière. Traité avec les bannières cookies (étape 2b-5).
- **Libellés d'achat** : une liste de mots en anglais et en français. Un bouton « Ajouter à ma
  liste d'envies » placé au-dessus du bouton d'achat serait pris à sa place.
- **Visibilité** : même règle que le PageModel (`docs/page-model.md`), y compris les parents qui
  découpent. Sur Cabaïa mobile, un bouton d'ajout rapide de la fenêtre de recherche fermée passait
  pour le bouton d'achat avant cette règle.
- **Contraste sur image ou dégradé** : non mesuré (la couleur sous le texte n'est pas connue).
- **Prix converti** : le secours prend le texte « prix seul » le plus haut. Un total de panier
  affiché plus haut que le prix (« 12,00 € » dans l'en-tête) serait pris à sa place, mais
  seulement si aucun texte ne montre un montant des données.
- **Pas encore mesuré** : nombre de boutons d'appel à l'action, avis, livraison, retours (étape 3b).

## Vérifier sur de vraies pages

```bash
docker compose run --rm --build api pnpm capture:check <url> [<url> ...]
```

Le script fait la même capture qu'une analyse (proxy de sortie, deux tailles d'écran), sans appel
au modèle, et affiche les faits de chaque page.
