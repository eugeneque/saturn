// Сайдбар в двух режимах.
// Пространство: вверху — плашка пространства (иконка, название, тип) — по клику панель переключения пространств
// (⌃1…⌃9 — сразу), поиск, «Общее» (главная, почта, календарь, задачи, настройки пространства; в «⋯» — встречи,
// приложения, Saturn MCP, «Что нового?»), проекты с цветными значками, страницы пространства, «Сторонние».
// Проект: открыт проект — вверху плашка проекта (цветная буква, название, код) с выходом в пространство и меню проекта
// (обзор, задачи, планирование, документация). Сайдбар до «Документации» — только навигация.
// Документация: отдельный режим (проект или пространство) — кнопка «назад» и дерево папок и страниц.
// Wiki: открыта вики — свой режим: «назад» к списку вики, главная вики и дерево её разделов.
// Любой пункт и группу можно спрятать (правый клик или «Настроить сайдбар»); выбор хранится в аккаунте.
import { useEffect, useRef, useState } from '../vendor/preact-htm.js';
import { isPro } from './account.js';
import { latest, SEEN_KEY } from './changelog.js';
import { calendars, useCalendars } from './calendar/center.js';
import { connectCalendar } from './calendar/sheets.js';
import { FirstSteps } from './firststeps.js';
import { mail, useMail } from './mail.js';
import { isMeetingPage } from './meetings.js';
import { DATABASE } from './seed.js';
import { newProjectDialog, removeFolder, spaceSettings, projectSettings, SpaceIcon } from './spacesettings.js';
import * as S from './store.js';
import { highlighted, html, Icon, menu, modal, Mono, Moment, popover, promptBox, Toggle } from './ui.js';
import { activeRoute, open, prune, useWorkspace } from './workspace.js';
import { hubRoute, newWikiPage, WikiTree } from './wiki.js';

const isOn = (r, type, id) => r.type === type && (id == null || r.id === id);

// MARK: - Что можно спрятать

const GROUPS = { general: 'Общее', events: 'Ближайшие события', projects: 'Проекты', spaces: 'Документация', ext: 'Сторонние', bottom: 'Внизу' };
/** «Главная» и настройки не прячутся: через них всё возвращают. Встречи, приложения, MCP — в «⋯» группы «Общее». */
const ITEMS = [
  { id: 'mail', group: 'general', icon: 'mail', title: 'Почта' },
  { id: 'calendar', group: 'general', icon: 'calendar', title: 'Календарь' },
  { id: 'events', group: 'events', icon: 'calendar', title: 'Ближайшие события' },
  { id: 'projects', group: 'projects', icon: 'kanban', title: 'Проекты' },
  { id: 'spaces', group: 'spaces', icon: 'book-open', title: 'Документация' },
  { id: 'wiki', group: 'general', icon: 'library', title: 'Wiki' },
  { id: 'ext', group: 'ext', icon: 'users', title: 'Сторонние' },
  { id: 'pro', group: 'bottom', icon: 'sparkles', title: 'Карточка Saturn Pro' },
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
      <span class="grow faint" style="font-size:11.5px">Главная и настройки всегда на месте</span>
      <button class="btn small" disabled=${!h.size} onClick=${() => save('sidebar.hidden', new Set())}>Показать всё</button>
    </div>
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
    <div class="modal-head"><div style="font-weight:600;font-size:15px">Новое пространство</div></div>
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

// MARK: - Переключение пространств

/**
 * Панель пространств вместо выпадающего списка: у каждого — иконка, тип, участники, число проектов и ⌃1…⌃9.
 * Внизу — настройки текущего и создание нового.
 */
function SpaceSwitcher({ close, pick }) {
  S.useData();
  const [q, setQ] = useState('');
  const act = S.activeSpace();
  const all = orderedSpaces();
  const needle = q.trim().toLowerCase();
  const list = needle ? all.filter((s) => s.name.toLowerCase().includes(needle)) : all;
  const groups = [['Общие', list.filter((s) => S.spaceType(s) === 'team')], ['Личные', list.filter((s) => S.spaceType(s) !== 'team')]];
  const row = (s) => {
    const n = all.indexOf(s) + 1;
    const projects = S.projects(s.id).length;
    return html`<button key=${s.id} class=${'sw-row' + (s.id === act?.id ? ' on' : '')} onClick=${() => { close(); pick(s.id); }}>
      <${SpaceIcon} s=${s} size=${30} />
      <span class="grow sw-text"><span class="ellipsis sw-name">${s.name}</span>
        <span class="ellipsis sw-sub">${spaceSub(s)}${projects ? ` · ${projects} ${projects % 10 === 1 && projects % 100 !== 11 ? 'проект' : projects % 10 >= 2 && projects % 10 <= 4 && (projects % 100 < 10 || projects % 100 >= 20) ? 'проекта' : 'проектов'}` : ''}</span></span>
      ${s.id === act?.id ? html`<${Icon} name="check" />` : n <= 9 ? html`<kbd class="sw-key">⌃${n}</kbd>` : null}
    </button>`;
  };
  return html`<div class="switcher">
    ${all.length > 5 ? html`<label class="field sw-search"><${Icon} name="search" /><input value=${q} onInput=${(e) => setQ(e.target.value)} placeholder="Найти пространство" autofocus /></label>` : null}
    ${groups.map(([title, items]) => items.length ? html`<div class="sw-h">${title}</div>${items.map(row)}` : null)}
    ${!list.length ? html`<div class="tree-empty" style="padding:8px 10px">Ничего не нашлось</div>` : null}
    <div class="sw-foot">
      ${act ? html`<button class="sw-act" onClick=${() => { close(); spaceSettings(act.id); }}><${Icon} name="settings" />${S.isSpaceOwner(act) ? 'Настройки пространства' : 'О пространстве'}</button>` : null}
      <button class="sw-act" onClick=${() => { close(); newSpaceDialog(pick); }}><${Icon} name="plus" />Новое пространство</button>
    </div>
  </div>`;
}

// MARK: - Сайдбар пространства (второй слой)

export function Sidebar({ open: mobileOpen, collapsed: hiddenSide, onCollapse, onNavigate, onToggleSide }) {
  const db = S.useData();
  useWorkspace();
  const route = activeRoute();
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState(null);
  const [collapsed, setCollapsed] = useState(() => new Set(JSON.parse(localStorage.getItem('saturn.collapsed') || '[]')));
  const [renaming, setRenaming] = useState(null);
  const [dropTarget, setDropTarget] = useState(null);
  useCalendars();
  useMail();

  useEffect(() => {
    const q = query.trim();
    if (!q) { setHits(null); return; }
    const t = setTimeout(() => S.search(q).then(setHits).catch(() => setHits([])), 150);
    return () => clearTimeout(t);
  }, [query]);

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

  // Проект, в котором открыта страница или папка: сайдбар показывает только его.
  const wikiNow = route.type === 'wiki' ? S.wiki(route.id) : route.type === 'wikiPage' ? S.wiki(S.wikiPage(route.id)?.wikiId) : null;
  const routeFolder = ['folder', 'tasks', 'planning', 'docs', 'wikis'].includes(route.type) ? route.id : route.type === 'page' ? S.page(route.id)?.folderId : wikiNow?.projectId || null;
  const project = routeFolder ? S.projectOf(routeFolder) : null;
  // Документация — отдельный режим: страницы, обычные папки, корень документации проекта или пространства.
  const docsMode = route.type === 'space' || route.type === 'docs' || route.type === 'page' || (route.type === 'folder' && S.folder(route.id)?.type !== 'project');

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

  // Выбор пространства — вверху сайдбара: общие и личные, настройки текущего, новое пространство.
  const pick = (id) => { S.setActiveSpace(id); setCollapsed(new Set()); go({ type: 'dashboard' }); };
  const switchSpace = (e) => popover(e.currentTarget, (close) => html`<${SpaceSwitcher} close=${close} pick=${pick} />`, { width: 300, padding: 6 });
  // ⌃1…⌃9 — сразу в пространство по порядку в панели.
  useEffect(() => {
    const key = (e) => {
      if (!e.ctrlKey || e.metaKey || e.altKey || !/^Digit[1-9]$/.test(e.code)) return;
      const s = orderedSpaces()[Number(e.code.slice(5)) - 1];
      if (s) { e.preventDefault(); pick(s.id); }
    };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, []);
  const more = (e) => menu(e.currentTarget, [
    { label: 'Встречи', icon: 'audio-lines', action: () => go({ type: 'meetings' }) },
    { label: 'Приложения', icon: 'puzzle', action: () => go({ type: 'apps' }) },
    { label: 'Saturn MCP', icon: 'waypoints', action: () => go({ type: 'mcp' }) },
    '-',
    { label: 'Что нового?', icon: 'gift', key: S.setting(SEEN_KEY) !== latest.version ? '●' : undefined, action: () => go({ type: 'whatsNew' }) },
    { label: 'Настройки Saturn', icon: 'settings', action: () => go({ type: 'settings', id: 'general' }) },
    { label: 'Настроить сайдбар…', icon: 'sliders-horizontal', action: customizeSidebar },
  ], { width: 220 });
  const navRow = (id, icon, title, count, onClick) => html`<button key=${id} class=${'side-row nav-row' + (isOn(route, id) ? ' on' : '')} onClick=${onClick || (() => go({ type: id }))}
      onContextMenu=${ITEMS.some((i) => i.id === id) ? (e) => { e.preventDefault(); menu(e, [{ label: `Скрыть «${title}»`, action: () => setVisible([id], false) }, { label: 'Настроить сайдбар…', action: customizeSidebar }]); } : null}>
    <span class="ico"><${Icon} name=${icon} /></span><span class="grow ellipsis">${title}</span>${count ? html`<span class="nav-count">${count}</span>` : null}</button>`;
  const general = () => html`<${GroupHead} group="general" ids=${[]} >
      <button class="icon-btn" style="width:22px;height:20px" title="Ещё: встречи, приложения, Saturn MCP" onClick=${more}><${Icon} name="ellipsis" />${S.setting(SEEN_KEY) !== latest.version ? html`<span class="more-dot"></span>` : null}</button><//>
    <${Fold} open=${!folded().has('general')}>
      ${navRow('dashboard', 'house', 'Главная')}
      ${shows('mail') ? navRow('mail', 'mail', 'Почта', mail.unread()) : null}
      ${shows('calendar') ? navRow('calendar', 'calendar', 'Календарь') : null}
      ${act && shows('spaces') && !limited ? navRow('space', 'book-open', 'Документация', 0, () => go({ type: 'space', id: act.id })) : null}
      ${act && shows('wiki') && !limited ? navRow('wikis', 'library', 'Wiki', 0, () => go({ type: 'wikis', id: act.id })) : null}
      ${act ? navRow('space-settings', 'users', S.isSpaceOwner(act) ? 'Настройки пространства' : 'О пространстве', 0, () => spaceSettings(act.id, S.spaceType(act) === 'team' ? 'members' : 'general')) : null}
    <//>`;

  const pro = isPro();
  const spaceProjects = act ? S.projects(act.id) : [];

  const projectMenu = (e, p) => menu(e.currentTarget, [
    { header: 'Проекты пространства' },
    ...S.projects(p.spaceId).map((x) => ({ label: x.name, icon: html`<${ProjectTile} p=${x} size=${16} />`, key: x.id === p.id ? '✓' : x.code, action: () => go({ type: 'folder', id: x.id }) })),
    '-',
    { label: `Выйти в «${S.space(p.spaceId)?.name || 'пространство'}»`, icon: 'arrow-left', action: () => go({ type: 'dashboard' }) },
    { label: 'Настройки проекта…', icon: 'settings', action: () => projectSettings(p.id) },
  ], { width: 250 });
  const projectNav = (p) => {
    const open = db.tasks.filter((t) => t.projectId === p.id && !t.done && !['failed', 'rejected'].includes(t.status)).length;
    const tasksOf = () => go({ type: 'tasks', id: p.id });
    return html`
      <div class="side-group static">Меню проекта</div>
      <button class=${'side-row pill-row' + (isOn(route, 'folder', p.id) ? ' on' : '')} onClick=${() => go({ type: 'folder', id: p.id })}><span class="ico"><${Icon} name="layout-grid" /></span><span class="grow">Обзор</span></button>
      <button class=${'side-row pill-row' + (isOn(route, 'tasks') ? ' on' : '')} onClick=${tasksOf}><span class="ico"><${Icon} name="list-checks" /></span><span class="grow">Задачи</span>${open ? html`<span class="nav-count">${open}</span>` : null}<${Icon} name="chevron-right" class="pill-chev" /></button>
      <button class=${'side-row pill-row' + (isOn(route, 'planning') ? ' on' : '')} onClick=${() => go({ type: 'planning', id: p.id })}><span class="ico"><${Icon} name="chart-gantt" /></span><span class="grow">Планирование</span><${Icon} name="chevron-right" class="pill-chev" /></button>
      <button class=${'side-row pill-row' + (isOn(route, 'docs') ? ' on' : '')} onClick=${() => go({ type: 'docs', id: p.id })}><span class="ico"><${Icon} name="book-open" /></span><span class="grow">Документация</span><${Icon} name="chevron-right" class="pill-chev" /></button>
      <button class=${'side-row pill-row' + (['wikis', 'wiki', 'wikiPage'].includes(route.type) ? ' on' : '')} onClick=${() => go({ type: 'wikis', id: p.id })}><span class="ico"><${Icon} name="library" /></span><span class="grow">Wiki</span>${S.wikisOf(p.spaceId, p.id).length ? html`<span class="nav-count">${S.wikisOf(p.spaceId, p.id).length}</span>` : null}<${Icon} name="chevron-right" class="pill-chev" /></button>`;
  };

  /** Документация: дерево папок и страниц проекта (или пространства, если страница вне проектов). */
  const docsView = () => {
    const sp = project ? project.spaceId : act.id, root = project ? project.id : null;
    return html`<div class="proj-tree" ...${dropProps(root || sp, sp, root)}>${children(sp, root, 0, { skipProjects: !project })}</div>
      <button class="tree-add" onClick=${(e) => addMenu(e, sp, root)}><${Icon} name="plus" /><span>Добавить</span></button>`;
  };

  const projRow = (p) => html`<button key=${p.id} class=${'side-row proj-row' + (S.projectOf(routeFolder)?.id === p.id ? ' on' : '')} onClick=${() => go({ type: 'folder', id: p.id })}
            onContextMenu=${(e) => { e.preventDefault(); menu(e, [
              { label: 'Открыть', action: () => go({ type: 'folder', id: p.id }) },
              { label: 'Задачи проекта', action: () => go({ type: 'tasks', id: p.id }) },
              { label: 'Планирование', action: () => go({ type: 'planning', id: p.id }) },
              '-', { label: 'Настройки проекта…', action: () => projectSettings(p.id) }, ...(owner ? [{ label: 'В группу…', action: () => groupMenu(e, p) }] : []), ...(owner ? [{ label: 'Удалить проект', danger: true, action: () => remove('folder', p) }] : [])]); }}
            ...${dropProps(p.id, act.id, p.id)}>
          <span class="grip" aria-hidden="true"><${Icon} name="grip-vertical" /></span>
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
  const spaceView = () => html`
    ${general()}
    ${act && shows('projects') && (spaceProjects.length || owner) ? html`<${GroupHead} group="projects" ids=${['projects']}>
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
      <//>` : null}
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
      ${wikiNow ? html`<div class="side-head docs-head">
        <button class="icon-btn head-btn" title="К списку вики" aria-label="Назад" onClick=${() => go(hubRoute(wikiNow))}><${Icon} name="arrow-left" /></button>
        <span class="grow head-text"><span class="head-name ellipsis">${wikiNow.icon ? wikiNow.icon + ' ' : ''}${wikiNow.name}</span><span class="head-sub ellipsis">Wiki · ${project ? project.name : S.space(wikiNow.spaceId)?.name || ''}</span></span>
        ${S.canEditWiki(wikiNow) ? html`<button class="icon-btn head-btn" title="Новая страница вики" aria-label="Новая страница" onClick=${() => newWikiPage(wikiNow.id)}><${Icon} name="plus" /></button>` : null}
        <button class="icon-btn head-btn side-collapse" title="Скрыть сайдбар (⌘\\)" onClick=${onCollapse}><${Icon} name="panel-left" /></button>
      </div>` : docsMode ? html`<div class="side-head docs-head">
        <button class="icon-btn head-btn" title=${project ? 'Назад в проект' : 'Назад'} aria-label="Назад" onClick=${() => (project ? go({ type: 'folder', id: project.id }) : go({ type: 'dashboard' }))}><${Icon} name="arrow-left" /></button>
        <span class="grow head-text"><span class="head-name ellipsis">Документация</span><span class="head-sub ellipsis">${project ? project.name : act?.name || ''}</span></span>
        <button class="icon-btn head-btn" title="Добавить страницу, базу или папку" aria-label="Добавить" onClick=${(e) => addMenu(e, project ? project.spaceId : act.id, project ? project.id : null)}><${Icon} name="plus" /></button>
        <button class="icon-btn head-btn side-collapse" title="Скрыть сайдбар (⌘\\)" onClick=${onCollapse}><${Icon} name="panel-left" /></button>
      </div>` : project ? html`<div class="side-head proj-card">
        <${ProjectTile} p=${project} size=${36} />
        <button class="grow head-text" onClick=${(e) => projectMenu(e, project)} title="Проекты пространства">
          <span class="head-name ellipsis">${project.name}<${Icon} name="chevron-down" /></span>
          <span class="head-sub ellipsis">Проект${project.code ? ' · ' + project.code : ''} · ${S.space(project.spaceId)?.name || ''}</span>
        </button>
        <button class="icon-btn head-btn" title="Выйти в пространство" aria-label="Выйти в пространство" onClick=${() => go({ type: 'dashboard' })}><${Icon} name="arrow-left" /></button>
        <button class="icon-btn head-btn side-collapse" title="Скрыть сайдбар (⌘\\)" onClick=${onCollapse}><${Icon} name="panel-left" /></button>
      </div>` : html`<div class="side-head">
        <button class="space-card" onClick=${switchSpace} title="Переключить пространство (⌃1…⌃9)">
          <${SpaceIcon} s=${act} size=${36} />
          <span class="grow head-text">
            <span class="head-name ellipsis">${act?.name || 'Пространство'}</span>
            <span class="head-sub ellipsis">${act ? spaceSub(act) : ''}</span>
          </span>
          <${Icon} name="chevrons-up-down" class="head-chev" />
        </button>
        <button class="icon-btn head-btn side-collapse" title="Скрыть сайдбар (⌘\\)" onClick=${onCollapse}><${Icon} name="panel-left" /></button>
      </div>`}
      <label class="field side-search"><${Icon} name="search" style=${{ color: 'var(--muted)', fontSize: '13px' }} />
        <input value=${query} onInput=${(e) => setQuery(e.target.value)} placeholder="Поиск" onKeyDown=${(e) => { if (e.key === 'Escape') { setQuery(''); e.target.blur(); } }} />
        ${query ? html`<button class="icon-btn" style="width:18px;height:18px" onClick=${() => setQuery('')}><${Icon} name="x" /></button>` : html`<kbd>⌘K</kbd>`}
      </label>
    </div>
    <div class="side-scroll">
      ${hits ? html`<div class="side-hits">
        <${Mono} style=${{ padding: '0 9px 6px' }}>${hits.length ? `Найдено: ${hits.length}` : 'Ничего не нашлось'}<//>
        ${hits.map((h) => html`<button class=${'hit' + (isOn(route, 'page', h.page.id) ? ' on' : '')} onClick=${() => go({ type: 'page', id: h.page.id })}>
          <div class="row" style="gap:6px">${h.page.icon ? html`<span>${h.page.icon}</span>` : null}<span class="ellipsis" style="font-weight:500;font-size:13px">${S.title(h.page)}</span></div>
          ${h.snippet ? html`<div class="muted" style="font-size:11.5px;overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical">${highlighted(h.snippet)}</div>` : null}
        </button>`)}
      </div>` : wikiNow ? html`<${WikiTree} w=${wikiNow} route=${route} go=${go} />` : docsMode && act ? docsView() : project ? projectNav(project) : spaceView()}
    </div>
    <div class="side-bottom">
      <${FirstSteps} go=${go} />
      ${!pro && shows('pro') ? html`<button class="pro-card" onClick=${() => go({ type: 'pro' })}
        onContextMenu=${(e) => { e.preventDefault(); menu(e, [{ label: 'Скрыть «Карточка Saturn Pro»', action: () => setVisible(['pro'], false) }]); }}>
        <${Moment}><div class="pro-strip"><span>Saturn <em>Pro</em></span><span class="grow"></span><span class="pro-note">ИИ и синхронизация</span><${Icon} name="arrow-up-right" /></div><//>
      </button>` : null}
      <button class="side-row side-customize" ref=${customBtn} onClick=${customizeSidebar}><span class="ico"><${Icon} name="sliders-horizontal" /></span><span class="grow ellipsis">Настроить сайдбар</span></button>
    </div>
    </div>
  </aside>`;
}
