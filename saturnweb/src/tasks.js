// Раздел «Задачи»: канбан выбранного проекта — колонки «К выполнению / В работе / Готово», карточки с тегами,
// исполнителем, сроком и подзадачами, перетаскивание между колонками и drawer деталей справа.
// Задачи привязаны к проектам: у каждой — ключ вида SYNT-12 (код проекта + номер, номер выдаёт сервер),
// его можно упомянуть на странице. Доска всегда принадлежит одному проекту. Любую задачу можно «Превратить в страницу».
import { useEffect, useRef, useState } from '../vendor/preact-htm.js';
import { fromMarkdown, toJson } from './blocks.js';
import { newProjectDialog } from './spacesettings.js';
import * as S from './store.js';
import { confirmBox, html, Icon, menu, popover, SectionHead, toast, useInterval } from './ui.js';
import { tileColor } from './project-tile.js';
import { activeRoute, open, useWorkspace } from './workspace.js';

// MARK: - Модель

const DAY = 86400000;
const dayStart = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
/** Дедлайн «через n дней» — полдень локального дня, чтобы не ловить границы часовых поясов. */
export const dueDate = (n) => dayStart(Date.now()) + n * DAY + 12 * 3600000;

const PRIORITY = {
  low: { title: 'Низкий', color: '#4DA8FF' },
  medium: { title: 'Средний', color: '#E0A21B' },
  high: { title: 'Высокий', color: '#FF6B5C' },
};
const PRIORITY_ORDER = ['high', 'medium', 'low'];

/** Ключ группы, подпись и цвет чипа по дедлайну. */
function dueInfo(t) {
  if (!t.due) return { key: 'nodate' };
  const diff = Math.round((dayStart(t.due) - dayStart(Date.now())) / DAY);
  const date = new Date(t.due).toLocaleDateString('ru', { day: 'numeric', month: 'short' });
  if (diff < 0) return { key: 'overdue', label: date, color: '#FF453A', overdue: true };
  if (diff === 0) return { key: 'today', label: 'Сегодня', color: 'var(--accent)' };
  if (diff === 1) return { key: 'tomorrow', label: 'Завтра', color: '#8F80FF' };
  return { key: 'week', label: date, color: 'var(--muted)' };
}

/** Колонки доски. status задачи: todo | progress | done (done дублируется флагом t.done). */
const COLUMNS = [
  { id: 'todo', title: 'К выполнению', color: 'var(--muted)' },
  { id: 'progress', title: 'В работе', color: '#E0A21B' },
  { id: 'done', title: 'Готово', color: '#30D158' },
];
const statusOf = (t) => t.status || (t.done ? 'done' : 'todo');

/** Открыть задачу из упоминания на странице: доска нужного проекта и карточка справа. */
let pendingOpen = null;
export function openTask(t) {
  if (!t) return;
  pendingOpen = t.id;
  if (t.spaceId && t.spaceId !== S.activeSpaceId()) S.setActiveSpace(t.spaceId);
  open({ type: 'tasks', id: t.projectId || undefined });
  dispatchEvent(new Event('saturn:open-task'));
}

/** Задачи для упоминаний в редакторе: только с ключом (в проекте с кодом). */
export const taskIndex = () => S.db.tasks.filter((t) => S.taskKey(t)).map((t) => {
  const who = t.assignee && Object.values(S.db.members).flat().find((m) => m.id === t.assignee);
  return { key: S.taskKey(t), title: t.title, status: statusOf(t), project: S.folder(t.projectId)?.name || '', assignee: who ? who.name || who.email : '',
    projectId: t.projectId || '', due: t.due ? String(t.due) : '' };
});

const byDue = (a, b) => (a.due ?? Infinity) - (b.due ?? Infinity) || (a.created ?? 0) - (b.created ?? 0);

// MARK: - Участники и теги

const AVATAR_COLORS = ['#1F8A8A', '#4DA8FF', '#8F80FF', '#D9751B', '#C94F7C', '#5B8C5A'];
const avatarColor = (id) => {
  let h = 0;
  for (const c of String(id || '')) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
};
const initialsOf = (u) => (u?.name || u?.email || '?').trim().split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();

/** Аватар участника: инициалы из имени на цветной плашке; пустой — с иконкой пользователя. */
const MemberAvatar = ({ user, size = 22 }) => user
  ? html`<span class="avatar" style=${{ width: size + 'px', height: size + 'px', background: avatarColor(user.id), fontSize: Math.round(size * 0.42) + 'px' }} title=${user.name || user.email}>${initialsOf(user)}</span>`
  : html`<span class="avatar none" style=${{ width: size + 'px', height: size + 'px' }} title="Исполнитель не назначен"><${Icon} name="user" size=${Math.round(size * 0.6)} /></span>`;

const TAG_COLORS = ['#1F8A8A', '#8F80FF', '#D9751B', '#4D7CDB', '#C94F7C'];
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
  ...PRIORITY_ORDER.map((p) => ({ label: PRIORITY[p].title, icon: 'flag', action: () => onPick(p) })),
  current !== 'none' ? { label: 'Без приоритета', action: () => onPick('none') } : null,
]);

/** Меню выбора исполнителя: участники пространства + «Никто». */
const pickAssignee = (anchor, space, current, onPick) => {
  const members = S.db.members[space.id] || [];
  menu(anchor, [
    { label: 'Никто', icon: 'user', action: () => onPick(null) },
    ...(members.length ? ['-'] : []),
    ...members.map((m) => ({ label: m.name || m.email, icon: html`<${MemberAvatar} user=${m} size=${18} />`, action: () => onPick(m.id) })),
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
    ${S.taskKey(t) ? html`<div class="task-key">${S.taskKey(t)}</div>` : null}
    <div class="board-title">${t.title}</div>
    ${t.notes ? html`<div class="board-notes">${t.notes}</div>` : null}
    <div class="row board-foot">
      <${MemberAvatar} user=${assignee} size=${20} />
      ${t.due ? html`<span class="task-chip" style=${{ '--tc': due.color }} title=${due.overdue ? 'Просрочено' : 'Срок'}>
        <${Icon} name="calendar" size=${10} /> ${due.label}</span>` : null}
      ${pri ? html`<span class="task-chip" style=${{ '--tc': pri.color }} title="Приоритет">
        <${Icon} name="flag" size=${10} /> ${pri.title}</span>` : null}
      ${subs.length ? html`<span class="task-chip" title="Подзадачи"><${Icon} name="list-checks" size=${10} /> ${subsDone}/${subs.length}</span>` : null}
      <span class="grow"></span>
      <button class="icon-btn board-open" title="Подробнее" onClick=${(e) => { e.stopPropagation(); onOpen(t); }}><${Icon} name="ellipsis" size=${14} /></button>
    </div>
  </div>`;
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
    let width;
    const observer = new ResizeObserver(() => {
      if (el.clientWidth !== width) { width = el.clientWidth; fitTitle(el); }
    });
    observer.observe(el);
    let active = true;
    document.fonts.ready.then(() => { if (active) fitTitle(el); });
    return () => { active = false; observer.disconnect(); };
  }, []);
  useEffect(() => fitTitle(ref.current), [props.value, props.defaultValue]);
  return html`<textarea ...${props} ref=${ref} rows="1" onInput=${(e) => { fitTitle(e.currentTarget); props.onInput?.(e); }} />`;
}

function Drawer({ t, space, close, onConvert, readOnly }) {
  const db = S.useData();
  const members = db.members[space.id] || [];
  const [tagInput, setTagInput] = useState('');
  const [subInput, setSubInput] = useState('');
  const patch = (p) => S.updateTask(t.id, p);
  const pri = PRIORITY[t.priority];
  const due = dueInfo(t);
  const subs = t.subtasks || [];
  const subsDone = subs.filter((s) => s.done).length;
  const assignee = t.assignee ? members.find((m) => m.id === t.assignee) : null;

  const addTag = () => {
    const v = tagInput.trim().replace(/[,\s]+$/, '');
    if (!v) return;
    if (!t.tags.includes(v)) patch({ tags: [...t.tags, v] });
    setTagInput('');
  };
  const toggleSub = (i) => patch({ subtasks: subs.map((s, j) => (j === i ? { ...s, done: !s.done } : s)) });
  const addSub = () => {
    const v = subInput.trim();
    if (!v) return;
    patch({ subtasks: [...subs, { title: v, done: false }] });
    setSubInput('');
  };

  if (readOnly) return html`<div class="task-drawer-back" onMouseDown=${e => { if (e.target === e.currentTarget) close(); }}><div class="task-drawer" role="dialog" aria-label="Детали задачи">
    <div class="row"><strong class="grow">${t.title}</strong><button class="icon-btn" title="Закрыть" onClick=${close}><${Icon} name="x" /></button></div>
    <span class="muted small">Только чтение · ${S.taskKey(t)}</span>
    <div>${COLUMNS.find(c => c.id === statusOf(t))?.title} · ${assignee?.name || assignee?.email || 'Не назначена'}</div>
    <div>${pri?.title || 'Без приоритета'}${t.due ? ' · ' + due.label : ''}</div>
    <div class="drawer-tags">${(t.tags || []).map(tag => html`<span class="tag-chip">${tag}</span>`)}</div>
    <p style="white-space:pre-wrap">${t.notes || ''}</p>
    ${subs.map(sub => html`<div>${sub.done ? '✓' : '○'} ${sub.title}</div>`)}
  </div></div>`;

  return html`<div class="task-drawer-back" onMouseDown=${(e) => { if (e.target === e.currentTarget) close(); }}>
    <div class="task-drawer" role="dialog" aria-label="Детали задачи">
      <div class="row" style="gap:8px">
        <${TaskTitleInput} class="drawer-title grow" defaultValue=${t.title} aria-label="Название задачи"
          onKeyDown=${(e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); e.target.blur(); } }}
          onBlur=${(e) => { const v = e.target.value.trim(); if (v && v !== t.title) patch({ title: v }); else e.target.value = t.title; fitTitle(e.target); }} />
        <button class="icon-btn" onClick=${close} title="Закрыть"><${Icon} name="x" size=${16} /></button>
      </div>

      ${S.taskKey(t) ? html`<div class="row" style="gap:8px;margin-top:-6px">
        <button class="task-key as-btn" title="Скопировать ключ" onClick=${() => navigator.clipboard.writeText(S.taskKey(t)).then(() => toast(`Ключ ${S.taskKey(t)} скопирован — вставьте его на страницу`))}>${S.taskKey(t)} <${Icon} name="copy" size=${10} /></button></div>` : null}

      <div class="drawer-sec">
        <span class="drawer-label">Проект</span>
        <button class="drawer-row as-btn" onClick=${(e) => menu(e.currentTarget, [
          ...S.projects(space.id).map((p) => ({ label: p.name, icon: 'kanban', key: p.code, action: () => patch({ projectId: p.id }) }))])}>
          <${Icon} name="kanban" size=${14} style=${{ color: 'var(--muted)' }} />
          <span class="grow ellipsis">${S.folder(t.projectId)?.name || 'Без проекта'}</span>
          <${Icon} name="chevron-down" size=${13} style=${{ color: 'var(--muted)' }} />
        </button>
      </div>

      <div class="drawer-sec">
        <span class="drawer-label">Статус</span>
        <div class="seg task-status">
          ${COLUMNS.map((c) => html`<button key=${c.id} class=${'seg-btn' + (statusOf(t) === c.id ? ' on' : '')}
            onClick=${() => patch({ status: c.id })}><span class="board-dot" style=${{ background: c.color }}></span>${c.title}</button>`)}
        </div>
      </div>

      <div class="drawer-sec">
        <span class="drawer-label">Исполнитель</span>
        <button class="drawer-row as-btn" onClick=${(e) => pickAssignee(e.currentTarget, space, t.assignee, (id) => patch({ assignee: id }))}>
          <${MemberAvatar} user=${assignee} size=${22} />
          <span class="grow ellipsis">${assignee ? (assignee.name || assignee.email) : 'Никто'}</span>
          <${Icon} name="chevron-down" size=${13} style=${{ color: 'var(--muted)' }} />
        </button>
      </div>

      <div class="drawer-sec">
        <span class="drawer-label">Срок</span>
        <button class="drawer-row as-btn" onClick=${(e) => pickDue(e.currentTarget, t, patch)}>
          ${t.due ? html`<span class="task-chip" style=${{ '--tc': due.color }}><${Icon} name="calendar" size=${11} /> ${due.label}</span>`
            : html`<span class="faint" style="font-size:12.5px">Не установлен</span>`}
          <span class="grow"></span>
          <${Icon} name="chevron-down" size=${13} style=${{ color: 'var(--muted)' }} />
        </button>
      </div>

      <div class="drawer-sec">
        <span class="drawer-label">Приоритет</span>
        <button class="drawer-row as-btn" onClick=${(e) => pickPriority(e.currentTarget, t.priority, (p) => patch({ priority: p }))}>
          ${pri ? html`<span class="task-chip" style=${{ '--tc': pri.color }}><${Icon} name="flag" size=${11} /> ${pri.title}</span>`
            : html`<span class="faint" style="font-size:12.5px">Без приоритета</span>`}
          <span class="grow"></span>
          <${Icon} name="chevron-down" size=${13} style=${{ color: 'var(--muted)' }} />
        </button>
      </div>

      <div class="drawer-sec">
        <span class="drawer-label">Теги</span>
        <div class="drawer-tags">
          ${t.tags.map((tag) => html`<span key=${tag} class="tag-chip as-btn" style=${{ '--tc': tagColor(tag) }} onClick=${() => patch({ tags: t.tags.filter((x) => x !== tag) })} title="Убрать тег">
            <span>${tag}</span><${Icon} name="x" size=${9} /></span>`)}
          <input class="drawer-tag-input" value=${tagInput} placeholder=${t.tags.length ? 'Ещё тег…' : 'Добавить тег…'}
            aria-label="Новый тег" onInput=${(e) => setTagInput(e.target.value)}
            onKeyDown=${(e) => { if (e.key === 'Enter') { e.preventDefault(); addTag(); } if (e.key === 'Backspace' && !tagInput && t.tags.length) patch({ tags: t.tags.slice(0, -1) }); }} />
        </div>
      </div>

      <div class="drawer-sec">
        <span class="drawer-label">Описание</span>
        <textarea class="textarea drawer-notes" placeholder="О чём эта задача?" defaultValue=${t.notes || ''}
          onBlur=${(e) => { const v = e.target.value.trim(); if (v !== (t.notes || '')) patch({ notes: v }); }}></textarea>
      </div>

      <div class="drawer-sec">
        <span class="drawer-label">Подзадачи${subs.length ? html` · ${subsDone}/${subs.length}` : ''}</span>
        ${subs.length ? html`
          <div class="drawer-progress"><span style=${{ width: (subsDone / subs.length) * 100 + '%' }}></span></div>
          <div class="drawer-subs">
            ${subs.map((s, i) => html`<div key=${i} class="drawer-sub">
              <${Check} done=${s.done} size=${0.85} onToggle=${() => toggleSub(i)} />
              <span class=${'grow' + (s.done ? ' sub-done' : '')}>${s.title}</span>
              <button class="icon-btn sub-del" title="Удалить" onClick=${() => patch({ subtasks: subs.filter((_, j) => j !== i) })}><${Icon} name="x" size=${11} /></button>
            </div>`)}
          </div>` : null}
        <input class="input drawer-sub-input" value=${subInput} placeholder="Добавить подзадачу…" aria-label="Новая подзадача"
          onInput=${(e) => setSubInput(e.target.value)} onKeyDown=${(e) => { if (e.key === 'Enter') { e.preventDefault(); addSub(); } }} />
      </div>

      <div class="drawer-foot">
        <button class="btn" onClick=${() => onConvert(t)}><${Icon} name="file-plus" size=${14} /> Превратить в страницу</button>
        <span class="grow"></span>
        <button class="btn danger-ghost" onClick=${async () => {
          if (await confirmBox('Удалить задачу?', `«${t.title}» будет удалена без возможности восстановления.`)) { S.deleteTask(t.id); close(); }
        }}><${Icon} name="trash-2" size=${14} /></button>
      </div>
    </div>
  </div>`;
}

// MARK: - Композер

function Composer({ spaceId, projectId, onAdd, inputRef }) {
  const [title, setTitle] = useState('');
  const [priority, setPriority] = useState('none');
  const [due, setDue] = useState(null);
  const pri = PRIORITY[priority];
  const submit = () => {
    const v = title.trim();
    if (!v) return;
    onAdd({ title: v, priority, due, status: 'todo', spaceId, projectId: projectId || null });
    setTitle(''); setPriority('none'); setDue(null);
  };
  return html`<div class="task-composer">
    <span class="faint" style="display:flex"><${Icon} name="circle-plus" size=${16} /></span>
    <${TaskTitleInput} inputRef=${inputRef} value=${title} placeholder="Новая задача…" aria-label="Новая задача" onInput=${(e) => setTitle(e.target.value)}
      onKeyDown=${(e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); submit(); } }} />
    ${pri ? html`<button class="task-chip as-btn" style=${{ '--tc': pri.color }} onClick=${(e) => pickPriority(e.currentTarget, priority, setPriority)}>
        <${Icon} name="flag" size=${11} /> ${pri.title}</button>`
      : html`<button class="icon-btn" style="width:24px;height:24px" title="Приоритет" onClick=${(e) => pickPriority(e.currentTarget, priority, setPriority)}><${Icon} name="flag" size=${13} /></button>`}
    <button class=${'task-chip as-btn' + (due ? '' : ' faint-chip')} style=${due ? { '--tc': dueInfo({ due }).color } : null} title="Срок"
      onClick=${(e) => popover(e.currentTarget, (close) => html`<${DuePicker} value=${due} onPick=${(v) => { setDue(v); close(); }} />`, { width: 210 })}>
      <${Icon} name="calendar" size=${11} /> ${due ? dueInfo({ due }).label : 'Срок'}</button>
    <button class="btn primary small" disabled=${!title.trim()} onClick=${submit}>Добавить</button>
  </div>`;
}

// MARK: - Доска

function Board({ space, project }) {
  const db = S.useData();
  const [openId, setOpenId] = useState(() => { const id = pendingOpen; pendingOpen = null; return id; });
  useEffect(() => {
    const take = () => { if (pendingOpen) { setOpenId(pendingOpen); pendingOpen = null; } };
    addEventListener('saturn:open-task', take);
    return () => removeEventListener('saturn:open-task', take);
  }, []);
  const [doneOpen, setDoneOpen] = useState(false);
  const [overCol, setOverCol] = useState(null);
  const [quick, setQuick] = useState(null); // колонка быстрого добавления через «+»
  const [quickTitle, setQuickTitle] = useState('');
  const composerRef = useRef();
  const entered = useRef(new Map());

  // Карточка «свежая», пока не прошло 700 мс с первого появления: одноразовая анимация входа.
  const isFresh = (key) => {
    const now = Date.now();
    if (!entered.current.has(key)) entered.current.set(key, now);
    return now - entered.current.get(key) < 700;
  };

  const filter = project.id;
  const readOnly = space.shared && space.projectPermissions?.[filter] === 'read';
  const tasks = db.tasks.filter((t) => t.spaceId === space.id && t.projectId === filter);
  const members = db.members[space.id] || [];
  const meId = S.me()?.id;
  const myCount = tasks.filter((t) => !t.done && t.assignee === meId).length;

  /** Задача → страница: содержимое задачи становится страницей в этом пространстве, задача закрывается. */
  const convert = (t) => {
    const content = t.notes ? toJson(fromMarkdown(t.notes)) : '';
    const id = S.createPage(t.spaceId || space.id, t.projectId || null, t.title, content);
    S.deleteTask(t.id);
    setOpenId(null);
    open({ type: 'page', id });
    toast('Задача превращена в страницу');
  };

  const colTasks = (c) => tasks.filter((t) => statusOf(t) === c.id).sort(byDue);
  const dropProps = (c) => ({
    onDragOver: (e) => { if (e.dataTransfer.types.includes('text/saturn-task')) { e.preventDefault(); setOverCol(c.id); } },
    onDragLeave: () => setOverCol((x) => (x === c.id ? null : x)),
    onDrop: (e) => {
      const id = e.dataTransfer.getData('text/saturn-task');
      setOverCol(null);
      if (!readOnly && tasks.some(t => t.id === id)) S.updateTask(id, { status: c.id });
    },
  });

  const startQuick = (c) => { setQuick(c.id); setQuickTitle(''); };
  const submitQuick = () => {
    const v = quickTitle.trim();
    if (!v) { setQuick(null); return; }
    const t = S.createTask({ title: v, status: quick, spaceId: space.id, projectId: filter });
    setQuick(null); setOpenId(t.id);
  };

  const empty = !tasks.length;
  const openTask = openId ? tasks.find((t) => t.id === openId) : null;

  return html`<div class="scroll"><div class="tasks-view board-view">
    <${SectionHead} label=${`Проект · ${project.code || ''}`} title="Задачи" italic=${project.name}
      subtitle="Перетаскивайте карточки между колонками, назначайте исполнителей и сроки. Ключ задачи (например, SYNT-12) можно упомянуть на странице — через «/» → «Упомянуть задачу».">
      ${myCount ? html`<span class="task-chip" title="Назначено на вас"><${Icon} name="user" size=${11} /> На мне: ${myCount}</span>` : null}<//>
    ${readOnly ? html`<p class="muted">Только чтение</p>` : html`<${Composer} spaceId=${space.id} projectId=${filter} inputRef=${composerRef} onAdd=${(data) => S.createTask(data)} />`}
    <div class="board">
        ${COLUMNS.map((c) => {
          const list = colTasks(c);
          const folded = c.id === 'done' && !doneOpen;
          return html`<div key=${c.id} class=${'board-col' + (overCol === c.id ? ' over' : '')} ...${dropProps(c)}>
            <div class="board-col-h">
              <span class="board-dot" style=${{ background: c.color }}></span>
              <span class="board-col-t">${c.title}</span>
              <span class="board-col-n">${list.length}</span>
              <span class="grow"></span>
              ${c.id === 'done'
                ? html`<button class="icon-btn" style="width:22px;height:22px" title=${folded ? 'Развернуть' : 'Свернуть'} onClick=${() => setDoneOpen(!doneOpen)}>
                    <${Icon} name=${folded ? 'chevron-right' : 'chevron-down'} size=${13} /></button>`
                : readOnly ? null : html`<button class="icon-btn" style="width:22px;height:22px" title="Быстрая задача" onClick=${() => startQuick(c)}>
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
              ${!list.length && c.id !== quick ? html`<div class="board-col-empty">${c.id === 'done' ? 'Готовых пока нет' : 'Перетащите задачу сюда'}</div>` : null}
            </div>`}
          </div>`;
        })}
    </div>
    ${openTask ? html`<${Drawer} t=${openTask} space=${space} readOnly=${readOnly} close=${() => setOpenId(null)} onConvert=${convert} />` : null}
  </div></div>`;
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
  const projects = S.projects(space.id);
  return html`<div class="scroll"><div class="tasks-view">
    <${SectionHead} label="Задачи" title="Выберите проект" subtitle="Задачи создаются и хранятся внутри проекта." />
    <div class="task-projects">${projects.map(p => html`<button class="code-chip" onClick=${() => open({ type: 'tasks', id: p.id })}>${p.code ? p.code + ' · ' : ''}${p.name}</button>`)}</div>
    ${!projects.length ? html`<p class="muted">Пока нет проектов.</p>` : null}
    ${S.isSpaceOwner(space) ? html`<button class="btn primary" onClick=${() => newProjectDialog(space.id, id => open({ type: 'tasks', id }))}>Новый проект</button>` : null}
  </div></div>`;
}
