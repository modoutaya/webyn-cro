# Pages cibles

Trois boutiques Shopify, choisies pour couvrir deux langues et un DOM plus ou moins propre. Les
règles de lecture de la page ont été vérifiées sur ces trois pages.

| Page | Langue | Intérêt |
| --- | --- | --- |
| [Allbirds — Men's Tree Runner NZ](https://www.allbirds.com/products/mens-tree-runner-nz-blizzard-dark-navy) | Anglais | DOM propre ; prix converti dans la devise du visiteur |
| [Le Slip Français — Lot de 3 boxers](https://www.leslipfrancais.fr/products/pack-trio-boxer-redoutable-marine-noir-bleu-jean-trio-de-boxers-en-coton) | Français | Barre d'achat fixée à l'écran ; prix en centimes dans les données |
| [Cabaïa — Sac à dos Adventurer Medium Aurland](https://www.cabaia.fr/products/sac-a-dos-adventurer-medium-aurland) | Français | DOM bruité (fenêtre de recherche fermée, JSON dans un bouton) |

Une URL de produit peut disparaître ou rediriger : une page en échec est remplacée par une autre
boutique Shopify.

## Vérifier la capture

```bash
docker compose run --rm --build api pnpm capture:check \
  https://www.allbirds.com/products/mens-tree-runner-nz-blizzard-dark-navy \
  https://www.leslipfrancais.fr/products/pack-trio-boxer-redoutable-marine-noir-bleu-jean-trio-de-boxers-en-coton \
  https://www.cabaia.fr/products/sac-a-dos-adventurer-medium-aurland
```

Le script fait la même capture qu'une analyse et affiche, pour chaque page, le nombre de blocs et
les blocs marqués « premier écran », c'est-à-dire ce que le modèle saura visible sans défiler.
Résultat attendu : pas d'erreur, et le titre et le prix du produit parmi ces blocs.
