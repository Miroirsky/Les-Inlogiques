/**
 * Gestion de l'authentification Firebase (sans stockage de données personnelles en v1).
 * Méthodes actives :
 *  - E-mail & mot de passe (connexion, inscription, mot de passe oublié)
 *  - Mode invité / utilisateur anonyme (avec passage possible vers un vrai compte)
 *  - Déconnexion
 *
 * Architecture évolutive : expose `subscribeAuthState(listener)` pour permettre
 * aux futures fonctionnalités (Ma Liste, votes, propositions d'amis) de réagir
 * à l'état de session sans coupler l'interface d'auth.
 */

import {
  EmailAuthProvider,
  createUserWithEmailAndPassword,
  linkWithCredential,
  onAuthStateChanged,
  sendPasswordResetEmail,
  signInAnonymously,
  signInWithEmailAndPassword,
  signOut,
  updateProfile
} from 'firebase/auth';
import { ADMIN_EMAIL, auth } from './firebase.js';
import { renderIcon } from './icons.js';
import { escapeHtml } from './content.js';

const listeners = new Set();
let currentUser = null;

export function subscribeAuthState(fn) {
  listeners.add(fn);
  fn(currentUser);
  return () => listeners.delete(fn);
}

export function getCurrentUser() {
  return currentUser;
}

function mapFirebaseError(error) {
  const code = error?.code || '';
  switch (code) {
    case 'auth/invalid-email':
      return 'Adresse e-mail invalide.';
    case 'auth/user-not-found':
    case 'auth/wrong-password':
    case 'auth/invalid-credential':
      return 'E-mail ou mot de passe incorrect.';
    case 'auth/email-already-in-use':
      return 'Un compte existe déjà avec cette adresse e-mail.';
    case 'auth/weak-password':
      return 'Le mot de passe doit contenir au moins 6 caractères.';
    case 'auth/too-many-requests':
      return 'Trop de tentatives. Réessayez dans quelques instants.';
    case 'auth/operation-not-allowed':
      return "Cette méthode de connexion n'est pas encore activée dans la console Firebase.";
    case 'auth/network-request-failed':
      return 'Erreur réseau. Vérifiez votre connexion Internet.';
    default:
      return error?.message || 'Une erreur est survenue lors de la connexion.';
  }
}

function getUserInitials(user) {
  if (!user) return '?';
  if (user.isAnonymous) return 'IN';
  const source = user.displayName || user.email || 'U';
  const parts = source.trim().split(/\s+/);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

function getUserDisplayName(user) {
  if (!user) return 'Non connecté';
  if (user.isAnonymous) return 'Invité';
  return user.displayName || user.email?.split('@')[0] || 'Membre';
}

export function initAuthUI(onToast, options = {}) {
  const footerEl = document.getElementById('sidebar-auth-footer');
  const overlay = document.getElementById('auth-modal-overlay');
  const modal = document.getElementById('auth-modal');

  let popoverOpen = false;
  let authMode = 'login'; // 'login' | 'register' | 'reset' | 'upgrade'

  function closeAuthModal() {
    overlay.hidden = true;
    modal.innerHTML = '';
  }

  function openAuthModal(initialMode = 'login') {
    popoverOpen = false;
    renderFooter();
    authMode = initialMode;
    overlay.hidden = false;
    renderAuthModal();
  }

  function renderFooter() {
    if (!footerEl) return;

    const isSignedIn = Boolean(currentUser);
    const isGuest = Boolean(currentUser?.isAnonymous);
    const isAdmin = Boolean(
      isSignedIn &&
        !isGuest &&
        currentUser?.email?.toLowerCase() === ADMIN_EMAIL.toLowerCase()
    );
    const isEditorActive = Boolean(options.isEditorActive?.());
    const name = getUserDisplayName(currentUser);
    const initials = getUserInitials(currentUser);
    const statusText = !isSignedIn
      ? 'Se connecter'
      : isGuest
        ? 'Mode invité'
        : isAdmin
          ? isEditorActive
            ? 'Admin · Éditeur actif'
            : 'Administrateur'
          : 'Connecté';
    const dotClass = !isSignedIn
      ? ''
      : isGuest
        ? 'status-dot--guest'
        : 'status-dot--online';

    footerEl.innerHTML = `
      ${
        popoverOpen
          ? `<div class="profile-popover" role="menu">
              <div class="profile-popover-info">
                <div class="profile-name">${escapeHtml(name)}</div>
                <div class="profile-popover-email">${
                  !isSignedIn
                    ? 'Navigation libre (profil local actif)'
                    : isGuest
                      ? 'Session anonyme temporaire'
                      : escapeHtml(currentUser.email || '')
                }</div>
              </div>
              ${
                !isSignedIn
                  ? `<button class="profile-popover-item" type="button" data-auth-action="login">
                      ${renderIcon('user', 15)}
                      <span>Se connecter / S'inscrire</span>
                    </button>`
                  : ''
              }
              ${
                isGuest
                  ? `<button class="profile-popover-item" type="button" data-auth-action="upgrade">
                      ${renderIcon('user', 15)}
                      <span>Passer à un vrai compte</span>
                    </button>`
                  : ''
              }
              ${
                isSignedIn && !isGuest && options.onOpenMyProfile
                  ? `<button class="profile-popover-item" type="button" data-auth-action="my-profile">
                      ${renderIcon('user', 15)}
                      <span>Mon profil &amp; mes publications</span>
                    </button>`
                  : ''
              }
              ${
                isAdmin && options.onToggleEditor
                  ? `<button class="profile-popover-item" type="button" data-auth-action="toggle-editor">
                      ${renderIcon('edit', 15)}
                      <span>${isEditorActive ? 'Quitter le Mode Éditeur' : 'Activer le Mode Éditeur'}</span>
                    </button>`
                  : ''
              }
              ${
                options.onResetRecommendations
                  ? `<button class="profile-popover-item" type="button" data-auth-action="reset-rec">
                      ${renderIcon('refresh', 15)}
                      <span>Réinitialiser mes recommandations</span>
                    </button>`
                  : ''
              }
              ${
                isSignedIn
                  ? `<button class="profile-popover-item profile-popover-item--danger" type="button" data-auth-action="logout">
                      ${renderIcon('logout', 15)}
                      <span>Se déconnecter</span>
                    </button>`
                  : ''
              }
            </div>`
          : ''
      }
      <button id="profile-trigger-btn" class="profile-trigger" type="button" aria-expanded="${popoverOpen}">
        <span class="profile-avatar">${escapeHtml(initials)}</span>
        <span class="profile-meta">
          <span class="profile-name">${escapeHtml(name)}</span>
          <span class="profile-status">
            <span class="status-dot ${dotClass}"></span>
            <span>${escapeHtml(statusText)}</span>
          </span>
        </span>
      </button>
    `;

    footerEl.querySelector('#profile-trigger-btn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!currentUser && !options.onResetRecommendations) {
        openAuthModal('login');
      } else {
        popoverOpen = !popoverOpen;
        renderFooter();
      }
    });

    footerEl.querySelector('[data-auth-action="login"]')?.addEventListener('click', () => {
      openAuthModal('login');
    });

    footerEl.querySelector('[data-auth-action="my-profile"]')?.addEventListener('click', () => {
      popoverOpen = false;
      renderFooter();
      if (currentUser) options.onOpenMyProfile?.(currentUser.uid, getUserDisplayName(currentUser));
    });

    footerEl.querySelector('[data-auth-action="toggle-editor"]')?.addEventListener('click', () => {
      popoverOpen = false;
      options.onToggleEditor?.();
      renderFooter();
    });

    footerEl.querySelector('[data-auth-action="reset-rec"]')?.addEventListener('click', () => {
      popoverOpen = false;
      renderFooter();
      options.onResetRecommendations?.();
    });

    footerEl.querySelector('[data-auth-action="upgrade"]')?.addEventListener('click', () => {
      openAuthModal('upgrade');
    });

    footerEl.querySelector('[data-auth-action="logout"]')?.addEventListener('click', async () => {
      popoverOpen = false;
      try {
        await signOut(auth);
        onToast('Vous êtes déconnecté.', 'info');
      } catch (err) {
        onToast(mapFirebaseError(err), 'error');
      }
    });
  }

  function renderAuthModal(feedback = null) {
    const isUpgrade = authMode === 'upgrade';
    const isReset = authMode === 'reset';

    const titleMap = {
      login: 'Bon retour',
      register: 'Créer un compte',
      reset: 'Mot de passe oublié',
      upgrade: 'Passer à un vrai compte'
    };

    const subtitleMap = {
      login: 'Connectez-vous à votre compte Les Inlogiques.',
      register: 'Rejoignez Les Inlogiques avec votre adresse e-mail.',
      reset: 'Recevez un lien de réinitialisation par e-mail.',
      upgrade: 'Convertissez votre session invité en compte permanent.'
    };

    modal.innerHTML = `
      <button id="auth-close-btn" class="icon-btn icon-btn--ghost detail-close" type="button" aria-label="Fermer">
        ${renderIcon('close', 18)}
      </button>
      <div class="catalog-kicker">Compte · Les Inlogiques</div>
      <h2 class="detail-title" style="font-size: 32px; margin-bottom: 4px;">${titleMap[authMode]}</h2>
      <p class="detail-tagline" style="font-size: 13.5px; margin-bottom: 14px;">${subtitleMap[authMode]}</p>

      ${
        !isUpgrade && !isReset
          ? `<div class="auth-tabs" role="tablist">
              <button class="auth-tab ${authMode === 'login' ? 'is-active' : ''}" type="button" data-auth-tab="login">Connexion</button>
              <button class="auth-tab ${authMode === 'register' ? 'is-active' : ''}" type="button" data-auth-tab="register">Inscription</button>
            </div>`
          : ''
      }

      ${
        feedback
          ? `<div class="auth-message auth-message--${feedback.type}">${escapeHtml(feedback.text)}</div>`
          : ''
      }

      <form id="auth-form">
        ${
          authMode === 'register' || isUpgrade
            ? `<div class="field">
                <label for="auth-name">Pseudo (optionnel)</label>
                <input id="auth-name" name="displayName" type="text" placeholder="Ex. Morgan" autocomplete="nickname" />
              </div>`
            : ''
        }

        <div class="field">
          <label for="auth-email">Adresse e-mail</label>
          <input id="auth-email" name="email" type="email" required placeholder="vous@exemple.fr" autocomplete="email" />
        </div>

        ${
          !isReset
            ? `<div class="field">
                <label for="auth-password">Mot de passe</label>
                <input id="auth-password" name="password" type="password" required minlength="6" placeholder="6 caractères minimum" autocomplete="${authMode === 'login' ? 'current-password' : 'new-password'}" />
              </div>`
            : ''
        }

        <button id="auth-submit-btn" class="btn btn--primary" type="submit" style="width: 100%; margin-top: 6px;">
          ${
            authMode === 'login'
              ? 'Se connecter'
              : authMode === 'register'
                ? 'Créer mon compte'
                : authMode === 'upgrade'
                  ? 'Associer mon e-mail'
                  : 'Envoyer le lien'
          }
        </button>
      </form>

      ${
        authMode === 'login'
          ? `<div style="text-align: center; margin-top: 12px;">
              <button class="btn btn--ghost btn--sm" type="button" data-auth-tab="reset">Mot de passe oublié ?</button>
            </div>`
          : ''
      }

      ${
        isReset
          ? `<div style="text-align: center; margin-top: 12px;">
              <button class="btn btn--ghost btn--sm" type="button" data-auth-tab="login">Retour à la connexion</button>
            </div>`
          : ''
      }

      ${
        !isUpgrade && !isReset
          ? `<div class="auth-divider">ou explorer sans compte</div>
            <button id="auth-guest-btn" class="btn btn--secondary" type="button" style="width: 100%;">
              ${renderIcon('user', 15)}
              <span>Continuer en mode invité</span>
            </button>`
          : ''
      }
    `;

    modal.querySelector('#auth-close-btn')?.addEventListener('click', closeAuthModal);

    modal.querySelectorAll('[data-auth-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        authMode = btn.dataset.authTab;
        renderAuthModal();
      });
    });

    modal.querySelector('#auth-guest-btn')?.addEventListener('click', async () => {
      try {
        await signInAnonymously(auth);
        closeAuthModal();
        onToast('Connecté en mode invité.', 'success');
      } catch (err) {
        renderAuthModal({ type: 'error', text: mapFirebaseError(err) });
      }
    });

    modal.querySelector('#auth-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const formData = new FormData(e.currentTarget);
      const email = String(formData.get('email') || '').trim();
      const password = String(formData.get('password') || '');
      const displayName = String(formData.get('displayName') || '').trim();
      const submitBtn = modal.querySelector('#auth-submit-btn');
      submitBtn.disabled = true;

      try {
        if (authMode === 'login') {
          await signInWithEmailAndPassword(auth, email, password);
          closeAuthModal();
          onToast('Connexion réussie !', 'success');
        } else if (authMode === 'register') {
          const cred = await createUserWithEmailAndPassword(auth, email, password);
          if (displayName) {
            await updateProfile(cred.user, { displayName });
          }
          closeAuthModal();
          onToast('Compte créé avec succès !', 'success');
        } else if (authMode === 'upgrade' && auth.currentUser?.isAnonymous) {
          const credential = EmailAuthProvider.credential(email, password);
          const cred = await linkWithCredential(auth.currentUser, credential);
          if (displayName) {
            await updateProfile(cred.user, { displayName });
          }
          closeAuthModal();
          onToast('Votre session invité est maintenant un vrai compte !', 'success');
        } else if (authMode === 'reset') {
          await sendPasswordResetEmail(auth, email);
          renderAuthModal({
            type: 'success',
            text: 'Un e-mail de réinitialisation a été envoyé si ce compte existe.'
          });
        }
      } catch (err) {
        renderAuthModal({ type: 'error', text: mapFirebaseError(err) });
      } finally {
        if (submitBtn) submitBtn.disabled = false;
      }
    });
  }

  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) closeAuthModal();
  });

  document.addEventListener('click', () => {
    if (popoverOpen) {
      popoverOpen = false;
      renderFooter();
    }
  });

  onAuthStateChanged(auth, (user) => {
    currentUser = user;
    renderFooter();
    listeners.forEach((fn) => fn(user));
  });

  renderFooter();
  return { openAuthModal, closeAuthModal, refreshFooter: renderFooter };
}
