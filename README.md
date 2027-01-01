# Les Inlogiques

> *« La crème de la crème du web, sans la logique. »*

**Les Inlogiques** est une plateforme personnelle de découverte et de divertissement pensée comme une **galerie / magazine créatif** au ton complice et légèrement décalé : jeux en ligne, expériences interactives, outils brillants, sites singuliers, vidéos marquantes et trouvailles insolites.

Elle fusionne deux principes ergonomiques forts dans **un seul et unique site (`index.html`)** :
- **Navigation latérale façon ChatGPT** : barre gauche sombre, rétractable, recherche instantanée (`Ctrl+K`), **Ma Liste**, **Le Labo**, **Membres** (profils & publications de chaque utilisateur), bouton **« Surprends-moi »**, formulaire **« Suggérer une pépite »**, catégories & sous-catégories dépliables, filtres *Humeur & temps dispo* et bloc profil en bas de sidebar.
- **Immersion éditoriale façon Netflix + Split-View à droite** : bannière Hero rotative avec **couleur d'accent dynamique**, rangée **« Pour toi »** et catégories triées par un **algorithme intelligent 100 % local**, formats de cartes mixtes (`16:9`, `1:1`, `3:4`), et **panneau latéral droit en Split-View** pour consulter (ou éditer !) les pépites tout en gardant un œil sur le catalogue.
- **Profils membres, édition des publications & modération** :
  - Cliquer sur un utilisateur dans **Membres** ou sur *« Déniché par / Proposé par [Pseudo] »* affiche son profil et **tout ce qu'il a publié** (catalogue officiel + propositions Labo).
  - **Chaque auteur** peut modifier les **champs non obligatoires** de ses propres publications (les champs obligatoires *Lien, Titre, Catégorie, Accroche* restant verrouillés 🔒), tandis que **l'administrateur (`nigan.midi@gmail.com`)** peut modifier **100 % des champs** et **supprimer n'importe quel compte utilisateur**.
- **Mode Éditeur intégré au compte administrateur (`nigan.midi@gmail.com`)** : plus de fichier `admin.html` séparé ! Dès que tu es connecté avec ton compte administrateur, un bouton **« Passer en Mode Éditeur »** apparaît dans la sidebar pour tout modifier en direct (Drag & Drop, double-clic sur place, ajout d'images WebP, modération du Labo, sauvegarde Cloud + fichiers locaux).

---

## Stack technique & justifications

| Brique | Choix | Pourquoi ce choix |
| :--- | :--- | :--- |
| **Frontend** | HTML5 + CSS3 + JS moderne | Architecture légère, rapide, zéro framework lourd, fonctionne aussi bien par double-clic (`file://`) que sur GitHub Pages. |
| **Bundler** | Vite / esbuild (`scripts/build.mjs`) | Génère un bundle IIFE autonome sans erreur CORS en `file://` ainsi que le dossier `dist/` pour GitHub Pages. |
| **Authentification & Social** | Firebase Auth + Cloud Firestore (`les-inlogiques`) | Auth e-mail/invité + Firestore ultra-économe : **1 doc agrégé** `meta/stats` (notes 5★ & réactions), **1 doc** `meta/catalog` (modifications Cloud de l'admin), **Ma Liste** et **Le Labo**. |
| **Algorithme intelligent** | `recommender.js` (100 % `localStorage`) | Tri personnalisé automatique (*Pour toi*, rotation fraîcheur, affinité tags/humeurs) sans consommer la moindre requête serveur. |
| **Mode Éditeur intégré** | `editor.js` + File System Access API | Déverrouillé uniquement pour `nigan.midi@gmail.com` : Drag & Drop complet, double-clic éditable, conversion WebP + accent auto, double sauvegarde Cloud + disque local. |

---

## Architecture logicielle

```mermaid
flowchart LR
  subgraph Client["Navigateur (index.html — Visiteur & Mode Éditeur)"]
    App["app.js"]
    UI["ui.js + navigation.js + search.js (Split-View)"]
    Rec["recommender.js (100% localStorage)"]
    Editor["editor.js (Déverrouillé si nigan.midi@gmail.com)"]
    App --> UI
    App --> Rec
    App --> Editor
  end

  subgraph LocalFiles["Fichiers du projet"]
    JSON["public/data/content.json + content.js"]
    Assets["public/assets/images/*"]
  end

  subgraph Firebase["Firebase (les-inlogiques)"]
    Auth["Firebase Auth"]
    Catalog["Firestore: meta/catalog"]
    Stats["Firestore: meta/stats (Notes 5★ & Réactions)"]
    Lab["Firestore: suggestions (Le Labo)"]
    Users["Firestore: users/{uid} (Ma Liste)"]
  end

  JSON --> App
  Editor -->|File System Access API / Export| JSON
  Editor -->|WebP optimisé| Assets
  Editor -->|Publication directe| Catalog
  Catalog --> App
  UI <--> Stats
  UI <--> Lab
  UI <--> Users
  App <--> Auth
```

---

## Lancement local

### Option 1 : Ouverture directe sans serveur (double-clic)
Double-cliquez simplement sur **`index.html`** depuis l'explorateur Windows !

### Option 2 : Serveur de développement Vite
```bash
npm install
npm run dev
```

> Si vous modifiez le code source dans `src/`, lancez `npm run build` pour regénérer le bundle autonome (`public/assets/bundles/`) et le dossier `dist/`.

---

## Utiliser le Mode Éditeur

1. Ouvrez le site (`index.html` en local ou votre URL GitHub Pages).
2. En bas à gauche de la barre latérale, connectez-vous avec votre compte administrateur **`nigan.midi@gmail.com`**.
3. Cliquez sur **« Passer en Mode Éditeur »** (au-dessus de votre profil ou dans le menu profil) :
   - **Double-cliquez** sur n'importe quel texte (titre, accroche, description, avis dans le panneau droit, ou même le nom et le slogan du site en haut à gauche) pour le modifier sur place.
   - Cliquez sur **« Modifier »** en haut du panneau droit pour éditer les liens, tags, humeurs, badges et galerie.
   - **Glissez-déposez (Drag & Drop)** :
     - Une carte vers une catégorie / sous-catégorie de la sidebar ou une rangée pour la reclasser.
     - Une carte sur la bannière **Hero** pour l'ajouter aux *Pépites à la une* (et réordonnez les pastilles du Hero).
     - Les catégories et sous-catégories dans la sidebar pour changer leur ordre.
     - Un fichier image depuis votre PC directement sur une carte ou sur la couverture à droite (conversion WebP + extraction automatique de la couleur d'accent).
   - Ouvrez **« Le Labo (Modération) »** pour promouvoir en 1 clic les trouvailles de vos amis (avec mention *« Déniché par [Pseudo] »*).
4. Appuyez sur **« Sauvegarder (Ctrl+S) »** : vos changements sont publiés en direct sur le Cloud Firestore (`meta/catalog`) **et** écrits dans vos fichiers locaux si vous avez lié le dossier du projet.

---

## Configuration Firebase (Authentication & Cloud Firestore)

1. Dans la [Console Firebase](https://console.firebase.google.com/) (`les-inlogiques`) → **Authentication → Sign-in method** :
   - Activez **Adresse e-mail / Mot de passe** et **Anonyme**.
   - Ajoutez `<votre-pseudo>.github.io` dans **Settings → Authorized domains**.
2. Dans **Firestore Database** :
   - Créez la base de données (mode production).
   - Dans l'onglet **Règles (Rules)**, collez le contenu de [`firestore.rules`](./firestore.rules) et cliquez sur **Publier**. *(Seul `nigan.midi@gmail.com` est autorisé à écrire dans `meta/catalog` et à supprimer/promouvoir les propositions du Labo.)*

---

## Publication sur GitHub Pages

1. Poussez le dépôt sur GitHub (`main`).
2. Dans **Settings → Pages → Source**, sélectionnez **GitHub Actions** (le workflow `.github/workflows/deploy.yml` compile et déploie automatiquement `dist/`).
