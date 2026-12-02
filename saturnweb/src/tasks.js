// Раздел задач: список с деталями, доска и календарь. Поиск общий для всех представлений.
// Задачи привязаны к проектам: у каждой — ключ вида SYNT-12 (код проекта + номер, номер выдаёт сервер),
// его можно упомянуть на странице. Доска всегда принадлежит одному проекту. Любую задачу можно «Превратить в страницу».
import { useEffect, useRef, useState } from '../vendor/preact-htm.js';
import { upload } from './api.js';
import { fromMarkdown, toJson } from './blocks.js';
import { newProjectDialog, projectSettings, spaceSettings } from './spacesettings.js';
import * as S from './store.js';
import { confirmBox, html, Icon, menu, modal, popover, promptBox, relative, SectionHead, toast, useInterval } from './ui.js';
import { tileColor, ProjectTile } from './project-tile.js';
import { activeRoute, open, replace, useWorkspace } from './workspace.js';
import * as W from './workitems.js';
import * as WF from './workflows.js';
import { canInvite, openInviteDialog } from './invite.js';
import { saveFilterDialog } from './savedfilters.js';

// MARK: - Модель

const DAY = 86400000;
const dayStart = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
/** Дедлайн «через n дней» — полдень локального дня, чтобы не ловить границы часовых поясов. */
export const dueDate = (n) => dayStart(Date.now()) + n * DAY + 12 * 3600000;

const PRIORITY = {
  low: { title: 'Низкий', color: 'var(--cyan)' },
  medium: { title: 'Средний', color: 'var(--orange)' },
  high: { title: 'Высокий', color: 'var(--red)' },
};
const PRIORITY_ORDER = ['high', 'medium', 'low'];
/** Значок приоритета: высокий — галочка вверх, средний — «равно», низкий — галочка вниз (как в Jira). */
const PriorityIcon = ({ p, size = 12 }) => {
  const meta = PRIORITY[p];
  if (!meta) return null;
  return html`<${Icon} name=${p === 'high' ? 'chevron-up' : p === 'medium' ? 'equal' : 'chevron-down'} size=${size} style=${{ color: meta.color }} />`;
};

/** Ключ группы, подпись и цвет чипа по дедлайну. */
function dueInfo(t) {
  if (!t.due) return { key: 'nodate' };
  const diff = Math.round((dayStart(t.due) - dayStart(Date.now())) / DAY);
  const date = new Date(t.due).toLocaleDateString('ru', { day: 'numeric', month: 'short' });
  if (diff < 0) return { key: 'overdue', label: date, color: 'var(--red)', overdue: true };
  if (diff === 0) return { key: 'today', label: 'Сегодня', color: 'var(--accent)' };
  if (diff === 1) return { key: 'tomorrow', label: 'Завтра', color: 'var(--indigo)' };
  return { key: 'week', label: date, color: 'var(--muted)' };
}

/** Статусы и жизненный цикл — по типу элемента (workitems.js). done дублируется флагом t.done (виджет, фильтры, приложения). */
const STATUS = W.STATUS;
const statusOf = W.statusOf;
/** Колонки доски — по категориям статусов любых типов; «Закрыты» собирает невыполненные и отклонённые. */
/** Колонка доски по статусу: «Ошибки» отдельно, остальные (в том числе собственные статусы проектов) — по категории. */
const colOf = (s, p) => (s === 'error' ? 'error' : { queue: 'todo', active: 'progress', done: 'done', closed: 'closed' }[W.statusMeta(s, p).cat] || 'todo');
const COLUMNS = [
  { id: 'todo', title: 'К выполнению', color: STATUS.todo.color },
  { id: 'progress', title: 'В работе', color: STATUS.progress.color },
  { id: 'error', title: 'Ошибки', color: STATUS.error.color },
  { id: 'done', title: 'Выполнено', color: STATUS.done.color, fold: true },
  { id: 'closed', title: 'Закрыты', color: STATUS.failed.color, fold: true },
];
const inCol = (c, t) => colOf(statusOf(t), S.folder(t.projectId)) === c.id;

/** Открыть задачу из упоминания на странице: доска нужного проекта и карточка справа. */
let pendingOpen = null;
export function openTask(t) {
  if (!t) return;
  pendingOpen = t.id;
  if (t.spaceId && t.spaceId !== S.activeSpaceId()) S.setActiveSpace(t.spaceId);
  open({ type: 'tasks', id: t.projectId || undefined });
  dispatchEvent(new Event('saturn:open-task'));
}

const openTaskAnywhere = (t) => openTask(t);

/** Задачи для упоминаний в редакторе: только с ключом (в проекте с кодом). */
export const taskIndex = () => S.db.tasks.filter((t) => S.taskKey(t)).map((t) => {
  const who = t.assignee && Object.values(S.db.members).flat().find((m) => m.id === t.assignee);
  return { key: S.taskKey(t), title: t.title, status: statusOf(t), project: S.folder(t.projectId)?.name || '', assignee: who ? who.name || who.email : '',
    projectId: t.projectId || '', due: t.due ? String(t.due) : '', assigneeId: t.assignee || '', open: W.isOpen(t) };
});

const byDue = (a, b) => (a.due ?? Infinity) - (b.due ?? Infinity) || (a.created ?? 0) - (b.created ?? 0);

// Поиск сохраняется при открытии результата и синхронизируется с верхней панелью.
let searchQuery = '';
function useTaskQuery() {
  const [query, setQuery] = useState(searchQuery);
  useEffect(() => {
    const update = () => setQuery(searchQuery);
    addEventListener('saturn:task-search', update);
    return () => removeEventListener('saturn:task-search', update);
  }, []);
  return [query, (value) => { searchQuery = value; dispatchEvent(new Event('saturn:task-search')); }];
}

// Фильтры задач: поповер календаря открывается один раз, поэтому состояние живёт вне компонента
// доски — и доска, и календарь подписаны на него и видят актуальные значения (как useTaskQuery).
let taskFilters = { from: '', until: '', assignee: null, types: [], statuses: [], priorities: [], tag: '', shown: [], extra: {} }; // assignee: null — все, 'none' — без исполнителя, иначе id
const taskFilterListeners = new Set();
function useTaskFilters() {
  const [filters, setFilters] = useState(taskFilters);
  useEffect(() => {
    const update = () => setFilters(taskFilters);
    taskFilterListeners.add(update);
    return () => taskFilterListeners.delete(update);
  }, []);
  const patch = (p) => { taskFilters = { ...taskFilters, ...p }; taskFilterListeners.forEach((u) => u()); };
  return [filters, patch];
}
const matchesTask = (t, query) => query.toLocaleLowerCase().trim().split(/\s+/).filter(Boolean).every(word =>
  word.startsWith('#') ? (t.tags || []).some(tag => tag.replace(/^#/, '').toLocaleLowerCase().startsWith(word.slice(1)))
    : `${t.title} ${t.notes || ''} ${S.taskKey(t) || ''}`.toLocaleLowerCase().includes(word));

export function TaskSearch() {
  const db = S.useData();
  useWorkspace();
  const [query, setQuery] = useTaskQuery();
  const [expanded, setExpanded] = useState(false);
  const [index, setIndex] = useState(0);
  const route = activeRoute();
  const project = route.id && S.folder(route.id);
  const spaceId = project?.spaceId || S.activeSpaceId();
  const results = db.tasks.filter(t => t.spaceId === spaceId && (!project || t.projectId === project.id) && matchesTask(t, query));
  const shown = results.slice(0, 12);
  const pick = t => { setExpanded(false); openTask(t); };
  return html`<div class="task-search" onBlur=${e => { if (!e.currentTarget.contains(e.relatedTarget)) setExpanded(false); }}>
    <${Icon} name="search" size=${15} />
    <input role="combobox" aria-label="Поиск задач" aria-expanded=${expanded && !!query.trim()} aria-controls="task-search-results"
      aria-autocomplete="list" aria-activedescendant=${expanded && shown[index] ? 'task-result-' + shown[index].id : undefined}
      placeholder="Поиск задач" title="Поиск по названию, описанию или #тегу" value=${query}
      onFocus=${() => setExpanded(true)} onInput=${e => { setQuery(e.target.value); setIndex(0); setExpanded(true); }}
      onKeyDown=${e => {
        if (e.key === 'Escape') setExpanded(false);
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setExpanded(true); setIndex(i => Math.max(0, Math.min(shown.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))); }
        if (e.key === 'Enter' && expanded && shown[index]) { e.preventDefault(); pick(shown[index]); }
      }} />
    ${query ? html`<button class="icon-btn" title="Очистить поиск" onClick=${() => setQuery('')}><${Icon} name="x" size=${13} /></button>` : null}
    ${expanded && query.trim() ? html`<div class="task-search-results" id="task-search-results" role="listbox">
      <div class="muted small">Найдено: ${results.length}${results.length > 12 ? ' · первые 12' : ''}</div>
      ${shown.map((t, i) => html`<button id=${'task-result-' + t.id} role="option" aria-selected=${i === index} class=${i === index ? 'on' : ''}
        onMouseDown=${e => e.preventDefault()} onClick=${() => pick(t)}><span class="task-key">${S.taskKey(t)}</span><strong>${t.title}</strong><span class="muted small">${(t.tags || []).map(tag => '#' + tag.replace(/^#/, '')).join(' ')}</span></button>`)}
      ${!shown.length ? html`<p class="muted">Задачи не найдены. Измените запрос или #теги.</p>` : null}
    </div>` : null}
  </div>`;
}

function TaskCalendar({ tasks, onOpen }) {
  const [month, setMonth] = useState(() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1); });
  const shift = n => setMonth(new Date(month.getFullYear(), month.getMonth() + n, 1));
  const start = new Date(month.getFullYear(), month.getMonth(), 1 - (month.getDay() + 6) % 7);
  const days = Array.from({ length: 42 }, (_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i));
  const item = t => html`<button key=${t.id} class=${'calendar-task' + (t.done ? ' is-done' : '')} onClick=${() => onOpen(t.id)}><span class="board-dot" style=${{ background: W.statusColor(statusOf(t), S.folder(t.projectId)) }}></span>${t.title}</button>`;
  return html`<div class="task-calendar"><div class="row">
    <button class="btn" aria-label="Предыдущий месяц" onClick=${() => shift(-1)}>←</button>
    <strong class="grow">${month.toLocaleDateString('ru', { month: 'long', year: 'numeric' })}</strong>
    <button class="btn" onClick=${() => setMonth(new Date(new Date().getFullYear(), new Date().getMonth(), 1))}>Сегодня</button>
    <button class="btn" aria-label="Следующий месяц" onClick=${() => shift(1)}>→</button>
  </div><p class="muted small">Задачи по сроку выполнения</p><div class="task-calendar-grid">
    ${['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'].map(d => html`<div class="calendar-weekday">${d}</div>`)}
    ${days.map(d => html`<div class=${'task-calendar-day' + (d.getMonth() !== month.getMonth() ? ' outside' : '') + (dayStart(d) === dayStart(Date.now()) ? ' today' : '')}>
      <span class="calendar-date">${d.getDate()}</span>${tasks.filter(t => t.due && dayStart(t.due) === dayStart(d)).map(item)}</div>`)}
  </div><div class="calendar-undated"><b>Без срока · ${tasks.filter(t => !t.due).length}</b>${tasks.filter(t => !t.due).map(item)}</div></div>`;
}

// MARK: - Участники и теги

const AVATAR_COLORS = ['var(--teal)', 'var(--cyan)', 'var(--indigo)', 'var(--orange)', '#C94F7C', '#5B8C5A'];
const avatarColor = (id) => {
  let h = 0;
  for (const c of String(id || '')) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
};
const initialsOf = (u) => (u?.name || u?.email || '?').trim().split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();

/** Аватар участника: инициалы из имени на цветной плашке; пустой — с иконкой пользователя. */
export const MemberAvatar = ({ user, size = 22 }) => user
  ? html`<span class="avatar" style=${{ width: size + 'px', height: size + 'px', background: avatarColor(user.id), fontSize: Math.round(size * 0.42) + 'px' }} title=${user.name || user.email}>${initialsOf(user)}</span>`
  : html`<span class="avatar none" style=${{ width: size + 'px', height: size + 'px' }} title="Исполнитель не назначен"><${Icon} name="user" size=${Math.round(size * 0.6)} /></span>`;

const TAG_COLORS = ['var(--teal)', 'var(--indigo)', 'var(--orange)', 'var(--blue)', '#C94F7C'];
const tagColor = (tag) => {
  let h = 0;
  for (const c of String(tag)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return TAG_COLORS[h % TAG_COLORS.length];
};

// MARK: - Части карточек

/** Анимированный чекбокс: пружинный чек, подсветка акцентом. */
const Check = ({ done, onToggle, size }) => html`
  <button class=${'task-check' + (done ? ' on' : '')} onClick=${onToggle} aria-pressed=${done}
    title=${done ? 'Вернуть в работу' : 'Отметить готовой'} tabindex="0" style=${size ? { '--s': size } : null}>
    <span class="box"><${Icon} name="check" size=${11} /></span>
  </button>`;

const DuePicker = ({ value, onPick }) => html`
  <div class="col" style="gap:2px">
    ${[['Сегодня', 0], ['Завтра', 1], ['Через неделю', 7]].map(([label, n]) => html`
      <button class="mi" onClick=${() => onPick(dueDate(n))}><span class="ico"><${Icon} name="calendar" /></span>${label}</button>`)}
    <div class="mi" style="position:relative;overflow:hidden;cursor:pointer">
      <span class="ico"><${Icon} name="calendar" /></span>Выбрать дату
      <input type="date" style="position:absolute;inset:0;opacity:0;cursor:pointer"
        onChange=${(e) => { if (!e.target.value) return; const [y, m, d] = e.target.value.split('-').map(Number); onPick(new Date(y, m - 1, d, 12).getTime()); }} />
    </div>
    ${value ? html`<button class="mi" onClick=${() => onPick(null)}><span class="ico"><${Icon} name="x" /></span>Без срока</button>` : null}
  </div>`;

const pickDue = (anchor, t, patch) => popover(anchor, (close) => html`
  <${DuePicker} value=${t.due} onPick=${(v) => { patch({ due: v }); close(); }} />`, { width: 210 });

const pickPriority = (anchor, current, onPick) => menu(anchor, [
  ...PRIORITY_ORDER.map((p) => ({ label: PRIORITY[p].title, icon: html`<${PriorityIcon} p=${p} size=${14} />`, action: () => onPick(p) })),
  current !== 'none' ? { label: 'Без приоритета', icon: 'dot', action: () => onPick('none') } : null,
]);

/** Меню выбора исполнителя: участники пространства + «Никто». На этапе с ролями — только участники ролей этапа
 *  (Архитектор и Модераторы назначают кого угодно, остальным прочие участники видны выключенными с подсказкой). */
const pickAssignee = (anchor, space, current, onPick, t) => {
  const members = S.db.members[space.id] || [];
  const roles = t ? W.stageRoles(t) : [];
  const free = !roles.length || W.isManager(space);
  const why = roles.length ? `На этом этапе исполнитель — из ролей: ${W.roleNames(roles)}` : '';
  const sorted = roles.length ? [...members].sort((a, b) => W.inRoles(roles, b.id) - W.inRoles(roles, a.id)) : members;
  menu(anchor, [
    { label: 'Никто', icon: 'user', action: () => onPick(null) },
    ...(members.length ? ['-'] : []),
    ...sorted.map((m) => {
      const ok = !roles.length || W.inRoles(roles, m.id);
      return { label: (m.name || m.email) + (roles.length && ok ? ' · ' + roles.filter((r) => r.members.includes(m.id)).map((r) => r.name).join(', ') : ''),
        icon: html`<${MemberAvatar} user=${m} size=${18} />`, disabled: !ok && !free, title: ok ? undefined : why, action: () => onPick(m.id) };
    }),
  ]);
};

// MARK: - Карточка на доске

function BoardCard({ t, index, fresh, members, filter, onOpen, readOnly }) {
  const pri = PRIORITY[t.priority];
  const due = dueInfo(t);
  const assignee = t.assignee ? members.find((m) => m.id === t.assignee) : null;
  const project = t.projectId && t.projectId !== filter ? S.folder(t.projectId) : null;
  const subs = t.subtasks || [];
  const subsDone = subs.filter((s) => s.done).length;
  const mine = t.assignee && t.assignee === S.me()?.id;
  return html`<div class=${'board-card' + (t.done ? ' is-done' : '') + (fresh ? ' task-in' : '') + (mine ? ' mine' : '')}
      style=${{ '--d': Math.min(index, 12) * 30 + 'ms' }}
      draggable=${!readOnly}
      onDragStart=${(e) => { e.dataTransfer.setData('text/saturn-task', t.id); e.dataTransfer.effectAllowed = 'move'; e.stopPropagation(); }}
      onClick=${() => onOpen(t)} tabindex="0"
      onKeyDown=${(e) => { if (e.key === 'Enter') onOpen(t); }}>
    ${t.tags?.length ? html`<div class="board-tags">${t.tags.map((tag) => html`<span key=${tag} class="tag-chip" style=${{ '--tc': tagColor(tag) }}>${tag}</span>`)}</div>` : null}
    ${project ? html`<span class="task-chip task-proj" style=${{ '--tc': tileColor(project.id) }} title=${'Проект · ' + project.name}>
        <span class="proj-dot"></span> ${project.code ? project.code + ' · ' : ''}${project.name}</span>` : null}
    <div class="row" style="gap:6px"><${W.TypeBadge} t=${t} />${S.taskKey(t) ? html`<span class="task-key">${S.taskKey(t)}</span>` : null}
      ${t.status && W.typeOf(t) !== 'task' ? html`<span class="muted small">${W.statusTitle(statusOf(t), W.typeOf(t), S.folder(t.projectId))}</span>` : null}</div>
    <div class="board-title">${t.title}</div>
    ${t.notes ? html`<div class="board-notes">${t.notes}</div>` : null}
    <div class="row board-foot">
      <${MemberAvatar} user=${assignee} size=${20} />
      ${t.due ? html`<span class="task-chip" style=${{ '--tc': due.color }} title=${due.overdue ? 'Просрочено' : 'Срок'}>
        <${Icon} name="calendar" size=${10} /> ${due.label}</span>` : null}
      ${pri ? html`<span class="task-chip" style=${{ '--tc': pri.color }} title="Приоритет">
        <${PriorityIcon} p=${t.priority} size=${11} /> ${pri.title}</span>` : null}
      ${subs.length ? html`<span class="task-chip" title="Подзадачи"><${Icon} name="list-checks" size=${10} /> ${subsDone}/${subs.length}</span>` : null}
      <span class="grow"></span>
      <button class="icon-btn board-open" title="Подробнее" onClick=${(e) => { e.stopPropagation(); onOpen(t); }}><${Icon} name="ellipsis" size=${14} /></button>
    </div>
  </div>`;
}

// MARK: - Статус и подробности задачи

const StatusBadge = ({ t }) => { const p = S.folder(t.projectId), c = W.statusColor(statusOf(t), p); return html`<span class="task-status-badge" style=${{ '--tc': c }}>
  <span class="board-dot" style=${{ background: c }}></span>${W.statusTitle(statusOf(t), W.typeOf(t), p)}</span>`; };

/** Меню переходов: недоступные моим ролям переходы видны, но выключены — с подсказкой, какая роль их выполняет. */
const statusMenu = (anchor, t, onMoved) => menu(anchor, W.transitionsOf(t).map((m) => {
  const why = W.moveBlock(t, m.to);
  return { label: m.label, icon: m.icon, disabled: !!why, title: why || undefined, note: why ? W.transitionRoles(t, m.to).map((r) => r.name).join(', ') : '', action: () => { W.moveTask(t, m.to); onMoved?.(); } };
}));

/** Роли этапа и «Взять в работу»: задача на этапе с ролями ждёт любого участника этих ролей. */
function StageRoles({ t, readOnly }) {
  const roles = W.stageRoles(t);
  if (!roles.length) return null;
  return html`<div class="tp-stage-roles">
    ${roles.map((r) => html`<span key=${r.id} class="role-chip" style=${{ '--tc': r.color }}><${Icon} name="users" size=${11} />${r.name}</span>`)}
    ${!readOnly && W.canTake(t) ? html`<button class="btn small primary" title="Стать исполнителем на этом этапе" onClick=${() => S.updateTask(t.id, { assignee: S.me()?.id })}>
      <${Icon} name="hand" size=${12} /> Взять в работу</button>` : null}
  </div>`;
}

/** Статус — одной кнопкой: по нажатию выпадает меню с разрешёнными переходами. */
function StatusMenu({ t }) {
  const s = statusOf(t), p = S.folder(t.projectId), color = W.statusColor(s, p);
  return html`<div class="task-status">
    <button class="btn task-status-btn" style=${{ '--tc': color }} aria-haspopup="menu" title="Сменить статус"
      onClick=${(e) => statusMenu(e.currentTarget, t)}>
      <span class="board-dot" style=${{ background: color }}></span>${W.statusTitle(s, W.typeOf(t), p)}<${Icon} name="chevron-down" size=${13} /></button>
  </div>`;
}

const sizeLabel = (n) => (n > 1048576 ? (n / 1048576).toFixed(1) + ' МБ' : Math.max(1, Math.round(n / 1024)) + ' КБ');
const whenLabel = (at) => {
  const d = new Date(at), diff = Math.round((dayStart(Date.now()) - dayStart(at)) / DAY);
  const time = d.toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' });
  if (diff === 0) return 'Сегодня, ' + time;
  if (diff === 1) return 'Вчера, ' + time;
  if (diff < 7) return d.toLocaleDateString('ru', { weekday: 'long' }).replace(/^./, (c) => c.toUpperCase()) + ', ' + time;
  return d.toLocaleDateString('ru', { day: 'numeric', month: 'long', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' }) + ', ' + time;
};

/** Вложения задачи: карточки файлов со скачиванием, добавление — плюсом в ряд. */
function TaskAttachments({ t, readOnly }) {
  const [busy, setBusy] = useState(false);
  const fileRef = useRef();
  const files = t.files || [];
  const attach = async (list) => {
    setBusy(true);
    try { for (const f of list) await S.attachTaskFile(t.id, f); } catch (e) { toast(e.message || 'Не удалось загрузить файл'); }
    setBusy(false);
  };
  return html`<section class="drawer-sec" aria-label="Вложения">
    <div class="row"><span class="tp-ico"><${Icon} name="paperclip" size=${15} /></span><span class="drawer-label grow">Вложения${files.length ? ` · ${files.length}` : ''}</span>
      ${readOnly ? null : html`<input type="file" multiple hidden ref=${fileRef} aria-label="Файл к задаче" onChange=${(e) => { attach([...e.target.files]); e.target.value = ''; }} />
        <button class="btn small" disabled=${busy} onClick=${() => fileRef.current.click()}><${Icon} name="plus" size=${13} /> ${busy ? 'Загрузка…' : 'Добавить'}</button>`}</div>
    ${files.length || !readOnly ? html`<div class="task-files">
      ${files.map((f) => html`<div key=${f.id} class="task-file">
        <span class="file-ico"><${Icon} name=${(f.mime || '').startsWith('image/') ? 'image' : 'file-text'} size=${16} /></span>
        <span class="file-main">
          <span class="file-name" title=${f.name}>${f.name}</span>
          <span class="file-sub">${sizeLabel(f.size)}<span>·</span><a href=${f.url} target="_blank" rel="noopener">Скачать</a></span>
        </span>
        ${readOnly ? null : html`<button class="icon-btn file-del" title="Убрать файл" onClick=${() => S.updateTask(t.id, { files: files.filter((x) => x.id !== f.id) })}><${Icon} name="x" size=${11} /></button>`}
      </div>`)}
      ${readOnly ? null : html`<button class="task-file task-file-add" title="Прикрепить файл" disabled=${busy} onClick=${() => fileRef.current.click()}><${Icon} name="plus" size=${18} /></button>`}
    </div>` : null}
  </section>`;
}

// MARK: - Drawer деталей задачи

// Название остаётся целиком видимым при вводе и изменении ширины окна.
const fitTitle = (el) => {
  el.style.height = 'auto';
  el.style.height = el.scrollHeight + 'px';
};
function TaskTitleInput({ inputRef, ...props }) {
  const ownRef = useRef();
  const ref = inputRef || ownRef;
  useEffect(() => {
    const el = ref.current;
    let width, frame = 0;
    const observer = new ResizeObserver(() => {
      if (el.clientWidth === width) return;
      width = el.clientWidth;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => fitTitle(el));
    });
    observer.observe(el);
    let active = true;
    document.fonts.ready.then(() => { if (active) fitTitle(el); });
    return () => { active = false; cancelAnimationFrame(frame); observer.disconnect(); };
  }, []);
  useEffect(() => fitTitle(ref.current), [props.value, props.defaultValue]);
  return html`<textarea ...${props} ref=${ref} rows="1" onInput=${(e) => { fitTitle(e.currentTarget); props.onInput?.(e); }} />`;
}

// MARK: - Детали задачи (как референс: свойства строками с значками, разделы вкладками)

/** Строка свойства: значок, подпись слева, значение справа. */
const Prop = ({ icon, label, children }) => html`
  <div class="tp-row">
    <span class="tp-ico"><${Icon} name=${icon} size=${15} /></span>
    <span class="tp-name">${label}</span>
    <div class="tp-val">${children}</div>
  </div>`;

/** Кликабельное значение свойства: вся область — кнопка со стрелкой справа. */
const PropBtn = ({ onClick, children }) => html`
  <button class="tp-btn" onClick=${onClick}>${children}<span class="grow"></span><${Icon} name="chevron-down" size=${13} /></button>`;

/** Кольцо прогресса подзадач: выполнено/всего рядом с дугой. */
const SubsRing = ({ done, total }) => {
  const c = 2 * Math.PI * 9;
  return html`<span class="tp-ring" title=${`Выполнено ${done} из ${total}`}>
    <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
      <circle cx="12" cy="12" r="9" fill="none" stroke="var(--line)" stroke-width="2.5" />
      <circle cx="12" cy="12" r="9" fill="none" stroke="var(--accent)" stroke-width="2.5" stroke-linecap="round"
        stroke-dasharray=${c} stroke-dashoffset=${c * (1 - (total ? done / total : 0))} transform="rotate(-90 12 12)" />
    </svg><b>${done}/${total}</b></span>`;
};

/** Текст с подсветкой @упоминаний. */
const MentionText = ({ text }) => html`<span class="tp-text">${String(text || '').split(/(@[A-Za-z0-9_.-]+)/g).map((part, i) =>
  part.startsWith('@') ? html`<span key=${i} class="mention">${part}</span>` : part)}</span>`;

/** Комментарии задачи: лента аватаров и поле ввода (Enter — отправить). */
function TaskComments({ t, members, readOnly }) {
  const [text, setText] = useState('');
  const list = t.comments || [];
  const send = () => {
    const v = text.trim();
    if (!v) return;
    S.commentTask(t.id, v);
    setText('');
  };
  return html`<div class="tp-comments">
    ${list.length ? list.map((c) => {
      const who = members.find((m) => m.id === c.by?.id) || c.by;
      return html`<div key=${c.id} class="tp-comment">
        <${MemberAvatar} user=${who} size=${26} />
        <div class="tp-comment-body">
          <div class="tp-comment-head"><b>${who?.name || 'Участник'}</b><span class="tp-time">${whenLabel(c.at)}</span></div>
          <${MentionText} text=${c.text} />
        </div>
      </div>`;
    }) : html`<p class="muted small" style="margin:0">Комментариев пока нет. Напишите первый — @имя подсвечивает упоминание.</p>`}
    ${readOnly ? null : html`<div class="tp-composer">
      <input class="input" value=${text} placeholder="Написать комментарий…" aria-label="Комментарий к задаче"
        onInput=${(e) => setText(e.target.value)} onKeyDown=${(e) => { if (e.key === 'Enter') { e.preventDefault(); send(); } }} />
      <button class="btn primary" disabled=${!text.trim()} onClick=${send}><${Icon} name="send" size=${13} /> Отправить</button>
    </div>`}
  </div>`;
}

/** История задачи: события ведёт сервер — создание, статусы, исполнитель, срок, комментарии, файлы. */
function TaskHistory({ t, members, space }) {
  const events = [...(t.history || [])].reverse();
  if (!events.length) return html`<p class="muted small" style="margin:0">История появится после первых изменений задачи.</p>`;
  return html`<div class="tp-history">${events.map((e) => {
    const who = members.find((m) => m.id === e.by?.id) || e.by;
    let action = '', quote = null;
    if (e.type === 'created') action = 'создал(а) задачу';
    else if (e.type === 'status') action = html`изменил(а) статус: <span class="board-dot" style=${{ background: W.statusColor(e.from, S.folder(t.projectId)) }}></span>${W.statusTitle(e.from, W.typeOf(t), S.folder(t.projectId))} → <span class="board-dot" style=${{ background: W.statusColor(e.to, S.folder(t.projectId)) }}></span>${W.statusTitle(e.to, W.typeOf(t), S.folder(t.projectId))}`;
    else if (e.type === 'assignee') { const m = members.find((x) => x.id === e.to); action = e.to ? html`назначил(а) исполнителя: <b>${m ? (m.name || m.email) : 'участник'}</b>` : 'убрал(а) исполнителя'; }
    else if (e.type === 'project') { const p = e.to && S.folder(e.to); action = e.to ? html`перенёс(ла) в проект «${p?.name || '?'}»` : 'убрал(а) из проекта'; }
    else if (e.type === 'due') action = e.to ? html`изменил(а) срок: <b>${new Date(e.to).toLocaleDateString('ru', { day: 'numeric', month: 'long' })}</b>` : 'снял(а) срок';
    else if (e.type === 'comment') { action = 'добавил(а) комментарий'; quote = e.text; }
    else if (e.type === 'automation') action = html`сработало условие таскфлоу${e.name ? html` «<b>${e.name}</b>»` : ''}`;
    else if (e.type === 'link' || e.type === 'link.removed') {
      const x = S.taskById(e.item), kind = W.RELATIONS[e.rel]?.back || 'связь';
      const who2 = x ? html`<b>${S.taskKey(x)} ${x.title}</b>${x.projectId !== t.projectId ? html` (${S.folder(x.projectId)?.name || 'другой проект'})` : null}` : html`<i>элемент недоступного проекта</i>`;
      action = html`${e.type === 'link' ? 'появилась связь' : 'снята связь'} «${kind}»: ${who2}`;
    }
    else if (e.type === 'file') action = html`прикрепил(а) файл <b>${e.name}</b>`;
    else if (e.type === 'file.removed') action = html`убрал(а) файл <b>${e.name}</b>`;
    else if (e.type === 'field') {
      const f = W.fieldEventText(e, S.folder(t.projectId), space);
      action = html`изменил(а) «${f.name}»: ${f.from ? html`<s class="tp-from">${f.from}</s> → ` : null}<b>${f.to || 'пусто'}</b>`;
    }
    else action = 'изменил(а) задачу';
    return html`<div key=${e.id} class="tp-event">
      <${MemberAvatar} user=${who} size=${26} />
      <div class="tp-event-body">
        <div class="tp-event-head"><b>${who?.name || 'Участник'}</b> <span class="muted">${action}</span></div>
        <span class="tp-time">${whenLabel(e.at)}</span>
        ${quote ? html`<div class="tp-quote"><${MentionText} text=${quote} /></div>` : null}
      </div>
    </div>`;
  })}</div>`;
}

// MARK: - Общие части карточки (боковая панель и вид «Список»)

/** Теги задачи: чипы и поле ввода (Enter — добавить, Backspace — убрать последний). */
function TagsEditor({ t, patch, readOnly }) {
  const [input, setInput] = useState('');
  const tags = t.tags || [];
  const add = () => {
    const v = input.trim().replace(/[,\s]+$/, '');
    if (!v) return;
    if (!tags.includes(v)) patch({ tags: [...tags, v] });
    setInput('');
  };
  return html`<div class="drawer-tags">
    ${tags.map((tag) => html`<span key=${tag} class=${'tag-chip' + (readOnly ? '' : ' as-btn')} style=${{ '--tc': tagColor(tag) }} title=${readOnly ? tag : 'Убрать тег'} onClick=${readOnly ? null : () => patch({ tags: tags.filter((x) => x !== tag) })}>
      <span>${tag}</span>${readOnly ? null : html`<${Icon} name="x" size=${9} />`}</span>`)}
    ${readOnly ? null : html`<input class="drawer-tag-input" value=${input} placeholder=${tags.length ? 'Ещё тег…' : 'Добавить тег…'}
      aria-label="Новый тег" onInput=${(e) => setInput(e.target.value)}
      onKeyDown=${(e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } if (e.key === 'Backspace' && !input && tags.length) patch({ tags: tags.slice(0, -1) }); }} />`}
  </div>`;
}

/** Кнопка «Шаблон»: заполняет описание, теги и подзадачи по выбранному шаблону. */
function TemplateButton({ t, patch }) {
  return html`<button class="btn small" title="Заполнить описание по шаблону" onClick=${(e) => pickTemplate(e.currentTarget, null, async (tpl) => {
    const tags = t.tags || [], subs = t.subtasks || [];
    if (tpl.project) {
      // Шаблон проекта: описание, теги, шаблон и значения его полей (заполненные поля не трогаем).
      const x = WF.fromTemplate(tpl.project);
      if (t.notes?.trim() && x.notes && !(await confirmBox('Применить шаблон?', 'Текущее описание будет заменено описанием из шаблона.'))) return;
      const fields = { ...x.fields, ...Object.fromEntries(Object.entries(t.fields || {}).filter(([, v]) => v != null && v !== '')) };
      return patch({ templateId: x.templateId, ...(x.notes ? { notes: x.notes } : {}), tags: [...new Set([...tags, ...x.tags])], fields,
        ...(x.type !== W.typeOf(t) ? { type: x.type, status: W.initialOf(x.type, S.folder(t.projectId)) } : {}) });
    }
    if (t.notes?.trim() && !(await confirmBox('Применить шаблон?', 'Текущее описание будет заменено описанием из шаблона.'))) return;
    const f = templateFields(tpl);
    patch({ notes: f.notes, tags: [...new Set([...tags, ...f.tags])], subtasks: [...subs, ...f.subtasks.filter((s) => !subs.some((x) => x.title === s.title))] });
  }, S.folder(t.projectId))}><${Icon} name="file-plus" size=${12} /> Шаблон</button>`;
}

/** Подзадачи: прогресс, чекбоксы и поле добавления. */
function SubtasksPanel({ t, readOnly, patch }) {
  const [input, setInput] = useState('');
  const subs = t.subtasks || [];
  const done = subs.filter((s) => s.done).length;
  const toggle = (i) => patch({ subtasks: subs.map((s, j) => (j === i ? { ...s, done: !s.done } : s)) });
  const add = () => {
    const v = input.trim();
    if (!v) return;
    patch({ subtasks: [...subs, { title: v, done: false }] });
    setInput('');
  };
  return html`<div role="tabpanel" class="tp-subs">
    ${subs.length ? html`<div class="tp-subs-head">
      <${SubsRing} done=${done} total=${subs.length} />
      <span class="grow"></span>
      ${!readOnly && done === subs.length ? html`<button class="btn small" onClick=${() => patch({ subtasks: subs.map((s) => ({ ...s, done: false })) })}>Сбросить отметки</button>` : null}
    </div>` : null}
    <div class="drawer-subs">
      ${subs.map((s, i) => html`<div key=${i} class="drawer-sub">
        ${readOnly
          ? html`<span class=${'tp-sub-ro' + (s.done ? ' on' : '')}><${Icon} name="check" size=${11} /></span>`
          : html`<${Check} done=${s.done} size=${0.85} onToggle=${() => toggle(i)} />`}
        <span class=${'grow' + (s.done ? ' sub-done' : '')}>${s.title}</span>
        ${readOnly ? null : html`<button class="icon-btn sub-del" title="Удалить" onClick=${() => patch({ subtasks: subs.filter((_, j) => j !== i) })}><${Icon} name="x" size=${11} /></button>`}
      </div>`)}
    </div>
    ${readOnly ? null : html`<input class="input drawer-sub-input" value=${input} placeholder="Добавить подзадачу…" aria-label="Новая подзадача"
      onInput=${(e) => setInput(e.target.value)} onKeyDown=${(e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } }} />`}
  </div>`;
}

function Drawer({ t, space, close, onConvert, readOnly, inline = false, onOpen }) {
  const db = S.useData();
  const members = db.members[space.id] || [];
  const [tab, setTab] = useState('subs');
  const patch = (p) => S.updateTask(t.id, p);
  const pri = PRIORITY[t.priority];
  const due = dueInfo(t);
  const subs = t.subtasks || [];
  const tags = t.tags || [];
  const comments = t.comments || [];
  const historyCount = (t.history || []).length;
  const subsDone = subs.filter((s) => s.done).length;
  const assignee = t.assignee ? members.find((m) => m.id === t.assignee) : null;
  const creatorId = t.creator || (t.history || []).find((e) => e.type === 'created')?.by?.id || null;
  const creator = creatorId ? members.find((m) => m.id === creatorId) : null;

  return html`<div class=${inline ? 'task-detail-inline' : 'task-drawer-back'} onMouseDown=${(e) => { if (!inline && e.target === e.currentTarget) close(); }}>
    <div class="task-drawer" role=${inline ? 'region' : 'dialog'} aria-label="Детали задачи">
      <header class="task-detail-head">
        <div class="task-detail-heading">
          ${S.taskKey(t) ? html`<button class="task-key as-btn" title="Скопировать ключ" onClick=${() => navigator.clipboard.writeText(S.taskKey(t)).then(() => toast(`Ключ ${S.taskKey(t)} скопирован — вставьте его на страницу`))}>${S.taskKey(t)} <${Icon} name="copy" size=${10} /></button>` : null}
          ${readOnly
            ? html`<strong class="drawer-title tp-title-ro">${t.title}</strong>`
            : html`<${TaskTitleInput} class="drawer-title" defaultValue=${t.title} aria-label="Название задачи"
                onKeyDown=${(e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); e.target.blur(); } }}
                onBlur=${(e) => { const v = e.target.value.trim(); if (v && v !== t.title) patch({ title: v }); else e.target.value = t.title; fitTitle(e.target); }} />`}
        </div>
        <button class="icon-btn" onClick=${close} title="Закрыть"><${Icon} name="x" size=${16} /></button>
      </header>

      ${readOnly ? html`<div class="row"><${StatusBadge} t=${t} /><span class="muted small">Только чтение</span></div>` : null}

      <div class="tp-props">
        <${Prop} icon="circle-dot" label="Статус">
          ${readOnly ? html`<${StatusBadge} t=${t} />` : html`<${StatusMenu} t=${t} />`}
        <//>
        ${W.stageRoles(t).length ? html`<${Prop} icon="users" label="Роли этапа"><${StageRoles} t=${t} readOnly=${readOnly} /><//>` : null}
        <${Prop} icon="calendar" label="Срок выполнения">
          ${readOnly
            ? (t.due ? html`<span class="task-chip" style=${{ '--tc': due.color }}><${Icon} name="calendar" size=${11} /> ${due.label}</span>` : html`<span class="faint">Не установлен</span>`)
            : html`<${PropBtn} onClick=${(e) => pickDue(e.currentTarget, t, patch)}>
                ${t.due ? html`<span class="task-chip" style=${{ '--tc': due.color }}><${Icon} name="calendar" size=${11} /> ${due.label}</span>` : html`<span class="faint">Не установлен</span>`}
              </${PropBtn}>`}
        <//>
        <${Prop} icon="user" label="Исполнитель">
          ${readOnly
            ? html`<span class="tp-who"><${MemberAvatar} user=${assignee} size=${22} /><span class="ellipsis">${assignee ? (assignee.name || assignee.email) : 'Никто'}</span></span>`
            : html`<${PropBtn} onClick=${(e) => pickAssignee(e.currentTarget, space, t.assignee, (id) => patch({ assignee: id }), t)}>
                <span class="tp-who"><${MemberAvatar} user=${assignee} size=${22} /><span class="ellipsis">${assignee ? (assignee.name || assignee.email) : 'Никто'}</span></span>
              </${PropBtn}>`}
        <//>
        <${Prop} icon="flag" label="Приоритет">
          ${readOnly
            ? (pri ? html`<span class="task-chip" style=${{ '--tc': pri.color }}><${PriorityIcon} p=${t.priority} size=${11} /> ${pri.title}</span>` : html`<span class="faint">Без приоритета</span>`)
            : html`<${PropBtn} onClick=${(e) => pickPriority(e.currentTarget, t.priority, (p) => patch({ priority: p }))}>
                ${pri ? html`<span class="task-chip" style=${{ '--tc': pri.color }}><${PriorityIcon} p=${t.priority} size=${11} /> ${pri.title}</span>` : html`<span class="faint">Без приоритета</span>`}
              </${PropBtn}>`}
        <//>
        <${Prop} icon="kanban" label="Проект">
          ${readOnly
            ? html`<span class="tp-who"><${ProjectTile} p=${S.folder(t.projectId) || { id: '', name: '?' }} size=${20} /><span class="ellipsis">${S.folder(t.projectId)?.name || 'Без проекта'}</span></span>`
            : html`<${PropBtn} onClick=${(e) => menu(e.currentTarget, S.projects(space.id).map((p) => ({ label: p.name, icon: html`<${ProjectTile} p=${p} size=${16} />`, action: () => patch({ projectId: p.id }) })))}>
                <span class="tp-who"><${ProjectTile} p=${S.folder(t.projectId) || { id: '', name: '?' }} size=${20} /><span class="ellipsis">${S.folder(t.projectId)?.name || 'Без проекта'}</span></span>
              </${PropBtn}>`}
        <//>
        <${W.WorkProps} t=${t} space=${space} project=${S.folder(t.projectId)} readOnly=${readOnly} patch=${patch} />
        <${Prop} icon="tag" label="Теги">
          <${TagsEditor} t=${t} patch=${patch} readOnly=${readOnly} />
        <//>
      </div>

      <section class="drawer-sec task-description">
        <div class="row"><span class="tp-ico"><${Icon} name="file-text" size=${15} /></span><span class="drawer-label grow">Описание</span>
          ${readOnly ? null : html`<${TemplateButton} t=${t} patch=${patch} />`}
        </div>
        ${readOnly
          ? (t.notes ? html`<p class="tp-notes">${t.notes}</p>` : null)
          : html`<textarea key=${t.notes || ''} class="textarea drawer-notes" placeholder="Добавьте описание задачи…" defaultValue=${t.notes || ''}
            onBlur=${(e) => { const v = e.target.value.trim(); if (v !== (t.notes || '')) patch({ notes: v }); }}></textarea>`}
      </section>

      <${TaskAttachments} t=${t} readOnly=${readOnly} />

      <div class="tp-tabs" role="tablist" aria-label="Разделы задачи">
        ${[['subs', 'Подзадачи', 'list-checks', subs.length], ['links', 'Связи', 'link', (t.relations || []).length + W.incoming(t).length + S.db.tasks.filter((x) => x.parentId === t.id).length], ['docs', 'Документация', 'book-open', (t.pageLinks || []).length], ['comments', 'Комментарии', 'message-square', comments.length], ['history', 'История', 'history', historyCount]].map(([id, title, icon, count]) => html`
          <button key=${id} role="tab" aria-selected=${tab === id} class=${'tp-tab' + (tab === id ? ' on' : '')} onClick=${() => setTab(id)}>
            <${Icon} name=${icon} size=${13} /> ${title}${count ? html`<span class="cnt">${count}</span>` : null}
          </button>`)}
      </div>

      ${tab === 'subs' ? html`<${SubtasksPanel} t=${t} readOnly=${readOnly} patch=${patch} />` : null}
      ${tab === 'links' ? html`<div role="tabpanel"><${W.RelationsPanel} t=${t} readOnly=${readOnly} patch=${patch} onOpen=${onOpen} /></div>` : null}
      ${tab === 'docs' ? html`<${W.DocsPanel} t=${t} readOnly=${readOnly} patch=${patch} onOpenPage=${(p) => open({ type: 'page', id: p.id })} />` : null}
      ${tab === 'comments' ? html`<div role="tabpanel"><${TaskComments} t=${t} members=${members} readOnly=${readOnly} /></div>` : null}
      ${tab === 'history' ? html`<div role="tabpanel"><${TaskHistory} t=${t} members=${members} space=${space} /></div>` : null}

      <div class="drawer-foot">
        <button class="btn" onClick=${() => onConvert(t)}><${Icon} name="file-plus" size=${14} /> Превратить в страницу</button>
        <span class="grow"></span>
        <span class="task-dates">${t.created ? html`<span>Создана: ${whenLabel(t.created)}</span>` : null}${creator ? html`<span>· ${creator.name || creator.email}</span>` : null}</span>
        ${readOnly ? null : html`<button class="btn danger-ghost" title="Удалить задачу" onClick=${async () => {
          if (await confirmBox('Удалить задачу?', `«${t.title}» переместится в корзину проекта на 30 дней — её можно будет вернуть.`)) { S.deleteTask(t.id); close(); }
        }}><${Icon} name="trash-2" size=${14} /></button>`}
      </div>
    </div>
  </div>`;
}

// MARK: - Корзина проекта

/** Корзина у каждого проекта своя: удалённые задачи лежат 30 дней с историей и комментариями и возвращаются с прежним ключом. */
export const openTrash = (project) => modal((close) => html`<${TrashDialog} project=${project} close=${close} />`, { size: 'task' });

function TrashDialog({ project, close }) {
  const [items, setItems] = useState(null);
  const [busy, setBusy] = useState('');
  const [tab, setTab] = useState('task');
  const [query, setQuery] = useState('');
  const load = () => S.projectTrash(project.id).then((r) => setItems(r.items)).catch((e) => { toast(e.message || 'Не удалось загрузить корзину', true); setItems([]); });
  useEffect(() => { load(); }, [project.id]);
  // Один запрос ищет и среди задач, и среди страниц: ключ, название, кто удалил.
  const words = query.toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);
  const matches = (x) => words.every((w) => `${x.key || ''} ${x.title || ''} ${x.deletedBy?.name || ''}`.toLocaleLowerCase().includes(w));
  const found = { task: (items || []).filter((x) => x.kind === 'task' && matches(x)), page: (items || []).filter((x) => x.kind === 'page' && matches(x)) };
  // Если на открытой вкладке ничего нет, а на другой есть совпадения — переходим туда.
  useEffect(() => {
    if (words.length && !found[tab].length) { const other = tab === 'task' ? 'page' : 'task'; if (found[other].length) setTab(other); }
  }, [query, items]);
  const list = found[tab];
  const restore = async (x) => {
    setBusy(x.id);
    try { const r = await S.restoreFromTrash(x.id); toast(x.kind === 'page' ? `Страница «${x.title || 'Без названия'}» возвращена` : `Задача ${r.key || ''} возвращена`); await load(); } catch (e) { toast(e.message || 'Не удалось вернуть', true); }
    setBusy('');
  };
  const purge = async (x) => {
    if (!await confirmBox('Удалить навсегда?', `«${x.title || 'Без названия'}» будет удалена из корзины без возможности восстановления.`, { ok: 'Удалить навсегда' })) return;
    setBusy(x.id);
    try { await S.purgeFromTrash(x.id); await load(); } catch (e) { toast(e.message || 'Не удалось удалить', true); }
    setBusy('');
  };
  const daysLeft = (x) => Math.max(0, Math.ceil((x.expiresAt - Date.now()) / DAY));
  const total = (items || []).filter((x) => x.kind === tab).length;
  return html`<div class="modal-head"><div class="modal-title">Корзина · ${project.name}</div>
      <p class="muted small" style="margin:4px 0 10px">Удалённые задачи и страницы этого проекта хранятся 30 дней: задачи — с историей и комментариями, страницы — с содержимым.</p>
      <input class="input" type="search" placeholder="Поиск по задачам и страницам" aria-label="Поиск в корзине" value=${query} onInput=${(e) => setQuery(e.target.value)} autofocus />
      <div class="tp-tabs trash-tabs" role="tablist" aria-label="Что удалено">
        ${[['task', 'Задачи', 'list-checks'], ['page', 'Страницы', 'file-text']].map(([id, title, icon]) => html`
          <button key=${id} role="tab" aria-selected=${tab === id} class=${'tp-tab' + (tab === id ? ' on' : '')} onClick=${() => setTab(id)}>
            <${Icon} name=${icon} size=${13} /> ${title}<span class="cnt">${found[id].length}</span></button>`)}
      </div></div>
    <div class="modal-body trash-list" role="tabpanel" aria-label=${tab === 'task' ? 'Удалённые задачи' : 'Удалённые страницы'}>
      ${items === null ? html`<p class="muted small">Загрузка…</p>` : null}
      ${items && !list.length ? html`<p class="muted small" style="margin:0">${words.length ? 'Ничего не найдено ни среди задач, ни среди страниц.' : total ? '' : tab === 'task' ? 'Удалённых задач нет.' : 'Удалённых страниц нет.'}</p>` : null}
      ${list.map((x) => html`<div key=${x.id} class="trash-row" role="listitem">
        ${x.kind === 'page' ? html`<${Icon} name="file-text" size=${15} />` : html`<span class="task-key">${x.key || '—'}</span>`}
        <span class="trash-main"><span class="ellipsis trash-title" title=${x.title}>${x.title || 'Без названия'}</span>
          <span class="muted small">Удалил ${x.deletedBy?.name || 'участник'} · ${relative(x.deletedAt)} · исчезнет через ${daysLeft(x)} дн.</span></span>
        <button class="btn small" disabled=${busy === x.id} onClick=${() => restore(x)}><${Icon} name="undo-2" size=${13} /> Вернуть</button>
        <button class="icon-btn" title="Удалить навсегда" aria-label="Удалить навсегда" disabled=${busy === x.id} onClick=${() => purge(x)}><${Icon} name="trash-2" size=${13} /></button>
      </div>`)}
    </div>
    <div class="modal-foot"><button class="btn" onClick=${close}>Закрыть</button></div>`;
}

// MARK: - Шаблоны

/** Шаблоны описания задач. Позже их будут составлять архитектор или модератор; пока — встроенный набор. */
export const TASK_TEMPLATES = [
  { id: 'bug', title: 'Ошибка', icon: 'flag', priority: 'high', tags: ['ошибка'],
    notes: 'Что происходит:\n\nКак воспроизвести:\n1. \n\nОжидаемый результат:\n\nФактический результат:\n\nОкружение:',
    subtasks: ['Воспроизвести', 'Исправить', 'Проверить исправление'] },
  { id: 'feature', title: 'Новая функция', icon: 'circle-plus', priority: 'medium', tags: ['функция'],
    notes: 'Цель:\n\nДля кого:\n\nКритерии готовности:\n- \n\nОграничения и риски:',
    subtasks: ['Согласовать требования', 'Реализовать', 'Протестировать', 'Выпустить'] },
  { id: 'research', title: 'Исследование', icon: 'search', priority: 'none', tags: ['исследование'],
    notes: 'Вопрос:\n\nГипотезы:\n- \n\nИсточники:\n\nВыводы:',
    subtasks: ['Собрать данные', 'Проанализировать', 'Оформить выводы'] },
  { id: 'meeting', title: 'Встреча', icon: 'calendar', priority: 'none', tags: ['встреча'],
    notes: 'Повестка:\n- \n\nУчастники:\n\nРешения:\n\nСледующие шаги:',
    subtasks: ['Разослать повестку', 'Провести встречу', 'Отправить итоги'] },
];
const templateFields = (tpl) => tpl ? { notes: tpl.notes, tags: [...tpl.tags], subtasks: tpl.subtasks.map((title) => ({ title, done: false })) } : {};
const pickTemplate = (anchor, current, onPick, project) => menu(anchor, [
  ...(project?.templates || []).map((tpl) => ({ label: tpl.name, icon: W.typeMeta(tpl.type, project).icon, action: () => onPick({ project: tpl }) })),
  project?.templates?.length ? '-' : null,
  ...TASK_TEMPLATES.map((tpl) => ({ label: tpl.title, icon: tpl.icon, action: () => onPick(tpl) })),
  current ? '-' : null,
  current ? { label: 'Без шаблона', icon: 'x', action: () => onPick(null) } : null,
].filter(Boolean));

// MARK: - Создание задачи

/** Выпадающий список в форме: кнопка с иконкой текущего значения; пункты меню — с иконками и галочкой у выбранного. */
function FormDrop({ value, options, onPick, ariaLabel }) {
  const current = options.find((o) => o.id === value) || options[0];
  const open = (e) => menu(e.currentTarget, options.map((o) => ({ label: o.label, icon: o.icon, key: o.id === current?.id ? '✓' : null, action: () => onPick(o.id) })), { width: 220 });
  return html`<button type="button" class="input task-form-drop" aria-label=${ariaLabel} title=${current?.label} onClick=${open}>
    ${current?.icon}<span class="ellipsis">${current?.label}</span><${Icon} name="chevron-down" size=${13} class="task-form-drop-caret" />
  </button>`;
}
/** Приоритеты формы: «Без приоритета» + значения с фирменными значками. */
const PRIORITY_FORM = [
  { id: 'none', label: 'Без приоритета', icon: html`<${Icon} name="dot" size=${14} style=${{ color: 'var(--muted)' }} />` },
  ...PRIORITY_ORDER.map((p) => ({ id: p, label: PRIORITY[p].title, icon: html`<${PriorityIcon} p=${p} size=${14} />` })),
];

function CreateTaskForm({ spaceId, projectId, onAdd, close }) {
  const [title, setTitle] = useState('');
  const [notes, setNotes] = useState('');
  const [priority, setPriority] = useState('none');
  const [template, setTemplate] = useState('');
  const project = S.folder(projectId);
  const types = W.enabledTypes(project);
  const [type, setType] = useState(types.includes('task') ? 'task' : types[0]);
  const [fields, setFields] = useState({});
  const [tags, setTags] = useState([]);
  // Шаблоны проекта — «p:id» (тип, поля, значения), встроенные шаблоны описания — «b:id».
  const projectTpl = template.startsWith('p:') ? W.templateOf(project, template.slice(2)) : null;
  const builtinTpl = template.startsWith('b:') ? TASK_TEMPLATES.find((x) => x.id === template.slice(2)) : null;
  const templateId = projectTpl?.id || null;
  const required = new Set(W.requiredFor(project, type, templateId));
  const versions = (project?.versions || []).filter((v) => v.status === 'open');
  const applyTemplate = (id) => {
    setTemplate(id);
    const p = id.startsWith('p:') ? W.templateOf(project, id.slice(2)) : null;
    const b = id.startsWith('b:') ? TASK_TEMPLATES.find((x) => x.id === id.slice(2)) : null;
    if (p) {
      const x = WF.fromTemplate(p);
      if (types.includes(x.type)) setType(x.type);
      if (!title.trim() && x.title) setTitle(x.title);
      if (x.notes) setNotes(x.notes);
      setPriority(x.priority || 'none');
      setFields(x.fields);
      setTags(x.tags);
    } else if (b) {
      setNotes(b.notes);
      if (priority === 'none') setPriority(b.priority);
      setTags([...b.tags]);
    } else setTags([]);
  };
  const shownFields = W.fieldsFor(project, type, templateId).filter((f) => projectTpl || f.required);
  const submit = (e) => {
    e.preventDefault();
    const value = title.trim();
    if (!value) return;
    const form = new FormData(e.currentTarget);
    const rawDue = String(form.get('due') || '');
    const due = rawDue ? new Date(rawDue + 'T12:00:00').getTime() : null;
    const rawStart = String(form.get('start') || '');
    const ids = new Set(W.fieldsFor(project, type, templateId).map((f) => f.id));
    onAdd({ title: value, notes: notes.trim(), priority, due, type, status: W.initialOf(type, project), spaceId, projectId: projectId || null, templateId,
      start: rawStart ? new Date(rawStart + 'T12:00:00').getTime() : null, versionId: String(form.get('versionId') || '') || null,
      categoryId: String(form.get('categoryId') || '') || null, assignee: String(form.get('assignee') || '') || null,
      fields: Object.fromEntries(Object.entries(fields).filter(([k]) => ids.has(k))),
      tags, subtasks: builtinTpl ? builtinTpl.subtasks.map((title) => ({ title, done: false })) : [] });
    close();
  };
  return html`<form class="task-create-form" role="dialog" aria-modal="true" aria-labelledby="create-task-title" onSubmit=${submit}>
    <div class="modal-head task-create-head">
      <div class="task-create-head-main"><div class="task-modal-title" id="create-task-title">Создание задачи</div><p class="muted small">Заполните основные поля — остальное можно добавить на странице задачи.</p></div>
      <label class="task-form-field task-create-tpl"><span>Шаблон</span><select class="input" value=${template} aria-label="Шаблон" onChange=${(e) => applyTemplate(e.target.value)}>
        <option value="">Без шаблона</option>
        ${project?.templates?.length ? html`<optgroup label="Шаблоны проекта">${project.templates.filter((x) => types.includes(x.type)).map((tpl) => html`<option value=${'p:' + tpl.id}>${tpl.name}</option>`)}</optgroup>` : null}
        <optgroup label="Описание">${TASK_TEMPLATES.map((tpl) => html`<option value=${'b:' + tpl.id}>${tpl.title}</option>`)}</optgroup>
      </select></label>
    </div>
    <div class="modal-body col">
      ${types.length > 1 ? html`<div class="task-form-field"><span>Тип</span><${FormDrop} ariaLabel="Тип элемента" value=${type} onPick=${setType}
        options=${types.map((id) => ({ id, label: W.typeMeta(id, project).title, icon: html`<${W.TypeBadge} type=${id} p=${project} size=${13} />` }))} /></div>` : null}
      <label class="task-form-field"><span>Название <b>*</b></span><input class="input" name="title" value=${title} required maxlength="16"
        autofocus onInput=${(e) => setTitle(e.target.value)} /></label>
      <label class="task-form-field"><span>Описание${required.has('notes') ? html` <b>*</b>` : ''}</span><textarea class="textarea" name="notes" rows="5" value=${notes} required=${required.has('notes')}
        onInput=${(e) => setNotes(e.target.value)}></textarea></label>
      <div class="task-form-grid">
        <div class="task-form-field"><span>Приоритет${required.has('priority') ? html` <b>*</b>` : ''}</span><${FormDrop} ariaLabel="Приоритет" value=${priority} onPick=${setPriority} options=${PRIORITY_FORM} /></div>
        <label class="task-form-field"><span>Срок выполнения${required.has('due') ? html` <b>*</b>` : ''}</span><input class="input" type="date" name="due" required=${required.has('due')} /></label>
        <label class="task-form-field"><span>Исполнитель${required.has('assignee') ? html` <b>*</b>` : ''}</span><select class="input" name="assignee" required=${required.has('assignee')}>
          <option value="">Никто</option>${(S.db.members[spaceId] || []).map((m) => html`<option value=${m.id}>${m.name || m.email}</option>`)}</select></label>
        <label class="task-form-field"><span>Начало${required.has('start') ? html` <b>*</b>` : ''}</span><input class="input" type="date" name="start" required=${required.has('start')} /></label>
        ${versions.length ? html`<label class="task-form-field"><span>Версия${required.has('versionId') ? html` <b>*</b>` : ''}</span><select class="input" name="versionId" required=${required.has('versionId')}>
          <option value="">Без версии</option>${versions.map((v) => html`<option value=${v.id}>${v.name}</option>`)}</select></label>` : null}
        ${project?.categories?.length ? html`<label class="task-form-field"><span>Категория${required.has('categoryId') ? html` <b>*</b>` : ''}</span><select class="input" name="categoryId" required=${required.has('categoryId')}>
          <option value="">Без категории</option>${project.categories.map((c) => html`<option value=${c.id}>${c.name}</option>`)}</select></label>` : null}
        ${shownFields.map((f) => html`<div key=${f.id} class="task-form-field"><span>${f.name}${f.required ? html` <b>*</b>` : ''}</span>
          <${W.FieldInput} f=${f} value=${fields[f.id]} space=${S.space(spaceId)} onChange=${(v) => setFields((x) => ({ ...x, [f.id]: v }))} /></div>`)}
      </div>
      ${[...required].filter((k) => ['parentId'].includes(k)).length ? html`<p class="muted small">Для типа «${W.typeMeta(type, project).title}» также обязательны: ${[...required].filter((k) => ['parentId'].includes(k)).map((k) => W.BUILTIN[k]).join(', ')}.</p>` : null}
    </div>
    <div class="modal-foot"><button type="button" class="btn" onClick=${close}>Отмена</button><button class="btn primary" disabled=${!title.trim()}><${Icon} name="plus" size=${14} /> Создать</button></div>
  </form>`;
}

export const createTaskDialog = (spaceId, projectId, onAdd) => modal((close) => html`<${CreateTaskForm} spaceId=${spaceId} projectId=${projectId} onAdd=${onAdd} close=${close} />`, { size: 'task' });

// MARK: - Доска

/** День в формате ГГГГ-ММ-ДД и обратно — для фильтра по дате создания. */
const isoDay = (t) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const parseDay = (s) => { const [y, m, d] = String(s).split('-').map(Number); return dayStart(new Date(y, m - 1, d)); };
const shortDate = (s) => new Date(parseDay(s)).toLocaleDateString('ru', { day: 'numeric', month: 'short' });

/** Календарь выбора промежутка дат: первый клик — начало, второй — конец; клик раньше начала начинает диапазон заново. */
function DateRangePicker() {
  const [filters, setFilters] = useTaskFilters();
  const { from, until } = filters;
  const [month, setMonth] = useState(() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1); });
  const shift = (n) => setMonth(new Date(month.getFullYear(), month.getMonth() + n, 1));
  const start = new Date(month.getFullYear(), month.getMonth(), 1 - (month.getDay() + 6) % 7);
  const days = Array.from({ length: 42 }, (_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i));
  const fromT = from ? parseDay(from) : null;
  const untilT = until ? parseDay(until) : null;
  const pick = (t) => {
    if (fromT == null || untilT != null || t < fromT) setFilters({ from: isoDay(t), until: '' });
    else setFilters({ until: isoDay(t) });
  };
  return html`<div class="range-picker">
    <div class="row range-picker-head">
      <button class="icon-btn" aria-label="Предыдущий месяц" onClick=${() => shift(-1)}><${Icon} name="chevron-left" size=${15} /></button>
      <strong class="grow">${month.toLocaleDateString('ru', { month: 'long', year: 'numeric' })}</strong>
      <button class="icon-btn" aria-label="Следующий месяц" onClick=${() => shift(1)}><${Icon} name="chevron-right" size=${15} /></button>
    </div>
    <div class="range-grid">
      ${['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'].map((d) => html`<span key=${d} class="range-wd">${d}</span>`)}
      ${days.map((d) => {
        const t = dayStart(d);
        const inRange = (fromT != null && t === fromT) || (untilT != null && t === untilT) || (fromT != null && untilT != null && t > fromT && t < untilT);
        return html`<button key=${t} class=${'range-day' + (d.getMonth() !== month.getMonth() ? ' outside' : '') + (t === dayStart(Date.now()) ? ' today' : '') + (inRange ? ' in' : '') + (t === fromT ? ' start' : '') + (t === (untilT ?? fromT) ? ' end' : '')}
          onClick=${() => pick(t)}>${d.getDate()}</button>`;
      })}
    </div>
    <div class="row range-picker-foot">
      <span class="muted small grow">${fromT != null ? `Созданы: с ${shortDate(from)}${untilT != null ? ` по ${shortDate(until)}` : ''}` : 'Выберите начало периода'}</span>
      ${fromT != null || untilT != null ? html`<button class="btn small" onClick=${() => setFilters({ from: '', until: '' })}>Сбросить</button>` : null}
    </div>
  </div>`;
}

/** Задача → страница: содержимое задачи становится страницей в этом пространстве, задача закрывается. */
export function convertTask(t, space) {
  const content = t.notes ? toJson(fromMarkdown(t.notes)) : '';
  const id = S.createPage(t.spaceId || space.id, t.projectId || null, t.title, content);
  S.deleteTask(t.id);
  open({ type: 'page', id });
  toast('Задача превращена в страницу');
}

/** Карточка задачи поверх другого раздела (например, «Планирования»). */
export const TaskDrawer = (props) => html`<${Drawer} ...${props} />`;

// MARK: - Вид «Список» в духе Jira: фильтры, компактные строки и двухколоночная карточка

const SORTS = { new: 'Сначала новые', old: 'Сначала старые', updated: 'Недавно изменённые', priority: 'По приоритету', due: 'По сроку', title: 'По названию' };
const PRIORITY_RANK = { high: 0, medium: 1, low: 2 };
const priorityKey = (t) => (PRIORITY[t.priority] ? t.priority : 'none');
/** Когда задачу меняли в последний раз: по истории событий, иначе — создание. */
export const updatedAt = (t) => Math.max(t.updated || 0, t.created || 0, ...(t.history || []).map((e) => e.at || 0));
const SORT_FNS = {
  new: (a, b) => (b.created || 0) - (a.created || 0),
  old: (a, b) => (a.created || 0) - (b.created || 0),
  updated: (a, b) => updatedAt(b) - updatedAt(a),
  priority: (a, b) => (PRIORITY_RANK[a.priority] ?? 3) - (PRIORITY_RANK[b.priority] ?? 3),
  due: byDue,
  title: (a, b) => String(a.title).localeCompare(String(b.title), 'ru'),
};
const PAGE_SIZE = 30;
const fullDate = (at) => (at ? new Date(at).toLocaleDateString('ru', { day: 'numeric', month: 'long', year: 'numeric' }) + 'г.' : '—');

/** Фильтры вида «Список», которых нет в других представлениях: тип, статус, приоритет, тег. */
const EMPTY_FILTERS = { from: '', until: '', assignee: null, types: [], statuses: [], priorities: [], tag: '', shown: [], extra: {} };

/** Кнопка фильтра: подпись и краткое значение выбора. */
const FilterBtn = ({ label, summary, active, onClick }) => html`
  <button class=${'if-btn' + (active ? ' on' : '')} aria-haspopup="true" onClick=${onClick}>
    <span>${label}</span>${summary ? html`<b>${summary}</b>` : null}<${Icon} name="chevron-down" size=${13} /></button>`;

/** Выбор нескольких значений флажками: изменения применяются сразу. */
function MultiPick({ options, selected, onChange }) {
  const [sel, setSel] = useState(selected);
  const set = (n) => { setSel(n); onChange(n); };
  return html`<div class="mp">
    ${options.map((o) => html`<label key=${o.id} class="mp-row">
      <input type="checkbox" checked=${sel.includes(o.id)} onChange=${() => set(sel.includes(o.id) ? sel.filter((x) => x !== o.id) : [...sel, o.id])} />
      ${o.icon || null}<span class="grow ellipsis">${o.label}</span><span class="mp-n">${o.count}</span>
    </label>`)}
    ${!options.length ? html`<p class="muted small" style="margin:8px">Нет значений</p>` : null}
    ${sel.length ? html`<button class="btn small mp-clear" onClick=${() => set([])}>Сбросить</button>` : null}
  </div>`;
}

// MARK: - «Больше»: любое поле задачи как отдельный фильтр

const hasVal = (v) => v != null && v !== '' && !(Array.isArray(v) && !v.length) && !(typeof v === 'object' && !Array.isArray(v) && !v.from && !v.until);
const inRange = (ms, r) => {
  if (!ms) return false;
  const f = r.from ? parseDay(r.from) : null, u = r.until ? parseDay(r.until) + DAY : null;
  return (f == null || ms >= f) && (u == null || ms < u);
};
const has = (s, q) => String(s ?? '').toLocaleLowerCase().includes(String(q).toLocaleLowerCase().trim());
const taskCreator = (t) => t.creator || (t.history || []).find((e) => e.type === 'created')?.by?.id || null;

/**
 * Поля, доступные в «Больше»: у каждого вид элемента (select — выпадающий список, text — поле ввода,
 * date — период, multi — несколько значений) и проверка задачи. legacy — значение хранится в прежних ключах фильтра.
 */
function moreFields(project, allTasks, members) {
  const people = [{ id: 'none', label: 'Не указан' }, ...members.map((m) => ({ id: m.id, label: m.name || m.email }))];
  const tags = [...new Set(allTasks.flatMap((t) => (t.tags || []).map((x) => x.replace(/^#/, ''))))].sort((a, b) => a.localeCompare(b, 'ru')).map((x) => ({ id: x, label: '#' + x }));
  const none = (list) => [{ id: 'none', label: 'Не указано' }, ...list];
  const pick = (get) => (t, v) => (v === 'none' ? !get(t) : get(t) === v);
  const list = [
    { id: 'priority', label: 'Приоритет', icon: 'flag', kind: 'multi', legacy: true,
      options: [...PRIORITY_ORDER, 'none'].map((p) => ({ id: p, label: p === 'none' ? 'Без приоритета' : PRIORITY[p].title, icon: p === 'none' ? null : html`<${PriorityIcon} p=${p} size=${13} />`, count: allTasks.filter((t) => priorityKey(t) === p).length })) },
    { id: 'creator', label: 'Автор', icon: 'user', kind: 'select', options: people, test: pick(taskCreator) },
    { id: 'tag', label: 'Тег', icon: 'tag', kind: 'select', options: tags, legacy: true },
    { id: 'created', label: 'Дата создания', icon: 'calendar', kind: 'date', legacy: true },
    { id: 'due', label: 'Срок выполнения', icon: 'calendar', kind: 'date', test: (t, v) => inRange(t.due, v) },
    { id: 'start', label: 'Дата начала', icon: 'calendar', kind: 'date', test: (t, v) => inRange(t.start, v) },
    { id: 'updated', label: 'Дата изменения', icon: 'history', kind: 'date', test: (t, v) => inRange(updatedAt(t), v) },
    { id: 'title', label: 'Название', icon: 'file-text', kind: 'text', test: (t, v) => has(t.title, v) },
    { id: 'notes', label: 'Описание', icon: 'file-text', kind: 'text', test: (t, v) => has(t.notes, v) },
    { id: 'parent', label: 'Родитель', icon: 'link', kind: 'text', test: (t, v) => { const p = S.db.tasks.find((x) => x.id === t.parentId); return !!p && has(`${S.taskKey(p) || ''} ${p.title}`, v); } },
    { id: 'done', label: 'Готовность', icon: 'check', kind: 'select', options: [{ id: 'open', label: 'Не завершены' }, { id: 'closed', label: 'Завершены' }], test: (t, v) => (v === 'closed' ? !!t.done : !t.done) },
    ...(project.versions?.length ? [{ id: 'version', label: 'Версия', icon: 'bookmark', kind: 'select', options: none(project.versions.map((x) => ({ id: x.id, label: x.name }))), test: pick((t) => t.versionId) }] : []),
    ...(project.categories?.length ? [{ id: 'category', label: 'Категория', icon: 'folder', kind: 'select', options: none(project.categories.map((x) => ({ id: x.id, label: x.name }))), test: pick((t) => t.categoryId) }] : []),
    ...(project.fields || []).map((f) => {
      const id = 'fields.' + f.id, val = (t) => (t.fields || {})[f.id];
      if (f.kind === 'date') return { id, label: f.name, icon: 'calendar', kind: 'date', test: (t, v) => inRange(Number(val(t)), v) };
      if (f.kind === 'user') return { id, label: f.name, icon: 'user', kind: 'select', options: people, test: pick(val) };
      if (f.kind === 'list' || f.kind === 'multi') return { id, label: f.name, icon: 'list-filter', kind: 'select', options: (f.options || []).map((o) => ({ id: o, label: o })), test: (t, v) => [].concat(val(t) ?? []).includes(v) };
      return { id, label: f.name, icon: 'file-text', kind: 'text', test: (t, v) => has(val(t), v) };
    }),
  ];
  return list;
}

/** Фильтр-поле перед «Больше»: выпадающий список, поле ввода, период или выбор нескольких значений — по типу данных. */
function FieldChip({ f, value, onChange, onRemove }) {
  const set = (patch) => onChange({ ...(typeof value === 'object' && !Array.isArray(value) && value ? value : {}), ...patch });
  const body = f.kind === 'select'
    ? html`<select class="if-input" value=${value ?? ''} aria-label=${f.label} onChange=${(e) => onChange(e.target.value)}>
        <option value="">Любое</option>${f.options.map((o) => html`<option key=${o.id} value=${o.id}>${o.label}</option>`)}</select>`
    : f.kind === 'text'
      ? html`<input class="if-input" value=${value ?? ''} placeholder="Содержит…" aria-label=${f.label} onInput=${(e) => onChange(e.target.value)} />`
      : f.kind === 'date'
        ? html`<input type="date" class="if-input" value=${value?.from || ''} aria-label=${f.label + ': с'} onChange=${(e) => set({ from: e.target.value })} /><span class="muted">–</span>
          <input type="date" class="if-input" value=${value?.until || ''} aria-label=${f.label + ': по'} onChange=${(e) => set({ until: e.target.value })} />`
        : html`<button class="if-input as-btn" aria-haspopup="true" onClick=${(e) => popover(e.currentTarget, () => html`<${MultiPick} selected=${value || []} onChange=${onChange} options=${f.options} />`, { width: 250 })}>
            ${(value || []).length ? (value || []).map((id) => f.options.find((o) => o.id === id)?.label).filter(Boolean).join(', ') : 'Выбрать'}</button>`;
  return html`<div class=${'if-field' + (hasVal(value) ? ' on' : '')} role="group" aria-label=${f.label}>
    <span class="if-field-l">${f.label}</span>${body}
    <button class="if-x" title="Убрать фильтр" aria-label=${'Убрать фильтр «' + f.label + '»'} onClick=${onRemove}><${Icon} name="x" size=${12} /></button></div>`;
}

/** Строка списка: тип и ключ, название, приоритет; справа — прогресс подзадач или исполнитель. */
function IssueRow({ t, members, selected, onOpen }) {
  const p = S.folder(t.projectId);
  const pri = PRIORITY[t.priority];
  const due = dueInfo(t);
  const subs = t.subtasks || [];
  const subsDone = subs.filter((x) => x.done).length;
  const assignee = t.assignee ? members.find((m) => m.id === t.assignee) : null;
  const status = W.statusMeta(statusOf(t), p);
  const ring = 2 * Math.PI * 12;
  return html`<button class=${'issue-row' + (selected ? ' selected' : '') + (W.isOpen(t) ? '' : ' is-done')} aria-current=${selected ? 'true' : undefined} onClick=${onOpen}
      title=${t.notes ? t.title + '\n\n' + t.notes.slice(0, 300) : t.title}>
    <span class="ir-main">
      <span class="ir-key"><${W.TypeBadge} t=${t} size=${14} />${S.taskKey(t) ? html`<span>${S.taskKey(t)}</span>` : null}</span>
      <span class="ir-title">${t.title}</span>
      ${subs.length ? html`<span class=${'ir-ring' + (subsDone === subs.length ? ' full' : '')} title=${`Подзадачи: ${subsDone} из ${subs.length}`}>
        <svg viewBox="0 0 32 32" width="30" height="30" aria-hidden="true"><circle cx="16" cy="16" r="12" fill="none" stroke="var(--line)" stroke-width="3.5" />
          <circle cx="16" cy="16" r="12" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round" stroke-dasharray=${ring} stroke-dashoffset=${ring * (1 - subsDone / subs.length)} transform="rotate(-90 16 16)" /></svg>
      </span>` : assignee ? html`<${MemberAvatar} user=${assignee} size=${26} />` : null}
    </span>
    <span class="ir-sub">
      ${pri ? html`<span class="ir-pri"><${PriorityIcon} p=${t.priority} size=${14} />${pri.title}</span>` : null}
      <span class="ir-st"><span class="board-dot" style=${{ background: status.color }}></span>${W.statusTitle(statusOf(t), W.typeOf(t), p)}</span>
      ${t.due ? html`<span class=${'ir-due' + (due.overdue ? ' overdue' : '')} style=${{ color: due.color }}><${Icon} name="calendar" size=${11} />${due.label}</span>` : null}
      ${subs.length && assignee ? html`<${MemberAvatar} user=${assignee} size=${18} />` : null}
    </span>
  </button>`;
}

/** Путь таскфлоу задачи: от начального этапа по основным переходам; у собственных путей — и остальные этапы. */
function flowPath(t) {
  const p = S.folder(t.projectId), type = W.typeOf(t), w = W.workflowOf(type, p), cur = statusOf(t);
  const path = [];
  let s = w.initial;
  while (s && !path.includes(s)) {
    path.push(s);
    const next = w.transitions[s] || [];
    s = (next.find((x) => x.primary) || next[0])?.to;
  }
  if (w.custom) for (const x of w.statuses) if (!path.includes(x)) path.push(x);
  if (!path.includes(cur)) path.push(cur);
  return path;
}

/**
 * Кто работал на каждом этапе, восстановленный по истории: исполнители, которые числились на этапе;
 * если исполнителя не было — тот, кто перевёл задачу дальше. Возвращает { people: Map(этап → [{id, name}]), left: Set этапов, что покинуты }.
 */
function stageWork(t, members) {
  const events = [...(t.history || [])].sort((a, b) => (a.at || 0) - (b.at || 0));
  const workers = new Map(), movers = new Map(), left = new Set();
  const add = (s, id) => { if (s && id) { if (!workers.has(s)) workers.set(s, new Set()); workers.get(s).add(id); } };
  let cur = events.find((e) => e.type === 'status')?.from || statusOf(t), who = null;
  for (const e of events) {
    if (e.type === 'assignee') { add(cur, who); who = e.to || null; add(cur, who); }
    else if (e.type === 'status') { add(cur, who); left.add(e.from); if (e.by) movers.set(e.from, e.by); cur = e.to; }
  }
  add(cur, t.assignee);
  const person = (id) => members.find((m) => m.id === id);
  const people = new Map();
  for (const [s, ids] of workers) people.set(s, [...ids].map(person).filter(Boolean));
  for (const [s, by] of movers) if (!people.get(s)?.length) people.set(s, [person(by.id) || by]);
  return { people, left };
}

/** Таскфлоу: этапы по порядку, текущий выделен; под пройденным этапом — галочка и те, кто на нём работал. Доступные переходы нажимаются. */
function TaskFlow({ t, readOnly, members }) {
  const p = S.folder(t.projectId), type = W.typeOf(t), cur = statusOf(t);
  const path = flowPath(t), at = path.indexOf(cur);
  const { people, left } = stageWork(t, members);
  const finished = ['done', 'closed'].includes(W.statusMeta(cur, p).cat);
  return html`<div class="issue-flow" role="list" aria-label="Таскфлоу">
    <span class="fl-node" aria-hidden="true"></span>
    ${path.map((s, i) => {
      const color = W.statusColor(s, p), can = !readOnly && s !== cur && W.canMove(t, s);
      const why = can ? W.moveBlock(t, s) : '';
      const passed = i < at || left.has(s) && s !== cur || (s === cur && finished);
      const who = passed ? people.get(s) || [] : [];
      return html`<span key=${'a' + s} class="fl-arrow" aria-hidden="true"></span>
        <div key=${s} class="fl-col" role="listitem">
          <button class=${'fl-stage' + (i === at ? ' now' : i < at ? ' past' : '')} style=${{ '--tc': color }} disabled=${!can || !!why}
            title=${i === at ? 'Текущий этап' : can ? (why || 'Перевести на этот этап') : 'Переход недоступен'} aria-current=${i === at ? 'step' : undefined}
            onClick=${() => W.moveTask(t, s)}>${W.statusTitle(s, type, p)}</button>
          ${passed ? html`<span class="fl-done" title="Этап пройден"><span class="fl-check"><${Icon} name="check" size=${11} /></span>
            ${who.length ? html`<span class="fl-people">${who.slice(0, 3).map((u) => html`<${MemberAvatar} key=${u.id || u.name} user=${u} size=${20} />`)}${who.length > 3 ? html`<span class="fl-more" title=${who.slice(3).map((u) => u.name || u.email).join(', ')}>+${who.length - 3}</span>` : null}</span>` : null}
          </span>` : null}
        </div>`;
    })}
    <span class="fl-arrow" aria-hidden="true"></span><span class="fl-node" aria-hidden="true"></span>
  </div>`;
}

/** Сворачиваемый раздел карточки. */
function Fold({ title, children }) {
  const [open, setOpen] = useState(true);
  return html`<section class="is-fold">
    <button class="is-fold-h" aria-expanded=${open} onClick=${() => setOpen(!open)}><${Icon} name=${open ? 'chevron-down' : 'chevron-right'} size=${13} />${title}</button>
    ${open ? html`<div class="is-fold-b">${children}</div>` : null}
  </section>`;
}

/** Карточка задачи в списке: шапка с действиями, детали и описание слева, сотрудники и даты справа. */
function IssueDetail({ t, space, readOnly, onConvert, onOpen, onDeleted }) {
  const db = S.useData();
  const members = db.members[space.id] || [];
  const project = S.folder(t.projectId);
  const [editing, setEditing] = useState(false);
  const [tab, setTab] = useState('comments');
  const [movedId, setMovedId] = useState(null); // после выбора этапа кнопка «Сделать» показывает его название
  const patch = (x) => S.updateTask(t.id, x);
  const ro = readOnly || !editing;
  const pri = PRIORITY[t.priority];
  const due = dueInfo(t);
  const assignee = t.assignee ? members.find((m) => m.id === t.assignee) : null;
  const creatorId = t.creator || (t.history || []).find((e) => e.type === 'created')?.by?.id || null;
  const creator = creatorId ? members.find((m) => m.id === creatorId) : null;
  const type = W.typeMeta(W.typeOf(t), project);
  const counts = { comments: (t.comments || []).length, history: (t.history || []).length, subs: (t.subtasks || []).length,
    links: (t.relations || []).length + W.incoming(t).length + S.db.tasks.filter((x) => x.parentId === t.id).length, docs: (t.pageLinks || []).length };
  const transitions = W.transitionsOf(t);
  const person = (u, empty) => html`<span class="tp-who"><${MemberAvatar} user=${u} size=${22} /><span class="ellipsis">${u ? (u.name || u.email) : empty}</span></span>`;
  const comment = () => {
    setTab('comments');
    setTimeout(() => { const el = document.querySelector('.issue-detail .tp-composer input'); el?.scrollIntoView({ block: 'center', behavior: 'smooth' }); el?.focus(); }, 30);
  };

  return html`<div class="issue-detail" role="region" aria-label="Детали задачи">
    <header class="is-head">
      <span class="is-logo" title=${project?.name || 'Без проекта'}><${ProjectTile} p=${project || { id: '', name: '?' }} size=${64} /></span>
      <div class="is-heading">
        ${ro
          ? html`<h2 class="is-title">${t.title}</h2>`
          : html`<${TaskTitleInput} class="drawer-title is-title-input" defaultValue=${t.title} aria-label="Название задачи"
              onKeyDown=${(e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); e.target.blur(); } }}
              onBlur=${(e) => { const v = e.target.value.trim(); if (v && v !== t.title) patch({ title: v }); else e.target.value = t.title; fitTitle(e.target); }} />`}
        <span class="is-proj ellipsis">${project?.name || 'Без проекта'}</span>
        ${S.taskKey(t) ? html`<button class="is-key as-btn" title="Скопировать ключ" onClick=${() => navigator.clipboard.writeText(S.taskKey(t)).then(() => toast(`Ключ ${S.taskKey(t)} скопирован — вставьте его на страницу`))}>${S.taskKey(t)}</button>` : null}
      </div>
    </header>

    <div class="is-actions">
      ${readOnly ? html`<${StatusBadge} t=${t} /><span class="muted small">Только чтение</span>` : html`
        <button class=${'btn' + (editing ? ' primary' : '')} onClick=${() => setEditing(!editing)}><${Icon} name=${editing ? 'check' : 'pencil'} size=${14} /> ${editing ? 'Готово' : 'Редактировать'}</button>
        <button class="btn" onClick=${comment}>Добавить комментарий</button>
        <button class=${'btn' + (movedId === t.id ? ' task-status-btn' : '')} style=${movedId === t.id ? { '--tc': W.statusColor(statusOf(t), project) } : null} disabled=${!transitions.length}
          title=${transitions.length ? 'Перевести задачу на другой этап' : 'Из этого этапа переходов нет'} aria-haspopup="menu"
          onClick=${(e) => statusMenu(e.currentTarget, t, () => setMovedId(t.id))}>
          ${movedId === t.id ? html`<span class="board-dot" style=${{ background: W.statusColor(statusOf(t), project) }}></span>${W.statusTitle(statusOf(t), W.typeOf(t), project)}` : 'Сделать'} <${Icon} name="chevron-down" size=${13} /></button>
        <button class="btn icon-only" title="Ещё" aria-label="Ещё" aria-haspopup="menu" onClick=${(e) => menu(e.currentTarget, [
          { label: 'Превратить в страницу', icon: 'file-plus', action: () => onConvert(t) },
          { label: 'Удалить задачу', icon: 'trash-2', danger: true, action: async () => {
            if (await confirmBox('Удалить задачу?', `«${t.title}» переместится в корзину проекта на 30 дней — её можно будет вернуть.`)) { S.deleteTask(t.id); onDeleted?.(); }
          } },
        ], { align: 'end', width: 220 })}><${Icon} name="ellipsis" size=${16} /></button>`}
    </div>

    <div class="is-grid">
      <div class="is-main">
        <${Fold} title="Детали задачи">
          <div class="tp-props is-props">
            <${W.WorkProps} t=${t} space=${space} project=${project} readOnly=${ro} patch=${patch} afterType=${html`
              <${Prop} icon="flag" label="Приоритет">
                ${ro ? (pri ? html`<span class="ir-pri"><${PriorityIcon} p=${t.priority} size=${14} />${pri.title}</span>` : html`<span class="faint">Не задан</span>`)
                  : html`<${PropBtn} onClick=${(e) => pickPriority(e.currentTarget, t.priority, (x) => patch({ priority: x }))}>
                      ${pri ? html`<span class="ir-pri"><${PriorityIcon} p=${t.priority} size=${14} />${pri.title}</span>` : html`<span class="faint">Не задан</span>`}</${PropBtn}>`}
              <//>
              <${Prop} icon="tag" label="Теги">
                ${ro && !(t.tags || []).length ? html`<span class="faint">Нет</span>` : html`<${TagsEditor} t=${t} patch=${patch} readOnly=${ro} />`}
              <//>
              <${Prop} icon="circle-dot" label="Этап"><${StatusBadge} t=${t} /><//>`} />
          </div>
        <//>

        <section class="is-block">
          <div class="is-block-h"><h3 class="is-h">Описание</h3>${ro ? null : html`<${TemplateButton} t=${t} patch=${patch} />`}</div>
          ${ro
            ? html`<div class=${'is-desc' + (t.notes ? '' : ' empty')}>${t.notes || 'Описание не заполнено'}</div>`
            : html`<textarea key=${t.notes || ''} class="textarea drawer-notes is-desc-edit" placeholder="Добавьте описание задачи…" defaultValue=${t.notes || ''}
                onBlur=${(e) => { const v = e.target.value.trim(); if (v !== (t.notes || '')) patch({ notes: v }); }}></textarea>`}
        </section>

        <${TaskAttachments} t=${t} readOnly=${ro} />

        <section class="is-block">
          <h3 class="is-h">Таскфлоу</h3>
          <${TaskFlow} t=${t} readOnly=${readOnly} members=${members} />
        </section>

        <div class="tp-tabs is-tabs" role="tablist" aria-label="Разделы задачи">
          ${[['comments', 'Комментарии', 'message-square'], ['history', 'История', 'history'], ['subs', 'Подзадачи', 'list-checks'], ['links', 'Связи', 'link'], ['docs', 'Документация', 'book-open']].map(([id, title, icon]) => html`
            <button key=${id} role="tab" aria-selected=${tab === id} class=${'tp-tab' + (tab === id ? ' on' : '')} onClick=${() => setTab(id)}>
              <${Icon} name=${icon} size=${14} /> ${title}${counts[id] ? html`<span class="cnt">${counts[id]}</span>` : null}</button>`)}
        </div>
        ${tab === 'comments' ? html`<div role="tabpanel"><${TaskComments} t=${t} members=${members} readOnly=${readOnly} /></div>` : null}
        ${tab === 'history' ? html`<div role="tabpanel"><${TaskHistory} t=${t} members=${members} space=${space} /></div>` : null}
        ${tab === 'subs' ? html`<${SubtasksPanel} t=${t} readOnly=${ro} patch=${patch} />` : null}
        ${tab === 'links' ? html`<div role="tabpanel"><${W.RelationsPanel} t=${t} readOnly=${ro} patch=${patch} onOpen=${onOpen} /></div>` : null}
        ${tab === 'docs' ? html`<${W.DocsPanel} t=${t} readOnly=${ro} patch=${patch} onOpenPage=${(p) => open({ type: 'page', id: p.id })} />` : null}
      </div>

      <aside class="is-side">
        <${Fold} title="Сотрудники">
          <div class="tp-props is-props">
            <${Prop} icon="user" label="Исполнитель по этапу">
              ${readOnly ? person(assignee, 'Не назначен')
                : html`<${PropBtn} onClick=${(e) => pickAssignee(e.currentTarget, space, t.assignee, (id) => patch({ assignee: id }), t)}>${person(assignee, 'Не назначен')}</${PropBtn}>`}
            <//>
            ${W.stageRoles(t).length ? html`<${Prop} icon="users" label="Роли этапа"><${StageRoles} t=${t} readOnly=${readOnly} /><//>` : null}
            <${Prop} icon="user" label="Автор">${person(creator, 'Неизвестен')}<//>
          </div>
        <//>
        <${Fold} title="Даты">
          <div class="tp-props is-props">
            <${Prop} icon="calendar" label="Создано"><span>${fullDate(t.created)}</span><//>
            <${Prop} icon="calendar" label="Обновлено"><span>${fullDate(updatedAt(t))}</span><//>
            <${Prop} icon="calendar" label="Срок">
              ${readOnly ? (t.due ? html`<span style=${{ color: due.color }}>${due.label}</span>` : html`<span class="faint">Не установлен</span>`)
                : html`<${PropBtn} onClick=${(e) => pickDue(e.currentTarget, t, patch)}>${t.due ? html`<span style=${{ color: due.color }}>${due.overdue ? 'Просрочено · ' : ''}${due.label}</span>` : html`<span class="faint">Не установлен</span>`}</${PropBtn}>`}
            <//>
          </div>
        <//>
      </aside>
    </div>
  </div>`;
}

function Board({ space, project }) {
  const db = S.useData();
  const [openId, setOpenId] = useState(() => { const id = pendingOpen; pendingOpen = null; return id; });
  useEffect(() => {
    const take = () => { if (pendingOpen) { setOpenId(pendingOpen); pendingOpen = null; } };
    addEventListener('saturn:open-task', take);
    return () => removeEventListener('saturn:open-task', take);
  }, []);
  const [query, setQuery] = useTaskQuery();
  const [view, setViewState] = useState(() => { try { return (localStorage.getItem('saturn.tasks.view') || 'standard').replace('gantt', 'standard'); } catch { return 'standard'; } });
  const setView = (v) => { setViewState(v); try { localStorage.setItem('saturn.tasks.view', v); } catch {} };
  const [filters, setFilters] = useTaskFilters();
  const { from, until, assignee } = filters;
  const [sort, setSort] = useState('new');
  const oldest = sort === 'old';
  const [page, setPage] = useState(1);
  const [draft, setDraft] = useState(query);
  const [refreshing, setRefreshing] = useState(false);
  const [unfolded, setUnfolded] = useState(() => new Set());
  const [overCol, setOverCol] = useState(null);
  const [quick, setQuick] = useState(null); // колонка быстрого добавления через «+»
  const [quickTitle, setQuickTitle] = useState('');
  const entered = useRef(new Map());

  // Карточка «свежая», пока не прошло 700 мс с первого появления: одноразовая анимация входа.
  const isFresh = (key) => {
    const now = Date.now();
    if (!entered.current.has(key)) entered.current.set(key, now);
    return now - entered.current.get(key) < 700;
  };

  const filter = project.id;
  const readOnly = space.shared && space.projectPermissions?.[filter] === 'read';
  const allTasks = db.tasks.filter((t) => t.spaceId === space.id && t.projectId === filter);
  const mineOnly = !!activeRoute().mine;
  const meId = S.me()?.id;
  const members = db.members[space.id] || [];
  const fields = moreFields(project, allTasks, members);
  const tasks = allTasks.filter(t => matchesTask(t, query) && (!mineOnly || t.assignee === meId)
    && (assignee === null || (assignee === 'none' ? !t.assignee : assignee === 'roles' ? W.forMyRoles(t) : t.assignee === assignee))
    && (!from || t.created >= new Date(from + 'T00:00:00').getTime())
    && (!until || t.created < new Date(new Date(until + 'T00:00:00').setDate(new Date(until + 'T00:00:00').getDate() + 1)).getTime())
    && (view !== 'standard' || ((!filters.types.length || filters.types.includes(W.typeOf(t))) && (!filters.statuses.length || filters.statuses.includes(statusOf(t)))
      && (!filters.priorities.length || filters.priorities.includes(priorityKey(t))) && (!filters.tag || (t.tags || []).some((x) => x.replace(/^#/, '') === filters.tag))
      && fields.every((f) => f.legacy || !hasVal(filters.extra[f.id]) || f.test(t, filters.extra[f.id])))))
    .sort((a, b) => SORT_FNS[sort](a, b) || (b.created || 0) - (a.created || 0) || a.id.localeCompare(b.id));
  const myCount = tasks.filter((t) => !t.done && t.assignee === meId).length;
  const assigneeWho = assignee && assignee !== 'none' ? members.find((m) => m.id === assignee) : null;
  const myRoles = W.myRoles(project);
  const roleQueue = myRoles.length ? allTasks.filter(W.forMyRoles).length : 0;
  const assigneeLabel = assignee === 'none' ? 'Без исполнителя' : assignee === 'roles' ? 'Моя роль' : assigneeWho ? (assigneeWho.name || assigneeWho.email) : '';
  const dateLabel = from && until ? `${shortDate(from)} – ${shortDate(until)}` : from ? `от ${shortDate(from)}` : until ? `до ${shortDate(until)}` : '';
  const pickAssigneeFilter = (anchor) => menu(anchor, [
    { label: 'Все исполнители', icon: 'users', action: () => setFilters({ assignee: null }) },
    '-',
    { label: 'Без исполнителя', icon: 'user', action: () => setFilters({ assignee: 'none' }) },
    ...(myRoles.length ? [{ label: `Ждут мою роль (${myRoles.map((r) => r.name).join(', ')})${roleQueue ? ' · ' + roleQueue : ''}`, icon: 'users', action: () => setFilters({ assignee: 'roles' }) }] : []),
    ...(members.length ? ['-'] : []),
    ...members.map((m) => ({ label: m.name || m.email, icon: html`<${MemberAvatar} user=${m} size=${18} />`, action: () => setFilters({ assignee: m.id }) })),
  ]);

  /** Задача → страница: содержимое задачи становится страницей в этом пространстве, задача закрывается. */
  const convert = (t) => { setOpenId(null); convertTask(t, space); };

  const colTasks = (c) => tasks.filter((t) => inCol(c, t)).sort(byDue);
  const dropProps = (c) => ({
    onDragOver: (e) => { if (e.dataTransfer.types.includes('text/saturn-task')) { e.preventDefault(); setOverCol(c.id); } },
    onDragLeave: () => setOverCol((x) => (x === c.id ? null : x)),
    onDrop: (e) => {
      const id = e.dataTransfer.getData('text/saturn-task');
      setOverCol(null);
      const t = tasks.find((x) => x.id === id);
      if (readOnly || !t || inCol(c, t)) return;
      const p = S.folder(t.projectId);
      const to = W.transitionsOf(t).find((x) => colOf(x.to, p) === c.id)?.to;
      if (to) W.moveTask(t, to);
      else toast(W.categoryOf(t) === 'queue' ? 'Сначала возьмите задачу в работу' : `Из статуса «${W.statusTitle(statusOf(t), W.typeOf(t), p)}» сюда перенести нельзя`);
    },
  });

  const startQuick = (c) => { setQuick(c.id); setQuickTitle(''); };
  const submitQuick = () => {
    const v = quickTitle.trim();
    if (!v) { setQuick(null); return; }
    const type = W.enabledTypes(project).includes('task') ? 'task' : W.enabledTypes(project)[0];
    const t = S.createTask({ title: v, type, status: W.initialOf(type, project), spaceId: space.id, projectId: filter });
    setQuick(null); setOpenId(t.id);
  };

  const empty = !tasks.length;
  /** Переход к связанному элементу: в этом проекте — открыть рядом, в другом — доска того проекта. */
  const goTo = (x) => (x.projectId === filter ? setOpenId(x.id) : openTaskAnywhere(x));
  const openTask = allTasks.find(t => t.id === openId) || (view === 'standard' && openId !== false ? tasks[0] : null);

  const addTask = () => createTaskDialog(space.id, filter, (data) => {
    const t = S.createTask(data);
    if (view === 'standard') setOpenId(t.id);
    toast('Задача создана');
  });

  const openNow = allTasks.filter((t) => !t.done && !['failed', 'rejected'].includes(t.status)).length;
  const doneCount = allTasks.filter((t) => t.done).length;
  const [coverFile, pickCover, coverItems] = useCoverMenu(project);
  const shareMenu = (e) => menu(e.currentTarget, [
    canInvite(space) ? { label: 'Пригласить по ссылке', icon: 'user-plus', action: () => openInviteDialog({ spaceId: space.id, projectId: project.id }) } : null,
    readOnly ? null : { label: 'Участники пространства', icon: 'users', action: () => spaceSettings(space.id, 'members') },
    { label: 'Скопировать ссылку', icon: 'link', action: async () => { await navigator.clipboard.writeText(location.href); toast('Ссылка скопирована'); } },
  ].filter(Boolean), { align: 'end', width: 220 });
  const moreMenu = (e) => menu(e.currentTarget, [
    { label: 'Обзор проекта', icon: 'layout-grid', action: () => open({ type: 'folder', id: project.id }) },
    mineOnly
      ? { label: 'Показать все задачи', icon: 'users', action: () => open({ type: 'tasks', id: project.id }) }
      : { label: myCount ? `Только мои задачи · ${myCount}` : 'Только мои задачи', icon: 'user', action: () => open({ type: 'tasks', id: project.id, mine: true }) },
    readOnly ? null : { label: 'Обложка', icon: 'image', items: coverItems },
    '-',
    { label: 'Корзина', icon: 'trash-2', action: () => openTrash(project) },
    { label: 'Настройки проекта', icon: 'settings', action: () => projectSettings(project.id) },
  ].filter(Boolean), { align: 'end', width: 230 });

  // Вид «Список»: фильтры по типу, статусу и исполнителю, «Больше», сохранённые фильтры и страницы.
  const listViews = project.listViews || [];
  const typeIds = [...new Set([...W.enabledTypes(project), ...allTasks.map(W.typeOf)])];
  const statusIds = [...new Set([...allTasks.map(statusOf), ...filters.statuses])]; // только статусы, которые есть у задач проекта
  const countBy = (fn) => (id) => allTasks.filter((t) => fn(t) === id).length;
  const summary = (ids, label) => (ids.length ? label(ids[0]) + (ids.length > 1 ? ` +${ids.length - 1}` : '') : '');
  const getVal = (f) => (f.id === 'priority' ? filters.priorities : f.id === 'tag' ? filters.tag : f.id === 'created' ? { from, until } : filters.extra[f.id]);
  const emptyVal = (f) => (f.id === 'priority' ? { priorities: [] } : f.id === 'tag' ? { tag: '' } : f.id === 'created' ? { from: '', until: '' } : null);
  const setVal = (f, v) => {
    if (f.id === 'priority') setFilters({ priorities: v });
    else if (f.id === 'tag') setFilters({ tag: v });
    else if (f.id === 'created') setFilters({ from: v.from || '', until: v.until || '' });
    else setFilters({ extra: { ...filters.extra, [f.id]: v } });
  };
  const visibleFields = fields.filter((f) => filters.shown.includes(f.id) || hasVal(getVal(f)));
  const removeField = (f) => {
    const patch = emptyVal(f) || { extra: Object.fromEntries(Object.entries(filters.extra).filter(([k]) => k !== f.id)) };
    setFilters({ ...patch, shown: filters.shown.filter((x) => x !== f.id) });
  };
  const moreCount = fields.filter((f) => hasVal(getVal(f))).length;
  const anyFilter = !!(filters.types.length || filters.statuses.length || assignee !== null || moreCount || query.trim());
  const commitSearch = () => setQuery(draft.trim());
  const resetFilters = () => { setFilters({ ...EMPTY_FILTERS }); setQuery(''); setDraft(''); };
  const pickTypes = (e) => popover(e.currentTarget, () => html`<${MultiPick} selected=${filters.types} onChange=${(types) => setFilters({ types })}
    options=${typeIds.map((id) => ({ id, label: W.typeMeta(id, project).title, icon: html`<${W.TypeBadge} type=${id} p=${project} />`, count: allTasks.filter((t) => W.typeOf(t) === id).length }))} />`, { width: 250 });
  const pickStatuses = (e) => popover(e.currentTarget, () => html`<${MultiPick} selected=${filters.statuses} onChange=${(statuses) => setFilters({ statuses })}
    options=${statusIds.map((id) => ({ id, label: W.statusMeta(id, project).title, icon: html`<span class="board-dot" style=${{ background: W.statusColor(id, project) }}></span>`, count: allTasks.filter((t) => statusOf(t) === id).length }))} />`, { width: 250 });
  const pickMore = (e) => menu(e.currentTarget, fields.map((f) => {
    const on = visibleFields.includes(f);
    return { label: (on ? '✓ ' : '') + f.label, icon: f.icon, action: () => (on ? removeField(f) : setFilters({ shown: [...filters.shown, f.id] })) };
  }), { width: 260 });
  const currentCond = () => ({ sort, query: query.trim(),
    filters: { types: filters.types, statuses: filters.statuses, priorities: filters.priorities, tag: filters.tag, assignee, from, until, extra: filters.extra, shown: visibleFields.map((f) => f.id) } });
  const writeViews = (next) => S.updateFolder(project.id, { listViews: next });
  // Фильтр по умолчанию у проекта один: назначение нового снимает флаг с остальных.
  const withDefault = (list, id) => list.map((x) => ({ ...x, isDefault: !!id && x.id === id }));
  const saveFilter = async () => {
    const r = await saveFilterDialog();
    if (!r) return;
    const v = { id: Math.random().toString(36).slice(2, 10), name: r.name, description: r.description, isDefault: false, ...currentCond() };
    writeViews(r.isDefault ? withDefault([...listViews, v], v.id) : [...listViews, v]);
    toast('Фильтр сохранён — он виден всем участникам проекта');
  };
  const applyView = (v) => { setFilters({ ...EMPTY_FILTERS, ...v.filters }); setSort(v.sort || 'new'); setQuery(v.query || ''); setDraft(v.query || ''); };
  const editView = async (v) => {
    const r = await saveFilterDialog({ view: v, title: 'Настройки фильтра' });
    if (!r) return;
    const next = listViews.map((x) => (x.id === v.id ? { ...x, name: r.name, description: r.description } : x));
    writeViews(r.isDefault ? withDefault(next, v.id) : next.map((x) => (x.id === v.id ? { ...x, isDefault: false } : x)));
  };
  const manageView = (anchor, v) => menu(anchor, [
    { label: 'Применить', icon: 'bookmark', action: () => applyView(v) },
    { label: 'Изменить название и описание…', icon: 'pencil', action: () => editView(v) },
    { label: 'Обновить текущими условиями', icon: 'refresh-cw', action: () => { writeViews(listViews.map((x) => (x.id === v.id ? { ...x, ...currentCond() } : x))); toast('Условия фильтра обновлены'); } },
    { label: v.isDefault ? 'Не применять при открытии' : 'Применять при открытии', icon: 'check', action: () => writeViews(withDefault(listViews, v.isDefault ? null : v.id)) },
    '-',
    { label: 'Удалить', icon: 'trash-2', action: async () => {
      if (await confirmBox('Удалить фильтр?', `«${v.name}» исчезнет у всех участников проекта, а виджеты с ним перестанут его учитывать.`)) writeViews(listViews.filter((x) => x.id !== v.id));
    } },
  ], { align: 'end', width: 280 });
  const savedMenu = (e) => {
    const anchor = e.currentTarget;
    menu(anchor, [
      ...listViews.map((v) => ({ label: (v.isDefault ? '★ ' : '') + v.name + (v.description ? ' — ' + v.description : ''), icon: 'bookmark', action: () => applyView(v) })),
      ...(readOnly ? [] : ['-', ...listViews.map((v) => ({ label: 'Настроить «' + v.name + '»…', icon: 'ellipsis-vertical', action: () => setTimeout(() => manageView(anchor, v), 0) }))]),
    ], { align: 'end', width: 320 });
  };
  // При открытии блока задач применяется фильтр по умолчанию — один раз на проект и только если пользователь ещё ничего не выставлял.
  const autoApplied = useRef(null);
  useEffect(() => {
    if (autoApplied.current === project.id) return;
    autoApplied.current = project.id;
    const d = (project.listViews || []).find((x) => x.isDefault);
    if (d && JSON.stringify(taskFilters) === JSON.stringify(EMPTY_FILTERS) && !query.trim()) applyView(d);
  }, [project.id]);
  const pages = Math.max(1, Math.ceil(tasks.length / PAGE_SIZE));
  const pageNo = Math.min(page, pages);
  const shown = tasks.slice((pageNo - 1) * PAGE_SIZE, pageNo * PAGE_SIZE);
  const pageNums = pages <= 7 ? Array.from({ length: pages }, (_, i) => i + 1) : [...new Set([1, pages, ...[-2, -1, 0, 1, 2].map((d) => pageNo + d)])].filter((n) => n >= 1 && n <= pages).sort((a, b) => a - b);
  const refresh = async () => { setRefreshing(true); try { await S.pullChanges(); } catch {} setRefreshing(false); };
  // Любое изменение условий возвращает на первую страницу.
  const condKey = JSON.stringify([filters, sort, query]);
  useEffect(() => setPage(1), [condKey]);

  return html`<div class="scroll"><div class="tasks-view board-view">
    <div class="tasks-head">
      <button class="icon-btn tasks-back" title="К обзору проекта" aria-label="К обзору проекта" onClick=${() => open({ type: 'folder', id: project.id })}><${Icon} name="arrow-left" size=${18} /></button>
      <h1 class="tasks-title ellipsis" title=${project.name}>${project.name}</h1>
      ${mineOnly ? html`<button class="task-chip as-btn" title="Показать все задачи проекта" onClick=${() => open({ type: 'tasks', id: project.id })}><${Icon} name="user" size=${12} /> Только мои <${Icon} name="x" size=${11} /></button>` : null}
      <span class="grow"></span>
      <${ProgressRing} done=${doneCount} total=${allTasks.length} open=${openNow} />
      <div class="tasks-people">
        ${members.length ? html`<button class="tasks-members" title="Участники пространства" onClick=${() => spaceSettings(space.id, 'members')}>
          ${members.slice(0, 3).map((m) => html`<${MemberAvatar} key=${m.id} user=${m} size=${32} />`)}
          ${members.length > 3 ? html`<span class="avatar more">+${members.length - 3}</span>` : null}
        </button>` : null}
        ${readOnly ? null : html`<button class="tasks-invite" title="Пригласить участников" aria-label="Пригласить участников" onClick=${() => (canInvite(space) ? openInviteDialog({ spaceId: space.id, projectId: project.id }) : spaceSettings(space.id, 'members'))}><${Icon} name="plus" size=${16} /></button>`}
      </div>
      <button class="btn" onClick=${shareMenu}><${Icon} name="forward" size=${16} /> Поделиться</button>
      <button class="btn tasks-more" title="Ещё" aria-label="Ещё" onClick=${moreMenu}><${Icon} name="ellipsis-vertical" size=${16} /></button>
      ${readOnly ? null : html`<button class="btn primary task-create-button" onClick=${addTask}><${Icon} name="plus" size=${15} /> Новая задача</button>`}
      <input type="file" hidden accept="image/*" ref=${coverFile} aria-label="Изображение обложки" onChange=${(e) => { pickCover(e.target.files[0]); e.target.value = ''; }} />
    </div>
    <${ProjectCover} project=${project} readOnly=${readOnly} />
    <div class="task-toolbar-wrap"><div class="task-toolbar">
      <div class="seg" aria-label="Вид задач">${[['standard', 'Список', 'list-checks'], ['table', 'Таблица', 'table'], ['board', 'Доска', 'kanban'], ['calendar', 'Календарь', 'calendar']].map(([id, title, icon]) => html`<button class=${'seg-btn' + (view === id ? ' on' : '')} aria-pressed=${view === id} onClick=${() => { setView(id); setOpenId(null); }}><${Icon} name=${icon} size=${15} /> ${title}</button>`)}</div>
      <button class="btn" title="Диаграмма Ганта и прогноз закрытия задач" onClick=${() => open({ type: 'planning', id: project.id })}><${Icon} name="chart-gantt" size=${15} /> Планирование</button>
      <span class="grow"></span>
      ${view === 'standard' ? html`
        ${listViews.length ? html`<button class="btn" aria-haspopup="menu" onClick=${savedMenu}><${Icon} name="bookmark" size=${14} /> Фильтры · ${listViews.length}<${Icon} name="chevron-down" size=${13} /></button>` : null}
        ${readOnly ? null : html`<button class="btn" title="Сохранить текущие условия как общий фильтр проекта" onClick=${saveFilter}>Сохранить фильтр</button>`}` : html`
      <div class="task-toolbar-search"><${TaskSearch} /></div>
      <span class="task-toolbar-sep"></span>
      <button class=${'btn task-filter-btn' + (from || until ? ' on' : '')} title="Фильтр по дате создания"
        onClick=${(e) => popover(e.currentTarget, () => html`<${DateRangePicker} />`, { width: 300 })}>
        <${Icon} name="calendar" size=${14} /> ${dateLabel || 'Даты'}<${Icon} name="chevron-down" size=${13} /></button>
      <button class=${'btn task-filter-btn' + (assignee !== null ? ' on' : '')} title="Фильтр по исполнителю" onClick=${(e) => pickAssigneeFilter(e.currentTarget)}>
        <${Icon} name="user" size=${14} /> ${assigneeLabel || 'Исполнитель'}<${Icon} name="chevron-down" size=${13} /></button>
      <button class="btn task-filter-btn" title="Порядок по дате создания" onClick=${() => setSort(oldest ? 'new' : 'old')}>
        ${oldest ? 'Старые' : 'Новые'}<${Icon} name="chevrons-up-down" size=${14} /></button>`}
    </div></div>
    ${view === 'standard' ? html`<div class="issue-filters" role="search">
      <${FilterBtn} label="Тип" active=${!!filters.types.length} summary=${summary(filters.types, (id) => W.typeMeta(id, project).title)} onClick=${pickTypes} />
      <${FilterBtn} label="Статус" active=${!!filters.statuses.length} summary=${summary(filters.statuses, (id) => W.statusMeta(id, project).title)} onClick=${pickStatuses} />
      <${FilterBtn} label="Исполнитель" active=${assignee !== null} summary=${assigneeLabel} onClick=${(e) => pickAssigneeFilter(e.currentTarget)} />
      ${visibleFields.map((f) => html`<${FieldChip} key=${f.id} f=${f} value=${getVal(f)} onChange=${(v) => setVal(f, v)} onRemove=${() => removeField(f)} />`)}
      <${FilterBtn} label="Больше" active=${!!moreCount} summary=${moreCount ? String(moreCount) : ''} onClick=${pickMore} />
      <label class="if-search"><${Icon} name="search" size=${14} /><input value=${draft} placeholder="Название, ключ или #тег" aria-label="Поиск задач"
        onInput=${(e) => setDraft(e.target.value)} onKeyDown=${(e) => { if (e.key === 'Enter') commitSearch(); }} /></label>
      <button class="btn primary if-go" onClick=${commitSearch}>Поиск</button>
      ${anyFilter ? html`<button class="btn if-reset" onClick=${resetFilters}><${Icon} name="x" size=${13} /> Сбросить</button>` : null}
    </div>` : null}
    ${view === 'standard' ? html`<div class="issue-split">
      <div class="issue-list-col">
        <div class="issue-sort"><button class="if-sort" aria-haspopup="menu" onClick=${(e) => menu(e.currentTarget, Object.entries(SORTS).map(([id, label]) => ({ label: (id === sort ? '✓ ' : '') + label, action: () => setSort(id) })), { width: 240 })}>
          <span>${SORTS[sort]}</span><${Icon} name="list-filter" size=${16} /></button></div>
        <div class="issue-list" role="list">
          ${shown.map((t) => html`<${IssueRow} key=${t.id} t=${t} members=${members} selected=${openTask?.id === t.id} onOpen=${() => setOpenId(t.id)} />`)}
          ${!tasks.length ? html`<div class="empty-state">${allTasks.length ? (mineOnly ? 'Нет задач, назначенных на вас' : 'Нет задач по выбранным условиям') : 'Пока нет задач. Создайте первую кнопкой «Новая задача».'}</div>` : null}
        </div>
        <div class="issue-foot">
          <button class=${'icon-btn' + (refreshing ? ' spin' : '')} title="Обновить список" aria-label="Обновить список" onClick=${refresh}><${Icon} name="refresh-cw" size=${16} /></button>
          <span class="muted small grow">${tasks.length ? `Задач: ${tasks.length}` : ''}</span>
          ${pages > 1 ? html`<nav class="issue-pages" aria-label="Страницы">${pageNums.map((n, i) => html`${i && n - pageNums[i - 1] > 1 ? html`<span class="muted">…</span>` : null}<button key=${n} class=${n === pageNo ? 'on' : ''} aria-current=${n === pageNo ? 'page' : undefined} onClick=${() => setPage(n)}>${n}</button>`)}</nav>` : null}
        </div>
      </div>
      ${openTask ? html`<${IssueDetail} key=${openTask.id} t=${openTask} space=${space} readOnly=${readOnly} onConvert=${convert} onOpen=${goTo} onDeleted=${() => setOpenId(false)} />`
        : html`<div class="task-detail-empty"><${Icon} name="list-checks" size=${32} /><p>Выберите задачу, чтобы увидеть описание</p></div>`}
    </div>` : null}
    ${view === 'calendar' ? html`<${TaskCalendar} tasks=${tasks} onOpen=${setOpenId} />` : null}
    ${view === 'table' ? html`<${W.TableView} tasks=${tasks} project=${project} space=${space} readOnly=${readOnly} onOpen=${(x) => setOpenId(x.id)} />` : null}
    ${view === 'board' ? html`<div class="board">
        ${COLUMNS.map((c) => {
          const list = colTasks(c);
          const folded = c.fold && !unfolded.has(c.id);
          return html`<div key=${c.id} class=${'board-col' + (overCol === c.id ? ' over' : '') + (folded ? ' folded' : '')} ...${dropProps(c)}>
            <div class="board-col-h">
              <span class="board-dot" style=${{ background: c.color }}></span>
              <span class="board-col-t">${c.title}</span>
              <span class="board-col-n">${list.length}</span>
              <span class="grow"></span>
              ${c.fold
                ? html`<button class="icon-btn" style="width:22px;height:22px" title=${folded ? 'Развернуть' : 'Свернуть'} onClick=${() => setUnfolded((x) => { const n = new Set(x); n.has(c.id) ? n.delete(c.id) : n.add(c.id); return n; })}>
                    <${Icon} name=${folded ? 'chevron-right' : 'chevron-down'} size=${13} /></button>`
                : readOnly || c.id !== 'todo' ? null : html`<button class="icon-btn" style="width:22px;height:22px" title="Быстрая задача" onClick=${() => startQuick(c)}>
                    <${Icon} name="plus" size=${13} /></button>`}
            </div>
            ${folded ? null : html`<div class="board-list">
              ${c.id === quick ? html`<div class="board-quick">
                  <input value=${quickTitle} placeholder="Название задачи…" aria-label="Быстрая задача" autofocus
                    onInput=${(e) => setQuickTitle(e.target.value)}
                    onKeyDown=${(e) => { if (e.key === 'Enter') submitQuick(); if (e.key === 'Escape') setQuick(null); }}
                    onBlur=${submitQuick} />
                </div>` : null}
              ${list.map((t, i) => html`<${BoardCard} key=${t.id} t=${t} index=${i} fresh=${isFresh(t.id)} members=${members} filter=${filter} readOnly=${readOnly} onOpen=${(x) => setOpenId(x.id)} />`)}
              ${!list.length && c.id !== quick ? html`<div class="board-col-empty">${c.id === 'done' ? 'Выполненных пока нет' : c.id === 'closed' ? 'Закрытых пока нет' : 'Перетащите задачу сюда'}</div>` : null}
            </div>`}
          </div>`;
        })}
    </div>
    ` : null}
    ${view !== 'standard' && openTask ? html`<${Drawer} key=${openTask.id} t=${openTask} space=${space} readOnly=${readOnly} close=${() => setOpenId(null)} onConvert=${convert} onOpen=${goTo} />` : null}
  </div></div>`;
}

// MARK: - Обложка страницы задач

/** Обложка проекта: по умолчанию нет; можно поставить изображение или полигон виджетов. */
const coverOf = (p) => (p.cover && typeof p.cover === 'object' ? p.cover : { kind: 'color' });

/** Кнопка и меню обложки — в строке проекта и на самой обложке. */
/** Меню обложки: [ref скрытого поля файла, загрузка файла, пункты меню]. */
function useCoverMenu(project) {
  const fileRef = useRef();
  const cover = coverOf(project);
  const setCover = (c) => S.updateFolder(project.id, { cover: c });
  const pickImage = async (file) => {
    if (!file) return;
    try {
      const f = await upload(file);
      setCover({ kind: 'image', file: f.id, pos: cover.pos || 'center' });
    } catch (e) { toast(e.message || 'Не удалось загрузить изображение', true); }
  };
  const items = [
    { label: 'Загрузить изображение…', icon: 'image', action: () => fileRef.current.click() },
    { label: 'Виджеты (полигон)', icon: 'layout-grid', action: () => setCover({ kind: 'widgets' }) },
    cover.kind === 'image' ? { label: 'Положение', icon: 'chevrons-up-down', items: [['top', 'Верх'], ['center', 'Центр'], ['bottom', 'Низ']].map(([p, t]) => ({ label: ((cover.pos || 'center') === p ? '✓ ' : '') + t, action: () => setCover({ ...cover, pos: p }) })) } : null,
    cover.kind !== 'color' ? '-' : null,
    cover.kind !== 'color' ? { label: 'Убрать обложку', icon: 'x', action: () => setCover({ kind: 'color' }) } : null,
  ].filter(Boolean);
  return [fileRef, pickImage, items];
}

/** Кнопка обложки поверх самой обложки. */
function CoverControls({ project }) {
  const [fileRef, pickImage, items] = useCoverMenu(project);
  return html`<span class="cover-controls">
    <input type="file" hidden accept="image/*" ref=${fileRef} aria-label="Изображение обложки"
      onChange=${(e) => { pickImage(e.target.files[0]); e.target.value = ''; }} />
    <button class="btn" title="Обложка проекта" onClick=${(e) => menu(e.currentTarget, items)}><${Icon} name="image" size=${14} /> Обложка</button>
  </span>`;
}

/** Кольцо прогресса проекта: доля выполненных задач. */
function ProgressRing({ done, total, open: openCount }) {
  const pct = total ? Math.round((done / total) * 100) : 0;
  const r = 15, c = 2 * Math.PI * r;
  return html`<span class="tasks-progress" title=${`Выполнено ${done} из ${total} · открыто ${openCount}`} role="img" aria-label=${`Выполнено ${pct}%`}>
    <svg viewBox="0 0 36 36" width="36" height="36" aria-hidden="true">
      <circle cx="18" cy="18" r=${r} class="track" />
      <circle cx="18" cy="18" r=${r} class="bar" stroke-dasharray=${c} stroke-dashoffset=${c * (1 - pct / 100)} />
    </svg><b>${pct}%</b></span>`;
}

/** Обложка сверху: картинка ограниченной высоты или полигон под виджеты задач. */
function ProjectCover({ project, readOnly }) {
  const cover = coverOf(project);
  if (cover.kind === 'image' && cover.file) {
    return html`<div class="tasks-cover has-img" style=${{ backgroundImage: `url(/v1/f/${encodeURIComponent(cover.file)})`, '--pos': cover.pos || 'center' }}>
      ${readOnly ? null : html`<div class="tasks-cover-actions"><${CoverControls} project=${project} /></div>`}
    </div>`;
  }
  if (cover.kind === 'widgets') {
    return html`<div class="tasks-cover">
      ${readOnly ? null : html`<div class="tasks-cover-actions"><${CoverControls} project=${project} /></div>`}
      <div class="tasks-polygon" aria-label="Виджеты задач">
        <${Icon} name="layout-grid" size=${16} /><span>Виджеты задач появятся здесь — сетка полигона готова</span>
      </div>
    </div>`;
  }
  return null;
}

// MARK: - Раздел

export function TasksView() {
  S.useData();
  useWorkspace();
  useInterval(() => S.pullChanges(), 60_000);
  const route = activeRoute();
  const project = route.id ? S.folder(route.id) : null;
  if (route.id && (!project || project.type !== 'project')) return html`<div class="empty-state">Проект недоступен или удалён</div>`;
  const space = project ? S.space(project.spaceId) : S.activeSpace();
  if (!space) return html`<div class="empty-state">Нет пространства</div>`;
  if (project) return html`<${Board} key=${project.id} space=${space} project=${project} />`;
  // Задачи живут только внутри проекта: без проекта в адресе ведём в первый проект пространства.
  const first = S.projects(space.id)[0];
  if (first) { queueMicrotask(() => replace({ type: 'tasks', id: first.id })); return null; }
  return html`<div class="scroll"><div class="tasks-view">
    <${SectionHead} label="Задачи" title="Пока нет проектов" subtitle="Задачи создаются и хранятся внутри проекта." />
    ${S.isSpaceOwner(space) ? html`<button class="btn primary" onClick=${() => newProjectDialog(space.id, id => open({ type: 'tasks', id }))}>Новый проект</button>` : null}
  </div></div>`;
}
