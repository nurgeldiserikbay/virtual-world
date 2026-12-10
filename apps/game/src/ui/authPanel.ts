import { t, type Key } from '../i18n';
import { RepoError } from '@vw/shared';
import { auth } from '../data/remoteRepo';

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;

const ERRORS = ['email_taken', 'invalid_credentials', 'bad_request', 'network'];
/** Set once this phone has signed in: only then is "welcome back" true. */
const SIGNED_IN_BEFORE = 'vw-signed-in-before';

function signedInBefore(): boolean {
  try {
    return localStorage.getItem(SIGNED_IN_BEFORE) === '1';
  } catch {
    return false;
  }
}

/**
 * Login / registration dialog. Resolves with the session token, or null when
 * the player closes it.
 */
export function openAuth(note?: string): Promise<string | null> {
  const panel = $('auth-panel');
  const form = $<HTMLFormElement>('auth-form');
  const err = $('auth-error');
  let mode: 'login' | 'register' = 'login';

  const setMode = (m: 'login' | 'register'): void => {
    mode = m;
    $('auth-title').textContent = m === 'login' ? (signedInBefore() ? t('auth.welcome') : t('auth.signIn')) : t('auth.newPlayer');
    $('btn-auth-submit').textContent = m === 'login' ? t('auth.submitLogin') : t('auth.submitRegister');
    $('field-name').hidden = m === 'login';
    $<HTMLInputElement>('auth-password').autocomplete = m === 'login' ? 'current-password' : 'new-password';
    document.querySelectorAll<HTMLButtonElement>('[data-auth]').forEach((b) => b.classList.toggle('active', b.dataset.auth === m));
  };
  setMode('login');
  $('auth-note').hidden = !note;
  $('auth-note').textContent = note ?? '';
  err.hidden = true;
  panel.hidden = false;

  return new Promise((resolve) => {
    const finish = (token: string | null): void => {
      if (token) {
        try {
          localStorage.setItem(SIGNED_IN_BEFORE, '1');
        } catch {
          /* private mode */
        }
      }
      panel.hidden = true;
      form.onsubmit = null;
      $('btn-auth-close').onclick = null;
      resolve(token);
    };
    document.querySelectorAll<HTMLButtonElement>('[data-auth]').forEach((b) => {
      b.onclick = () => setMode(b.dataset.auth as 'login' | 'register');
    });
    $('btn-auth-close').onclick = () => finish(null);
    form.onsubmit = async (e) => {
      e.preventDefault();
      err.hidden = true;
      const email = $<HTMLInputElement>('auth-email').value;
      const password = $<HTMLInputElement>('auth-password').value;
      const name = $<HTMLInputElement>('auth-name').value.trim() || email.split('@')[0] || t('auth.defaultName');
      const submit = $<HTMLButtonElement>('btn-auth-submit');
      submit.disabled = true;
      try {
        const token = mode === 'login' ? await auth.login(email, password) : await auth.register(email, password, name);
        finish(token);
      } catch (e2) {
        const code = e2 instanceof RepoError ? (e2.code === 'network' ? 'network' : e2.message) : '';
        err.textContent = ERRORS.includes(code) ? t(`auth.err.${code}` as Key) : t('auth.err.generic');
        err.hidden = false;
      } finally {
        submit.disabled = false;
      }
    };
  });
}
