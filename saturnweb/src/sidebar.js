// Сайдбар: поиск, панель главных разделов (активный разъезжается с подписью), ближайшие события, пространства —
// как в Notion: «Командные» (кого-то пригласили) и «Личные» (доступ только у вас), инструменты,
// внизу — «Что нового?» и настройки — как UI/Sidebar.swift. Пользователь — в правом верхнем углу (usermenu.js).
// Любой раздел и группу можно спрятать (правый клик или «Настроить сайдбар»); выбор хранится в настройках
// аккаунта, поэтому одинаков на любом компьютере. Плашки обновления нет: веб всегда последней версии.
import { useEffect, useRef, useState } from '../vendor/preact-htm.js';
import { isPro } from './account.js';
import { latest, SEEN_KEY } from './changelog.js';
import { calendars, useCalendars } from './calendar/center.js';
import { connectCalendar } from './calendar/sheets.js';
import { FirstSteps } from './firststeps.js';
import { mail, useMail } from './mail.js';
import { isMeetingPage, MeetingControl } from './meetings.js';
import { DATABASE } from './seed.js';
import * as S from './store.js';
import { confirmBox, highlighted, html, Icon, menu, modal, Mono, Moment, popover, Toggle } from './ui.js';
import { activeRoute, open, prune, useWorkspace } from './workspace.js';

const isOn = (r, type, id) => r.type === type && (id == null || r.id === id);

// MARK: - Что можно спрятать (как SidebarItem / SidebarGroup в SidebarParts.swift)

const GROUPS = { main: 'Панель разделов', events: 'Ближайшие события', spaces: 'Страницы', ext: 'Сторонние', tools: 'Инструменты', bottom: 'Внизу' };
/** «Настройки» не прячутся: через них всё возвращают. «Задачи» есть только в командном пространстве. */
const ITEMS = [
  { id: 'dashboard', group: 'main', icon: 'house', title: 'Главная' },
  { id: 'mail', group: 'main', icon: 'mail', title: 'Почта' },
  { id: 'calendar', group: 'main', icon: 'calendar', title: 'Календарь' },
  { id: 'tasks', group: 'main', icon: 'list-checks', title: 'Задачи', teamOnly: true },
  { id: 'news', group: 'main', icon: 'newspaper', title: 'Новости' },
  { id: 'events', group: 'events', icon: 'calendar', title: 'Ближайшие события' },
  { id: 'meetings', group: 'tools', icon: 'audio-lines', title: 'Встречи' },
  { id: 'apps', group: 'tools', icon: 'puzzle', title: 'Приложения' },
  { id: 'mcp', group: 'tools', icon: 'waypoints', title: 'Saturn MCP' },
  { id: 'whatsNew', group: 'bottom', icon: 'gift', title: 'Что нового?' },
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
      <span class="grow faint" style="font-size:11.5px">Настройки всегда на месте</span>
      <button class="btn small" disabled=${!h.size} onClick=${() => save('sidebar.hidden', new Set())}>Показать всё</button>
    </div>
  </div>`;
}

/** Создание пространства: имя, иконка и тип — личное или командное (выбор, как в Notion). */
function NewSpaceDialog({ close, onCreated }) {
  const [name, setName] = useState('');
  const [icon, setIcon] = useState(SPACE_ICONS[0]);
  const [type, setType] = useState('personal');
  const submit = () => {
    const n = name.trim() || (type === 'team' ? 'Командное пространство' : 'Личное пространство');
    const id = S.createSpace(n, icon, type);
    close(); onCreated?.(id);
  };
  return html`<form onSubmit=${(e) => { e.preventDefault(); submit(); }}>
    <div class="modal-head"><div style="font-weight:600;font-size:15px">Новое пространство</div></div>
    <div class="modal-body">
      <div class="space-icon-pick">${SPACE_ICONS.map((i) => html`<button type="button" key=${i} class=${'space-icon' + (icon === i ? ' on' : '')} onClick=${() => setIcon(i)}>${i}</button>`)}</div>
      <input class="input" value=${name} onInput=${(e) => setName(e.target.value)} placeholder=${type === 'team' ? 'Например, «Команда продукта»' : 'Например, «Личное»'} autofocus />
      <div class="space-type">
        ${[{ id: 'personal', ic: 'lock-keyhole', t: 'Личное', d: 'Только вы. Раздела «Задачи» нет.' }, { id: 'team', ic: 'users', t: 'Командное', d: 'Задачи, исполнители и общие страницы.' }].map((o) => html`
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
const GroupHead = ({ group, ids, children }) => {
  const isFolded = folded().has(group);
  return html`<div class=${'side-group' + (isFolded ? ' folded' : '')} onClick=${() => fold(group)}
    onContextMenu=${(e) => { e.preventDefault(); menu(e, [
      { label: isFolded ? 'Развернуть' : 'Свернуть', action: () => fold(group) },
      { label: 'Скрыть группу', action: () => setVisible(ids, false) },
      { label: 'Настроить сайдбар…', action: customizeSidebar }]); }}>
    <span>${GROUPS[group]}</span><${Icon} name="chevron-down" class="chev" />
    <span class="grow"></span><span class="trail" onClick=${(e) => e.stopPropagation()}>${children}</span>
  </div>`;
};

/** Сворачиваемое содержимое: высота анимируется через grid-template-rows, свёрнутое не ловит фокус. */
const Fold = ({ open: isOpen, children }) => html`<div class=${'fold' + (isOpen ? ' open' : '')} inert=${!isOpen}><div>${children}</div></div>`;

/** Панель главных разделов: значки в ряд, активный разъезжается в «пилюлю» с подписью. */
function Dock({ items, route, go, taskCount }) {
  if (!items.length) return null;
  return html`<nav class="dock">
    ${items.map((i) => { const on = isOn(route, i.id); const unread = i.id === 'mail' ? mail.unread() : i.id === 'tasks' ? taskCount : 0; return html`
      <button key=${i.id} class=${'dock-btn' + (on ? ' on' : '')} title=${i.title} aria-current=${on ? 'page' : null} onClick=${() => go({ type: i.id })}
        onContextMenu=${(e) => { e.preventDefault(); menu(e, [{ label: `Скрыть «${i.title}»`, action: () => setVisible([i.id], false) }, { label: 'Настроить сайдбар…', action: customizeSidebar }]); }}>
        <span class="dock-ico"><${Icon} name=${i.icon} />${unread > 0 && !on ? html`<span class="dock-dot"></span>` : null}</span>
        <span class="dock-label">${i.title}${unread > 0 && on ? html`<span class="dock-count">${unread}</span>` : null}</span>
      </button>`; })}
  </nav>`;
}

export function Sidebar({ open: mobileOpen, collapsed: hiddenSide, onCollapse, onNavigate }) {
  const db = S.useData();
  useWorkspace();
  const route = activeRoute();
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState(null);
  const [collapsed, setCollapsed] = useState(() => new Set(JSON.parse(localStorage.getItem('saturn.collapsed') || '[]')));
  const [renaming, setRenaming] = useState(null);
  const [dropTarget, setDropTarget] = useState(null);
  useMail();
  useCalendars();

  useEffect(() => {
    const q = query.trim();
    if (!q) { setHits(null); return; }
    const t = setTimeout(() => S.search(q).then(setHits).catch(() => setHits([])), 150);
    return () => clearTimeout(t);
  }, [query]);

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
  const newProject = (space) => { expand(space); const id = S.createFolder(space, null, 'Новый проект', 'project'); setRenaming(id); };

  const cleanup = () => prune((r) => r.type === 'space' ? !!S.space(r.id) : r.type === 'folder' ? !!S.folder(r.id) : r.type === 'page' ? !!S.page(r.id) : true);
  async function remove(kind, item) {
    const name = kind === 'page' ? S.title(item) : item.name;
    const what = { space: 'пространство', folder: 'папку', page: 'страницу' }[kind];
    if (!await confirmBox(`Удалить ${what} «${name}»?`, 'Всё содержимое будет удалено без возможности восстановления.')) return;
    if (kind === 'space') S.deleteSpace(item.id); else if (kind === 'folder') S.deleteFolder(item.id); else S.deletePage(item.id);
    cleanup();
  }

  const addMenu = (e, space, folder) => {
    e.stopPropagation();
    const items = [
      { label: 'Страница', icon: 'file-text', action: () => newPage(space, folder) },
      { label: 'База данных', icon: 'table', action: () => newDatabase(space, folder) },
      { label: 'Папка', icon: 'folder', action: () => newFolder(space, folder) },
    ];
    // Проект — только командное пространство и только в его корне (папка может лежать в проекте, а не наоборот).
    if (S.spaceType(S.space(space)) === 'team' && !folder) items.push({ label: 'Проект', icon: 'kanban', action: () => newProject(space) });
    menu(e.currentTarget, items);
  };

  // Перетаскивание страниц между папками и пространствами.
  const dragProps = (p) => ({ draggable: true, onDragStart: (e) => { e.dataTransfer.setData('text/saturn-page', p.id); e.dataTransfer.effectAllowed = 'move'; } });
  const dropProps = (key, space, folder) => ({
    onDragOver: (e) => { if (e.dataTransfer.types.includes('text/saturn-page')) { e.preventDefault(); setDropTarget(key); } },
    onDragLeave: () => setDropTarget((t) => (t === key ? null : t)),
    onDrop: (e) => {
      const id = e.dataTransfer.getData('text/saturn-page');
      setDropTarget(null);
      if (id) { e.preventDefault(); S.movePage(id, space, folder); expand(space, folder); }
    },
  });

  const Rename = ({ value, commit }) => {
    const ref = useRef();
    useEffect(() => { ref.current?.focus(); ref.current?.select(); }, []);
    const done = (save) => { const v = ref.current.value.trim(); if (save && v) commit(v); setRenaming(null); };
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

  function children(space, parent, depth) {
    const folders = S.foldersIn(space, parent), pages = S.pagesIn(space, parent).filter((p) => !isMeetingPage(p.id));
    return html`
      ${folders.map((f) => { const exp = !collapsed.has(f.id); return html`
        <${Row} key=${f.id} depth=${depth} expandable expanded=${exp} selected=${isOn(route, 'folder', f.id)} dropKey=${f.id}
          onToggle=${() => toggle(f.id)} onOpen=${() => go({ type: 'folder', id: f.id })}
          icon=${f.type === 'project' ? html`<${Icon} name="kanban" />` : html`<${Icon} name=${exp ? 'folder-open' : 'folder'} />`}
          name=${renaming === f.id ? html`<${Rename} value=${f.name} commit=${(v) => S.renameFolder(f.id, v)} />` : html`<span class="name">${f.name}</span>`}
          trailing=${html`<button class="icon-btn" style="width:20px;height:20px;font-size:11px" onClick=${(e) => addMenu(e, space, f.id)} title="Добавить"><${Icon} name="plus" /></button>`}
          onContext=${(e) => menu(e, [
            { label: 'Новая страница', action: () => newPage(space, f.id) },
            { label: 'Новая база данных', action: () => newDatabase(space, f.id) },
            { label: 'Новая вложенная папка', action: () => newFolder(space, f.id) }, '-',
            { label: 'Переименовать', action: () => setRenaming(f.id) },
            { label: 'Удалить', danger: true, action: () => remove('folder', f) }])}
          extra=${dropProps(f.id, space, f.id)} />
        <${Fold} open=${exp}>${children(space, f.id, depth + 1)}<//>`; })}
      ${pages.map((p) => html`
        <${Row} key=${p.id} depth=${depth} selected=${isOn(route, 'page', p.id)} onOpen=${(e) => go({ type: 'page', id: p.id })}
          icon=${emoji(p.icon, 'file-text')} name=${html`<span class=${'name' + (p.title ? '' : ' empty')}>${S.title(p)}</span>`}
          onContext=${(e) => menu(e, [{ label: 'Открыть', action: () => go({ type: 'page', id: p.id }) }, { label: 'Удалить', danger: true, action: () => remove('page', p) }])}
          extra=${dragProps(p)} />`)}
      ${!folders.length && !pages.length ? html`<div class="tree-empty" style=${{ paddingLeft: depth * 16 + 24 + 'px' }}>Внутри пока пусто</div>` : null}`;
  }

  // Активное пространство (переключатель внизу сайдбара): дерево показываем только его.
  const act = S.activeSpace();
  const actTeam = S.spaceType(act) === 'team';
  const meId = S.me()?.id;
  /** Мои невыполненные задачи в активном командном пространстве — бейдж на пункте «Задачи». */
  const myOpenTasks = () => db.tasks.filter((t) => t.spaceId === S.activeSpaceId() && !t.done && t.assignee === meId).length;
  const MAIN = ITEMS.filter((i) => i.group === 'main' && shows(i.id) && (i.id !== 'tasks' || actTeam));
  // Служебное пространство, где лежат только записи встреч, в дереве не нужно: у встреч свой раздел.
  const visibleSpace = (sp) => {
    const pages = db.pages.filter((p) => p.spaceId === sp.id);
    return !pages.length || !pages.every((p) => isMeetingPage(p.id)) || db.folders.some((f) => f.spaceId === sp.id);
  };
  const tools = ITEMS.filter((i) => i.group === 'tools' && shows(i.id));
  const soon = calendars.upcoming(3);
  const time = (e) => {
    const d = new Date(e.start), today = new Date().toDateString() === d.toDateString();
    const day = today ? 'Сегодня' : d.toLocaleDateString('ru', { weekday: 'short', day: 'numeric', month: 'short' });
    return e.allDay ? day : `${day}, ${d.toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' })}`;
  };

  // Пространство в дереве: значок на плашке, как у Teamspaces в Notion; внутри — папки, страницы и «Добавить».
  const spaceTree = (s, isTeam) => { const exp = !collapsed.has(s.id); return html`
    <${Row} key=${s.id} depth=${0} expandable expanded=${exp} selected=${isOn(route, 'space', s.id)} dropKey=${s.id}
      onToggle=${() => toggle(s.id)} onOpen=${() => go({ type: 'space', id: s.id })}
      icon=${isTeam ? html`<span class="space-tile">${s.icon || html`<${Icon} name="users" />`}</span>` : emoji(s.icon, 'layers')}
      name=${renaming === s.id ? html`<${Rename} value=${s.name} commit=${(v) => S.updateSpace(s.id, { name: v })} />` : html`<span class="name">${s.name}</span>`}
      trailing=${html`<button class="icon-btn" style="width:20px;height:20px;font-size:11px" onClick=${(e) => addMenu(e, s.id, null)} title="Добавить"><${Icon} name="plus" /></button>`}
      onContext=${(e) => menu(e, [
        { label: 'Новая страница', action: () => newPage(s.id, null) },
        { label: 'Новая база данных', action: () => newDatabase(s.id, null) },
        { label: 'Новая папка', action: () => newFolder(s.id, null) },
        ...(S.spaceType(s) === 'team' ? [{ label: 'Новый проект', action: () => newProject(s.id) }] : []), '-',
        { label: 'Переименовать', action: () => setRenaming(s.id) },
        ...(s.shared ? [] : [{ label: 'Удалить', danger: true, action: () => remove('space', s) }])])}
      extra=${dropProps(s.id, s.id, null)} />
    <${Fold} open=${exp}>${children(s.id, null, 1)}
      <button class="tree-add" style=${{ paddingLeft: 16 + 24 + 'px' }} onClick=${(e) => addMenu(e, s.id, null)}><${Icon} name="plus" /><span>Добавить</span></button><//>`; };
  const sectionFor = (i) => html`
    <button key=${i.id} class=${'side-row' + (isOn(route, i.id) ? ' on' : '')} onClick=${() => go({ type: i.id })}
      onContextMenu=${(e) => { e.preventDefault(); menu(e, [{ label: `Скрыть «${i.title}»`, action: () => setVisible([i.id], false) }, { label: 'Настроить сайдбар…', action: customizeSidebar }]); }}>
      <span class="ico"><${Icon} name=${i.icon} /></span><span class="grow ellipsis">${i.title}</span>
      ${i.id === 'mail' && mail.unread() ? html`<span class="count">${mail.unread()}</span>` : null}
      ${i.id === 'tasks' && myOpenTasks() ? html`<span class="count">${myOpenTasks()}</span>` : null}
    </button>`;

  // «Настроить сайдбар» — всплывающее окно у кнопки внизу; открывается и ссылкой из «Что нового?».
  const customBtn = useRef();
  useEffect(() => {
    const show = () => customBtn.current && popover(customBtn.current, () => html`<${Customizer} />`, { width: 290, padding: 16 });
    addEventListener('saturn:customize-sidebar', show);
    return () => removeEventListener('saturn:customize-sidebar', show);
  }, []);

  // Переключатель пространств, как в Notion: строка внизу сайдбара, меню со списком и созданием нового.
  const switchSpace = (e) => {
    const pick = (id) => { S.setActiveSpace(id); setCollapsed(new Set()); };
    const team = db.spaces.filter((s) => S.spaceType(s) === 'team');
    const personal = db.spaces.filter((s) => S.spaceType(s) !== 'team');
    const row = (s) => ({ label: s.name, icon: html`<span>${s.icon || ''}</span>`, key: s.id === act?.id ? '✓' : undefined, action: () => pick(s.id) });
    const items = [
      ...(team.length ? [{ header: 'Командные' }, ...team.map(row)] : []),
      ...(personal.length ? [{ header: 'Личные' }, ...personal.map(row)] : []),
      ...(team.length || personal.length ? ['-'] : []),
      { label: 'Новое пространство…', icon: 'plus', action: () => newSpaceDialog(pick) },
    ];
    menu(e.currentTarget, items, { width: 230 });
  };

  const pro = isPro();

  return html`<aside class=${'sidebar' + (mobileOpen ? ' open' : '') + (hiddenSide ? ' collapsed' : '')} inert=${hiddenSide && !mobileOpen}>
    <div class="side-inner">
    <div class="side-top">
      <div class="side-brand">
        <span class="side-logo" aria-hidden="true"></span><span class="grow">saturn</span>
        <button class="icon-btn side-collapse" title="Скрыть сайдбар (⌘\\)" onClick=${onCollapse}><${Icon} name="panel-left" /></button>
      </div>
      <label class="field side-search"><${Icon} name="search" style=${{ color: 'var(--muted)', fontSize: '13px' }} />
        <input value=${query} onInput=${(e) => setQuery(e.target.value)} placeholder="Поиск" onKeyDown=${(e) => { if (e.key === 'Escape') { setQuery(''); e.target.blur(); } }} />
        ${query ? html`<button class="icon-btn" style="width:18px;height:18px" onClick=${() => setQuery('')}><${Icon} name="x" /></button>` : html`<kbd>⌘K</kbd>`}
      </label>
      ${!hits ? html`<${Dock} items=${MAIN} route=${route} go=${go} taskCount=${myOpenTasks()} />` : null}
    </div>
    <div class="side-scroll">
      ${hits ? html`<div class="side-hits">
        <${Mono} style=${{ padding: '0 9px 6px' }}>${hits.length ? `Найдено: ${hits.length}` : 'Ничего не нашлось'}<//>
        ${hits.map((h) => html`<button class=${'hit' + (isOn(route, 'page', h.page.id) ? ' on' : '')} onClick=${() => go({ type: 'page', id: h.page.id })}>
          <div class="row" style="gap:6px">${h.page.icon ? html`<span>${h.page.icon}</span>` : null}<span class="ellipsis" style="font-weight:500;font-size:13px">${S.title(h.page)}</span></div>
          ${h.snippet ? html`<div class="muted" style="font-size:11.5px;overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical">${highlighted(h.snippet)}</div>` : null}
        </button>`)}
      </div>` : html`
        ${shows('events') ? html`<${GroupHead} group="events" ids=${['events']} />
          <${Fold} open=${!folded().has('events')}>${!S.db.calAccounts.length
            ? html`<button class="side-row side-muted" onClick=${connectCalendar}><span class="ico"><${Icon} name="plus" /></span><span class="grow ellipsis">Подключить календарь</span></button>`
            : soon.length ? soon.map((e) => html`<button key=${e.id} class="side-event" onClick=${() => go({ type: 'calendar' })} title=${e.title}>
                <span class="side-event-bar" style=${{ background: e.color || 'var(--accent)' }}></span>
                <span class="grow"><span class="ellipsis side-event-title">${e.title || 'Без названия'}</span><span class="side-event-time">${time(e)}</span></span></button>`)
            : html`<div class="tree-empty" style="padding-left:9px">Ближайших событий нет</div>`}<//>` : null}
        ${shows('spaces') && act && visibleSpace(act) ? html`<${GroupHead} group="spaces" ids=${['spaces']} />
          <${Fold} open=${!folded().has('spaces')}>${spaceTree(act, actTeam)}<//>` : null}
        ${shows('ext') && db.sharedPages.length ? html`<${GroupHead} group="ext" ids=${['ext']} />
          <${Fold} open=${!folded().has('ext')}>${db.sharedPages.map((p) => html`
            <button key=${p.id} class=${'side-row side-ext' + (isOn(route, 'page', p.id) ? ' on' : '')} onClick=${() => go({ type: 'page', id: p.id })} title=${`От ${p.owner?.name || p.owner?.email || 'владельца'}`}>
              <span class="ico">${p.icon ? html`<span>${p.icon}</span>` : html`<${Icon} name="file-text" />`}</span>
              <span class="grow side-ext-text"><span class="ellipsis">${S.title(p)}</span><span class="side-ext-owner">${p.owner?.name || p.owner?.email || ''}</span></span>
            </button>`)}<//>` : null}
        ${tools.length ? html`<${GroupHead} group="tools" ids=${tools.map((i) => i.id)} />
          <${Fold} open=${!folded().has('tools')}>${tools.map(sectionFor)}<//>` : null}
      `}
    </div>
    <div class="side-bottom">
      <${FirstSteps} go=${go} />
      ${!pro && shows('pro') ? html`<button class="pro-card" onClick=${() => go({ type: 'pro' })}
        onContextMenu=${(e) => { e.preventDefault(); menu(e, [{ label: 'Скрыть «Карточка Saturn Pro»', action: () => setVisible(['pro'], false) }]); }}>
        <${Moment}><div class="pro-strip"><span>Saturn <em>Pro</em></span><span class="grow"></span><span class="pro-note">ИИ и синхронизация</span><${Icon} name="arrow-up-right" /></div><//>
      </button>` : null}
      <${MeetingControl} />
      ${shows('whatsNew') ? html`<button class=${'side-row' + (isOn(route, 'whatsNew') ? ' on' : '')} onClick=${() => go({ type: 'whatsNew' })}
        onContextMenu=${(e) => { e.preventDefault(); menu(e, [{ label: 'Скрыть «Что нового?»', action: () => setVisible(['whatsNew'], false) }, { label: 'Настроить сайдбар…', action: customizeSidebar }]); }}>
        <span class="ico"><${Icon} name="gift" /></span><span class="grow ellipsis">Что нового?</span>
        ${S.setting(SEEN_KEY) !== latest.version ? html`<span class="side-dot"></span>` : null}
      </button>` : null}
      <button class="side-row space-switch" onClick=${switchSpace} title="Переключить пространство">
        <span class="ico">${act?.icon ? html`<span>${act.icon}</span>` : html`<${Icon} name=${actTeam ? 'users' : 'lock-keyhole'} />`}</span>
        <span class="grow ellipsis">${act?.name || 'Пространство'}</span>
        <${Icon} name="chevrons-up-down" style=${{ color: 'var(--muted)', flex: 'none' }} />
      </button>
      <div class="row" style="gap:2px">
        <button class="side-row" onClick=${() => go({ type: 'settings', id: 'general' })}><span class="ico"><${Icon} name="settings" /></span>Настройки</button>
        <button class="icon-btn" ref=${customBtn} style="width:30px;height:30px" title="Настроить сайдбар" onClick=${customizeSidebar}><${Icon} name="sliders-horizontal" /></button>
      </div>
    </div>
    </div>
  </aside>`;
}
