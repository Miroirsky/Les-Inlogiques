/**
 * Initialisation Firebase — Projet "les-inlogiques"
 * - Firebase Authentication (comptes e-mail + mode invité)
 * - Cloud Firestore (architecture ultra-économe : 1 doc agrégé meta/stats,
 *   1 doc utilisateur users/{uid} et collection suggestions pour Le Labo).
 */

import { initializeApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import { getFirestore } from 'firebase/firestore';

export const ADMIN_EMAIL = 'nigan.midi@gmail.com';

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
export const db = getFirestore(app);
