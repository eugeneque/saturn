// Аккаунт Saturn: вход по письму (кнопка или код), закрытая бета, план. Аналог Account/AccountCenter.swift.
import { useEffect, useState } from '../vendor/preact-htm.js';
import { api, ApiError, store, token } from './api.js';

export const account = {
  me: store.get('saturn.me'),      // {user, beta, plan, license}
  phase: 'idle',                   // idle | sent
  email: store.get('saturn.email', ''),
  sentAt: 0,
  poll: '',
  error: '',
  errorCode: '',
  busy: false,
};

const listeners = new Set();
const emit = () => listeners.forEach((fn) => fn({}));
export function useAccount() {
  const [, set] = useState(0);
  useEffect(() => { listeners.add(set); return () => listeners.delete(set); }, []);
  return account;
}

/** Что показать: вход, «ждём заявку», приложение. */
export function access() {
  if (!token.get() || !account.me) return 'signedOut';
  if (account.me.beta !== 'approved') return 'denied';
  return 'granted';
}

const device = () => {
  const ua = navigator.userAgent;
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Браузер';
  const os = /Mac OS X/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Linux/.test(ua) ? 'Linux' : '';
  return `${browser}${os ? ' · ' + os : ''}`;
};

function setError(e) {
  account.error = e?.message || '';
  account.errorCode = e?.code || '';
}

function signedIn(r) {
  token.set(r.token);
  const { token: _t, ...me } = r;
  account.me = me;
  store.set('saturn.me', me);
  account.phase = 'idle';
  account.poll = '';
  setError(null);
  emit();
}

let pollTimer = null;

export async function requestLogin(email) {
  account.busy = true; setError(null); emit();
  try {
    const r = await api('/v1/auth/request', { email, device: device(), platform: 'web' });
    account.email = email; store.set('saturn.email', email);
    account.phase = 'sent'; account.sentAt = Date.now(); account.poll = r.poll;
    startPolling();
  } catch (e) {
    setError(e);
  } finally {
    account.busy = false; emit();
  }
}

/** Ждём, пока нажмут «Войти» в письме (на этом компьютере или на телефоне). */
function startPolling() {
  clearInterval(pollTimer);
  pollTimer = setInterval(async () => {
    if (!account.poll) return clearInterval(pollTimer);
    try {
      const r = await api('/v1/auth/poll', { poll: account.poll, device: device(), platform: 'web', appVersion: '0.1.0', osVersion: navigator.platform });
      if (r.token) { clearInterval(pollTimer); signedIn(r); }
    } catch (e) {
      if (e instanceof ApiError && e.status === 410) { clearInterval(pollTimer); account.phase = 'idle'; setError(e); emit(); }
    }
  }, 2000);
}

export async function verifyCode(code) {
  account.busy = true; setError(null); emit();
  try {
    signedIn(await api('/v1/auth/verify', { email: account.email, code, device: device(), platform: 'web', appVersion: '0.1.0' }));
  } catch (e) {
    setError(e);
  } finally {
    account.busy = false; emit();
  }
}

export function changeEmail() { clearInterval(pollTimer); account.phase = 'idle'; account.poll = ''; setError(null); emit(); }

export async function refresh() {
  if (!token.get()) return;
  account.busy = true; emit();
  try {
    account.me = await api('/v1/me');
    store.set('saturn.me', account.me);
    setError(null);
  } catch (e) {
    if (e.status === 401) { token.set(null); account.me = null; store.set('saturn.me', null); }
    else setError(e);
  } finally {
    account.busy = false; emit();
  }
}

export async function signOut() {
  try { await api('/v1/auth/logout', {}); } catch { /* сеанс уже закончился */ }
  token.set(null);
  account.me = null;
  store.set('saturn.me', null);
  account.phase = 'idle';
  emit();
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

export const APPLY_URL = '/#apply';
