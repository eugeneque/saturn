// Сайдбар: вверху логотип Artifact, «⋯» (встречи, приложения, Artifact MCP, «Что нового?», настройки) и «скрыть»; под ним —
// навигация «Обзор · Почта · Календарь · ИИ», в проекте — плашка проекта (другой проект или всё пространство). Внизу —
// пользователь: по клику меню с пространствами (⌃1…⌃9), входящими и настройками. Ниже — разделы выбранного проекта или
// пространства («⋯» у заголовка пространства: пригласить, настройки, удалить) и, в пространстве, список проектов.
// Документация и Wiki раскрываются деревом прямо на месте — без отдельных экранов сайдбара и кнопок «назад».
// Любой пункт и группу можно спрятать (правый клик или «Настроить сайдбар»); выбор хранится в аккаунте.
import { useEffect, useRef, useState } from '../vendor/preact-htm.js';
import { latest, SEEN_KEY } from './changelog.js';
import { calendars, useCalendars } from './calendar/center.js';
import { connectCalendar } from './calendar/sheets.js';
import { FirstSteps } from './firststeps.js';
import { mail, useMail } from './mail.js';
import { isMeetingPage, startRecording, stopRecording, useRecorder } from './meetings.js';
import { DATABASE } from './seed.js';
import { deleteSpaceAsk, leaveSpaceAsk, newProjectDialog, removeFolder, spaceSettings, projectSettings, SpaceIcon } from './spacesettings.js';
import { AISpark, NavPills } from './ds.js';
import { canInvite, openInviteDialog } from './invite.js';
import { openAgent, useAgentOpen } from './mira.js';
import * as S from './store.js';
import { html, Icon, menu, modal, popover, promptBox, toast, Toggle } from './ui.js';
import { activeRoute, open, prune, useWorkspace } from './workspace.js';
import { WikiTree } from './wiki.js';
import { LiveActivity } from './liveactivity.js';
import { SidebarUser } from './usermenu.js';

const isOn = (r, type, id) => r.type === type && (id == null || r.id === id);

// MARK: - Что можно спрятать

const GROUPS = { general: 'Общее', events: 'Ближайшие события', projects: 'Проекты', spaces: 'Документация', ext: 'Сторонние' };
/** «Обзор» и настройки не прячутся: через них всё возвращают. Встречи, приложения, MCP — в «⋯» группы «Общее». */
const ITEMS = [
  { id: 'mail', group: 'general', icon: 'mail', title: 'Почта' },
  { id: 'calendar', group: 'general', icon: 'calendar', title: 'Календарь' },
  { id: 'events', group: 'events', icon: 'calendar', title: 'Ближайшие события' },
  { id: 'projects', group: 'projects', icon: 'kanban', title: 'Проекты' },
  { id: 'spaces', group: 'spaces', icon: 'book-open', title: 'Документация' },
  { id: 'wiki', group: 'general', icon: 'library', title: 'Wiki' },
  { id: 'records', group: 'general', icon: 'audio-lines', title: 'Записи' },
  { id: 'ext', group: 'ext', icon: 'users', title: 'Сторонние' },
];
/** Иконки на выбор при создании пространства. */
const SPACE_ICONS = ['🪐', '💼', '🏠', '🚀', '📚', '🎯', '🌿', '🧪', '🎨', '🛠️'];
const list = (key) => new Set((S.setting(key) || '').split(',').filter(Boolean));
const hidden = () => list('sidebar.hidden');
const folded = () => list('sidebar.folded');
const save = (key, set) => S.setSetting(key, [...set].sort().join(','));
const shows = (id) => !hidden().has(id);
function setVisible(ids, visible) {
  const h = hidden();
  ids.forEach((id) => (visible ? h.delete(id) : h.add(id)));
  save('sidebar.hidden', h);
}
function fold(group) {
  const f = folded();
  f.has(group) ? f.delete(group) : f.add(group);
  save('sidebar.folded', f);
}

/** Для страницы настроек «Сайдбар»: пресеты и предпросмотр работают с тем же списком скрытого. */
export { GROUPS as SIDEBAR_GROUPS, ITEMS as SIDEBAR_ITEMS };
export const sidebarHidden = hidden;
export const setSidebarHidden = (ids) => save('sidebar.hidden', new Set(ids));

/** Открыть «Настроить сайдбар» откуда угодно (ссылка в «Что нового?»). */
export const customizeSidebar = () => dispatchEvent(new Event('saturn:customize-sidebar'));

function Customizer() {
  S.useData();
  const h = hidden();
  return html`<div class="side-custom">
    <div style="font-weight:600;font-size:14px">Настроить сайдбар</div>
    <div class="muted" style="font-size:12px;margin:3px 0 4px">Спрячьте то, чем не пользуетесь. Выбор сохранится в аккаунте.</div>
    ${Object.entries(GROUPS).map(([g, title]) => html`
      <div class="side-custom-h">${title}</div>
      ${ITEMS.filter((i) => i.group === g).map((i) => html`<label class="side-custom-row">
        <span class="ico"><${Icon} name=${i.icon} /></span><span class="grow">${i.title}</span>
        <${Toggle} on=${!h.has(i.id)} onChange=${(v) => setVisible([i.id], v)} />
      </label>`)}`)}
    <div class="row" style="border-top:1px solid var(--line);margin-top:10px;padding-top:10px">
      <span class="grow faint" style="font-size:11.5px">Обзор и настройки всегда на месте</span>
      <button class="btn small" disabled=${!h.size} onClick=${() => save('sidebar.hidden', new Set())}>Показать всё</button>
    </div>
    <button class="link-btn" style="margin-top:8px" onClick=${() => open({ type: 'settings', id: 'sidebar' })}>Пресеты и предпросмотр…</button>
  </div>`;
}

/** Создание пространства: имя, иконка и тип — личное (только вы) или общее (участники и доступы). */
function NewSpaceDialog({ close, onCreated }) {
  const [name, setName] = useState('');
  const [icon, setIcon] = useState(SPACE_ICONS[0]);
  const [type, setType] = useState('personal');
  const submit = () => {
    const n = name.trim() || (type === 'team' ? 'Общее пространство' : 'Личное пространство');
    const id = S.createSpace(n, icon, type);
    close(); onCreated?.(id);
  };
  return html`<form onSubmit=${(e) => { e.preventDefault(); submit(); }}>
    <div class="modal-head"><div class="modal-title">Новое пространство</div></div>
    <div class="modal-body">
      <div class="space-icon-pick">${SPACE_ICONS.map((i) => html`<button type="button" key=${i} class=${'space-icon' + (icon === i ? ' on' : '')} onClick=${() => setIcon(i)}>${i}</button>`)}</div>
      <input class="input" value=${name} onInput=${(e) => setName(e.target.value)} placeholder=${type === 'team' ? 'Например, «Команда продукта»' : 'Например, «Личное»'} autofocus />
      <div class="space-type">
        ${[{ id: 'personal', ic: 'lock-keyhole', t: 'Личное', d: 'Только вы: заметки, проекты, задачи.' }, { id: 'team', ic: 'users', t: 'Общее', d: 'Приглашайте людей и открывайте им нужные проекты.' }].map((o) => html`
          <button type="button" key=${o.id} class=${'space-type-card' + (type === o.id ? ' on' : '')} onClick=${() => setType(o.id)}>
            <span class="ico"><${Icon} name=${o.ic} /></span>
            <span class="st-title">${o.t}</span>
            <span class="st-sub">${o.d}</span>
          </button>`)}
      </div>
    </div>
    <div class="modal-foot">
      <button type="button" class="btn" onClick=${close}>Отмена</button>
      <button class="btn primary" disabled=${!name.trim()}>Создать</button>
    </div>
  </form>`;
}

export const newSpaceDialog = (onCreated) => modal((close) => html`<${NewSpaceDialog} close=${close} onCreated=${onCreated} />`);

/** Заголовок группы, как в Notion: тихий текст, по наведению — шеврон и действия; клик сворачивает. */
const GroupHead = ({ group, ids, title, children }) => {
  const isFolded = folded().has(group);
  return html`<div class=${'side-group' + (isFolded ? ' folded' : '')} onClick=${() => fold(group)}
    onContextMenu=${(e) => { e.preventDefault(); menu(e, [
      { label: isFolded ? 'Развернуть' : 'Свернуть', action: () => fold(group) },
      { label: 'Скрыть группу', action: () => setVisible(ids, false) },
      { label: 'Настроить сайдбар…', action: customizeSidebar }]); }}>
    <span>${title || GROUPS[group]}</span><${Icon} name="chevron-down" class="chev" />
    <span class="grow"></span><span class="trail" onClick=${(e) => e.stopPropagation()}>${children}</span>
  </div>`;
};

/** Сворачиваемое содержимое: высота анимируется через grid-template-rows, свёрнутое не ловит фокус. */
const Fold = ({ open: isOpen, children }) => html`<div class=${'fold' + (isOpen ? ' open' : '')} inert=${!isOpen}><div>${children}</div></div>`;

// MARK: - Цвета и плашки

export { tileColor, ProjectTile } from './project-tile.js';
import { ProjectTile } from './project-tile.js';

const memberCount = (s) => Math.max(1, (S.db.members[s.id] || []).length);
const people = (n) => `${n} ${n % 10 === 1 && n % 100 !== 11 ? 'участник' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? 'участника' : 'участников'}`;
/** Порядок в панели пространств: сначала общие, потом личные — по нему же ⌃1…⌃9. */
const orderedSpaces = () => { const all = S.workSpaces(); return [...all.filter((s) => S.spaceType(s) === 'team'), ...all.filter((s) => S.spaceType(s) !== 'team')]; };
const spaceSub = (s) => (S.spaceType(s) === 'team' ? `Общее · ${people(memberCount(s))}` : 'Личное пространство');

// MARK: - Переключатель: проект или пространство целиком

const plural = (n, one, few, many) => (n % 10 === 1 && n % 100 !== 11 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? few : many);

/**
 * Одна плашка вверху сайдбара выбирает, с чем работаем: всё пространство или один из его проектов.
 * Ниже — другие пространства (⌃1…⌃9), внизу — новый проект, новое пространство и настройки.
 */
function ContextSwitcher({ close, current, pickWhole, pickProject }) {
  S.useData();
  const [q, setQ] = useState('');
  const act = S.activeSpace();
  const projects = act ? S.projects(act.id) : [];
  const needle = q.trim().toLowerCase();
  const match = (...t) => !needle || t.some((x) => (x || '').toLowerCase().includes(needle));
  const ps = projects.filter((p) => match(p.name, p.code));
  const owner = S.isSpaceOwner(act);
  const limited = !!act?.projects;
  const choose = (fn) => () => { close(); fn(); };
  const openTasks = (p) => S.db.tasks.filter((t) => t.projectId === p.id && !t.done && !['failed', 'rejected'].includes(t.status)).length;
  return html`<div class="switcher ctx-switcher">
    ${projects.length > 6 ? html`<label class="field sw-search"><${Icon} name="search" /><input value=${q} onInput=${(e) => setQ(e.target.value)} placeholder="Найти проект" autofocus /></label>` : null}
    ${act ? html`<div class="sw-h">${act.name}</div>
      ${!limited && match(act.name, 'всё пространство') ? html`<button class=${'sw-row' + (!current ? ' on' : '')} onClick=${choose(pickWhole)}>
        <${SpaceIcon} s=${act} size=${26} />
        <span class="grow sw-text"><span class="ellipsis sw-name">Всё пространство</span><span class="ellipsis sw-sub">Документация, wiki и все проекты</span></span>
        ${!current ? html`<${Icon} name="check" />` : null}</button>` : null}
      ${ps.map((p) => { const n = openTasks(p); return html`<button key=${p.id} class=${'sw-row' + (current?.id === p.id ? ' on' : '')} onClick=${choose(() => pickProject(p))}>
        <${ProjectTile} p=${p} size=${26} />
        <span class="grow sw-text"><span class="ellipsis sw-name">${p.name}</span><span class="ellipsis sw-sub">${[p.code, n ? `${n} ${plural(n, 'открытая задача', 'открытые задачи', 'открытых задач')}` : 'Нет открытых задач'].filter(Boolean).join(' · ')}</span></span>
        ${current?.id === p.id ? html`<${Icon} name="check" />` : null}</button>`; })}
      ${!projects.length && owner ? html`<button class="sw-row sw-muted" onClick=${choose(() => newProjectDialog(act.id, (id) => pickProject(S.folder(id))))}><span class="sw-plus"><${Icon} name="plus" /></span><span class="grow sw-name">Создать первый проект</span></button>` : null}` : null}
    ${needle && !ps.length ? html`<div class="tree-empty" style="padding:8px 10px">Ничего не нашлось</div>` : null}
    <div class="sw-foot">
      ${act && owner ? html`<button class="sw-act" onClick=${choose(() => newProjectDialog(act.id, (id) => pickProject(S.folder(id))))}><${Icon} name="kanban" />Новый проект</button>` : null}
      ${current ? html`<button class="sw-act" onClick=${choose(() => projectSettings(current.id))}><${Icon} name="settings" />Настройки проекта</button>`
        : act ? html`<button class="sw-act" onClick=${choose(() => spaceSettings(act.id))}><${Icon} name="settings" />${owner ? 'Настройки пространства' : 'О пространстве'}</button>` : null}
    </div>
  </div>`;
}

// MARK: - Сайдбар пространства (второй слой)

export function Sidebar({ open: mobileOpen, collapsed: hiddenSide, onCollapse, onNavigate, onToggleSide }) {
  const db = S.useData();
  useWorkspace();
  const route = activeRoute();
  const [collapsed, setCollapsed] = useState(() => new Set(JSON.parse(localStorage.getItem('saturn.collapsed') || '[]')));
  const [renaming, setRenaming] = useState(null);
  const [dropTarget, setDropTarget] = useState(null);
  useCalendars();
  useMail();


  // Где открыта страница, папка или пространство — то пространство и активно в сайдбаре.
  const routeSpace = route.type === 'space' ? route.id : ['folder', 'tasks', 'planning', 'docs'].includes(route.type) ? S.folder(route.id)?.spaceId : route.type === 'page' ? S.page(route.id)?.spaceId : null;
  useEffect(() => {
    if (routeSpace && routeSpace !== S.activeSpaceId() && S.workSpaces().some((s) => s.id === routeSpace)) S.setActiveSpace(routeSpace);
  }, [routeSpace]);

  const go = (r) => { open(r); onNavigate?.(); };
  const toggle = (id) => {
    const next = new Set(collapsed);
    next.has(id) ? next.delete(id) : next.add(id);
    setCollapsed(next);
    localStorage.setItem('saturn.collapsed', JSON.stringify([...next]));
  };
  const expand = (...ids) => { const next = new Set(collapsed); ids.forEach((i) => i && next.delete(i)); setCollapsed(next); };

  const newPage = (space, folder) => { expand(space, folder); go({ type: 'page', id: S.createPage(space, folder) }); };
  const newDatabase = (space, folder) => { expand(space, folder); go({ type: 'page', id: S.createPage(space, folder, 'Новая база', DATABASE) }); };
  const newFolder = (space, parent) => { expand(space, parent); const id = S.createFolder(space, parent); setRenaming(id); };
  const newProject = (space) => newProjectDialog(space, (id) => go({ type: 'folder', id }));

  const cleanup = () => prune((r) => r.type === 'space' ? !!S.space(r.id) : ['folder', 'tasks', 'planning', 'docs'].includes(r.type) ? !!S.folder(r.id) : r.type === 'page' ? !!S.page(r.id) : true);
  async function remove(kind, item) {
    if (kind === 'folder') { if (await removeFolder(item)) cleanup(); return; }
    const { confirmBox } = await import('./ui.js');
    if (!await confirmBox(`Удалить страницу «${S.title(item)}»?`, 'Страница будет удалена без возможности восстановления.')) return;
    S.deletePage(item.id);
    cleanup();
  }

  const act = S.activeSpace();
  const rec = useRecorder();
  const actTeam = S.spaceType(act) === 'team';
  const owner = S.isSpaceOwner(act);
  const limited = !!act?.projects; // участнику открыты только некоторые проекты

  const addMenu = (e, space, folder) => {
    e.stopPropagation();
    const items = [
      { label: 'Страница', icon: 'file-text', action: () => newPage(space, folder) },
      { label: 'База данных', icon: 'table', action: () => newDatabase(space, folder) },
      { label: 'Папка', icon: 'folder', action: () => newFolder(space, folder) },
    ];
    if (!folder && S.isSpaceOwner(S.space(space))) items.push({ label: 'Проект', icon: 'kanban', action: () => newProject(space) });
    menu(e.currentTarget, items);
  };

  /** «Переместить в…»: корень пространства, проекты и папки того же пространства. */
  const moveMenu = (e, kind, item) => {
    const spaceId = item.spaceId;
    const self = kind === 'folder' ? item.id : null;
    const inside = (f) => self && S.folderPath(f.id).some((x) => x.id === self);
    const targets = S.db.folders.filter((f) => f.spaceId === spaceId && !inside(f))
      .map((f) => ({ f, path: S.folderPath(f.id).map((x) => x.name).join(' / ') }))
      .sort((a, b) => a.path.localeCompare(b.path, 'ru'));
    const current = kind === 'page' ? item.folderId ?? null : item.parentId ?? null;
    const put = (folderId) => {
      if (kind === 'page') S.movePage(item.id, spaceId, folderId); else S.moveFolder(item.id, folderId);
      expand(folderId);
    };
    menu(e, [
      { header: 'Переместить в' },
      ...(limited ? [] : [{ label: 'Корень пространства', icon: 'layers', key: current === null ? '✓' : undefined, action: () => put(null) }]),
      ...targets.map(({ f, path }) => ({ label: path, icon: f.type === 'project' ? 'kanban' : 'folder', key: current === f.id ? '✓' : undefined, action: () => put(f.id) })),
    ], { width: 260 });
  };

  // Перетаскивание страниц между папками.
  const dragProps = (p) => ({ draggable: true, onDragStart: (e) => { e.dataTransfer.setData('text/saturn-page', p.id); e.dataTransfer.effectAllowed = 'move'; } });
  const dropProps = (key, space, folder) => ({
    onDragOver: (e) => { if (e.dataTransfer.types.includes('text/saturn-page')) { e.preventDefault(); setDropTarget(key); } },
    onDragLeave: () => setDropTarget((t) => (t === key ? null : t)),
    onDrop: (e) => {
      const id = e.dataTransfer.getData('text/saturn-page');
      setDropTarget(null);
      if (id && S.page(id)?.spaceId === space) { e.preventDefault(); S.movePage(id, space, folder); expand(space, folder); }
    },
  });

  const Rename = ({ value, commit }) => {
    const ref = useRef();
    useEffect(() => { ref.current?.focus(); ref.current?.select(); }, []);
    const done = (ok) => { const v = ref.current.value.trim(); if (ok && v) commit(v); setRenaming(null); };
    return html`<input ref=${ref} value=${value} onKeyDown=${(e) => { if (e.key === 'Enter') done(true); if (e.key === 'Escape') done(false); }} onBlur=${() => done(true)} onClick=${(e) => e.stopPropagation()} />`;
  };

  const Row = ({ depth, expandable, expanded, selected, onToggle, onOpen, icon, name, empty, trailing, onContext, extra = {}, dropKey }) => html`
    <div class=${'tree-row' + (selected ? ' on' : '') + (dropKey && dropTarget === dropKey ? ' drop' : '')} onClick=${onOpen} onContextMenu=${(e) => { e.preventDefault(); onContext?.(e); }} ...${extra}>
      <span style=${{ width: depth * 16 + 'px', flex: 'none' }}></span>
      <button class=${'chev' + (expanded ? ' open' : '')} style=${{ visibility: expandable ? 'visible' : 'hidden' }} onClick=${(e) => { e.stopPropagation(); onToggle?.(); }}><${Icon} name="chevron-right" /></button>
      <span class="ico">${icon}</span>
      ${name}
      ${!empty && trailing ? html`<span class="trail">${trailing}</span>` : null}
    </div>`;

  const emoji = (e, fallback) => (e ? html`<span style="font-size:13px">${e}</span>` : html`<${Icon} name=${fallback} />`);
  const plus = (space, folder) => html`<button class="icon-btn" style="width:20px;height:20px;font-size:11px" onClick=${(e) => addMenu(e, space, folder)} title="Добавить"><${Icon} name="plus" /></button>`;

  function folderRow(space, f, depth) {
    const exp = !collapsed.has(f.id);
    return html`
      <${Row} key=${f.id} depth=${depth} expandable expanded=${exp} selected=${isOn(route, 'folder', f.id)} dropKey=${f.id}
        onToggle=${() => toggle(f.id)} onOpen=${() => go({ type: 'folder', id: f.id })}
        icon=${html`<${Icon} name=${exp ? 'folder-open' : 'folder'} />`}
        name=${renaming === f.id ? html`<${Rename} value=${f.name} commit=${(v) => S.renameFolder(f.id, v)} />` : html`<span class="name">${f.name}</span>`}
        trailing=${plus(space, f.id)}
        onContext=${(e) => menu(e, [
          { label: 'Новая страница', action: () => newPage(space, f.id) },
          { label: 'Новая база данных', action: () => newDatabase(space, f.id) },
          { label: 'Новая вложенная папка', action: () => newFolder(space, f.id) }, '-',
          { label: 'Переименовать', action: () => setRenaming(f.id) },
          { label: 'Переместить в…', action: () => moveMenu(e, 'folder', f) },
          { label: 'Удалить', danger: true, action: () => remove('folder', f) }])}
        extra=${dropProps(f.id, space, f.id)} />
      <${Fold} open=${exp}>${children(space, f.id, depth + 1)}<//>`;
  }

  function children(space, parent, depth, { skipProjects = false } = {}) {
    const folders = S.foldersIn(space, parent).filter((f) => !(skipProjects && f.type === 'project'));
    const pages = S.pagesIn(space, parent).filter((p) => !isMeetingPage(p.id));
    return html`
      ${folders.map((f) => folderRow(space, f, depth))}
      ${pages.map((p) => html`
        <${Row} key=${p.id} depth=${depth} selected=${isOn(route, 'page', p.id)} onOpen=${() => go({ type: 'page', id: p.id })}
          icon=${emoji(p.icon, 'file-text')} name=${html`<span class=${'name' + (p.title ? '' : ' empty')}>${S.title(p)}</span>`}
          onContext=${(e) => menu(e, [
            { label: 'Открыть', action: () => go({ type: 'page', id: p.id }) },
            { label: 'Переместить в…', action: () => moveMenu(e, 'page', p) },
            { label: 'Удалить', danger: true, action: () => remove('page', p) }])}
          extra=${dragProps(p)} />`)}
      ${!folders.length && !pages.length ? html`<div class="tree-empty" style=${{ paddingLeft: depth * 16 + 24 + 'px' }}>Внутри пока пусто</div>` : null}`;
  }

  // Где мы по маршруту: проект открытой страницы, папки, задач или вики — или пространство целиком.
  const wikiNow = route.type === 'wiki' ? S.wiki(route.id) : route.type === 'wikiPage' ? S.wiki(S.wikiPage(route.id)?.wikiId) : null;
  const routeFolder = ['folder', 'tasks', 'planning', 'docs', 'wikis'].includes(route.type) ? route.id : route.type === 'page' ? S.page(route.id)?.folderId : wikiNow?.projectId || null;
  const project = routeFolder ? S.projectOf(routeFolder) : null;
  // Маршрут внутри пространства, но вне проектов (документация, вики, страницы пространства) — контекст «всё пространство».
  const spaceScoped = !project && ['space', 'page', 'folder', 'docs', 'wikis', 'wiki', 'wikiPage'].includes(route.type);
  // Документация: корень проекта или пространства, его страницы и обычные папки.
  const inDocs = route.type === 'space' || route.type === 'docs' || route.type === 'page' || (route.type === 'folder' && S.folder(route.id)?.type !== 'project');

  // Выбранный проект держится и на общих экранах (главная, почта, календарь), пока не выберут другой контекст.
  const [pinned, setPinnedState] = useState(() => { try { return localStorage.getItem('saturn.sideProject') || ''; } catch { return ''; } });
  const setPinned = (id) => { setPinnedState(id || ''); try { localStorage.setItem('saturn.sideProject', id || ''); } catch {} };
  useEffect(() => { if (project) setPinned(project.id); else if (spaceScoped) setPinned(''); }, [project?.id, spaceScoped]);
  const pinnedProject = pinned ? S.folder(pinned) : null;
  const ctx = project || (!spaceScoped && pinnedProject?.type === 'project' && pinnedProject.spaceId === act?.id ? pinnedProject : null);

  // Раскрытые разделы «Документация» и «Wiki» (ключ — раздел и проект/пространство); текущий раскрывается сам.
  const [sections, setSections] = useState(() => { try { return new Set(JSON.parse(localStorage.getItem('saturn.sideSections') || '[]')); } catch { return new Set(); } });
  const setSection = (key, on) => setSections((prev) => {
    if (prev.has(key) === on) return prev;
    const next = new Set(prev); on ? next.add(key) : next.delete(key);
    try { localStorage.setItem('saturn.sideSections', JSON.stringify([...next])); } catch {}
    return next;
  });
  const ctxId = ctx?.id || act?.id;
  useEffect(() => {
    if (!ctxId) return;
    if (inDocs) setSection('docs:' + ctxId, true);
    if (['wiki', 'wikiPage'].includes(route.type)) setSection('wiki:' + ctxId, true);
  }, [route.type, route.id, ctxId]);

  const soon = calendars.upcoming(3);
  const time = (e) => {
    const d = new Date(e.start), today = new Date().toDateString() === d.toDateString();
    const day = today ? 'Сегодня' : d.toLocaleDateString('ru', { weekday: 'short', day: 'numeric', month: 'short' });
    return e.allDay ? day : `${day}, ${d.toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' })}`;
  };

  // «Настроить сайдбар» — всплывающее окно у кнопки внизу; открывается и ссылкой из «Что нового?».
  const customBtn = useRef();
  useEffect(() => {
    const show = () => customBtn.current && popover(customBtn.current, () => html`<${Customizer} />`, { width: 290, padding: 16 });
    addEventListener('saturn:customize-sidebar', show);
    return () => removeEventListener('saturn:customize-sidebar', show);
  }, []);

  // Плашка вверху: проект или всё пространство; там же — другие пространства.
  const pickSpace = (id) => { setPinned(''); S.setActiveSpace(id); setCollapsed(new Set()); go({ type: 'dashboard' }); };
  const pickWhole = () => { setPinned(''); if (project) go({ type: 'dashboard' }); };
  const pickProject = (p) => { if (!p) return; setPinned(p.id); go({ type: 'folder', id: p.id }); };
  const switchCtx = (e) => popover(e.currentTarget, (close) => html`<${ContextSwitcher} close=${close} current=${ctx} pickWhole=${pickWhole} pickProject=${pickProject} />`, { width: 300, padding: 6 });
  // ⌃1…⌃9 — сразу в пространство по порядку в панели.
  useEffect(() => {
    const key = (e) => {
      if (!e.ctrlKey || e.metaKey || e.altKey || !/^Digit[1-9]$/.test(e.code)) return;
      const s = orderedSpaces()[Number(e.code.slice(5)) - 1];
      if (s) { e.preventDefault(); pickSpace(s.id); }
    };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, []);
  const more = (e) => menu(e.currentTarget, [
    { label: 'Записи встреч', icon: 'audio-lines', action: () => go({ type: 'meetings' }) },
    { label: 'Приложения', icon: 'puzzle', action: () => go({ type: 'apps' }) },
    { label: 'Artifact MCP', icon: 'waypoints', action: () => go({ type: 'mcp' }) },
    '-',
    { label: 'Что нового?', icon: 'gift', key: S.setting(SEEN_KEY) !== latest.version ? '●' : undefined, action: () => go({ type: 'whatsNew' }) },
    { label: 'Настройки Artifact', icon: 'settings', action: () => go({ type: 'settings', id: 'general' }) },
    { label: 'Настроить сайдбар…', icon: 'sliders-horizontal', action: customizeSidebar },
  ], { width: 220 });
  const hideMenu = (id, title) => ITEMS.some((i) => i.id === id) ? (e) => { e.preventDefault(); menu(e, [{ label: `Скрыть «${title}»`, action: () => setVisible([id], false) }, { label: 'Настроить сайдбар…', action: customizeSidebar }]); } : null;
  const navRow = (id, icon, title, count, onClick, on = isOn(route, id)) => html`<button key=${id} class=${'side-row nav-row' + (on ? ' on' : '')} onClick=${onClick || (() => go({ type: id }))} onContextMenu=${hideMenu(id, title)}>
    <span class="ico"><${Icon} name=${icon} /></span><span class="grow ellipsis">${title}</span>${count ? html`<span class="nav-count">${count}</span>` : null}</button>`;

  /** Раздел с деревом внутри: клик открывает раздел, шеврон раскрывает дерево прямо в сайдбаре. */
  const sectionRow = ({ id, key, icon, title, count, on, onClick, trail, children: body }) => {
    const isOpen = sections.has(key);
    return html`<div key=${key} class="sec">
      <div class=${'side-row nav-row sec-row' + (on ? ' on' : '')} role="button" tabIndex="0" onClick=${() => { onClick(); setSection(key, true); }}
        onKeyDown=${(e) => { if (e.key === 'Enter') { onClick(); setSection(key, true); } }} onContextMenu=${hideMenu(id, title)}>
        <span class="ico"><${Icon} name=${icon} /></span><span class="grow ellipsis">${title}</span>
        ${trail ? html`<span class="sec-trail" onClick=${(e) => e.stopPropagation()}>${trail}</span>` : null}
        ${count ? html`<span class="nav-count">${count}</span>` : null}
        <button class=${'sec-chev' + (isOpen ? ' open' : '')} aria-label=${isOpen ? 'Свернуть' : 'Развернуть'} aria-expanded=${isOpen}
          onClick=${(e) => { e.stopPropagation(); setSection(key, !isOpen); }}><${Icon} name="chevron-right" /></button>
      </div>
      <${Fold} open=${isOpen}><div class="sec-tree">${isOpen ? body() : null}</div><//>
    </div>`;
  };

  const docsSection = () => {
    const sp = ctx ? ctx.spaceId : act.id, root = ctx ? ctx.id : null;
    const empty = !S.foldersIn(sp, root).filter((f) => ctx || f.type !== 'project').length && !S.pagesIn(sp, root).filter((p) => !isMeetingPage(p.id)).length;
    return sectionRow({
      id: 'spaces', key: 'docs:' + (root || sp), icon: 'book-open', title: 'Документация',
      on: ctx ? isOn(route, 'docs', ctx.id) : isOn(route, 'space', sp),
      onClick: () => go(ctx ? { type: 'docs', id: ctx.id } : { type: 'space', id: sp }),
      trail: html`<button class="icon-btn sec-add" title="Добавить страницу, базу или папку" aria-label="Добавить" onClick=${(e) => addMenu(e, sp, root)}><${Icon} name="plus" /></button>`,
      children: () => html`<div class="proj-tree" ...${dropProps(root || sp, sp, root)}>
        ${empty ? html`<button class="tree-add" onClick=${(e) => addMenu(e, sp, root)}><${Icon} name="plus" /><span>Добавить страницу</span></button>` : children(sp, root, 0, { skipProjects: !ctx })}</div>`,
    });
  };

  /** Записи встреч — раздел личного пространства: последние записи прямо в дереве, «Записать» справа. */
  const recordsSection = () => {
    const all = S.db.meetings.filter((m) => S.page(m.pageId)).sort((a, b) => b.started - a.started);
    const live = rec.phase === 'recording';
    return sectionRow({
      id: 'records', key: 'records', icon: 'audio-lines', title: 'Записи', count: all.length,
      on: route.type === 'meetings' || (route.type === 'page' && all.some((m) => m.pageId === route.id)),
      onClick: () => go({ type: 'meetings' }),
      trail: rec.phase === 'processing' ? null : html`<button class=${'icon-btn sec-add' + (live ? ' rec-on' : '')} title=${live ? 'Остановить запись' : 'Записать встречу'}
        aria-label=${live ? 'Остановить запись' : 'Записать встречу'} onClick=${() => (live ? stopRecording() : startRecording())}><${Icon} name=${live ? 'square' : 'mic'} /></button>`,
      children: () => html`
        ${all.slice(0, 8).map((m) => html`<button key=${m.id} class=${'side-row sec-item' + (isOn(route, 'page', m.pageId) ? ' on' : '')} onClick=${() => go({ type: 'page', id: m.pageId })}>
          <span class="ico"><${Icon} name="audio-lines" /></span><span class="grow ellipsis">${S.title(S.page(m.pageId))}</span></button>`)}
        ${all.length > 8 ? html`<button class="side-row sec-item muted" onClick=${() => go({ type: 'meetings' })}><span class="ico"></span><span class="grow">Все записи · ${all.length}</span></button>` : null}
        ${!all.length ? html`<div class="tree-empty" style="padding-left:24px">Записей пока нет</div>` : null}`,
    });
  };

  const wikiSection = () => {
    const sp = ctx ? ctx.spaceId : act.id, place = ctx ? ctx.id : sp;
    const wikis = S.wikisOf(sp, ctx?.id || null);
    return sectionRow({
      id: 'wiki', key: 'wiki:' + place, icon: 'library', title: 'Wiki', count: wikis.length,
      on: route.type === 'wikis' && route.id === place,
      onClick: () => go({ type: 'wikis', id: place }),
      children: () => html`
        ${wikis.map((w) => html`<div key=${w.id}>
          <button class=${'side-row sec-item' + (route.type === 'wiki' && route.id === w.id ? ' on' : '')} onClick=${() => go({ type: 'wiki', id: w.id })}>
            <span class="ico">${w.icon ? html`<span>${w.icon}</span>` : html`<${Icon} name="library" />`}</span><span class="grow ellipsis">${w.name}</span></button>
          ${wikiNow?.id === w.id ? html`<div class="sec-subtree"><${WikiTree} w=${w} route=${route} go=${go} nested /></div>` : null}
        </div>`)}
        ${!wikis.length ? html`<button class="tree-add" onClick=${() => go({ type: 'wikis', id: place })}><${Icon} name="plus" /><span>Создать вики</span></button>` : null}`,
    });
  };

  /** Навигация вверху: выбранный раздел — пилюля с подписью, остальные — значки. ИИ открывает агента Миру в почте. */
  const agentOpen = useAgentOpen();
  const navActive = route.type === 'mail' && agentOpen && db.mailAccounts.length ? 'ai' : ['dashboard', 'mail', 'calendar'].includes(route.type) ? route.type : null;
  const topNav = () => html`<${NavPills} label="Разделы" active=${navActive} items=${[
    { id: 'dashboard', icon: 'house', label: 'Обзор', onClick: () => go({ type: 'dashboard' }) },
    shows('mail') && { id: 'mail', icon: 'mail', label: 'Почта', count: mail.unread(), onClick: () => go({ type: 'mail' }) },
    shows('calendar') && { id: 'calendar', icon: 'calendar', label: 'Календарь', onClick: () => go({ type: 'calendar' }) },
    { id: 'ai', glyph: html`<${AISpark} />`, label: 'Мира', onClick: () => { go({ type: 'mail' }); openAgent(); if (!db.mailAccounts.length) toast('Мира работает с письмами — подключите почту'); } },
  ].filter(Boolean)} />`;

  /** «⋯» пространства, как в Notion: пригласить, настройки, удалить (участнику — «Покинуть»). */
  const spaceMenu = (e) => {
    const team = S.spaceType(act) === 'team', inviter = team && canInvite(act);
    menu(e.currentTarget, [
      { label: 'Пригласить', icon: 'user-plus', disabled: !inviter, note: !team ? 'Только в общем' : !inviter ? 'Нет прав' : undefined,
        action: () => openInviteDialog({ spaceId: act.id }) },
      { label: owner ? 'Настройки' : 'О пространстве', icon: 'settings', action: () => spaceSettings(act.id) },
      '-',
      owner ? { label: 'Удалить', icon: 'trash-2', danger: true, action: async () => { if (await deleteSpaceAsk(act)) go({ type: 'dashboard' }); } }
        : { label: 'Покинуть', icon: 'log-out', danger: true, action: async () => { if (await leaveSpaceAsk(act)) go({ type: 'dashboard' }); } },
    ], { width: 220 });
  };

  /** Разделы выбранного проекта или пространства — плоско, без отдельных экранов сайдбара. */
  const contextGroup = () => {
    if (!act) return null;
    if (ctx) {
      const openTasks = db.tasks.filter((t) => t.projectId === ctx.id && !t.done && !['failed', 'rejected'].includes(t.status)).length;
      return html`<${GroupHead} group="context" ids=${[]} title="Проект">
          <button class="icon-btn" style="width:20px;height:20px;font-size:11px" title="Настройки проекта" onClick=${() => projectSettings(ctx.id)}><${Icon} name="settings" /></button><//>
        <${Fold} open=${!folded().has('context')}>
          ${navRow('overview', 'layout-grid', 'Обзор', 0, () => go({ type: 'folder', id: ctx.id }), isOn(route, 'folder', ctx.id))}
          ${navRow('tasks', 'list-checks', 'Задачи', openTasks, () => go({ type: 'tasks', id: ctx.id }), isOn(route, 'tasks', ctx.id))}
          ${navRow('planning', 'chart-gantt', 'Планирование', 0, () => go({ type: 'planning', id: ctx.id }), isOn(route, 'planning', ctx.id))}
          ${shows('spaces') ? docsSection() : null}
          ${shows('wiki') ? wikiSection() : null}
        <//>`;
    }
    return html`<${GroupHead} group="context" ids=${[]} title=${act.name}>
        <button class="icon-btn" style="width:22px;height:20px" title="Пригласить, настройки, удалить" aria-label="Действия с пространством" aria-haspopup="menu" onClick=${spaceMenu}><${Icon} name="ellipsis" /></button><//>
      <${Fold} open=${!folded().has('context')}>
        ${shows('spaces') && !limited ? docsSection() : null}
        ${shows('wiki') && !limited ? wikiSection() : null}
        ${shows('records') && !actTeam && owner ? recordsSection() : null}
      <//>`;
  };

  const spaceProjects = act ? S.projects(act.id) : [];

  const projRow = (p) => html`<button key=${p.id} class=${'side-row proj-row' + (ctx?.id === p.id ? ' on' : '')} onClick=${() => pickProject(p)}
            onContextMenu=${(e) => { e.preventDefault(); menu(e, [
              { label: 'Открыть', action: () => pickProject(p) },
              { label: 'Задачи проекта', action: () => go({ type: 'tasks', id: p.id }) },
              { label: 'Планирование', action: () => go({ type: 'planning', id: p.id }) },
              '-', { label: 'Настройки проекта…', action: () => projectSettings(p.id) }, ...(owner ? [{ label: 'В группу…', action: () => groupMenu(e, p) }] : []), ...(owner ? [{ label: 'Удалить проект', danger: true, action: () => remove('folder', p) }] : [])]); }}
            ...${dropProps(p.id, act.id, p.id)}>
          <${ProjectTile} p=${p} size=${20} /><span class="grow ellipsis">${p.name}</span>
          ${p.code ? html`<span class="proj-code">${p.code}</span>` : null}
        </button>`;
  const groupedProjects = () => {
    const groups = S.pgroups(act.id), byGroup = (g) => spaceProjects.filter((p) => p.groupId === g.id);
    return [...groups.filter((g) => byGroup(g).length || owner).map((g) => ({ group: g, items: byGroup(g) })),
      { group: null, items: spaceProjects.filter((p) => !groups.some((g) => g.id === p.groupId)) }];
  };
  const groupMenu = (e, p) => menu(e, [
    ...S.pgroups(act.id).map((g) => ({ label: g.name, key: p.groupId === g.id ? '✓' : undefined, action: () => S.setProjectGroup(p.id, g.id) })),
    ...(p.groupId ? [{ label: 'Убрать из группы', action: () => S.setProjectGroup(p.id, null) }] : []),
    '-', { label: 'Новая группа…', action: async () => { const n = await promptBox('Название группы'); if (n) S.setProjectGroup(p.id, S.createGroup(act.id, n)); } }]);
  // Список проектов — только в контексте пространства: внутри проекта переключаются через плашку вверху.
  const projectsGroup = () => !ctx && act && shows('projects') && (spaceProjects.length || owner) ? html`<${GroupHead} group="projects" ids=${['projects']}>
        ${owner ? html`<button class="icon-btn" style="width:20px;height:20px;font-size:11px" title="Новый проект" onClick=${() => newProject(act.id)}><${Icon} name="plus" /></button>` : null}<//>
      <${Fold} open=${!folded().has('projects')}>
        ${groupedProjects().map(({ group, items }) => group ? html`<div key=${group.id} class="proj-group">
            <button class="side-row proj-group-head" onClick=${() => fold('pg:' + group.id)}
              onContextMenu=${(e) => { e.preventDefault(); if (!owner) return; menu(e, [
                { label: 'Переименовать…', action: async () => { const n = await promptBox('Название группы', group.name); if (n) S.renameGroup(group.id, n); } },
                { label: 'Удалить группу', danger: true, action: () => S.deleteGroup(group.id) }]); }}>
              <${Icon} name=${folded().has('pg:' + group.id) ? 'chevron-right' : 'chevron-down'} size=${12} /><span class="grow ellipsis">${group.name}</span><span class="proj-code">${items.length}</span></button>
            ${folded().has('pg:' + group.id) ? null : items.map(projRow)}</div>` : items.map(projRow))}
        ${!spaceProjects.length ? html`<button class="tree-add" onClick=${() => newProject(act.id)}><${Icon} name="plus" /><span>Создать проект</span></button>` : null}
      <//>` : null;

  const body = () => html`
    ${contextGroup()}
    ${projectsGroup()}
    ${shows('ext') && db.sharedPages.length ? html`<${GroupHead} group="ext" ids=${['ext']} />
      <${Fold} open=${!folded().has('ext')}>${db.sharedPages.map((p) => html`
        <button key=${p.id} class=${'side-row side-ext' + (isOn(route, 'page', p.id) ? ' on' : '')} onClick=${() => go({ type: 'page', id: p.id })} title=${`От ${p.owner?.name || p.owner?.email || 'владельца'}`}>
          <span class="ico">${p.icon ? html`<span>${p.icon}</span>` : html`<${Icon} name="file-text" />`}</span>
          <span class="grow side-ext-text"><span class="ellipsis">${S.title(p)}</span><span class="side-ext-owner">${p.owner?.name || p.owner?.email || ''}</span></span>
        </button>`)}<//>` : null}
    ${shows('events') ? html`<${GroupHead} group="events" ids=${['events']} />
      <${Fold} open=${!folded().has('events')}>${!S.db.calAccounts.length
        ? html`<button class="side-row side-muted" onClick=${connectCalendar}><span class="ico"><${Icon} name="plus" /></span><span class="grow ellipsis">Подключить календарь</span></button>`
        : soon.length ? soon.map((e) => html`<button key=${e.id} class="side-event" onClick=${() => go({ type: 'calendar' })} title=${e.title}>
            <span class="side-event-bar" style=${{ background: e.color || 'var(--accent)' }}></span>
            <span class="grow"><span class="ellipsis side-event-title">${e.title || 'Без названия'}</span><span class="side-event-time">${time(e)}</span></span></button>`)
        : html`<div class="tree-empty" style="padding-left:9px">Ближайших событий нет</div>`}<//>` : null}`;

  return html`<aside class=${'sidebar' + (mobileOpen ? ' open' : '') + (hiddenSide ? ' collapsed' : '')} inert=${hiddenSide && !mobileOpen}>
    <div class="side-inner">
    <div class="side-top">
      <div class="side-brand">
        <span class="side-logo" aria-hidden="true"></span><span class="side-wordmark">Artifact</span>
        <span class="grow"></span>
        <button class="icon-btn side-more" title="Ещё: встречи, приложения, Artifact MCP, настройки" aria-label="Ещё" aria-haspopup="menu" onClick=${more}><${Icon} name="ellipsis" />${S.setting(SEEN_KEY) !== latest.version ? html`<span class="more-dot"></span>` : null}</button>
        <button class="icon-btn side-collapse" title="Скрыть сайдбар (⌘\\)" aria-label="Скрыть сайдбар" onClick=${onCollapse}><${Icon} name="chevrons-left" /></button>
      </div>
      <div class="side-nav">${topNav()}</div>
      ${ctx ? html`<button class="ctx-card" onClick=${switchCtx} title="Другой проект или всё пространство" aria-haspopup="dialog">
        <${ProjectTile} p=${ctx} size=${24} />
        <span class="grow ctx-text">
          <span class="ctx-name ellipsis">${ctx.name}</span>
          <span class="ctx-sub ellipsis">${[ctx.code, act?.name].filter(Boolean).join(' · ')}</span>
        </span>
        <${Icon} name="chevrons-up-down" class="ctx-chev" />
      </button>` : null}
    </div>
    <div class="side-scroll">
      ${body()}
    </div>
    <div class="side-bottom">
      <${FirstSteps} go=${go} />
      <${LiveActivity} />
      <${SidebarUser} buttonRef=${customBtn} spaces=${orderedSpaces()} activeId=${act?.id} subtitle=${spaceSub}
        pickSpace=${pickSpace} newSpace=${() => newSpaceDialog(pickSpace)} />
    </div>
    </div>
  </aside>`;
}
