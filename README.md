# Les Inlogiques

> *« La crème de la crème du web, sans la logique. »*

**Les Inlogiques** est une plateforme personnelle de découverte et de divertissement pensée comme une **galerie / magazine créatif** au ton complice et légèrement décalé : jeux en ligne, expériences interactives, outils brillants, sites singuliers, vidéos marquantes et trouvailles insolites.

Elle fusionne deux principes ergonomiques forts :
- **Navigation latérale façon ChatGPT** : barre gauche sombre, rétractable, recherche instantanée (`Ctrl+K`), catégories & sous-catégories dépliables, filtres *Humeur & temps dispo*, bouton **« Surprends-moi »** et bloc profil en bas de sidebar.
- **Immersion éditoriale façon Netflix** : bannière Hero rotative avec **couleur d'accent dynamique**, rangées horizontales défilables, formats de cartes mixtes selon la catégorie (`16:9`, `1:1`, `3:4`), survol ultra-minimaliste et modales détaillées avec URL partageable (`#/item/<slug>`) et algorithme de **« Pépites similaires »**.

---

## Stack technique & justifications

| Brique | Choix | Pourquoi ce choix |
| :--- | :--- | :--- |
| **Frontend** | HTML5 + CSS3 + JS (ES Modules) | Architecture légère, rapide, zéro framework lourd et 100 % statique pour GitHub Pages. |
| **Bundler / Dev** | Vite 6 | Démarrage instantané en local, build propre, exclusion stricte de `admin.html` en production. |
| **Données** | JSON (`public/data/content.json`) | Éditable sans backend, versionnable avec Git, rapide à servir en statique. |
| **Authentification & Social** | Firebase Auth + Cloud Firestore (`les-inlogiques`) | Auth e-mail/invité + Firestore ultra-économe : **1 seul doc agrégé** (`meta/stats`) pour toutes les notes 5★/réactions, **Ma Liste** synchronisée et **Le Labo** communautaire. |
| **Algorithme intelligent** | `recommender.js` (100 % `localStorage`) | Tri personnalisé automatique (*Pour toi*, rotation fraîcheur, affinité tags/humeurs) sans consommer la moindre requête serveur. |
| **Éditeur immersif local** | `admin.html` + File System Access API | Interface identique au site en Split-View à droite, Drag & Drop complet (cartes, catégories, Hero, images WebP), édition au double-clic et modération du Labo. |
| **Déploiement** | GitHub Pages + GitHub Actions | Hébergement gratuit, fiable et automatisé à chaque `git push` sur `main`. |

---

## Architecture logicielle

```mermaid
flowchart LR
  subgraph Local["Environnement local uniquement"]
    Admin["admin.html (ignoré par Git)"]
    FS["File System Access API + IndexedDB"]
    ImgTools["Conversion WebP + Couleur d'accent"]
    Admin --> ImgTools --> FS
  end

  subgraph Repo["Dépôt Git & Fichiers statiques"]
    JSON["public/data/content.json"]
    Assets["public/assets/images/*"]
  end

  FS -->|Sauvegarde directe| JSON
  FS -->|Écriture WebP| Assets

  subgraph Public["Site public (GitHub Pages)"]
    Index["index.html"]
    App["src/js/app.js"]
    UI["ui.js + navigation.js + search.js"]
    Content["content.js (Similarité & Résolution)"]
    Auth["auth.js + firebase.js"]
    Index --> App
    App --> UI
    App --> Content
    App --> Auth
  end

  JSON --> Content
  Assets --> UI
  Auth -.->|Auth uniquement v1| Firebase["Firebase Auth (les-inlogiques)"]
```

---

## Structure du projet

```text
Les Inlogiques/
├── index.html                    # Site public
├── admin.html                    # Éditeur administrateur local (IGNORÉ par Git & exclu de dist/)
├── .gitignore                    # Exclut admin.html, node_modules/, dist/
├── package.json
├── vite.config.js                # Config GitHub Pages (base: './', build index.html uniquement)
├── .github/workflows/deploy.yml  # Déploiement automatique GitHub Pages
├── public/
│   ├── data/content.json         # Source unique des contenus, catégories, humeurs et slogan
│   └── assets/
│       ├── images/               # Couvertures locales (SVG / WebP)
│       └── icons/favicon.svg
└── src/
    ├── js/
    │   ├── app.js                # Point d'entrée site public & routeur hash (#/item/slug)
    │   ├── content.js            # Chargement JSON, filtres, accent dynamique, algo de similarité
    │   ├── navigation.js         # Sidebar ChatGPT (catégories/sous-catégories, humeurs, drawer)
    │   ├── ui.js                 # Hero, rangées Netflix, vues grille, modale détaillée
    │   ├── search.js             # Palette de recherche instantanée (Ctrl+K)
    │   ├── icons.js              # Icônes SVG légères
    │   ├── firebase.js           # Configuration Firebase Auth (projet les-inlogiques)
    │   ├── auth.js               # Modale et profil Auth (E-mail/MDP, Invité, Déconnexion)
    │   └── admin/
    │       ├── admin.js          # Studio 3 zones + aperçu live + drag & drop
    │       ├── fs-storage.js     # File System Access API + IndexedDB + secours téléchargement
    │       └── image-tools.js    # Redimensionnement WebP + extraction couleur dominante
    └── styles/
        ├── main.css              # Thème anthracite, typographie éditoriale, accent dynamique
        ├── components.css        # Sidebar, Hero, cartes, modales, recherche, auth
        └── admin.css             # Styles du Studio Admin
```

---

## Prérequis & Installation

- **Node.js** 20+ (recommandé : Node 22/24) et **npm**
- Navigateur basé sur Chromium (**Chrome, Edge, Brave, Opera**) recommandé pour la sauvegarde directe sur disque dans `admin.html`

```bash
npm install
```

---

## Lancement local

### Option 1 : Ouverture directe sans serveur (double-clic)

Vous pouvez ouvrir directement les deux fichiers depuis l'explorateur Windows, **sans lancer aucun serveur** :
- **Site public** : double-cliquez sur `index.html`
- **Studio administrateur local** : double-cliquez sur `admin.html`

> **Note sur la sauvegarde en `file://`** : par sécurité, Chrome/Edge limitent l'écriture directe sur disque (`File System Access API`) aux origines `localhost` / `https`. En double-clic direct (`file://`), le bouton **Sauvegarder** télécharge automatiquement `content.json`, `content.js` et vos nouvelles images WebP. Si vous souhaitez l'écriture directe en 1 clic sur le disque, utilisez l'Option 2 (`npm run dev`).

### Option 2 : Serveur local Vite (écriture directe sur disque en 1 clic)

```bash
npm run dev
```

- **Site public** : `http://localhost:5173/`
- **Studio administrateur local** : `http://localhost:5173/admin.html`

> Si vous modifiez le code source dans `src/`, relancez `npm run build` pour regénérer les bundles autonomes utilisés par le double-clic (`file://`) et le dossier `dist/`.

### 2. Utiliser le Studio Admin & sauvegarder sur disque

1. Ouvrez `http://localhost:5173/admin.html` dans Chrome / Edge / Brave / Opera.
2. Cliquez sur **« Ouvrir le dossier projet »** dans la colonne de gauche et sélectionnez le dossier racine `Les Inlogiques`. *(À la prochaine visite, le bouton « Reconnecter en 1 clic » mémorisé via IndexedDB vous évitera de parcourir vos dossiers.)*
3. Modifiez ou ajoutez vos pépites, glissez-déposez vos images (conversion WebP + couleur d'accent automatiques), réorganisez vos catégories ou le Hero, et testez le rendu avec **« Prévisualiser »**.
4. Cliquez sur **« Sauvegarder (Ctrl+S) »** : `public/data/content.json` et les nouvelles images dans `public/assets/images/` sont écrits directement sur votre disque.
5. Vérifiez le rendu sur le site public, puis publiez vos changements avec Git :

```bash
git add public/
git commit -m "Ajout de nouvelles pépites"
git push
```

> **Mode de secours** : si vous ouvrez `admin.html` dans un navigateur ne supportant pas la File System Access API (ex. Firefox/Safari), le bouton *Sauvegarder* télécharge automatiquement `content.json` et les nouvelles images afin que vous puissiez les copier manuellement dans `public/`.

---

## Configuration Firebase (Authentication & Cloud Firestore)

Le site utilise le projet Firebase `les-inlogiques` pour l'authentification et les fonctionnalités sociales légères (**Le Labo**, **Notes 5★**, **Réactions rapides** et **Ma Liste**), tandis que tout le profil comportemental de l'algorithme reste **100 % local (`localStorage`)**.

### 1. Authentication
Dans la [Console Firebase](https://console.firebase.google.com/) → **Authentication** :
1. **Sign-in method** : activez **Adresse e-mail / Mot de passe** et **Anonyme**.
2. **Settings → Authorized domains** : vérifiez `localhost` et ajoutez `<votre-pseudo>.github.io`.

### 2. Cloud Firestore (Mode gratuit Spark — architecture ultra-économe)
Dans la Console Firebase → **Firestore Database** :
1. Cliquez sur **Créer une base de données** (mode production, région `eur3` ou `europe-west`).
2. Ouvrez l'onglet **Règles (Rules)** et collez le contenu du fichier [`firestore.rules`](./firestore.rules) présent à la racine du projet, puis cliquez sur **Publier**.
   - Ces règles autorisent tout visiteur à lire les notes publiques (`meta/stats`) et Le Labo (`suggestions`), réservent les votes/propositions aux comptes e-mail connectés, et verrouillent la suppression/promotion du Labo sur votre compte administrateur (`nigan.midi@gmail.com`).

---

## Publication sur GitHub Pages

Le workflow `.github/workflows/deploy.yml` est prêt à l'emploi :

1. Poussez le dépôt sur GitHub (branche `main`). `admin.html` est automatiquement ignoré par `.gitignore`.
2. Sur GitHub, allez dans **Settings → Pages → Build and deployment → Source** et choisissez **GitHub Actions**.
3. À chaque `git push` sur `main`, GitHub Actions exécute `npm run build` (qui compile **uniquement** `index.html`, sans jamais inclure `admin.html`) et déploie le dossier `dist/`.

Pour tester le build de production localement avant de pousser :

```bash
npm run build
npm run preview
```

---

## Feuille de route

- [x] Socle visuel Netflix × ChatGPT + accent dynamique + formats de cartes mixtes
- [x] Vrai Split-View à droite (site public & éditeur) avec URL partageable (`#/item/<slug>`)
- [x] Algorithme de recommandation intelligent 100 % local (`Pour toi`, tri auto des catégories, rotation fraîcheur)
- [x] Recherche instantanée (`Ctrl+K`) + filtres Humeur + bouton *Surprends-moi*
- [x] Système social ultra-économe : **Le Labo** (propositions + votes *Pour / Bof* + mention *Déniché par*), **Notes 5★**, **Réactions rapides** et **Ma Liste** synchronisée
- [x] Éditeur immersif local (`admin.html`) style site : Drag & Drop complet, double-clic éditable sur place, modération du Labo et sauvegarde disque
