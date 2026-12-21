# Mise en production : servir 1 000 marchands en même temps

Ce document liste ce qu'il faut faire avant de mettre le produit en production, pour qu'il tienne
1 000 marchands qui lancent une analyse en même temps. Il part de ce que fait le code aujourd'hui,
et sépare ce qui est **mesuré** de ce qui est **estimé**.

On prend le cas le plus dur : 1 000 analyses lancées dans la même minute.

## 1. Le point de départ

| Sujet | Aujourd'hui | Pourquoi ça ne tient pas 1 000 marchands |
| --- | --- | --- |
| Processus | Une seule API Node.js qui fait tout : capture, agent, vérification | Tout s'arrête si ce processus tombe ; il ne peut pas grossir sur plusieurs machines |
| Analyses simultanées | 2 au plus (`MAX_CONCURRENT_ANALYSES`), compteur en mémoire | La 3ᵉ demande est refusée tout de suite (`BUSY`, HTTP 429), sans file d'attente |
| Navigateur | Un Chromium lancé pour chaque analyse, dans le même conteneur que l'API | Une page lourde peut ralentir ou faire tomber l'API |
| Progression | Flux SSE dans la requête qui lance l'analyse | La connexion doit rester ouverte une minute ; si elle coupe, le résultat est perdu |
| Résultats | Gardés nulle part | Une analyse relancée coûte de nouveau capture et modèle |
| Marchands | Aucun compte, aucune limite par personne | N'importe qui peut lancer des analyses sans fin |
| Images Docker | Serveurs de développement (`tsx`, Vite) | Pas faits pour la production : lents au démarrage, sans optimisation |
| Suivi | Journaux structurés (pino), route `/health` | Pas de métriques, pas de traces, pas d'alertes |

## 2. Les chiffres

**Mesuré** en décembre 2026 sur Le Slip Français, sur 3 analyses. Ce sont des ordres de
grandeur, pas des moyennes : les chiffres varient d'un essai à l'autre sur la même page.

- environ 70 s au total (69 et 70 s ; la 3ᵉ analyse testait une capture sans l'attente réseau,
  son total ne se compare pas) ;
- environ 19 s pour ouvrir la page (18,8 et 19 s) ;
- 50 à 59 s pour le modèle (agent et vérificateur) ;
- 10 100 à 13 900 tokens en entrée, et 2 600 à 2 900 en sortie (relevé sur 2 analyses), les
  deux appels au modèle compris ;
- 10 à 12 lectures de la page par l'agent.

Pour dimensionner vraiment, il faudra ces chiffres sur beaucoup d'analyses et de pages
différentes, lus dans les journaux (voir 6. L'observabilité).

**Estimé** à partir de ces mesures, pour 1 000 analyses dans la même minute :

- **Tokens** : environ 13 à 17 millions dans la minute (1 000 × 12 700 à 16 800). C'est à comparer
  aux limites du compte OpenAI (tokens et requêtes par minute), qui dépendent du niveau du compte.
  **C'est probablement la première limite atteinte** : il faut la vérifier avant tout le reste.
- **Navigateurs** : la capture occupe un Chromium pendant environ 20 s. Avec N navigateurs en
  parallèle, on capture environ N pages toutes les 20 s. La mémoire d'un Chromium n'a pas été
  mesurée : c'est elle qui fixera N par machine.
- **Modèle** : les 50 à 59 s de modèle sont surtout de l'attente réseau. Elles coûtent peu de
  processeur, mais occupent des connexions et des requêtes chez OpenAI.
- **Coût** : nombre d'analyses × tokens × prix du modèle. Les prix ne sont pas repris ici, car
  ils changent : à recalculer avec la grille du moment.

**Conclusion** : 1 000 analyses dans la même minute ne peuvent pas toutes se terminer dans la
minute, quelle que soit l'architecture, si les limites du fournisseur sont plus basses. Il faut
une file d'attente qui lisse la charge, et dire au marchand combien de temps attendre.

## 3. L'architecture cible

```mermaid
flowchart LR
  W[Interface] -->|lance| A[API]
  A -->|crée la tâche| Q[(File d'attente)]
  Q --> C[Workers de capture<br/>Chromium isolés]
  C --> L[Workers d'analyse<br/>agent + vérificateur]
  L --> S[(Stockage des résultats)]
  A -->|suit la tâche| S
  W -->|progression| A
```

1. **L'API ne fait plus le travail.** Elle vérifie la demande (compte, quota, adresse), crée
   une tâche, et répond tout de suite avec son identifiant.
2. **Une file d'attente** (Redis, SQS ou Pub/Sub) garde les tâches. Elle absorbe les pics et
   relance une tâche dont le worker est tombé.
3. **Des workers de capture**, séparés de l'API, ouvrent les pages. Chacun a un nombre fixe de
   Chromium, des limites de mémoire et de processeur, et redémarre son navigateur régulièrement.
4. **Des workers d'analyse** appellent le modèle. On règle leur nombre sur les limites du compte
   OpenAI, pas sur le processeur.
5. **Les résultats sont stockés** (base de données), avec l'étape en cours. La progression se lit
   dans le stockage : si la connexion du marchand coupe, il retrouve son analyse.
6. **Un cache par URL** (par exemple 24 h) évite de refaire la même analyse. Deux demandes
   identiques en même temps rejoignent la même tâche.

On garde ce qui marche déjà : la séparation capture / agent / vérification / tri, et les bornes
de l'agent (6 tours, 20 lectures, 60 s).

## 4. Les limites et le coût

- **Quota par marchand** : un nombre d'analyses par jour, et une seule en cours à la fois.
- **Limite par site analysé** : ne pas ouvrir le même site des centaines de fois par minute, pour
  ne pas servir à saturer une boutique.
- **Budget de tokens** : un plafond par analyse (déjà en place : `LLM_MAX_OUTPUT_TOKENS`, bornes
  de l'agent) et un plafond global par jour, avec une alerte.
- **Fournisseur du modèle** : relances avec délai croissant sur les erreurs de limite, et un
  modèle de secours testé à l'avance. Changer de modèle change les résultats : un modèle de
  secours doit passer le jeu d'évaluation (section 7) avant d'être utilisé.
- **Délais** : déjà bornés (capture 45 s, appel au modèle 120 s). À compléter par un délai global
  par tâche dans la file.

## 5. La sécurité : à vérifier avant la mise en production

La page analysée et l'URL donnée par le marchand viennent de tiers. Chaque point ci-dessous dit
ce qui existe déjà et ce qu'il faut ajouter.

### Accès au réseau interne (SSRF)

Aujourd'hui, seule l'adresse demandée est vérifiée : publique, port 80 ou 443. Il faut ajouter :

- [ ] **Un filtre sur tout le trafic du navigateur**, pas seulement la première adresse :
      redirections, images, scripts et requêtes faites par la page. Le plus sûr est au niveau du
      réseau : les workers de capture tournent dans un réseau qui n'a accès qu'à internet, sans
      route vers les services internes ni vers l'adresse des métadonnées du cloud
      (169.254.169.254).
- [ ] **Une protection contre le DNS rebinding** : un site peut donner une adresse publique au
      moment de la vérification, puis une adresse interne au navigateur. Le filtre réseau ci-dessus
      règle ce cas ; sinon, il faut fixer l'adresse résolue pour toute la capture.
- [ ] **Bloquer l'UDP et WebRTC**, qui peuvent contourner un proxy HTTP.
- [ ] **Des tests** avec des services internes factices, qui ne doivent jamais être atteints.

### Isolation du navigateur

Chromium affiche des pages écrites par n'importe qui. Une faille du navigateur ne doit pas donner
accès au reste du système.

- [ ] Workers de capture **séparés de l'API**, sans secret dans leur environnement (ni clé
      OpenAI, ni accès à la base).
- [ ] Conteneur **non root** (déjà le cas), système de fichiers en lecture seule, limites de
      mémoire et de processeur, et un conteneur jetable ou redémarré souvent.
- [ ] **Chromium tenu à jour** : une version vulnérable du navigateur est le risque principal
      quand on affiche des pages hostiles. Mettre à jour Playwright régulièrement.

### Injection dans le modèle

Déjà en place : le texte de la page est placé entre des balises de données et neutralisé, la
porte de validation vérifie chaque citation, le vérificateur relit les suggestions, et
`pnpm trap:check` teste une page piégée.

- [ ] Garder et enrichir les **pages piégées** dans le jeu d'évaluation (section 7) : textes
      cachés, consignes en plusieurs langues, liens.
- [ ] **Suivre les rejets** du vérificateur et de la porte : une hausse soudaine peut signaler un
      site qui tente une injection.

### Affichage et application web

- [ ] Garder la règle actuelle : tout texte de la page ou du modèle est affiché comme du texte,
      jamais comme du HTML (testé).
- [ ] Ajouter les **en-têtes de sécurité** au site : politique de sécurité du contenu (CSP),
      HTTPS obligatoire (HSTS), interdiction d'être affiché dans un cadre.
- [ ] Servir une **version compilée** du site, pas le serveur de développement.

### Comptes et abus

- [ ] **Authentification** des marchands, et chaque résultat visible seulement par son
      propriétaire.
- [ ] **Limites** par marchand et par site analysé (section 4), pour éviter qu'on se serve du
      produit pour saturer une boutique.

### Secrets et données

- [ ] **La clé OpenAI dans un gestionnaire de secrets**, pas dans un fichier `.env`, avec une
      rotation prévue.
- [ ] **Journaux sans données sensibles** : déjà, les URL sont journalisées sans leurs paramètres
      (`safeUrl`). À vérifier pour tout nouveau journal.
- [ ] **Durée de conservation** des résultats et des contenus de page, et ce qu'on dit aux
      marchands (RGPD).
- [ ] **Dépendances** : versions figées (déjà le cas avec `pnpm-lock.yaml`), et une alerte sur
      les failles connues.

## 6. L'observabilité

Aujourd'hui, chaque analyse écrit une ligne de journal avec sa durée, ses tokens, ses lectures et
ses rejets. Il faut ajouter :

- **Des métriques** : durée de chaque étape, taille de la file, erreurs par code (`TIMEOUT`,
  `BOT_PROTECTED`, `LLM_ERROR`…), tokens et coût par analyse, taux de rejet de la porte et du
  vérificateur.
- **Des traces** (OpenTelemetry) qui suivent une analyse de l'API au worker de capture, puis à
  chaque appel au modèle.
- **Des alertes** : file qui grossit, taux d'erreur, coût journalier, limite du fournisseur
  atteinte.

## 7. La qualité des suggestions

Aujourd'hui, la qualité a été jugée à la main, sur quelques analyses. Deux analyses de la même
page donnent des suggestions différentes. Avant de changer de modèle ou de prompt en production :

- **Un jeu d'évaluation** : des pages enregistrées (pour qu'elles ne changent pas), avec des
  problèmes plantés et des pages piégées. On mesure à chaque changement : problèmes trouvés,
  erreurs, coût, durée.
- **Plusieurs analyses par page** pour mesurer la variabilité, pas un seul essai.
- **Mesurer l'effet réel** : une suggestion appliquée fait-elle vendre plus ? C'est un test A/B
  chez le marchand, le seul moyen de le savoir.

## 8. L'exploitation

- **Images de production** : API compilée, site statique, image de capture à part.
- **Arrêt propre** : l'API se ferme déjà sur SIGTERM. Avec des workers, une tâche en cours doit
  être terminée ou rendue à la file, jamais perdue.
- **Versions du prompt et des modèles** enregistrées avec chaque résultat, pour expliquer un
  résultat ancien.

## 9. Dans quel ordre

1. **Vérifier les limites du compte OpenAI** et calculer la capacité réelle : c'est ce qui
   décide de tout le reste.
2. **Sécurité de base** : filtre réseau des workers de capture, isolation du navigateur, secrets,
   comptes et limites par marchand.
3. **File d'attente, workers et stockage** des résultats.
4. **Métriques et alertes**, y compris le coût.
5. **Jeu d'évaluation**, avant tout changement de modèle ou de prompt.
6. **Cache par URL**, quand on sait combien de pages sont analysées plusieurs fois.
