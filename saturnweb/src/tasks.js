// Раздел «Задачи»: отдельные сущности (не страницы) с дедлайнами и приоритетами рядом с чек-листами
// со всех страниц. Карточки по референсам: цветные чипы-пилюли, сетка карточек, анимации появления
// и выполнения. Любую задачу можно «Превратить в страницу».
import { useEffect, useRef, useState } from '../vendor/preact-htm.js';
import { fromMarkdown, toJson } from './blocks.js';
import * as S from './store.js';
import { confirmBox, html, Icon, menu, modal, popover, SaturnMascot, SectionHead, toast, useInterval } from './ui.js';
import { open } from './workspace.js';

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
  if (diff < 7) return { key: 'week', label: date, color: 'var(--muted)' };
  return { key: 'later', label: date, color: 'var(--muted)' };
}

const GROUP_TITLES = { overdue: 'Просрочено', today: 'Сегодня', tomorrow: 'Завтра', week: 'На этой неделе', later: 'Позже', nodate: 'Без срока' };
const GROUP_KEYS = ['overdue', 'today', 'tomorrow', 'week', 'later', 'nodate'];

const FILTERS = [
  { id: 'active', title: 'Активные', icon: 'zap', color: 'var(--accent)' },
  { id: 'today', title: 'Сегодня', icon: 'sun', color: '#FF9F0A' },
  { id: 'overdue', title: 'Просрочено', icon: 'clock', color: '#FF453A' },
  { id: 'nodate', title: 'Без срока', icon: 'calendar', color: '#8F80FF' },
  { id: 'done', title: 'Готово', icon: 'circle-check', color: '#30D158' },
  { id: 'all', title: 'Все', icon: 'list-checks', color: 'var(--ink)' },
];

const byDue = (a, b) => (a.due ?? Infinity) - (b.due ?? Infinity) || (a.created ?? 0) - (b.created ?? 0);

// MARK: - Части карточек

/** Анимированный чекбокс: пружинный чек, подсветка акцентом. */
const Check = ({ done, onToggle }) => html`
  <button class=${'task-check' + (done ? ' on' : '')} onClick=${onToggle} aria-pressed=${done}
    title=${done ? 'Вернуть в работу' : 'Отметить готовой'} tabindex="0">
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

// MARK: - Карточка

function TaskCard({ t, index, fresh, completing, onToggle, onConvert, onDelete }) {
  const [editing, setEditing] = useState(false);
  const pri = PRIORITY[t.priority];
  const due = dueInfo(t);
  const page = t.pageId ? S.page(t.pageId) : null;
  const own = t.kind === 'task';
  const patch = (p) => own && S.updateTask(t.id, p);
  const done = !!t.done;

  const editNotes = () => modal((close) => {
    let v = t.notes || '';
    return html`
      <div class="modal-head"><div style="font-weight:600;font-size:15px">Заметка к задаче</div>
        <div class="muted small ellipsis" style="max-width:360px">${t.title}</div></div>
      <div class="modal-body"><textarea class="textarea" style="min-height:110px" onInput=${(e) => (v = e.target.value)}>${t.notes || ''}</textarea></div>
      <div class="modal-foot"><button class="btn" onClick=${() => close()}>Отмена</button>
        <button class="btn primary" onClick=${() => { patch({ notes: v.trim() }); close(); }}>Сохранить</button></div>`;
  });

  const showMenu = (e) => {
    e.stopPropagation?.();
    menu(e, [
      { label: 'Превратить в страницу', icon: 'file-plus', action: () => onConvert(t) },
      page ? { label: 'Открыть страницу', icon: 'file-text', action: () => open({ type: 'page', id: page.id }) } : null,
      own ? '-' : null,
      own ? { label: 'Срок', icon: 'calendar', items: [
        { label: 'Сегодня', action: () => patch({ due: dueDate(0) }) },
        { label: 'Завтра', action: () => patch({ due: dueDate(1) }) },
        { label: 'Через неделю', action: () => patch({ due: dueDate(7) }) },
        { label: 'Без срока', action: () => patch({ due: null }) },
      ] } : null,
      own ? { label: 'Приоритет', icon: 'flag', items: [
        ...PRIORITY_ORDER.map((p) => ({ label: PRIORITY[p].title, action: () => patch({ priority: p }) })),
        t.priority !== 'none' ? { label: 'Без приоритета', action: () => patch({ priority: 'none' }) } : null,
      ] } : null,
      own ? { label: t.notes ? 'Изменить заметку…' : 'Добавить заметку…', icon: 'pencil', action: editNotes } : null,
      '-',
      { label: 'Удалить', icon: 'trash-2', danger: true, action: async () => {
        if (await confirmBox('Удалить задачу?', `«${t.title}» будет удалена без возможности восстановления.`)) onDelete(t);
      } },
    ]);
  };

  const commitTitle = (v) => { const val = v.trim(); if (val && val !== t.title) patch({ title: val }); setEditing(false); };

  return html`<div class=${'task-card' + (done ? ' is-done' : '') + (completing ? ' completing' : '') + (fresh ? ' task-in' : '')}
      style=${{ '--d': Math.min(index, 14) * 25 + 'ms' }}
      onContextMenu=${(e) => { e.preventDefault(); showMenu(e); }}>
    <div class="row" style="gap:10px">
      <${Check} done=${done} onToggle=${() => onToggle(t)} />
      ${editing ? html`<input class="task-title-input" value=${t.title} autofocus onBlur=${(e) => commitTitle(e.target.value)}
          onKeyDown=${(e) => { if (e.key === 'Enter') commitTitle(e.target.value); if (e.key === 'Escape') setEditing(false); e.stopPropagation(); }} />`
        : html`<span class=${'grow task-title' + (own ? ' editable' : ' linked')} title=${own ? 'Двойной клик — переименовать' : t.pageTitle || ''}
            onDblClick=${() => own && setEditing(true)}
            onClick=${() => !own && t.pageId && open({ type: 'page', id: t.pageId })}>${t.title}</span>`}
      <button class="icon-btn task-more" onClick=${showMenu} title="Действия"><${Icon} name="ellipsis" size=${15} /></button>
    </div>
    ${t.notes ? html`<div class="task-notes">${t.notes}</div>` : null}
    <div class="row task-chips">
      ${pri ? html`<button class="task-chip as-btn" style=${{ '--tc': pri.color }} onClick=${(e) => own && pickPriority(e.currentTarget, t.priority, (p) => patch({ priority: p }))} title="Приоритет">
        <${Icon} name="flag" size=${11} /> ${pri.title}</button>` : null}
      ${t.due ? html`<button class="task-chip as-btn" style=${{ '--tc': due.color }} onClick=${(e) => own && pickDue(e.currentTarget, t, patch)} title=${due.overdue ? 'Просрочено' : 'Срок'}>
        <${Icon} name="calendar" size=${11} /> ${due.label}</button>` : null}
      ${page ? html`<button class="task-chip as-btn page-chip" onClick=${(e) => { e.stopPropagation(); open({ type: 'page', id: page.id }); }} title="Открыть страницу">
        <span style="font-size:11px">${page.icon || '📄'}</span><span class="ellipsis" style="max-width:150px">${S.title(page)}</span></button>` : null}
      <span class="grow"></span>
      ${own ? null : html`<span class="faint" style="font-size:10.5px">чек-лист</span>`}
    </div>
  </div>`;
}

// MARK: - Композер

function Composer({ onAdd }) {
  const [title, setTitle] = useState('');
  const [priority, setPriority] = useState('none');
  const [due, setDue] = useState(null);
  const pri = PRIORITY[priority];
  const submit = () => {
    const v = title.trim();
    if (!v) return;
    onAdd({ title: v, priority, due });
    setTitle(''); setPriority('none'); setDue(null);
  };
  return html`<div class="task-composer">
    <span class="faint" style="display:flex"><${Icon} name="circle-plus" size=${16} /></span>
    <input value=${title} placeholder="Новая задача…" aria-label="Новая задача" onInput=${(e) => setTitle(e.target.value)}
      onKeyDown=${(e) => { if (e.key === 'Enter') submit(); }} />
    ${pri ? html`<button class="task-chip as-btn" style=${{ '--tc': pri.color }} onClick=${(e) => pickPriority(e.currentTarget, priority, setPriority)}>
        <${Icon} name="flag" size=${11} /> ${pri.title}</button>`
      : html`<button class="icon-btn" style="width:24px;height:24px" title="Приоритет" onClick=${(e) => pickPriority(e.currentTarget, priority, setPriority)}><${Icon} name="flag" size=${13} /></button>`}
    <button class=${'task-chip as-btn' + (due ? '' : ' faint-chip')} style=${due ? { '--tc': dueInfo({ due }).color } : null} title="Срок"
      onClick=${(e) => popover(e.currentTarget, (close) => html`<${DuePicker} value=${due} onPick=${(v) => { setDue(v); close(); }} />`, { width: 210 })}>
      <${Icon} name="calendar" size=${11} /> ${due ? dueInfo({ due }).label : 'Срок'}</button>
    <button class="btn primary small" disabled=${!title.trim()} onClick=${submit}>Добавить</button>
  </div>`;
}

// MARK: - Раздел

const EMPTY_TEXT = {
  active: 'Активных задач нет — всё сделано.',
  today: 'На сегодня задач с дедлайном нет.',
  overdue: 'Просроченных задач нет. Так держать.',
  nodate: 'Свободных задач без срока нет.',
  done: 'Выполненных задач пока нет.',
  all: 'Задач пока нет — добавьте первую выше.',
};

export function TasksView() {
  const db = S.useData();
  const [list, setList] = useState(null); // чек-листы со страниц — с сервера
  const [filter, setFilter] = useState('active');
  const [showDone, setShowDone] = useState(false);
  const [completing, setCompleting] = useState(() => new Set());
  const entered = useRef(new Map());
  const load = () => S.tasks().then(setList).catch(() => setList([]));
  useEffect(() => { load(); }, [db.pages.length]);
  useInterval(load, 60_000);

  // Карточка «свежая», пока не прошло 700 мс с первого появления: одноразовая анимация входа.
  const isFresh = (key) => {
    const now = Date.now();
    if (!entered.current.has(key)) entered.current.set(key, now);
    return now - entered.current.get(key) < 700;
  };

  const toggle = (t) => {
    if (t.kind === 'check') {
      setList((l) => l.map((x) => (x === t ? { ...x, done: !x.done } : x)));
      S.setTask(t, !t.done).catch(() => load());
      return;
    }
    if (completing.has(t.key) || t.done) { if (t.done) S.updateTask(t.id, { done: false }); return; }
    setCompleting((s) => new Set(s).add(t.key));
    setTimeout(() => {
      S.updateTask(t.id, { done: true });
      setCompleting((s) => { const n = new Set(s); n.delete(t.key); return n; });
    }, 420);
  };

  const remove = (t) => { if (t.kind === 'task') S.deleteTask(t.id); };

  /** Задача → страница: содержимое задачи становится страницей, сама задача закрывается. */
  const convert = (t) => {
    const spaceId = (t.spaceId && S.space(t.spaceId)) ? t.spaceId : (db.spaces[0]?.id || S.createSpace('Личное', '🪐'));
    const content = t.notes ? toJson(fromMarkdown(t.notes)) : '';
    const id = S.createPage(spaceId, null, t.title, content);
    if (t.kind === 'check') { S.setTask(t, true).catch(() => {}); } else { S.deleteTask(t.id); }
    open({ type: 'page', id });
    toast('Задача превращена в страницу');
  };

  const clearDone = async () => {
    const n = db.tasks.filter((t) => t.done).length;
    if (!n) return;
    if (!await confirmBox('Очистить выполненные?', `Будет удалено задач: ${n}. Страницы и чек-листы не затрагиваются.`, { ok: 'Очистить' })) return;
    db.tasks.filter((t) => t.done).forEach((t) => S.deleteTask(t.id));
  };

  const mine = db.tasks.map((t) => ({ ...t, kind: 'task', key: `t:${t.id}` }));
  const checks = (list || []).map((t) => ({ ...t, kind: 'check', key: `c:${t.pageId}:${t.block}:${t.path.join('.')}` }));
  const all = [...mine, ...checks];
  const open_ = all.filter((t) => !t.done).sort(byDue);
  const done = all.filter((t) => t.done).sort((a, b) => (b.due ?? 0) - (a.due ?? 0));

  const todayEnd = dayStart(Date.now()) + DAY;
  const nowStart = dayStart(Date.now());
  const counts = {
    all: all.length, active: open_.length, done: done.length,
    today: open_.filter((t) => t.due && t.due <= todayEnd).length,
    overdue: open_.filter((t) => t.due && t.due < nowStart).length,
    nodate: open_.filter((t) => !t.due).length,
  };
  const shown = filter === 'done' ? done
    : filter === 'all' || filter === 'active' ? open_
    : filter === 'today' ? open_.filter((t) => t.due && t.due <= todayEnd)
    : filter === 'overdue' ? open_.filter((t) => t.due && t.due < nowStart)
    : open_.filter((t) => !t.due);
  const grouped = filter === 'active' || filter === 'all';
  const groups = grouped ? GROUP_KEYS.map((k) => [k, shown.filter((t) => dueInfo(t).key === k)]).filter(([, l]) => l.length) : [['flat', shown]];

  const card = (t, i) => html`<${TaskCard} key=${t.key} t=${t} index=${i} fresh=${isFresh(t.key)}
    completing=${completing.has(t.key)} onToggle=${toggle} onConvert=${convert} onDelete=${remove} />`;

  return html`<div class="scroll"><div class="tasks-view">
    <${SectionHead} label="Продуктивность" title="Задачи" italic="под контролем"
      subtitle="Отдельные задачи со сроками и приоритетами — рядом с чек-листами со всех страниц. Любую задачу можно превратить в страницу.">
      ${done.length && grouped ? html`<button class="btn small" onClick=${clearDone}>Очистить выполненные</button>` : null}<//>
    <${Composer} onAdd=${(data) => S.createTask(data)} />
    <div class="task-pills">
      ${FILTERS.map((f) => html`<button key=${f.id} class=${'task-pill' + (filter === f.id ? ' on' : '')} style=${{ '--pc': f.color }}
        aria-pressed=${filter === f.id} onClick=${() => setFilter(f.id)}>
        <${Icon} name=${f.icon} size=${13} /> ${f.title} <span class="n">${counts[f.id]}</span></button>`)}
    </div>
    ${groups.length ? groups.map(([k, items]) => html`<div key=${k}>
        ${grouped ? html`<div class="task-group-h"><span style=${k === 'overdue' ? { color: '#FF453A' } : null}>${GROUP_TITLES[k]}</span>
          <span class="faint" style="font-weight:600;text-transform:none;letter-spacing:0">${items.length}</span></div>` : null}
        <div class="task-grid">${items.map(card)}</div>
      </div>`)
      : html`<div class="tasks-empty">
          <${SaturnMascot} size=${56} planet=${S.setting('saturn.planet') || 'sky'} ring=${S.setting('saturn.ring') || 'violet'} />
          <div class="muted">${EMPTY_TEXT[filter]}</div>
        </div>`}
    ${grouped && done.length ? html`<div style="margin-top:20px">
        <button class="task-group-h as-toggle" style="width:100%;border:0;background:none;padding:0;text-align:left" onClick=${() => setShowDone(!showDone)} aria-expanded=${showDone}>
          <${Icon} name=${showDone ? 'chevron-down' : 'chevron-right'} size=${13} /> Выполнено
          <span class="faint" style="font-weight:600;text-transform:none;letter-spacing:0">${done.length}</span><//>
        ${showDone ? html`<div class="task-grid">${done.map(card)}</div>` : null}
      </div>` : null}
  </div></div>`;
}
