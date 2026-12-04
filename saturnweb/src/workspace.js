// Навигация: одно текущее место (пространство, проект, задачи, документация, страница…) без вкладок.
// Адрес в строке браузера отражает его: #/page/<id>, #/tasks/<id>… — «назад» работает.
import { useEffect, useState } from '../vendor/preact-htm.js';
import { store } from './api.js';

/** «Домой» — корень активного пространства (отдельного «Обзора» нет). Адрес #/dashboard из старых ссылок тоже ведёт сюда;
 *  куда именно, решает оболочка через setHome — пока данных нет, маршрут остаётся «домой» и раскрывается позже. */
const HOME = { type: 'dashboard' };
let homeOf = () => null;
export const setHome = (fn) => { homeOf = fn; };
const resolve = (r) => (r?.type === 'dashboard' ? homeOf() || HOME : r);
export const isHome = (r) => r?.type === 'dashboard';

export const ws = {
  section: HOME,
  back: null,              // куда вернуться из настроек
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
  ws.section = HOME;
  fromHash();
  emit();
}

export const activeRoute = () => ws.section ?? HOME;

export function open(route) {
  // Настройки — отдельная страница во всё окно; «Назад» возвращает туда, откуда пришли.
  if (route.type === 'settings') {
    if (ws.section?.type !== 'settings') ws.back = ws.section;
    route = { type: 'settings', id: route.id || 'general' };
  }
  route = resolve(route);
  ws.section = route;
  emit();
}

/** Раньше — «в текущей вкладке»; теперь любое открытие и так заменяет текущее место. */
export const replace = open;

/** Если текущего места больше нет (удалили страницу, папку), уходим на главную. */
export function prune(exists) {
  if (!exists(ws.section)) { ws.section = resolve(HOME); emit(); }
}

export function closeSettings() { ws.section = ws.back && ws.back.type !== 'settings' ? ws.back : resolve(HOME); ws.back = null; emit(); }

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
