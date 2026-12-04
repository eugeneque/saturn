// Данные рабочего пространства в памяти браузера и их сохранение на сервер.
// Аналог Data/Library.swift: те же операции, только база — на сервере (saturnadmin/src/workspace.ts).
// Правки применяются сразу на экране, запрос уходит следом; ошибка — всплывашка, данные перечитываются.
import { useEffect, useState } from '../vendor/preact-htm.js';
import { PageSync } from './page-sync.js';
import { api, uid, store, token, upload } from './api.js';
import { WELCOME, READING_LIST } from './seed.js';
import { toast } from './ui.js';

export const db = {
  spaces: [], folders: [], pages: [], invitations: [], team: [], widgets: [], settings: {}, events: [], models: [],
  mailAccounts: [], mailFolders: [], calAccounts: [], meetings: [], secrets: new Set(), tasks: [],
  sharedPages: [], members: {}, linkedPages: [], pgroups: [], closedLinks: {}, wikis: [], wikiPages: [],
};

let version = 0;
const listeners = new Set();
export function changed() { version++; listeners.forEach((fn) => fn(version)); }
/** Номер версии данных — чтобы перечитывать производные выборки (SQL-виджеты) после правок. */
export const rev = () => version;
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
  db.invitations = b.invitations || [];
  /** Пространства, где кроме вас есть люди (или приглашения): в переключателе — «Общие». */
  db.team = b.team || [];
  db.spaces = b.space.sort(bySort);
  db.folders = b.folder.sort((a, b2) => bySort(a, b2) || a.name.localeCompare(b2.name));
  db.pages = b.pages.sort(bySort);
  for (const p of db.pages) {
    if (sync().busy(p.id)) Object.assign(p, sync().visible(p.id));
  }
  // Время правки каждой страницы на сервере: что стало новее — изменили на другом устройстве.
  const remote = new Set(b.pages.filter((p) => serverUpdated.has(p.id) && p.updated > serverUpdated.get(p.id)).map((p) => p.id));
  serverUpdated = new Map(b.pages.map((p) => [p.id, p.updated]));
  // Раздела «Новости» больше нет — его виджеты убираем и с сервера.
  for (const w of b.widget.filter((x) => x.kind === 'news')) deleteRecord('widget', w.id);
  db.widgets = b.widget.filter((x) => x.kind !== 'news').sort(bySort);
  db.settings = Object.fromEntries(b.setting.map((s) => [s.id, s.value]));
  // Словаря имён больше нет — сохранённые в нём фамилии удаляем с сервера.
  if ('meetings.glossary' in db.settings) { delete db.settings['meetings.glossary']; deleteRecord('setting', 'meetings.glossary'); }
  db.events = b.event;
  db.models = b.model;
  db.mailAccounts = b.mailAccount;
  db.mailFolders = b.mailFolder.sort(bySort);
  db.calAccounts = b.calAccount;
  db.meetings = b.meeting;
  db.secrets = new Set(b.secrets);
  db.tasks = b.task || [];
  db.pgroups = (b.pgroup || []).sort(bySort);
  // Вики: страницы с несохранёнными правками не затираем ответом сервера.
  db.wikis = (b.wiki || []).sort(bySort);
  db.wikiPages = (b.wikiPage || []).map((p) => (wikiTimers.has(p.id) ? db.wikiPages.find((x) => x.id === p.id) || p : p)).sort(bySort);
  db.closedLinks = b.closedLinks || {};
  db.sharedPages = b.sharedPages || [];
  db.members = b.members || {};
  // Чужие страницы, открытые мне по приглашению: живут в списке «Сторонние», но открываются как обычные.
  // spaceId у них — чужое пространство, поэтому ни в одно дерево не попадут.
  db.pages = [...db.pages, ...db.sharedPages.filter((sp) => !db.pages.some((p) => p.id === sp.id))];
  // Записи встреч коллег, упомянутые на страницах наших пространств: только чтение, в деревьях их нет.
  db.linkedPages = b.linkedPages || [];
  db.pages = [...db.pages, ...db.linkedPages.filter((lp) => !db.pages.some((p) => p.id === lp.id))];
  changed();
  migrateMeetings();
  if ([...sync().pages.keys()].some(id => sync().busy(id))) { clearTimeout(flushTimer); flushTimer = setTimeout(flushPages, 1000); }
  if (remote.size) remoteListeners.forEach((fn) => fn(remote));
  return b;
}

let serverUpdated = new Map();
const remoteListeners = new Set();
/** Страницы, изменённые на другом устройстве (macOS) — открытый редактор их перечитывает. */
export const onRemoteEdits = (fn) => { remoteListeners.add(fn); return () => remoteListeners.delete(fn); };

/** Подтянуть изменения с других устройств, если здесь ничего не сохраняется прямо сейчас. */
export async function pullChanges() {
  if (inflight || creating.size) return false;
  await reload().catch(() => {});
  return true;
}

/** Несколько уведомлений подряд (синхронизация Mac, перенос папки) — одно перечитывание. */
let reloadTimer = null;
export function requestReload(delay = 700) {
  clearTimeout(reloadTimer);
  reloadTimer = setTimeout(async () => { if (!await pullChanges()) requestReload(1000); }, delay);
}

/**
 * Живое уведомление о странице (src/live.js): её название и значок в списках обновляются сразу, без перечитывания
 * всей базы; открытый редактор подтягивает содержимое сам (onRemoteEdits). Новая или перенесённая страница —
 * повод перечитать базу.
 */
export function remotePage(e) {
  const p = page(e.id);
  if (!p || p.spaceId !== e.spaceId || (p.folderId ?? null) !== (e.folderId ?? null)) requestReload();
  else {
    const fresh = sync().state(e.id) ? sync().known(e.id) >= e.updated : (p.updated ?? 0) >= e.updated;
    if (!sync().busy(e.id) && (p.title !== e.title || p.icon !== e.icon)) { p.title = e.title; p.icon = e.icon; }
    if ((p.updated ?? 0) < e.updated) p.updated = e.updated;
    changed();
    if (fresh) return;
  }
  serverUpdated.set(e.id, Math.max(serverUpdated.get(e.id) || 0, e.updated));
  remoteListeners.forEach((fn) => fn(new Set([e.id])));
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
export const pagesIn = (spaceId, folderId) => db.pages.filter((p) => p.spaceId === spaceId && (p.folderId ?? null) === (folderId ?? null) && !isHomePage(p.id));

/**
 * Главная проекта — обычная страница в папке проекта с предсказуемым id (как в macOS): созданная на двух устройствах
 * сразу, остаётся одной страницей. В списках папки не показывается — открывается пунктом «Обзор».
 */
export const homePageId = (projectId) => 'home-' + projectId;
export const isHomePage = (id) => String(id).startsWith('home-');
/** Главную создаёт сервер (только если её нет — общую не затереть), потом подтягиваем её себе. */
const homeAsked = new Set();
export function homePage(project) {
  const id = homePageId(project.id);
  if (page(id) || homeAsked.has(id)) return id;
  homeAsked.add(id);
  api(`/v1/w/projects/${project.id}/home`, {}).then(() => reload()).catch(() => homeAsked.delete(id));
  return id;
}
/**
 * «Обзор» личного пространства — страница с Widget Polygon и предсказуемым id (home-<spaceId>, в списках не видна).
 * Виджеты по умолчанию смотрят на все проекты всех пространств, к которым есть доступ; проект меняется в ⋯ виджета.
 */
export const overviewPageId = (spaceId) => 'home-' + spaceId;
const overviewMade = new Set();
export function overviewPage(sp) {
  const id = overviewPageId(sp.id);
  if (page(id) || overviewMade.has(id)) return id;
  overviewMade.add(id);
  createPage(sp.id, null, 'Обзор', overviewContent(), id);
  return id;
}
function overviewContent() {
  return JSON.stringify({ time: Date.now(), version: '2.31.7', blocks: [
    { id: 'intro', type: 'paragraph', data: { text: 'Ваш личный обзор: задачи и сроки из всех проектов, к которым у вас есть доступ. Нажмите «Изменить» на сетке, чтобы добавить виджеты, а в ⋯ виджета выберите проект из любого пространства.' } },
    { id: 'grid', type: 'polygon', data: { rows: 6, widgets: [
      { id: 'w-tasks', kind: 'tasks', x: 0, y: 0, w: 6, h: 4 },
      { id: 'w-progress', kind: 'progress', x: 6, y: 0, w: 3, h: 2 },
      { id: 'w-countdown', kind: 'countdown', x: 9, y: 0, w: 3, h: 2 },
      { id: 'w-deadlines', kind: 'deadlines', x: 6, y: 2, w: 6, h: 2 },
      { id: 'w-note', kind: 'note', x: 0, y: 4, w: 12, h: 2 },
    ] } },
    { id: 'after', type: 'paragraph', data: { text: '' } },
  ] });
}
export const recent = () => db.pages.filter((p) => p.id !== overviewPageId(p.spaceId)).sort((a, b) => b.updated - a.updated);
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
/** Тип: личное (только вы) или общее (участники, приглашения). Явное поле type, иначе — по участникам. */
export const spaceType = (s) => (s ? (s.type === 'meetings' ? 'personal' : s.type || ((s.shared || db.team.includes(s.id)) ? 'team' : 'personal')) : 'personal');
/**
 * Служебное хранилище записей встреч: личное, в переключателе пространств его нет — у встреч свой раздел.
 * Старые аккаунты: пространство «Встречи», где нет ничего, кроме записей встреч.
 */
export function isMeetingsSpace(s) {
  if (!s) return false;
  if (s.type === 'meetings') return true;
  if (s.shared || s.name !== 'Встречи') return false;
  const meetingPages = new Set(db.meetings.map((m) => m.pageId));
  const pages = db.pages.filter((p) => p.spaceId === s.id);
  return !db.folders.some((f) => f.spaceId === s.id) && pages.every((p) => meetingPages.has(p.id));
}
/** Личное пространство, где живут записи встреч: выбранное раньше, иначе основное или первое личное; нет — создаём «Личное». */
export function recordsSpaceId() {
  const own = (s) => s && !s.shared && !db.team.includes(s.id) && s.type !== 'meetings' && spaceType(s) === 'personal' && !isMeetingsSpace(s);
  const saved = space(setting('meetings.space'));
  if (own(saved)) return saved.id;
  const pick = [space(setting('space.active')), ...db.spaces].find(own);
  const id = pick?.id || createSpace('Личное', '🪐', 'personal');
  setSetting('meetings.space', id);
  return id;
}

/**
 * Записи встреч раньше жили в служебном пространстве «Встречи» (его создаёт и macOS-приложение). Страницы встреч —
 * свои записи и страницы со значком 🎙️ из macOS — переносим в «Записи» личного пространства; страницам из macOS
 * заводим запись встречи, чтобы они были в списке. Само пространство не удаляем — macOS найдёт его и пишет туда
 * дальше, — а помечаем служебным: в переключателе его нет, новые страницы переедут при следующем открытии.
 */
let migrating = false;
const legacyMeetingsSpace = (s) => !!s && !s.shared && !db.team.includes(s.id) && (s.type === 'meetings' || (s.name === 'Встречи' && !db.folders.some((f) => f.spaceId === s.id)));
function migrateMeetings() {
  if (migrating) return;
  const own = new Set(db.meetings.map((m) => m.pageId));
  const isMeeting = (p) => own.has(p.id) || p.icon === '🎙️';
  const old = db.spaces.filter((s) => legacyMeetingsSpace(s) && db.pages.some((p) => p.spaceId === s.id && isMeeting(p)));
  const untyped = db.spaces.filter((s) => legacyMeetingsSpace(s) && s.type !== 'meetings' && db.pages.filter((p) => p.spaceId === s.id).every(isMeeting));
  if (!old.length && !untyped.length) return;
  migrating = true;
  const home = recordsSpaceId();
  for (const s of old) {
    for (const p of db.pages.filter((x) => x.spaceId === s.id && isMeeting(x))) {
      if (!own.has(p.id)) {
        const at = p.created || p.updated || Date.now();
        put('meeting', { id: uid(), pageId: p.id, service: 'Встреча', started: at, ended: at, attendees: [], phrases: [], audio: [], summary: null, commentable: false, source: 'macos' });
      }
      savePage(p.id, { spaceId: home, folderId: null });
    }
  }
  // Пространство без своих страниц — служебное: скрыто из переключателя, macOS пишет в него и дальше.
  for (const s of untyped) if (db.pages.every((p) => p.spaceId !== s.id || isMeeting(p))) updateSpace(s.id, { type: 'meetings' });
  flushPages().catch(() => {}).finally(() => { migrating = false; });
}

/** Пространства для переключателя: без служебного хранилища встреч. */
export const workSpaces = () => db.spaces.filter((s) => !isMeetingsSpace(s));
/** Создатель пространства — его администратор: настройки, участники, доступы, удаление проектов. */
export const isSpaceOwner = (s) => !!s && !s.shared;
/** Пространство, выбранное в переключателе вверху сайдбара. */
export const activeSpaceId = () => {
  const id = setting('space.active');
  const list = workSpaces();
  return list.some((s) => s.id === id) ? id : (list[0]?.id ?? db.spaces[0]?.id ?? null);
};
export const activeSpace = () => space(activeSpaceId());
export function setActiveSpace(id) { if (space(id)) setSetting('space.active', id); }

/** Я: {id, name, email} текущего пользователя (для исполнителей задач и фильтров). */
export const me = () => store.get('saturn.me')?.user || null;

export function createSpace(name, icon = '', type = 'personal', extra = {}) {
  const s = { id: uid(), name, icon, type, ...Object.fromEntries(Object.entries(extra).filter(([, v]) => v)), sort: (db.spaces.at(-1)?.sort ?? 0) + 1 };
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

// Папки и проекты
/** type: 'folder' (может быть вложена в проект) или 'project' (только корень пространства, со своим кодом задач). */
export function createFolder(spaceId, parentId = null, name = 'Новая папка', type = 'folder', extra = {}) {
  const f = { id: uid(), spaceId, parentId, name, type: type === 'project' ? 'project' : 'folder', ...extra, sort: Date.now() };
  db.folders.push(f); changed(); putRecord('folder', f, f.sort);
  return f.id;
}
export function renameFolder(id, name) {
  const f = folder(id); if (!f) return;
  f.name = name; changed(); putRecord('folder', f, f.sort);
}
export function updateFolder(id, patch) {
  const f = folder(id); if (!f) return;
  Object.assign(f, patch); changed(); return putRecord('folder', f, f.sort);
}
/** Перенос папки в другую папку того же пространства (проект остаётся в корне). */
export function moveFolder(id, parentId) {
  const f = folder(id); if (!f || f.type === 'project' || f.id === parentId) return;
  if (parentId && folderPath(parentId).some((x) => x.id === id)) return;
  f.parentId = parentId ?? null; changed(); putRecord('folder', f, f.sort);
}
/** Группы проектов пространства: только порядок в списке, права не затрагивают. */
export const pgroups = (spaceId) => db.pgroups.filter((g) => g.spaceId === spaceId);
export function createGroup(spaceId, name) {
  const g = { id: uid(), spaceId, name: name.trim() || 'Группа', sort: Date.now() };
  db.pgroups.push(g); changed(); putRecord('pgroup', g, g.sort);
  return g.id;
}
export function renameGroup(id, name) {
  const g = db.pgroups.find((x) => x.id === id); if (!g || !name.trim()) return;
  g.name = name.trim(); changed(); putRecord('pgroup', g, g.sort);
}
export function deleteGroup(id) {
  db.pgroups = db.pgroups.filter((g) => g.id !== id);
  for (const f of db.folders) if (f.groupId === id) delete f.groupId;
  changed(); deleteRecord('pgroup', id);
}
export function setProjectGroup(projectId, groupId) {
  const f = folder(projectId); if (!f) return;
  if (groupId) f.groupId = groupId; else delete f.groupId;
  changed(); return putRecord('folder', { ...f, groupId: groupId || null }, f.sort);
}
/** Проекты пространства. */
export const projects = (spaceId) => db.folders.filter((f) => f.spaceId === spaceId && f.type === 'project' && !f.parentId);
/** Проект, в котором лежит папка или страница (корень цепочки папок), или null. */
export function projectOf(folderId) {
  const root = folderPath(folderId)[0];
  return root?.type === 'project' ? root : null;
}
export const projectOfPage = (p) => (p ? projectOf(p.folderId) : null);
/** Все страницы проекта, включая вложенные папки. */
export const pagesOfProject = (projectId) => db.pages.filter((p) => projectOf(p.folderId)?.id === projectId);

const TRANSLIT = { а: 'A', б: 'B', в: 'V', г: 'G', д: 'D', е: 'E', ё: 'E', ж: 'ZH', з: 'Z', и: 'I', й: 'Y', к: 'K', л: 'L', м: 'M', н: 'N', о: 'O', п: 'P', р: 'R', с: 'S', т: 'T', у: 'U', ф: 'F', х: 'KH', ц: 'TS', ч: 'CH', ш: 'SH', щ: 'SCH', ъ: '', ы: 'Y', ь: '', э: 'E', ю: 'YU', я: 'YA' };
const latin = (s) => [...s.toLowerCase()].map((c) => TRANSLIT[c] ?? c.toUpperCase()).join('').replace(/[^A-Z0-9 ]/g, ' ');
/**
 * Варианты кода задач по названию проекта: «Синетрон» → SINT, SNTR, SINET…; «Карат» → KART, KRT, KARAT.
 * Только свободные в пространстве, от 2 до 5 символов, с буквы.
 */
export function suggestCodes(name, spaceId, exceptId = null) {
  const words = latin(name || '').split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const all = words.join('');
  const consonants = (w) => w[0] + w.slice(1).replace(/[AEIOUY]/g, '');
  const out = [];
  const single = [];
  single.push(all.slice(0, 3) + (all.slice(3).replace(/[AEIOUY]/g, '')[0] || ''), consonants(all).slice(0, 4), all.slice(0, 4), consonants(all).slice(0, 3), all.slice(0, 5));
  // Несколько слов — сначала аббревиатуры, затем варианты по первому слову.
  if (words.length > 1) out.push(words.map((w) => w[0]).join('').slice(0, 5), (words[0].slice(0, 2) + words.slice(1).map((w) => w[0]).join('')).slice(0, 5));
  out.push(...single);
  const taken = new Set(projects(spaceId).filter((p) => p.id !== exceptId).map((p) => String(p.code || '').toUpperCase()));
  const valid = (c) => /^[A-Z][A-Z0-9]{1,4}$/.test(c) && !taken.has(c);
  const unique = [...new Set(out.map((c) => c.replace(/[^A-Z0-9]/g, '')))].filter(valid);
  // Все варианты заняты — добавляем цифру.
  for (let i = 2; unique.length < 3 && i < 10; i++) { const c = (consonants(all).slice(0, 3) + i).slice(0, 5); if (valid(c) && !unique.includes(c)) unique.push(c); }
  return unique.slice(0, 4);
}
export function createProject(spaceId, name, code, config = {}) {
  const extra = Object.fromEntries(Object.entries(config).filter(([, v]) => v !== undefined));
  return createFolder(spaceId, null, name, 'project', { ...extra, code: (code || '').toUpperCase() });
}
/** Ключ задачи: SYNT-12; у задачи без проекта ключа нет. */
export function taskKey(t) {
  const p = t?.projectId && folder(t.projectId);
  return p?.code && t.number ? `${p.code}-${t.number}` : '';
}
export const taskByKey = (key) => db.tasks.find((t) => taskKey(t) === String(key).toUpperCase());
export function deleteFolder(id) {
  const ids = [id];
  for (let i = 0; i < ids.length; i++) for (const f of db.folders) if (f.parentId === ids[i]) ids.push(f.id);
  db.folders = db.folders.filter((f) => !ids.includes(f.id));
  db.pages = db.pages.filter((p) => !ids.includes(p.folderId));
  changed(); deleteRecord('folder', id);
}

// Страницы
export function createPage(spaceId, folderId = null, t = '', content = '', id = uid()) {
  const now = Date.now();
  const p = { id, spaceId, folderId, title: t, icon: '', cover: '', sort: now / 1000, created: now, updated: now };
  db.pages.push(p); changed();
  sync().seed(p.id, { ...p, content });
  const done = send(`/v1/w/pages/${p.id}`, { spaceId, folderId, title: t, content, sort: p.sort, created: now })
    .then((r) => { if (r?.updated) serverUpdated.set(p.id, r.updated); });
  creating.set(p.id, done);
  done.finally(() => creating.delete(p.id));
  return p.id;
}
const creating = new Map();
export const created = id => creating.get(id) || Promise.resolve();
const clientId = uid();
let engine, flushTimer;
function sync() {
  const scope = store.get('saturn.me')?.user?.id || 'unknown';
  if (!engine || engine.scope !== scope) {
    engine?.dispose();
    const credential = token.get();
    engine = new PageSync({ storage: localStorage, scope, clientId, changed,
      request: (path, body) => api(path, body, { token: credential }),
      remote: id => remoteListeners.forEach(fn => fn(new Set([id]), { cached: true })) });
  }
  return engine;
}
export const loadPage = async id => { await created(id); return sync().load(id); };
export const fetchRemotePage = id => sync().fetchRemote(id);
export const adoptRemotePage = (id, doc) => sync().adopt(id, doc);
/** Что сервер подтвердил последним (база для объединения) и что видно здесь. */
export const pageBase = id => sync().state(id)?.base || null;
export const pageSending = id => !!sync().state(id)?.sending;
export const pageVisible = id => sync().visible(id);
/** Ответ сервера на нашу же отправку уже несёт чужие правки — перечитывать страницу не нужно. */
export const cachedRemotePage = id => sync().state(id)?.remote || null;
/** Чужая версия показана в редакторе: своё — только отличие от неё; отправляем, если оно есть. */
export function rebasePage(id, doc, local) {
  sync().rebase(id, doc, local);
  const p = page(id), v = sync().visible(id);
  if (p && v) { Object.assign(p, { title: v.title, icon: v.icon, cover: v.cover, updated: Math.max(p.updated || 0, doc.updated || 0) }); changed(); }
  serverUpdated.set(id, Math.max(serverUpdated.get(id) || 0, doc.updated || 0));
  if (sync().busy(id)) { clearTimeout(flushTimer); flushTimer = setTimeout(flushPages, 300); }
}
// Обновление времени на сервере может относиться к нашей собственной отправке.
export function pageEditorMatches(id, doc) {
  const visible = sync().visible(id);
  return !!visible && ['content', 'title', 'icon', 'cover'].every(key => (visible[key] ?? '') === (doc?.[key] ?? ''));
}
export const pageSaveError = id => ['conflict', 'offline', 'error'].includes(sync().state(id)?.status);
export const pageDraftSafe = id => !sync().state(id)?.storageError;
export const hasLocalPageChanges = id => sync().busy(id);
export const markPageDirty = id => sync().markDirty(id);
export const pageDrafts = id => sync().drafts(id);
export function discardPageDraft(draft) { sync().discard(draft.key); changed(); }
export function restorePageDraft(id, draft) { const doc = sync().restore(id, draft); Object.assign(page(id) || {}, doc); return doc; }
export async function recoverPage(id) { const result = await sync().recover(id, uid()); if (result) await reload(); return result; }
export function retryPage(id) { return sync().flush(id, true); }
export function savePage(id, patch) {
  const p = page(id); if (!p) return;
  sync().edit(id, patch, { ...p });
  const { content, ...meta } = patch; Object.assign(p, meta); changed();
  clearTimeout(flushTimer); flushTimer = setTimeout(flushPages, 300);
}
export async function flushPages() {
  clearTimeout(flushTimer);
  const queue = sync();
  await Promise.all([...queue.pages.keys()].map(async id => { await created(id); await queue.flush(id); }));
}
window.addEventListener('online', () => { flushPages(); });
export function movePage(id, spaceId, folderId) { savePage(id, { spaceId, folderId: folderId ?? null }); }
export function deletePage(id) {
  const queue = sync(); queue.pages.delete(id); localStorage.removeItem(queue.key(id));
  db.pages = db.pages.filter(p => p.id !== id); changed(); send(`/v1/w/pages/${id}/delete`, {});
}
export async function appendToPage(id, markdown, heading) {
  await flushPages();
  if (hasLocalPageChanges(id)) throw new Error('Сначала сохраните текущие правки');
  const p = await api(`/v1/w/pages/${id}/append`, { markdown, heading });
  serverUpdated.set(id, p.updated); Object.assign(page(id) || {}, p); changed();
  remoteListeners.forEach(fn => fn(new Set([id])));
}
/**
 * Страницу переписали из фона (саммари встречи, имена голосов): открытый редактор перечитывает её целиком.
 * Сам он об этом не узнает — правка ушла через ту же очередь, и он продолжал бы показывать старое («Пишу саммари…»).
 */
const rewriteListeners = new Set();
export const onPageRewritten = (fn) => { rewriteListeners.add(fn); return () => rewriteListeners.delete(fn); };
export const pageRewritten = (id) => rewriteListeners.forEach((fn) => fn(id));

// Настройки
export const setting = (key) => db.settings[key];
export function setSetting(key, value) {
  if (value == null) { delete db.settings[key]; changed(); deleteRecord('setting', key); return; }
  db.settings[key] = String(value); changed();
  putRecord('setting', { id: key, value: String(value) });
}

// Виджеты
export function addWidget(kind, span, config = 'color') {
  const w = { id: uid(), kind, span, config, sort: (db.widgets.at(-1)?.sort ?? 0) + 1 };
  db.widgets.push(w); changed(); putRecord('widget', w, w.sort);
}
export function updateWidget(id, patch) {
  const w = db.widgets.find((x) => x.id === id); if (!w) return;
  Object.assign(w, patch); changed(); putRecord('widget', w, w.sort);
}
/** Цветной/монохромный: у «Своей метрики» стиль живёт внутри объектного конфигурации. */
export function setWidgetStyle(id, style) {
  const w = db.widgets.find((x) => x.id === id); if (!w) return;
  w.config = typeof w.config === 'object' && w.config ? { ...w.config, style } : style;
  changed(); putRecord('widget', w, w.sort);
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
  db.widgets.forEach((w) => { w.config = typeof w.config === 'object' && w.config ? { ...w.config, style } : style; }); changed();
  send('/v1/w/batch', { ops: db.widgets.map((w) => { const { id, sort, updated, ...data } = w; return { kind: 'widget', id, data, sort }; }) });
}

// MARK: - Задачи (отдельные сущности, а не страницы; чек-листы со страниц — S.tasks() на сервере)
/** data: { title, notes?, done?, status?, due?, priority?, spaceId?, pageId?, assignee?, tags?, subtasks? }.
* status: todo | progress | done | error | failed | rejected; done дублирует status == 'done' для обратной совместимости (виджет, фильтры). */
export function createTask(data) {
  const now = Date.now();
  const status = data.status || (data.done ? 'done' : 'todo');
  const t = { notes: '', done: false, due: null, priority: 'none', spaceId: null, projectId: null, pageId: null, assignee: null, tags: [], subtasks: [], creator: me()?.id || null, ...data, status, done: status === 'done', id: uid(), created: now, sort: now };
  db.tasks.push(t); changed();
  // Номер в проекте назначает сервер (ключи вида SYNT-12 не повторяются) — забираем его из ответа.
  saveTask(t);
  return t;
}
/** Номер, историю, комментарии и файлы задачи ведёт сервер — берём их из ответа на последнее сохранение. */
const taskSeq = new Map();
function saveTask(t) {
  const seq = (taskSeq.get(t.id) || 0) + 1;
  taskSeq.set(t.id, seq);
  return putRecord('task', t, t.sort).then((r) => {
    if (!r || taskSeq.get(t.id) !== seq) return;
    for (const k of ['number', 'history', 'comments', 'files', 'status', 'done', 'assignee', 'type', 'fields', 'relations', 'pageLinks', 'parentId', 'versionId', 'categoryId', 'start']) t[k] = r[k];
    changed();
  });
}
/** Комментарий и файл задачи: сервер проставит автора и время и запишет событие в историю. */
export function commentTask(id, text) {
  const t = db.tasks.find((x) => x.id === id); if (!t || !text.trim()) return;
  t.comments = [...(t.comments || []), { id: uid(), text: text.trim(), at: Date.now(), by: { id: me()?.id, name: me()?.name || me()?.email } }];
  changed(); return saveTask(t);
}
export async function attachTaskFile(id, file) {
  const f = await upload(file);
  const t = db.tasks.find((x) => x.id === id); if (!t) return;
  t.files = [...(t.files || []), { id: f.id, name: f.name, size: f.size, mime: f.mime, url: f.url }];
  changed(); return saveTask(t);
}
export function updateTask(id, patch) {
  const t = db.tasks.find((x) => x.id === id); if (!t) return;
  Object.assign(t, patch);
  if ('status' in patch) t.done = t.status === 'done';
  if ('done' in patch && !('status' in patch)) t.status = t.done ? 'done' : (t.status === 'done' ? 'todo' : t.status);
  if ('projectId' in patch) delete t.number;
  changed();
  saveTask(t);
}
export function deleteTask(id) {
  db.tasks = db.tasks.filter((t) => t.id !== id);
  changed(); deleteRecord('task', id);
}
export const taskById = (id) => db.tasks.find((t) => t.id === id);

// MARK: - Artifact Wiki
// Вики — отдельные от «Документации» и задач сайты базы знаний (saturnadmin/src/wiki.ts): вики проекта или
// пространства и её страницы из блоков. Комментариев и виджетов на вики нет.
export const wiki = (id) => db.wikis.find((w) => w.id === id);
export const wikiPage = (id) => db.wikiPages.find((p) => p.id === id);
/** Вики пространства (projectId = null) или проекта. */
export const wikisOf = (spaceId, projectId = null) => db.wikis.filter((w) => w.spaceId === spaceId && (w.projectId ?? null) === (projectId ?? null));
/** Страницы вики: все или дети одной страницы (parentId = null — верхний уровень). */
export const wikiPagesOf = (wikiId, parentId) => db.wikiPages.filter((p) => p.wikiId === wikiId && (parentId === undefined || (p.parentId ?? null) === (parentId ?? null)));
/** Править может участник с правом записи в проект; сервер присылает readOnly для остальных. */
export const canEditWiki = (w) => !!w && !w.readOnly;

const wikiSeq = new Map();
const wikiTimers = new Map();
function saveWiki(kind, item) {
  const seq = (wikiSeq.get(item.id) || 0) + 1;
  wikiSeq.set(item.id, seq);
  return putRecord(kind, item, item.sort).then((r) => {
    if (!r || wikiSeq.get(item.id) !== seq || wikiTimers.has(item.id)) return;
    const list = kind === 'wiki' ? db.wikis : db.wikiPages, i = list.findIndex((x) => x.id === item.id);
    if (i >= 0) { list[i] = { ...list[i], updatedBy: r.updatedBy, updated: r.updated, createdBy: r.createdBy }; changed(); }
  });
}
export function createWiki(spaceId, projectId, data) {
  const now = Date.now();
  const w = { name: 'Wiki', description: '', icon: '', ...data, spaceId, projectId: projectId || null, id: uid(), created: now, sort: now, updated: now, createdBy: me()?.id || null };
  db.wikis.push(w); changed();
  saveWiki('wiki', w);
  return w;
}
export function updateWiki(id, patch) {
  const w = wiki(id); if (!w) return;
  Object.assign(w, patch, { updated: Date.now() }); changed();
  saveWiki('wiki', w);
}
export function deleteWiki(id) {
  db.wikis = db.wikis.filter((w) => w.id !== id);
  db.wikiPages = db.wikiPages.filter((p) => p.wikiId !== id);
  changed(); deleteRecord('wiki', id);
}
export function createWikiPage(wikiId, parentId = null, data = {}) {
  const w = wiki(wikiId); if (!w) return null;
  const now = Date.now();
  const p = { title: '', summary: '', icon: '', label: '', cover: '', tags: [], blocks: [], ...data, wikiId, spaceId: w.spaceId, projectId: w.projectId || null, parentId: parentId || null,
    id: uid(), created: now, sort: now, updated: now, createdBy: me()?.id || null, updatedBy: { id: me()?.id, name: me()?.name || me()?.email || '' } };
  db.wikiPages.push(p); changed();
  saveWiki('wikiPage', p);
  return p;
}
/** Правка страницы: на экране сразу, на сервер — пачкой через 600 мс после последнего изменения. */
export function updateWikiPage(id, patch, { now = false } = {}) {
  const p = wikiPage(id); if (!p) return;
  Object.assign(p, patch, { updated: Date.now(), updatedBy: { id: me()?.id, name: me()?.name || me()?.email || '' } }); changed();
  clearTimeout(wikiTimers.get(id));
  const go = () => { wikiTimers.delete(id); const cur = wikiPage(id); if (cur) saveWiki('wikiPage', cur); };
  if (now) go(); else wikiTimers.set(id, setTimeout(go, 600));
}
export function flushWikiPages() { for (const [id, t] of [...wikiTimers]) { clearTimeout(t); wikiTimers.delete(id); const p = wikiPage(id); if (p) saveWiki('wikiPage', p); } }
globalThis.addEventListener?.('beforeunload', flushWikiPages);
/** Порядок и вложенность: sort — место среди соседей. */
export function moveWikiPage(id, parentId, sort) { updateWikiPage(id, { parentId: parentId || null, ...(sort != null ? { sort } : {}) }, { now: true }); db.wikiPages.sort(bySort); changed(); }
export function deleteWikiPage(id) {
  const gone = new Set([id]);
  for (let grew = true; grew;) { grew = false; for (const p of db.wikiPages) if (!gone.has(p.id) && gone.has(p.parentId)) { gone.add(p.id); grew = true; } }
  for (const x of gone) { clearTimeout(wikiTimers.get(x)); wikiTimers.delete(x); }
  db.wikiPages = db.wikiPages.filter((p) => !gone.has(p.id));
  changed(); deleteRecord('wikiPage', id);
}

// MARK: - Корзина проекта и документация задачи
/** Удалённые задачи и страницы проекта (поле kind): сервер хранит их 30 дней. */
export const projectTrash = (projectId) => api(`/v1/w/trash?project=${encodeURIComponent(projectId)}`);
export async function restoreFromTrash(id) { const t = await api(`/v1/w/trash/${encodeURIComponent(id)}/restore`, {}); await reload(); return t; }
export const purgeFromTrash = (id) => api(`/v1/w/trash/${encodeURIComponent(id)}/purge`, {});
/** Страницы, связанные с задачей: явные ссылки и упоминания #task:КЛЮЧ в тексте страниц. */
export const taskPages = (taskId) => api(`/v1/w/items/${encodeURIComponent(taskId)}/pages`);

// MARK: - Пространство: участники и доступ к проектам (только создатель)
export const spaceAccess = (id) => api(`/v1/w/spaces/${encodeURIComponent(id)}/access`);
export const setMemberAccess = (id, userId, projects) => api(`/v1/w/spaces/${encodeURIComponent(id)}/access`, { userId, projects });
export const removeMember = (id, userId) => api(`/v1/w/spaces/${encodeURIComponent(id)}/members/remove`, { userId });
export const cancelInvite = (id, inviteId) => api(`/v1/w/spaces/${encodeURIComponent(id)}/invites/cancel`, { inviteId });
export const inviteToSpace = (spaceId, email, projects = null) => api('/v1/w/invites', { spaceId, email, projects });
export const leaveSpace = (id) => api(`/v1/w/spaces/${encodeURIComponent(id)}/leave`, {}).then(() => reload());
/** Запись встречи, упомянутая на странице пространства, становится доступна его участникам (чтение и комментарии). */
export const grantMeeting = (pageId, spaceId) => api(`/v1/w/pages/${encodeURIComponent(pageId)}/grant`, { spaceId });

// MARK: - Доступ к странице по приглашению («Сторонние»)
export const pageShares = (id) => api(`/v1/w/pages/${encodeURIComponent(id)}/shares`).then((r) => r.shares);
export const sharePage = (id, email) => api(`/v1/w/pages/${encodeURIComponent(id)}/share`, { email }).then(() => reload());
export const unsharePage = (id, email) => api(`/v1/w/pages/${encodeURIComponent(id)}/share/delete`, { email }).then(() => reload());

// Прочие записи (события, модели, ящики, календари, встречи)
const LISTS = { event: 'events', model: 'models', mailAccount: 'mailAccounts', mailFolder: 'mailFolders', calAccount: 'calAccounts', meeting: 'meetings', task: 'tasks' };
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

export const DEFAULT_WIDGETS = ['weather', 'mail', 'calendar', 'rates'];

/** Пустой аккаунт: пространства из онбординга (или «Личное» и «Работа»), приветствие и виджеты — как seed() в macOS. */
export async function seed(spaces) {
  const { defaultSize } = await import('./widgets/kinds.js');
  const list = spaces?.length ? spaces : [{ name: 'Личное', icon: '🪐', type: 'personal' }, { name: 'Работа', icon: '💼', type: 'team' }];
  const ops = [];
  const now = Date.now();
  const ids = list.map((s, i) => {
    const id = uid();
    ops.push({ kind: 'space', id, data: { name: s.name, icon: s.icon, type: s.type || 'personal' }, sort: i + 1 });
    return id;
  });
  const ideas = uid();
  ops.push({ kind: 'folder', id: ideas, data: { spaceId: ids[0], parentId: null, name: 'Идеи' }, sort: now });
  ops.push({ id: uid(), page: { spaceId: ids[0], folderId: null, title: 'Добро пожаловать в Artifact', icon: '👋', content: WELCOME, sort: now / 1000 } });
  ops.push({ id: uid(), page: { spaceId: ids[0], folderId: ideas, title: 'Список чтения', content: READING_LIST, sort: now / 1000 + 1 } });
  DEFAULT_WIDGETS.forEach((k, i) => ops.push({ kind: 'widget', id: uid(), data: { kind: k, span: defaultSize(k), config: k === 'greeting' || k === 'calendar' ? 'color' : 'monochrome' }, sort: i }));
  ops.push({ kind: 'setting', id: 'web.seeded', data: { value: '1' } });
  await api('/v1/w/batch', { ops });
  await reload();
}

/** Пространства, добавленные на втором шаге онбординга уже после первого входа. */
export async function addSpaces(list) {
  for (const s of list) if (!db.spaces.some((x) => x.name.toLowerCase() === s.name.toLowerCase())) createSpace(s.name, s.icon, s.type || 'personal');
}

// Задачи, поиск, статистика — на сервере: содержимое всех страниц браузер не держит.
export const search = (q) => api('/v1/w/search?q=' + encodeURIComponent(q)).then((r) => r.hits);
export const tasks = () => api('/v1/w/tasks').then((r) => r.tasks);
export const setTask = (t, done) => api('/v1/w/tasks', { pageId: t.pageId, block: t.block, path: t.path, title: t.title, done });
export const stats = () => api('/v1/w/stats');

export const projectAccess = id => api(`/v1/w/projects/${encodeURIComponent(id)}/access`);
export const setProjectAccess = (id, userId, permission) => api(`/v1/w/projects/${encodeURIComponent(id)}/access`, { userId, permission });
export const setSpaceRole = (id, userId, role) => api(`/v1/w/spaces/${encodeURIComponent(id)}/role`, { userId, role });
export const transferSpace = (id, userId) => api(`/v1/w/spaces/${encodeURIComponent(id)}/transfer`, { userId });
