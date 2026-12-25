// Аккаунт Artifact: вход по логину и паролю, план. Аналог Account/AccountCenter.swift.
import { useEffect, useState } from '../vendor/preact-htm.js';
import { api, store, token } from './api.js';

export const account = {
  me: store.get('saturn.me'),      // {user, plan, license}
  login: store.get('saturn.login', ''), // последний введённый логин — подсказка полю входа
  error: '',
  busy: false,
};

const listeners = new Set();
const emit = () => listeners.forEach((fn) => fn({}));
export function useAccount() {
  const [, set] = useState(0);
  useEffect(() => { listeners.add(set); return () => listeners.delete(set); }, []);
  return account;
}

/** Что показать: вход или приложение. */
export const access = () => (token.get() && account.me ? 'granted' : 'signedOut');

const device = () => {
  const ua = navigator.userAgent;
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Браузер';
  const os = /Mac OS X/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Linux/.test(ua) ? 'Linux' : '';
  return `${browser}${os ? ' · ' + os : ''}`;
};

function setError(e) {
  account.error = e?.message || '';
}

function signedIn(r) {
  account.busy = false;
  token.set(r.token);
  const { token: _t, ...me } = r;
  account.me = me;
  store.set('saturn.me', me);
  setError(null);
  emit();
}

let authAttempt = 0;

/** Вход по логину и паролю: LDAP или пароль из админки — решает сервер. */
export async function login(name, password) {
  const attempt = ++authAttempt;
  account.busy = true; setError(null); emit();
  try {
    const r = await api('/v1/auth/login', { login: name, password, device: device(), platform: 'web', appVersion: '0.1.0', osVersion: navigator.platform }, { token: null });
    if (attempt !== authAttempt) return;
    store.set('saturn.login', name);
    signedIn(r);
  } catch (e) {
    if (attempt === authAttempt) setError(e);
  } finally {
    if (attempt === authAttempt) { account.busy = false; emit(); }
  }
}

export async function refresh() {
  if (!token.get() || account.busy) return;
  const session = token.get();
  account.busy = true; emit();
  try {
    const me = await api('/v1/me');
    if (token.get() !== session) return;
    account.me = me;
    store.set('saturn.me', account.me);
    setError(null);
  } catch (e) {
    if (token.get() !== session) return;
    if (e.status === 401) { token.set(null); account.me = null; store.set('saturn.me', null); }
    else setError(e);
  } finally {
    if (token.get() === session) { account.busy = false; emit(); }
  }
}

export async function signOut() {
  const session = token.get();
  ++authAttempt;
  token.set(null);
  account.me = null;
  store.set('saturn.me', null);
  store.set('saturn.login', null);
  account.login = '';
  account.busy = false;
  setError(null);
  emit();
  if (session) {
    try { await api('/v1/auth/logout', {}, { token: session }); } catch { /* локальный выход уже выполнен */ }
  }
}

export async function saveProfile(name, nickname) {
  account.busy = true; setError(null); emit();
  try {
    account.me = await api('/v1/me/profile', { name, nickname });
    store.set('saturn.me', account.me);
    return true;
  } catch (e) {
    setError(e);
    return false;
  } finally {
    account.busy = false; emit();
  }
}

export const isPro = () => {
  const p = account.me?.plan;
  return p?.plan === 'pro' && (p.until == null || p.until > Date.now());
};
