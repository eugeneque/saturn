// Вкладки и разделы — как UI/Workspace.swift. Страницы, папки и пространства открываются вкладками,
// разделы (дашборд, почта, новости…) — поверх, без вкладки. Вкладки помнятся в этом браузере.
import { useEffect, useState } from '../vendor/preact-htm.js';
import { store, uid } from './api.js';

const tabbable = (r) => ['space', 'folder', 'page'].includes(r.type);
const same = (a, b) => a && b && a.type === b.type && a.id === b.id;

export const ws = {
  tabs: [],
  active: null,
  section: { type: 'dashboard' },
  settings: null,          // открытый раздел настроек или null
  key: '',
};

const listeners = new Set();
const emit = () => { listeners.forEach((fn) => fn({})); syncHash(); };
export function useWorkspace() {
  const [, set] = useState(0);
  useEffect(() => { listeners.add(set); return () => listeners.delete(set); }, []);
  return ws;
}

export function loadTabs(userId) {
  ws.key = `saturn.tabs.${userId}`;
  ws.tabs = (store.get(ws.key, []) || []).filter((t) => t.route && tabbable(t.route));
  ws.active = ws.tabs[0]?.id ?? null;
  ws.section = { type: 'dashboard' };
  fromHash();
  emit();
}
const persist = () => store.set(ws.key, ws.tabs);

export const activeRoute = () => ws.section ?? ws.tabs.find((t) => t.id === ws.active)?.route ?? { type: 'dashboard' };
export const selectedTab = () => (ws.section ? null : ws.active);

export function select(id) { ws.active = id; ws.section = null; emit(); }

export function open(route) {
  if (route.type === 'settings') { ws.settings = route.id || 'general'; emit(); return; }
  if (!tabbable(route)) { ws.section = route; emit(); return; }
  ws.section = null;
  const t = ws.tabs.find((x) => same(x.route, route));
  if (t) ws.active = t.id;
  else {
    const tab = { id: uid(), route };
    const i = ws.tabs.findIndex((x) => x.id === ws.active);
    ws.tabs.splice(i >= 0 ? i + 1 : ws.tabs.length, 0, tab);
    ws.active = tab.id;
  }
  persist(); emit();
}

/** Открыть в текущей вкладке, не плодя новые (⌥-клик). */
export function replace(route) {
  if (!tabbable(route) || ws.section) return open(route);
  const t = ws.tabs.find((x) => x.id === ws.active);
  if (!t) return open(route);
  const existing = ws.tabs.find((x) => same(x.route, route));
  if (existing) ws.active = existing.id; else t.route = route;
  persist(); emit();
}

export function close(id) {
  const i = ws.tabs.findIndex((t) => t.id === id);
  if (i < 0) return;
  ws.tabs.splice(i, 1);
  if (!ws.tabs.length) { ws.active = null; ws.section = { type: 'dashboard' }; }
  else if (ws.active === id) ws.active = ws.tabs[Math.min(i, ws.tabs.length - 1)].id;
  persist(); emit();
}
export const closeActive = () => { const t = selectedTab(); if (t) close(t); };
export function closeOthers(id) { ws.tabs = ws.tabs.filter((t) => t.id === id); select(id); persist(); }

export function prune(exists) {
  const before = ws.tabs.length;
  ws.tabs = ws.tabs.filter((t) => exists(t.route));
  if (!ws.tabs.some((t) => t.id === ws.active)) ws.active = ws.tabs.at(-1)?.id ?? null;
  if (!ws.active && !ws.section) ws.section = { type: 'dashboard' };
  if (before !== ws.tabs.length) { persist(); emit(); }
}

export function move(id, before) {
  if (id === before) return;
  const from = ws.tabs.findIndex((t) => t.id === id);
  if (from < 0) return;
  const [tab] = ws.tabs.splice(from, 1);
  const to = ws.tabs.findIndex((t) => t.id === before);
  ws.tabs.splice(to < 0 ? ws.tabs.length : to, 0, tab);
  persist(); emit();
}

export function selectNext(delta) {
  const i = ws.tabs.findIndex((t) => t.id === ws.active);
  if (i < 0 || !ws.tabs.length) return;
  if (ws.section) return select(ws.tabs[i].id);
  select(ws.tabs[(i + delta + ws.tabs.length) % ws.tabs.length].id);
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
