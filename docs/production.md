# Mise en production

Ce document liste ce qu'il faut faire avant de mettre le produit en production. Aujourd'hui, une
seule API Node.js fait tout (capture, agent, vérification), deux analyses au plus tournent en même
temps, aucun résultat n'est gardé et il n'y a pas de comptes.

## 1. L'architecture cible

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

## 2. La sécurité : à vérifier avant la mise en production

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

- [ ] Garder et enrichir les **pages piégées** dans un jeu d'évaluation (des pages enregistrées,
      avec des problèmes plantés) : textes cachés, consignes en plusieurs langues, liens.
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
- [ ] **Limites** par marchand (analyses par jour, une seule à la fois) et par site analysé, pour
      éviter qu'on se serve du produit pour saturer une boutique.

### Secrets et données

- [ ] **La clé OpenAI dans un gestionnaire de secrets**, pas dans un fichier `.env`, avec une
      rotation prévue.
- [ ] **Journaux sans données sensibles** : déjà, les URL sont journalisées sans leurs paramètres
      (`safeUrl`). À vérifier pour tout nouveau journal.
- [ ] **Durée de conservation** des résultats et des contenus de page, et ce qu'on dit aux
      marchands (RGPD).
- [ ] **Dépendances** : versions figées (déjà le cas avec `pnpm-lock.yaml`), et une alerte sur
      les failles connues.

## 3. Dans quel ordre

1. **Vérifier les limites du compte OpenAI** (tokens et requêtes par minute, pour chacun des deux
   modèles) : elles fixent combien d'analyses peuvent tourner en même temps, quelle que soit
   l'architecture.
2. **Sécurité de base** : filtre réseau des workers de capture, isolation du navigateur, secrets,
   comptes et limites par marchand.
3. **File d'attente, workers et stockage** des résultats.
4. **Métriques et alertes**, y compris le coût.
5. **Un jeu d'évaluation** (des pages enregistrées, avec des problèmes plantés et des pages
   piégées), avant tout changement de modèle ou de prompt.
6. **Cache par URL**, quand on sait combien de pages sont analysées plusieurs fois.
