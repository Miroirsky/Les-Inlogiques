/**
 * Initialisation Firebase — Projet "les-inlogiques"
 * Note : La configuration cliente Firebase est publique par conception.
 * Seul Firebase Authentication est initialisé ici (aucun Firestore ni Storage en v1).
 */

import { initializeApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';

const firebaseConfig = {
  apiKey: 'AIzaSyA2E1xry-NB5WC99UIEVezursHBYo-rc8c',
  authDomain: 'les-inlogiques.firebaseapp.com',
  projectId: 'les-inlogiques',
  storageBucket: 'les-inlogiques.firebasestorage.app',
  messagingSenderId: '1040085742279',
  appId: '1:1040085742279:web:e996216f5de2f66770c4e2',
  measurementId: 'G-B7Y6BN1HFZ'
};

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
