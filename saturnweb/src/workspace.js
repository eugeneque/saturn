// Навигация: одно текущее место (дашборд, проект, задачи, документация, страница…) без вкладок.
// Адрес в строке браузера отражает его: #/page/<id>, #/tasks/<id>… — «назад» работает.
import { useEffect, useState } from '../vendor/preact-htm.js';
import { store } from './api.js';

export const ws = {
  section: { type: 'dashboard' },
  settings: null,          // открытый раздел настроек или null
};

const listeners = new Set();
const emit = () => { listeners.forEach((fn) => fn({})); syncHash(); };
export function useWorkspace() {
  const [, set] = useState(0);
  useEffect(() => { listeners.add(set); return () => listeners.delete(set); }, []);
  return ws;
}

/** Вход пользователя: открытые когда-то вкладки больше не используются — чистим их след. */
export function loadTabs(userId) {
  try { store.set(`saturn.tabs.${userId}`, undefined); } catch {}
  ws.section = { type: 'dashboard' };
  fromHash();
  emit();
}

export const activeRoute = () => ws.section ?? { type: 'dashboard' };

export function open(route) {
  if (route.type === 'settings') { ws.settings = route.id || 'general'; emit(); return; }
  ws.section = route;
  emit();
}

/** Раньше — «в текущей вкладке»; теперь любое открытие и так заменяет текущее место. */
export const replace = open;

/** Если текущего места больше нет (удалили страницу, папку), уходим на главную. */
export function prune(exists) {
  if (!exists(ws.section)) { ws.section = { type: 'dashboard' }; emit(); }
}

export function closeSettings() { ws.settings = null; emit(); }

// Адрес в строке браузера: #/page/<id>, #/mail… — ссылкой можно поделиться с собой, «назад» работает.
let applyingHash = false;
function syncHash() {
  if (applyingHash) return;
  const r = activeRoute();
  const h = '#/' + r.type + (r.id ? '/' + r.id : '') + (r.mine ? '/mine' : r.tab ? '/' + r.tab : '');
  if (location.hash !== h) history.pushState(null, '', h);
}
function fromHash() {
  const [, type, id, mine] = location.hash.split('/');
  if (!type || type === 'join' || type === 'login') return;
  applyingHash = true;
  open(id ? { type, id, ...(mine === 'mine' ? { mine: true } : mine ? { tab: mine } : {}) } : { type });
  applyingHash = false;
}
addEventListener('popstate', () => { fromHash(); listeners.forEach((fn) => fn({})); });
