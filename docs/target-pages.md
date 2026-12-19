# Pages cibles

Trois boutiques Shopify, choisies pour couvrir deux langues et un DOM plus ou moins propre.
Vérifiées le 19/12/2026 dans un navigateur réel (pas encore en headless) : page produit chargée,
`window.Shopify` présent, JSON-LD `Product` présent, bouton d'achat visible.

| Page | Langue | Bouton d'achat observé | Intérêt |
| --- | --- | --- | --- |
| [Allbirds — Men's Tree Runner NZ](https://www.allbirds.com/products/mens-tree-runner-nz-blizzard-dark-navy) | Anglais | « Add to Cart - $100 » | Page de référence, DOM propre |
| [Le Slip Français — Lot de 3 boxers](https://www.leslipfrancais.fr/products/pack-trio-boxer-redoutable-marine-noir-bleu-jean-trio-de-boxers-en-coton) | Français | « Ajouter » | Page française, libellé de bouton court |
| [Cabaïa — Sac à dos Adventurer Medium Aurland](https://www.cabaia.fr/products/sac-a-dos-adventurer-medium-aurland) | Français | « Ajouter » (avec du JSON GA4 dans le texte du bouton) | DOM bruité : bon test pour le PageModel |

À noter : `https://www.allbirds.com/products/mens-wool-runners` redirige vers une page de
collection ; une URL de produit peut disparaître, d'où l'intérêt des snapshots figés (phase 3).

## Vérification headless

```bash
docker compose run --rm api pnpm capture:check \
  https://www.allbirds.com/products/mens-tree-runner-nz-blizzard-dark-navy \
  https://www.leslipfrancais.fr/products/pack-trio-boxer-redoutable-marine-noir-bleu-jean-trio-de-boxers-en-coton \
  https://www.cabaia.fr/products/sac-a-dos-adventurer-medium-aurland
```

Résultat attendu : `"ok": true`, `hasProductJsonLd: true` et un `addToCartButton` non nul pour chaque
page. Une page en échec (anti-bot, délai) est remplacée par une autre boutique Shopify.

## Résultat headless (19/12/2026, Docker, viewport iPhone 13, locale fr-FR)

| Page | Statut | Texte visible | JSON-LD Product | Bouton détecté | Durée |
| --- | --- | --- | --- | --- | --- |
| Allbirds | 200 | 4 325 car. | oui | « Add to Cart » | 12,9 s |
| Le Slip Français | 200 | 6 341 car. | oui | « Ajouter au panier » | 11,9 s |
| Cabaïa | 200 | 5 172 car. | oui | « Ajouter – » | 11,7 s |

Constats utiles pour la phase 2 :

- Le libellé du bouton dépend du viewport : Le Slip Français affiche « Ajouter » sur desktop et
  « Ajouter au panier » sur mobile. Le PageModel doit être construit par viewport.
- Le bouton de Cabaïa est capturé en « Ajouter – » : la suite du libellé (probablement le prix) est
  dans un autre élément ou chargée plus tard. Hypothèse à vérifier en phase 2.
- Environ 12 s par page, dont jusqu'à 10 s d'attente de stabilisation du réseau. C'est le premier
  poste de durée à surveiller dans le budget de 90 s par analyse.
