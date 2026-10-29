// Данные рабочего пространства в памяти браузера и их сохранение на сервер.
// Аналог Data/Library.swift: те же операции, только база — на сервере (saturnadmin/src/workspace.ts).
// Правки применяются сразу на экране, запрос уходит следом; ошибка — всплывашка, данные перечитываются.
import { useEffect, useState } from '../vendor/preact-htm.js';
import { api, uid } from './api.js';
import { WELCOME, READING_LIST } from './seed.js';
import { toast } from './ui.js';

export const db = {
  spaces: [], folders: [], pages: [], widgets: [], settings: {}, events: [], models: [],
  mailAccounts: [], mailFolders: [], calAccounts: [], meetings: [], secrets: new Set(),
};

let version = 0;
const listeners = new Set();
export function changed() { version++; listeners.forEach((fn) => fn(version)); }
/** Перерисовать компонент, когда данные поменялись. */
export function useData() {
  const [, set] = useState(0);
  useEffect(() => { listeners.add(set); return () => listeners.delete(set); }, []);
  return db;
}
export const subscribe = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };

const bySort = (a, b) => (a.sort ?? 0) - (b.sort ?? 0) || (a.created ?? 0) - (b.created ?? 0);

function fail(e) {
  toast(e.message || 'Не удалось сохранить', true);
  reload();
}
/** Запросов на сохранение в пути: пока они есть, данные с сервера не перечитываем — затрём свежие правки. */
let inflight = 0;
const send = (path, body) => {
  inflight++;
  return api(path, body).catch(fail).finally(() => { inflight--; });
};

export async function reload() {
  const b = await api('/v1/w/bootstrap');
  db.spaces = b.space.sort(bySort);
  db.folders = b.folder.sort((a, b2) => bySort(a, b2) || a.name.localeCompare(b2.name));
  db.pages = b.pages.sort(bySort);
  // Время правки каждой страницы на сервере: что стало новее — изменили на другом устройстве.
  const remote = new Set(b.pages.filter((p) => serverUpdated.has(p.id) && p.updated > serverUpdated.get(p.id)).map((p) => p.id));
  serverUpdated = new Map(b.pages.map((p) => [p.id, p.updated]));
  db.widgets = b.widget.sort(bySort);
  db.settings = Object.fromEntries(b.setting.map((s) => [s.id, s.value]));
  db.events = b.event;
  db.models = b.model;
  db.mailAccounts = b.mailAccount;
  db.mailFolders = b.mailFolder.sort(bySort);
  db.calAccounts = b.calAccount;
  db.meetings = b.meeting;
  db.secrets = new Set(b.secrets);
  changed();
  if (remote.size) remoteListeners.forEach((fn) => fn(remote));
  return b;
}

let serverUpdated = new Map();
const remoteListeners = new Set();
/** Страницы, изменённые на другом устройстве (macOS) — открытый редактор их перечитывает. */
export const onRemoteEdits = (fn) => { remoteListeners.add(fn); return () => remoteListeners.delete(fn); };

/** Подтянуть изменения с других устройств, если здесь ничего не сохраняется прямо сейчас. */
export async function pullChanges() {
  if (pending.size || inflight || creating.size) return;
  await reload().catch(() => {});
}

// MARK: - Записи

function putRecord(kind, item, sort) {
  const { id, sort: _s, updated: _u, ...data } = item;
  return send('/v1/w/records', { kind, id, data, sort });
}
const deleteRecord = (kind, id) => send('/v1/w/records/delete', { kind, id });

export const space = (id) => db.spaces.find((s) => s.id === id);
export const folder = (id) => db.folders.find((f) => f.id === id);
export const page = (id) => db.pages.find((p) => p.id === id);
export const foldersIn = (spaceId, parent) => db.folders.filter((f) => f.spaceId === spaceId && (f.parentId ?? null) === (parent ?? null));
export const pagesIn = (spaceId, folderId) => db.pages.filter((p) => p.spaceId === spaceId && (p.folderId ?? null) === (folderId ?? null));
export const recent = () => [...db.pages].sort((a, b) => b.updated - a.updated);
export const title = (p) => (p?.title ? p.title : 'Без названия');

export function folderPath(id) {
  const out = [];
  let f = id && folder(id);
  while (f) { out.unshift(f); f = f.parentId && folder(f.parentId); }
  return out;
}
export function pageCount(folderId) {
  return db.pages.filter((p) => p.folderId === folderId).length +
    db.folders.filter((f) => f.parentId === folderId).reduce((n, f) => n + pageCount(f.id), 0);
}

// Пространства
export function createSpace(name, icon = '') {
  const s = { id: uid(), name, icon, sort: (db.spaces.at(-1)?.sort ?? 0) + 1 };
  db.spaces.push(s); changed();
  putRecord('space', s, s.sort);
  return s.id;
}
export function updateSpace(id, patch) {
  const s = space(id); if (!s) return;
  Object.assign(s, patch); changed(); putRecord('space', s, s.sort);
}
export function deleteSpace(id) {
  const folders = new Set(db.folders.filter((f) => f.spaceId === id).map((f) => f.id));
  db.spaces = db.spaces.filter((s) => s.id !== id);
  db.folders = db.folders.filter((f) => !folders.has(f.id));
  db.pages = db.pages.filter((p) => p.spaceId !== id);
  changed(); deleteRecord('space', id);
}

// Папки
export function createFolder(spaceId, parentId = null, name = 'Новая папка') {
  const f = { id: uid(), spaceId, parentId, name, sort: Date.now() };
  db.folders.push(f); changed(); putRecord('folder', f, f.sort);
  return f.id;
}
export function renameFolder(id, name) {
  const f = folder(id); if (!f) return;
  f.name = name; changed(); putRecord('folder', f, f.sort);
}
export function deleteFolder(id) {
  const ids = [id];
  for (let i = 0; i < ids.length; i++) for (const f of db.folders) if (f.parentId === ids[i]) ids.push(f.id);
  db.folders = db.folders.filter((f) => !ids.includes(f.id));
  db.pages = db.pages.filter((p) => !ids.includes(p.folderId));
  changed(); deleteRecord('folder', id);
}

// Страницы
export function createPage(spaceId, folderId = null, t = '', content = '') {
  const now = Date.now();
  const p = { id: uid(), spaceId, folderId, title: t, icon: '', cover: '', sort: now / 1000, created: now, updated: now };
  db.pages.push(p); changed();
  const done = send(`/v1/w/pages/${p.id}`, { spaceId, folderId, title: t, content, sort: p.sort, created: now })
    .then((r) => { if (r?.updated) serverUpdated.set(p.id, r.updated); });
  creating.set(p.id, done);
  done.finally(() => creating.delete(p.id));
  return p.id;
}
export const loadPage = async (id) => { await created(id); return api(`/v1/w/pages/${id}`); };

/** Страницы, запрос на создание которых ещё в пути: правки к ним уходят только после него. */
const creating = new Map();
export const created = (id) => creating.get(id) || Promise.resolve();

/** Изменения одной страницы копятся и уходят пачкой — не на каждое нажатие клавиши. */
const pending = new Map();
let flushTimer = null;
export function savePage(id, patch) {
  const p = page(id);
  if (!p) return;
  const { content, ...meta } = patch;
  Object.assign(p, meta);
  if ('content' in patch || 'title' in patch || 'icon' in patch || 'cover' in patch) p.updated = Date.now();
  changed();
  pending.set(id, { ...(pending.get(id) || {}), ...patch });
  clearTimeout(flushTimer);
  flushTimer = setTimeout(flushPages, 600);
}
export async function flushPages() {
  clearTimeout(flushTimer);
  const list = [...pending];
  pending.clear();
  await Promise.all(list.map(async ([id, patch]) => {
    await created(id);
    const r = await send(`/v1/w/pages/${id}`, patch);
    // Своя правка — не повод перечитывать страницу.
    if (r?.updated) serverUpdated.set(id, r.updated);
  }));
}
window.addEventListener('beforeunload', () => {
  // Последние правки — keepalive-запросом, он переживёт закрытие вкладки.
  for (const [id, patch] of pending) {
    fetch(`/v1/w/pages/${id}`, { method: 'POST', keepalive: true, headers: { 'content-type': 'application/json', authorization: `Bearer ${JSON.parse(localStorage.getItem('saturn.token') || '""')}` }, body: JSON.stringify(patch) });
  }
});
export function movePage(id, spaceId, folderId) { savePage(id, { spaceId, folderId: folderId ?? null }); }
export function deletePage(id) {
  pending.delete(id);
  db.pages = db.pages.filter((p) => p.id !== id); changed();
  send(`/v1/w/pages/${id}/delete`, {});
}
export async function appendToPage(id, markdown, heading) {
  await flushPages();
  const p = await api(`/v1/w/pages/${id}/append`, { markdown, heading });
  serverUpdated.set(id, p.updated);
  Object.assign(page(id) || {}, p); changed();
}

// Настройки
export const setting = (key) => db.settings[key];
export function setSetting(key, value) {
  if (value == null) { delete db.settings[key]; changed(); deleteRecord('setting', key); return; }
  db.settings[key] = String(value); changed();
  putRecord('setting', { id: key, value: String(value) });
}

// Виджеты
export function addWidget(kind, span, style = 'color') {
  const w = { id: uid(), kind, span, config: style, sort: (db.widgets.at(-1)?.sort ?? 0) + 1 };
  db.widgets.push(w); changed(); putRecord('widget', w, w.sort);
}
export function updateWidget(id, patch) {
  const w = db.widgets.find((x) => x.id === id); if (!w) return;
  Object.assign(w, patch); changed(); putRecord('widget', w, w.sort);
}
export function removeWidget(id) { db.widgets = db.widgets.filter((w) => w.id !== id); changed(); deleteRecord('widget', id); }
export function reorderWidgets(ids) {
  const byId = new Map(db.widgets.map((w) => [w.id, w]));
  db.widgets = [...ids.map((i) => byId.get(i)).filter(Boolean), ...db.widgets.filter((w) => !ids.includes(w.id))];
  db.widgets.forEach((w, i) => { w.sort = i; });
  changed();
  send('/v1/w/batch', { ops: db.widgets.map((w) => { const { id, sort, updated, ...data } = w; return { kind: 'widget', id, data, sort }; }) });
}
export function setAllWidgetsStyle(style) {
  db.widgets.forEach((w) => { w.config = style; }); changed();
  send('/v1/w/batch', { ops: db.widgets.map((w) => { const { id, sort, updated, ...data } = w; return { kind: 'widget', id, data, sort }; }) });
}

// Прочие записи (события, модели, ящики, календари, встречи)
const LISTS = { event: 'events', model: 'models', mailAccount: 'mailAccounts', mailFolder: 'mailFolders', calAccount: 'calAccounts', meeting: 'meetings' };
export function put(kind, item) {
  const list = db[LISTS[kind]];
  const i = list.findIndex((x) => x.id === item.id);
  if (i >= 0) list[i] = { ...list[i], ...item }; else list.push(item);
  changed();
  return putRecord(kind, i >= 0 ? list[i] : item, item.sort);
}
export function remove(kind, id) {
  db[LISTS[kind]] = db[LISTS[kind]].filter((x) => x.id !== id);
  changed();
  return deleteRecord(kind, id);
}
export async function setSecret(key, value) {
  await api('/v1/w/secrets', { key, value });
  if (value) db.secrets.add(key); else db.secrets.delete(key);
  changed();
}

// MARK: - Первый вход

export const DEFAULT_WIDGETS = ['greeting', 'weather', 'rates', 'worldClock', 'recent', 'quickNote', 'news', 'tasks', 'stats', 'mail'];

/** Пустой аккаунт: пространства из онбординга (или «Личное» и «Работа»), приветствие и виджеты — как seed() в macOS. */
export async function seed(spaces) {
  const { defaultSize } = await import('./widgets/kinds.js');
  const list = spaces?.length ? spaces : [{ name: 'Личное', icon: '🪐' }, { name: 'Работа', icon: '💼' }];
  const ops = [];
  const now = Date.now();
  const ids = list.map((s, i) => {
    const id = uid();
    ops.push({ kind: 'space', id, data: { name: s.name, icon: s.icon }, sort: i + 1 });
    return id;
  });
  const ideas = uid();
  ops.push({ kind: 'folder', id: ideas, data: { spaceId: ids[0], parentId: null, name: 'Идеи' }, sort: now });
  ops.push({ id: uid(), page: { spaceId: ids[0], folderId: null, title: 'Добро пожаловать в Saturn', icon: '👋', content: WELCOME, sort: now / 1000 } });
  ops.push({ id: uid(), page: { spaceId: ids[0], folderId: ideas, title: 'Список чтения', content: READING_LIST, sort: now / 1000 + 1 } });
  DEFAULT_WIDGETS.forEach((k, i) => ops.push({ kind: 'widget', id: uid(), data: { kind: k, span: defaultSize(k), config: k === 'greeting' || k === 'calendar' ? 'color' : 'monochrome' }, sort: i }));
  ops.push({ kind: 'setting', id: 'web.seeded', data: { value: '1' } });
  await api('/v1/w/batch', { ops });
  await reload();
}

/** Пространства, добавленные на втором шаге онбординга уже после первого входа. */
export async function addSpaces(list) {
  for (const s of list) if (!db.spaces.some((x) => x.name.toLowerCase() === s.name.toLowerCase())) createSpace(s.name, s.icon);
}

// Задачи, поиск, статистика — на сервере: содержимое всех страниц браузер не держит.
export const search = (q) => api('/v1/w/search?q=' + encodeURIComponent(q)).then((r) => r.hits);
export const tasks = () => api('/v1/w/tasks').then((r) => r.tasks);
export const setTask = (t, done) => api('/v1/w/tasks', { pageId: t.pageId, block: t.block, path: t.path, done });
export const stats = () => api('/v1/w/stats');
