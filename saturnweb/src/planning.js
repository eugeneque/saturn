// Раздел проекта «Планирование»: диаграмма Ганта (по образцу BigGantt) и прогноз закрытия задач.
//
// Гант. Иерархия «сборник → история → задача → подзадача» со сворачиванием. Полосы перетаскиваются (перенос) и
// растягиваются за края (начало и срок); сводные полосы родителей и их процент готовности считаются по дочерним.
// Зависимости «следует за» и «блокирует» — стрелки «окончание → начало»; новая зависимость создаётся протягиванием
// от точки на краю полосы к другой строке, связь удаляется щелчком по стрелке. Если последователь начинается раньше,
// чем закончится предшественник, стрелка и полоса подсвечиваются; при переносе предшественника последователи
// сдвигаются сами (отключается в «⋯»). Версии проекта — вехи. Элемент без дат планируется протягиванием по его строке.
//
// Прогноз. По истории статусов каждого элемента строятся линии «закрыто» и «открыто» на каждый день. Дневная скорость
// закрытия за последние недели прогоняется методом Монте-Карло: средняя линия прогноза, веер возможных исходов,
// даты завершения с вероятностью 50 и 85 % и шанс закрыть всё к целевой дате. Пересчитывается при каждом изменении
// задач и при смене дня.
import { useEffect, useMemo, useRef, useState } from '../vendor/preact-htm.js';
import * as S from './store.js';
import { html, Icon, menu, toast, useInterval, viewScale } from './ui.js';
import { convertTask, MemberAvatar, openTask, TaskDrawer } from './tasks.js';
import { activeRoute, open, replace, useWorkspace } from './workspace.js';
import * as W from './workitems.js';

// MARK: - Даты

const DAY = 86400000;
const dayOf = (ms) => { const d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime(); };
/** Сдвиг на n календарных дней — через Date, чтобы переход на летнее время не сбивал сутки. */
const addDays = (ms, n) => { const d = new Date(dayOf(ms)); d.setDate(d.getDate() + n); return d.getTime(); };
const diffDays = (a, b) => Math.round((dayOf(b) - dayOf(a)) / DAY);
/** Даты задач хранятся полуднем локального дня (как dueDate в tasks.js). */
const noon = (ms) => dayOf(ms) + 12 * 3600000;
const fmt = (ms, o = { day: 'numeric', month: 'short' }) => new Date(ms).toLocaleDateString('ru', o);
const fmtFull = (ms) => fmt(ms, { day: 'numeric', month: 'short', year: new Date(ms).getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
const isoOf = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const fromIso = (s) => { if (!s) return null; const [y, m, d] = s.split('-').map(Number); return y ? new Date(y, m - 1, d).getTime() : null; };
const plural = (n, one, few, many) => { const a = Math.abs(n) % 100, b = a % 10; return a > 10 && a < 20 ? many : b === 1 ? one : b >= 2 && b <= 4 ? few : many; };

/** Настройка вида, которая переживает перезагрузку (только в этом браузере). */
function usePref(key, def) {
  const [v, setV] = useState(() => { try { const x = localStorage.getItem(key); return x == null ? def : JSON.parse(x); } catch { return def; } });
  return [v, (n) => { setV(n); try { localStorage.setItem(key, JSON.stringify(n)); } catch {} }];
}

// MARK: - Раздел

export function PlanningView() {
  S.useData();
  useWorkspace();
  useInterval(() => S.pullChanges(), 60_000);
  const route = activeRoute();
  const project = route.id ? S.folder(route.id) : null;
  if (!project || project.type !== 'project') return html`<div class="empty-state">Проект недоступен или удалён</div>`;
  const space = S.space(project.spaceId);
  if (!space) return html`<div class="empty-state">Нет доступа к пространству проекта</div>`;
  return html`<${Planning} key=${project.id} project=${project} space=${space} tab=${route.tab === 'forecast' ? 'forecast' : 'gantt'} />`;
}

function Planning({ project, space, tab }) {
  const db = S.useData();
  const [openId, setOpenId] = useState(null);
  const readOnly = !!(space.shared && space.projectPermissions?.[project.id] === 'read');
  const tasks = db.tasks.filter((t) => t.spaceId === space.id && t.projectId === project.id);
  const current = tasks.find((t) => t.id === openId);
  const tabs = html`<div class="seg plan-tabs" aria-label="Сервис планирования">
    ${[['gantt', 'Гант', 'chart-gantt'], ['forecast', 'Прогноз', 'trending-up']].map(([id, title, icon]) => html`<button key=${id} class=${'seg-btn' + (tab === id ? ' on' : '')} aria-pressed=${tab === id}
      onClick=${() => replace({ type: 'planning', id: project.id, tab: id })}><${Icon} name=${icon} size=${15} /> ${title}</button>`)}</div>`;
  return html`<div class="scroll"><div class="tasks-view plan-view">
    <div class="tasks-head">
      <button class="icon-btn tasks-back" title="К задачам проекта" aria-label="К задачам проекта" onClick=${() => open({ type: 'tasks', id: project.id })}><${Icon} name="arrow-left" size=${18} /></button>
      <h1 class="tasks-title">Планирование</h1>
      <span class="plan-project ellipsis" title=${project.name}>${project.name}</span>
      <span class="grow"></span>
      <button class="btn" onClick=${() => open({ type: 'tasks', id: project.id })}><${Icon} name="list-checks" size=${15} /> Задачи</button>
    </div>
    ${tab === 'gantt'
      ? html`<${Gantt} project=${project} space=${space} tasks=${tasks} readOnly=${readOnly} tabs=${tabs} onOpen=${(t) => setOpenId(t.id)} />`
      : html`<${Forecast} project=${project} space=${space} tasks=${tasks} tabs=${tabs} />`}
    ${current ? html`<${TaskDrawer} key=${current.id} t=${current} space=${space} readOnly=${readOnly} close=${() => setOpenId(null)}
      onConvert=${(t) => { setOpenId(null); convertTask(t, space); }} onOpen=${(x) => (x.projectId === project.id ? setOpenId(x.id) : openTask(x))} />` : null}
  </div></div>`;
}

// MARK: - Модель Ганта

/** Собственный отрезок элемента [начало, конец] в днях; срок без начала — однодневная полоса. */
const ownSpan = (t) => { const a = t.start || t.due, b = t.due || t.start; return a ? [dayOf(Math.min(a, b)), dayOf(Math.max(a, b))] : null; };
/** Доля готовности листа: закрытые — целиком, в работе — половина. */
const leafProgress = (t) => { const c = W.categoryOf(t); return c === 'done' || c === 'closed' ? 1 : c === 'active' ? 0.5 : 0; };
/** Зависимости проекта в виде «предшественник → последователь»; owner — элемент, в котором хранится связь. */
function dependencies(tasks) {
  const ids = new Set(tasks.map((t) => t.id));
  const out = [];
  for (const t of tasks) for (const r of t.relations || []) {
    if (!ids.has(r.to)) continue;
    if (r.type === 'follows') out.push({ pred: r.to, succ: t.id, owner: t.id, rel: r });
    else if (r.type === 'blocks') out.push({ pred: t.id, succ: r.to, owner: t.id, rel: r });
  }
  return out;
}

const SCALES = {
  day: { px: 36, title: 'Дни' },
  week: { px: 18, title: 'Недели' },
  month: { px: 6, title: 'Месяцы' },
  quarter: { px: 2.4, title: 'Кварталы' },
};
const RH = 36;

/** Деления шкалы: верхний ряд (месяцы или годы) и нижний (дни, недели, месяцы, кварталы). */
function scaleUnits(scale, from, until) {
  const top = [], bottom = [];
  const months = [];
  for (let d = new Date(from); d.getTime() < until; d = new Date(d.getFullYear(), d.getMonth() + 1, 1)) months.push(Math.max(from, new Date(d.getFullYear(), d.getMonth(), 1).getTime()));
  if (scale === 'day' || scale === 'week') {
    for (const m of months) top.push({ at: m, label: fmt(m, { month: 'long', year: 'numeric' }) });
    if (scale === 'day') for (let d = from; d < until; d = addDays(d, 1)) {
      const wd = new Date(d).getDay();
      bottom.push({ at: d, label: new Date(d).getDate(), sub: ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'][wd], weekend: wd === 0 || wd === 6, today: d === dayOf(Date.now()) });
    }
    else for (let d = from; d < until; d = addDays(d, 7)) bottom.push({ at: d, label: `${new Date(d).getDate()}–${new Date(addDays(d, 6)).getDate()} ${fmt(addDays(d, 6), { month: 'short' }).replace('.', '')}` });
  } else {
    for (let y = new Date(from).getFullYear(); new Date(y, 0, 1).getTime() < until; y++) top.push({ at: Math.max(from, new Date(y, 0, 1).getTime()), label: String(y) });
    if (scale === 'month') for (const m of months) bottom.push({ at: m, label: fmt(m, { month: 'short' }).replace('.', '') });
    else for (const m of months) if (new Date(m).getMonth() % 3 === 0 || m === from) bottom.push({ at: m, label: ['I', 'II', 'III', 'IV'][Math.floor(new Date(m).getMonth() / 3)] + ' кв' });
  }
  return { top, bottom };
}

// MARK: - Гант

function Gantt({ project, space, tasks, readOnly, tabs, onOpen }) {
  const db = S.useData();
  const [scale, setScale] = usePref('saturn.plan.scale', 'week');
  const [hideDone, setHideDone] = usePref('saturn.plan.hideDone', false);
  const [showUndated, setShowUndated] = usePref('saturn.plan.undated', true);
  const [autoShift, setAutoShift] = usePref('saturn.plan.autoShift', true);
  const [collapsedList, setCollapsedList] = usePref('saturn.plan.collapsed.' + project.id, []);
  const collapsed = new Set(collapsedList);
  const [query, setQuery] = useState('');
  const [assignee, setAssignee] = useState(null);
  const [versionId, setVersionId] = useState(null);
  const [drag, setDrag] = useState(null); // { id, mode, s, e } — предпросмотр перетаскивания
  const [link, setLink] = useState(null); // { from, x1, y1, x2, y2 } — протягивание зависимости
  const scroller = useRef();
  const timeline = useRef();
  const px = (SCALES[scale] || SCALES.week).px;
  const today = dayOf(Date.now());
  const members = db.members[space.id] || [];
  const versions = (project.versions || []).filter((v) => v.date);

  // Видимые элементы: подходящие под фильтры и их родители (чтобы иерархия не рвалась).
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const q = query.trim().toLowerCase();
  const matches = (t) => (!hideDone || W.isOpen(t))
    && (!q || `${S.taskKey(t) || ''} ${t.title}`.toLowerCase().includes(q))
    && (assignee === null || (assignee === 'none' ? !t.assignee : t.assignee === assignee))
    && (!versionId || t.versionId === versionId);
  const kidsAll = new Map();
  for (const t of tasks) if (t.parentId && byId.has(t.parentId)) kidsAll.set(t.parentId, [...(kidsAll.get(t.parentId) || []), t]);
  const datedBelow = new Map();
  const hasDates = (t) => { if (datedBelow.has(t.id)) return datedBelow.get(t.id); datedBelow.set(t.id, false); const v = !!ownSpan(t) || (kidsAll.get(t.id) || []).some(hasDates); datedBelow.set(t.id, v); return v; };
  const visible = new Set();
  for (const t of tasks) {
    if (!matches(t) || (!showUndated && !hasDates(t))) continue;
    for (let x = t, guard = 0; x && !visible.has(x.id) && guard < 20; x = byId.get(x.parentId), guard++) visible.add(x.id);
  }
  const shown = tasks.filter((t) => visible.has(t.id));
  const kids = new Map();
  for (const t of shown) if (t.parentId && visible.has(t.parentId)) kids.set(t.parentId, [...(kids.get(t.parentId) || []), t]);

  // Отрезок с учётом предпросмотра; сводный — объединение своего и дочерних.
  const spanOf = (t) => (drag?.id === t.id ? [drag.s, drag.e] : ownSpan(t));
  const rollCache = new Map();
  const roll = (t) => {
    if (rollCache.has(t.id)) return rollCache.get(t.id);
    rollCache.set(t.id, { span: spanOf(t), done: leafProgress(t), n: 1 });
    const ch = kids.get(t.id) || kidsAll.get(t.id) || [];
    let span = spanOf(t), sum = 0, n = 0;
    for (const c of ch) {
      const r = roll(c);
      if (r.span) span = span ? [Math.min(span[0], r.span[0]), Math.max(span[1], r.span[1])] : r.span;
      sum += r.done * r.n; n += r.n;
    }
    const v = ch.length ? { span, done: n ? sum / n : 0, n, summary: true } : { span, done: leafProgress(t), n: 1 };
    rollCache.set(t.id, v);
    return v;
  };

  // Порядок: по началу внутри каждого уровня, свёрнутые ветки скрывают потомков.
  const startKey = (t) => roll(t).span?.[0] ?? Infinity;
  const ordered = W.treeOrder([...shown].sort((a, b) => startKey(a) - startKey(b) || (a.created || 0) - (b.created || 0)));
  const rows = [];
  let skipBelow = Infinity;
  for (const r of ordered) {
    if (r.depth > skipBelow) continue;
    skipBelow = Infinity;
    rows.push(r);
    if (collapsed.has(r.t.id) && kids.has(r.t.id)) skipBelow = r.depth;
  }
  const rowIndex = new Map(rows.map((r, i) => [r.t.id, i]));

  // Границы шкалы: все сроки, вехи и сегодня с запасом; начало — с понедельника или с первого числа месяца.
  const pts = [today, ...rows.flatMap(({ t }) => roll(t).span || []), ...versions.map((v) => dayOf(v.date))];
  let from = addDays(Math.min(...pts), scale === 'day' ? -7 : -14);
  from = scale === 'day' || scale === 'week' ? addDays(from, -((new Date(from).getDay() + 6) % 7)) : new Date(new Date(from).getFullYear(), new Date(from).getMonth() - (scale === 'quarter' ? new Date(from).getMonth() % 3 : 0), 1).getTime();
  let until = addDays(Math.max(...pts), scale === 'day' ? 21 : 60);
  if (diffDays(from, until) * px < 1600) until = addDays(from, Math.ceil(1600 / px));
  const width = Math.round(diffDays(from, until) * px);
  const x = (ms) => diffDays(from, ms) * px;
  const dayAt = (clientX) => addDays(from, Math.floor((clientX - timeline.current.getBoundingClientRect().left) / viewScale() / px));
  const units = scaleUnits(scale, from, until);

  // Зависимости и конфликты сроков.
  const deps = dependencies(tasks);
  const conflictOf = (d) => { const p = byId.get(d.pred), s = byId.get(d.succ); const ps = p && spanOf(p), ss = s && spanOf(s); return !!(ps && ss && W.isOpen(s) && ss[0] <= ps[1]); };
  const conflicted = new Set(deps.filter(conflictOf).map((d) => d.succ));
  const successors = (id) => deps.filter((d) => d.pred === id).map((d) => byId.get(d.succ)).filter(Boolean);

  const lateCount = tasks.filter((t) => W.isOpen(t) && t.due && dayOf(t.due) < today).length;
  const undatedCount = tasks.filter((t) => !ownSpan(t) && !(kidsAll.get(t.id) || []).length).length;

  // Сразу показываем сегодняшний день, а не начало шкалы.
  useEffect(() => { if (scroller.current) scroller.current.scrollLeft = Math.max(0, x(today) - 160); }, [scale, project.id]);
  const toToday = () => scroller.current?.scrollTo({ left: Math.max(0, x(today) - 160), behavior: 'smooth' });

  /** Последователи, которые начинаются не позже окончания предшественника, сдвигаются вправо с сохранением длительности. */
  const shiftAfter = (id, end, extra = null) => {
    const moved = new Map();
    const queue = [[id, end]];
    for (let guard = 0; queue.length && guard < 500; guard++) {
      const [pid, pend] = queue.shift();
      for (const s of pid === id && extra ? [...successors(pid), extra] : successors(pid)) {
        if (!W.isOpen(s) || kidsAll.has(s.id)) continue;
        const sp = moved.get(s.id) || ownSpan(s);
        if (!sp || sp[0] > pend) continue;
        const delta = diffDays(sp[0], pend) + 1;
        const ns = [addDays(sp[0], delta), addDays(sp[1], delta)];
        moved.set(s.id, ns);
        queue.push([s.id, ns[1]]);
      }
    }
    for (const [sid, [s, e]] of moved) S.updateTask(sid, { start: noon(s), due: noon(e) });
    if (moved.size) toast(`Сдвинуто последователей: ${moved.size}`);
  };

  const commit = (t, s, e) => {
    const sp = ownSpan(t);
    if (sp && sp[0] === s && sp[1] === e) return;
    S.updateTask(t.id, !t.start && t.due && s === e ? { due: noon(e) } : { start: noon(s), due: noon(e) });
    if (autoShift) shiftAfter(t.id, e);
  };

  /** Перетаскивание полосы: move — перенос, start/end — края, create — новая полоса на строке без дат. */
  const startDrag = (e, t, mode) => {
    if (e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    if (readOnly) { if (mode !== 'create') onOpen(t); return; }
    const sp = mode === 'create' ? [dayAt(e.clientX), dayAt(e.clientX)] : ownSpan(t);
    const st = { id: t.id, mode, x0: e.clientX, s0: sp[0], e0: sp[1], s: sp[0], e: sp[1], moved: mode === 'create' };
    setDrag(st);
    const move = (ev) => {
      const dd = Math.round((ev.clientX - st.x0) / viewScale() / px);
      if (Math.abs(ev.clientX - st.x0) > 3) st.moved = true;
      if (mode === 'move') { st.s = addDays(st.s0, dd); st.e = addDays(st.e0, dd); }
      else if (mode === 'start') st.s = Math.min(addDays(st.s0, dd), st.e0);
      else if (mode === 'end') st.e = Math.max(addDays(st.e0, dd), st.s0);
      else { const d = dayAt(ev.clientX); st.s = Math.min(st.s0, d); st.e = Math.max(st.s0, d); }
      setDrag({ ...st });
    };
    const up = () => {
      removeEventListener('pointermove', move); removeEventListener('pointerup', up);
      setDrag(null);
      if (!st.moved) { if (mode !== 'create') onOpen(t); return; }
      commit(t, st.s, st.e);
    };
    addEventListener('pointermove', move); addEventListener('pointerup', up);
  };

  /** Новая зависимость: «целевой элемент следует за исходным». */
  const addFollows = (succId, predId) => {
    const succ = byId.get(succId), pred = byId.get(predId);
    if (!succ || !pred || succId === predId) return;
    if (deps.some((d) => d.pred === predId && d.succ === succId)) return toast('Такая зависимость уже есть');
    const reach = new Set([succId]);
    for (let list = [succId], guard = 0; list.length && guard < 2000; guard++) {
      const id = list.pop();
      for (const s of successors(id)) { if (s.id === predId) return toast('Получится цикл зависимостей', true); if (!reach.has(s.id)) { reach.add(s.id); list.push(s.id); } }
    }
    S.updateTask(succId, { relations: [...(succ.relations || []), { type: 'follows', to: predId }] });
    toast(`${S.taskKey(succ) || succ.title} следует за ${S.taskKey(pred) || pred.title}`);
    const ps = ownSpan(pred);
    // Новой связи ещё нет в deps этой отрисовки — последователя передаём явно.
    if (autoShift && ps) shiftAfter(predId, ps[1], succ);
  };
  const startLink = (e, t) => {
    if (readOnly || e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    const box = timeline.current.getBoundingClientRect();
    const i = rowIndex.get(t.id), sp = spanOf(t);
    const st = { from: t.id, x1: x(sp[1]) + px, y1: i * RH + RH / 2, x2: (e.clientX - box.left) / viewScale(), y2: (e.clientY - box.top) / viewScale() };
    setLink(st);
    const move = (ev) => { const b = timeline.current.getBoundingClientRect(); setLink({ ...st, x2: (ev.clientX - b.left) / viewScale(), y2: (ev.clientY - b.top) / viewScale() }); };
    const up = (ev) => {
      removeEventListener('pointermove', move); removeEventListener('pointerup', up);
      setLink(null);
      const target = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('[data-task]')?.dataset.task;
      if (target && target !== t.id) addFollows(target, t.id);
    };
    addEventListener('pointermove', move); addEventListener('pointerup', up);
  };
  const removeDep = (e, d) => {
    const owner = byId.get(d.owner), p = byId.get(d.pred), s = byId.get(d.succ);
    menu(e, [
      { header: `${S.taskKey(s) || s.title} следует за ${S.taskKey(p) || p.title}` },
      { label: 'Открыть предшественника', icon: 'arrow-left', action: () => onOpen(p) },
      { label: 'Открыть последователя', icon: 'arrow-up-right', action: () => onOpen(s) },
      ...(readOnly ? [] : ['-', { label: 'Удалить зависимость', icon: 'trash-2', danger: true, action: () => S.updateTask(owner.id, { relations: (owner.relations || []).filter((r) => r !== d.rel) }) }]),
    ], { width: 260 });
  };

  const toggle = (id) => setCollapsedList(collapsed.has(id) ? collapsedList.filter((x) => x !== id) : [...collapsedList, id]);
  const parents = shown.filter((t) => kids.has(t.id)).map((t) => t.id);
  const who = (id) => members.find((m) => m.id === id);
  const assigneeLabel = assignee === 'none' ? 'Без исполнителя' : assignee ? (who(assignee)?.name || who(assignee)?.email || 'Участник') : 'Исполнитель';
  const versionLabel = versionId ? (W.version(project, versionId)?.name || 'Версия') : 'Версия';
  const more = (e) => menu(e.currentTarget, [
    { label: 'Скрыть закрытые', icon: 'eye-off', key: hideDone ? '✓' : undefined, action: () => setHideDone(!hideDone) },
    { label: 'Показывать элементы без дат', icon: 'calendar', key: showUndated ? '✓' : undefined, action: () => setShowUndated(!showUndated) },
    { label: 'Сдвигать последователей', icon: 'arrow-up-right', key: autoShift ? '✓' : undefined, action: () => setAutoShift(!autoShift) },
    '-',
    { label: 'Свернуть всё', icon: 'chevrons-down-up', action: () => setCollapsedList(parents) },
    { label: 'Развернуть всё', icon: 'chevrons-up-down', action: () => setCollapsedList([]) },
  ], { align: 'end', width: 260 });

  // Стрелки зависимостей: от конца предшественника к началу последователя, с обходом, если места мало.
  const arrows = deps.map((d) => {
    const pi = rowIndex.get(d.pred), si = rowIndex.get(d.succ);
    if (pi == null || si == null) return null;
    const ps = roll(byId.get(d.pred)).span, ss = roll(byId.get(d.succ)).span;
    if (!ps || !ss) return null;
    const x1 = x(ps[1]) + px, y1 = pi * RH + RH / 2, x2 = x(ss[0]), y2 = si * RH + RH / 2;
    const path = x2 - x1 >= 16
      ? `M${x1} ${y1} H${x1 + 8} V${y2} H${x2 - 1}`
      : `M${x1} ${y1} H${x1 + 8} V${y1 + (y2 > y1 ? RH / 2 : -RH / 2)} H${x2 - 10} V${y2} H${x2 - 1}`;
    return { d, path, bad: conflictOf(d) };
  }).filter(Boolean);

  const bar = (t, depth) => {
    const r = roll(t);
    if (!r.span) {
      return readOnly ? null : html`<span class="plan-hint">${drag?.id === t.id ? '' : 'Протяните, чтобы запланировать'}</span>`;
    }
    const [s, e] = r.span;
    const left = x(s), w = Math.max(px, x(e) - left + px);
    const open_ = W.isOpen(t);
    const late = open_ && t.due && dayOf(t.due) < today;
    const color = W.typeMeta(W.typeOf(t), project).color;
    const tip = `${S.taskKey(t) || ''} ${t.title}\n${fmtFull(s)} — ${fmtFull(e)} · ${diffDays(s, e) + 1} ${plural(diffDays(s, e) + 1, 'день', 'дня', 'дней')}\n${W.statusTitle(W.statusOf(t), W.typeOf(t), project)} · готово ${Math.round(r.done * 100)}%${late ? ' · просрочено' : ''}${conflicted.has(t.id) ? ' · начинается раньше предшественника' : ''}`;
    const label = html`<span class="plan-bar-label" style=${{ left: left + w + (r.summary ? 10 : 8) + 'px' }}>${t.title}${t.assignee && who(t.assignee) ? html` · <span class="faint">${who(t.assignee).name || who(t.assignee).email}</span>` : null}</span>`;
    if (r.summary) {
      return html`<button class=${'plan-sum' + (open_ ? '' : ' done')} style=${{ left: left + 'px', width: w + 'px', '--tc': color }} title=${tip + '\nСроки складываются из дочерних элементов'} onClick=${() => onOpen(t)}>
        <i style=${{ width: r.done * 100 + '%' }}></i></button>${label}`;
    }
    if (W.typeOf(t) === 'release' && s === e) {
      return html`<button class=${'plan-ms-item' + (open_ ? '' : ' done') + (late ? ' late' : '')} style=${{ left: left + px / 2 + 'px', '--tc': color }} title=${tip} data-bar=${t.id}
        onPointerDown=${(ev) => startDrag(ev, t, 'move')}></button>${label}`;
    }
    const cls = 'plan-bar' + (open_ ? '' : ' done') + (late ? ' late' : '') + (conflicted.has(t.id) ? ' conflict' : '') + (drag?.id === t.id ? ' dragging' : '') + (readOnly ? ' ro' : '');
    return html`<div class=${cls} style=${{ left: left + 'px', width: w + 'px', '--tc': color }} title=${tip} data-bar=${t.id}
        onPointerDown=${(ev) => startDrag(ev, t, 'move')}>
        <i class="plan-bar-fill" style=${{ width: r.done * 100 + '%' }}></i>
        ${readOnly ? null : html`<span class="plan-h l" onPointerDown=${(ev) => startDrag(ev, t, 'start')}></span><span class="plan-h r" onPointerDown=${(ev) => startDrag(ev, t, 'end')}></span>
        <span class="plan-link" title="Протяните к другому элементу — он будет следовать за этим" onPointerDown=${(ev) => startLink(ev, t)}></span>`}
      </div>${drag?.id === t.id ? html`<span class="plan-drag-dates" style=${{ left: left + 'px' }}>${fmt(s)} — ${fmt(e)}</span>` : label}`;
  };

  const head = html`<div class="plan-thead">
    <div class="plan-left plan-cols"><span class="c-name">Элемент</span><span class="c-who">Исп.</span><span class="c-date">Начало</span><span class="c-date">Срок</span><span class="c-pct">%</span></div>
    <div class="plan-scale" style=${{ width: width + 'px' }}>
      <div class="plan-scale-top">${units.top.map((u) => html`<span key=${u.at} style=${{ left: x(u.at) + 'px' }}>${u.label}</span>`)}</div>
      <div class="plan-scale-bottom">${units.bottom.map((u) => html`<span key=${u.at} class=${(u.weekend ? 'we' : '') + (u.today ? ' now' : '')} style=${{ left: x(u.at) + 'px', width: scale === 'day' ? px + 'px' : undefined }}>${u.label}${u.sub ? html`<small>${u.sub}</small>` : null}</span>`)}</div>
      ${versions.length ? html`<div class="plan-scale-ms">${versions.map((v) => html`<span key=${v.id} class=${'plan-ver' + (v.status === 'closed' ? ' closed' : '') + (versionId === v.id ? ' on' : '')} style=${{ left: x(dayOf(v.date)) + px / 2 + 'px' }}
          title=${`${v.name} · ${fmtFull(v.date)}${v.status === 'closed' ? ' · закрыта' : ''}`} onClick=${() => setVersionId(versionId === v.id ? null : v.id)}><i></i><b>${v.name}</b></span>`)}</div>` : null}
    </div>
  </div>`;

  return html`<div class="plan-gantt-wrap">
    <div class="task-toolbar-wrap"><div class="task-toolbar plan-toolbar">
      ${tabs}
      <label class="task-search plan-search"><${Icon} name="search" size=${15} /><input value=${query} placeholder="Найти элемент" aria-label="Найти элемент" onInput=${(e) => setQuery(e.target.value)} />
        ${query ? html`<button class="icon-btn" title="Очистить" onClick=${() => setQuery('')}><${Icon} name="x" size=${12} /></button>` : null}</label>
      <button class=${'btn task-filter-btn' + (assignee !== null ? ' on' : '')} onClick=${(e) => menu(e.currentTarget, [
        { label: 'Все исполнители', icon: 'users', action: () => setAssignee(null) }, '-',
        { label: 'Без исполнителя', icon: 'user', action: () => setAssignee('none') },
        ...(members.length ? ['-'] : []), ...members.map((m) => ({ label: m.name || m.email, icon: html`<${MemberAvatar} user=${m} size=${18} />`, action: () => setAssignee(m.id) }))])}>
        <${Icon} name="user" size=${14} /> <span class="ellipsis">${assigneeLabel}</span><${Icon} name="chevron-down" size=${13} /></button>
      ${(project.versions || []).length ? html`<button class=${'btn task-filter-btn' + (versionId ? ' on' : '')} onClick=${(e) => menu(e.currentTarget, [
        { label: 'Все версии', icon: 'layers', action: () => setVersionId(null) }, '-',
        ...(project.versions || []).map((v) => ({ label: v.name + (v.date ? ' · ' + fmtFull(v.date) : ''), icon: 'bookmark', action: () => setVersionId(v.id) }))])}>
        <${Icon} name="bookmark" size=${14} /> <span class="ellipsis">${versionLabel}</span><${Icon} name="chevron-down" size=${13} /></button>` : null}
      <span class="grow"></span>
      <div class="seg" aria-label="Масштаб">${Object.entries(SCALES).map(([id, s]) => html`<button key=${id} class=${'seg-btn' + (scale === id ? ' on' : '')} aria-pressed=${scale === id} onClick=${() => setScale(id)}>${s.title}</button>`)}</div>
      <button class="btn" title="Прокрутить к сегодняшнему дню" onClick=${toToday}><${Icon} name="crosshair" size=${14} /> Сегодня</button>
      <button class="btn tasks-more" title="Параметры диаграммы" aria-label="Параметры диаграммы" onClick=${more}><${Icon} name="ellipsis" size=${16} /></button>
    </div></div>
    <div class="plan-stats">
      <span><b>${rows.length}</b> ${plural(rows.length, 'элемент', 'элемента', 'элементов')}</span>
      ${lateCount ? html`<span class="bad"><b>${lateCount}</b> просрочено</span>` : null}
      ${conflicted.size ? html`<span class="bad"><b>${conflicted.size}</b> ${plural(conflicted.size, 'конфликт', 'конфликта', 'конфликтов')} зависимостей</span>` : null}
      ${undatedCount ? html`<span><b>${undatedCount}</b> без дат</span>` : null}
      <span class="grow"></span>
      ${readOnly ? html`<span class="faint">Только просмотр</span>` : html`<span class="faint plan-help">Полоса — перенос · края — начало и срок · точка справа — зависимость</span>`}
    </div>
    ${!tasks.length ? html`<div class="empty-state">В проекте пока нет задач — создайте их в разделе «Задачи», и они появятся на диаграмме</div>` : html`
    <div class="plan-gantt" ref=${scroller}>
      <div class="plan-inner" style=${{ width: `calc(var(--lw) + ${width}px)` }}>
        ${head}
        <div class="plan-body" style=${{ height: Math.max(rows.length, 1) * RH + 'px' }}>
          <div class=${'plan-timeline s-' + scale} ref=${timeline} style=${{ width: width + 'px', '--px': px + 'px' }}>
            ${units.bottom.map((u) => html`<i key=${u.at} class="plan-grid-line" style=${{ left: x(u.at) + 'px' }}></i>`)}
            ${versions.map((v) => html`<i key=${v.id} class=${'plan-ver-line' + (v.status === 'closed' ? ' closed' : '')} style=${{ left: x(dayOf(v.date)) + px / 2 + 'px' }}></i>`)}
            <i class="plan-today" style=${{ left: x(today) + px / 2 + 'px' }} title="Сегодня"></i>
            <svg class="plan-arrows" width=${width} height=${rows.length * RH}>
              <defs>
                <marker id="plan-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0 8 4 0 8z" fill="var(--plan-arrow)" /></marker>
                <marker id="plan-arrow-bad" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0 8 4 0 8z" fill="var(--danger)" /></marker>
              </defs>
              ${arrows.map((a) => html`<g key=${a.d.owner + a.d.rel.type + a.d.rel.to} class=${a.bad ? 'bad' : ''}>
                <path class="plan-arrow" d=${a.path} marker-end=${a.bad ? 'url(#plan-arrow-bad)' : 'url(#plan-arrow)'} />
                <path class="plan-arrow-hit" d=${a.path} onClick=${(e) => removeDep(e, a.d)}><title>${a.bad ? 'Последователь начинается раньше, чем закончится предшественник' : 'Зависимость «окончание → начало»'}</title></path></g>`)}
              ${link ? html`<path class="plan-arrow drawing" d=${`M${link.x1} ${link.y1} L${link.x2} ${link.y2}`} marker-end="url(#plan-arrow)" />` : null}
            </svg>
          </div>
          ${rows.map(({ t, depth }, i) => {
            const r = roll(t), has = kids.has(t.id), sp = ownSpan(t);
            return html`<div key=${t.id} class=${'plan-row' + (W.isOpen(t) ? '' : ' is-done') + (link && link.from !== t.id ? ' link-target' : '')} data-task=${t.id} style=${{ top: i * RH + 'px' }}>
              <div class="plan-left plan-cols">
                <span class="c-name" style=${{ paddingLeft: 6 + depth * 16 + 'px' }}>
                  ${has ? html`<button class=${'plan-fold' + (collapsed.has(t.id) ? ' shut' : '')} aria-label=${collapsed.has(t.id) ? 'Развернуть' : 'Свернуть'} onClick=${() => toggle(t.id)}><${Icon} name="chevron-down" size=${13} /></button>` : html`<span class="plan-fold-gap"></span>`}
                  <${W.TypeBadge} t=${t} />
                  <button class="plan-name" title=${t.title} onClick=${() => onOpen(t)}>${S.taskKey(t) ? html`<span class="task-key">${S.taskKey(t)}</span>` : null}<span class="ellipsis">${t.title}</span></button>
                </span>
                <span class="c-who">${t.assignee && who(t.assignee) ? html`<${MemberAvatar} user=${who(t.assignee)} size=${20} />` : null}</span>
                <span class="c-date">${sp && t.start ? fmt(sp[0]) : html`<span class="faint">—</span>`}</span>
                <span class=${'c-date' + (W.isOpen(t) && t.due && dayOf(t.due) < today ? ' late' : '')}>${t.due ? fmt(t.due) : r.summary && r.span ? html`<span class="faint">${fmt(r.span[1])}</span>` : html`<span class="faint">—</span>`}</span>
                <span class="c-pct">${Math.round(r.done * 100)}</span>
              </div>
              <div class=${'plan-track' + (!r.span && !readOnly && !has ? ' empty' : '')} style=${{ width: width + 'px' }}
                onPointerDown=${!r.span && !readOnly && !has ? (e) => startDrag(e, t, 'create') : null}>${bar(t, depth)}</div>
            </div>`;
          })}
        </div>
      </div>
    </div>`}
  </div>`;
}

// MARK: - Прогноз

const closedCat = (c) => c === 'done' || c === 'closed';
/** Моменты, когда элемент закрывался и переоткрывался: [время, закрыт ли после него]. */
function transitions(t, project) {
  const created = t.created || (t.history || []).find((e) => e.type === 'created')?.at || Date.now();
  const ev = (t.history || []).filter((e) => e.type === 'status' && e.at).sort((a, b) => a.at - b.at);
  const out = [];
  let closed = false;
  if (ev.length && closedCat(W.statusMeta(ev[0].from, project).cat)) { closed = true; out.push([created, true]); }
  for (const e of ev) { const c = closedCat(W.statusMeta(e.to, project).cat); if (c !== closed) { out.push([e.at, c]); closed = c; } }
  const now = !W.isOpen(t);
  if (now !== closed) out.push([ev.length ? ev[ev.length - 1].at : t.updated || created, now]);
  return { created, out };
}

/** Детерминированный генератор (mulberry32): прогноз не «прыгает» между перерисовками в течение дня. */
function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const hash = (s) => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; };
const quantile = (arr, q) => { const v = arr.filter(Number.isFinite).sort((a, b) => a - b); if (v.length < arr.length * q) return Infinity; return v[Math.min(v.length - 1, Math.floor(arr.length * q))]; };

const RUNS = 500;
const HORIZON = 730;

/** История по дням и прогноз Монте-Карло. */
function computeForecast(items, project, windowDays, target) {
  const today = dayOf(Date.now());
  if (!items.length) return null;
  const tr = items.map((t) => transitions(t, project));
  let start = dayOf(Math.min(...tr.map((x) => x.created)));
  if (diffDays(start, today) < 14) start = addDays(today, -14);
  const n = diffDays(start, today) + 1;
  const scopeD = new Array(n + 1).fill(0), closedD = new Array(n + 1).fill(0);
  for (const { created, out } of tr) {
    scopeD[Math.max(0, Math.min(n - 1, diffDays(start, created)))]++;
    for (const [at, c] of out) closedD[Math.max(0, Math.min(n - 1, diffDays(start, at)))] += c ? 1 : -1;
  }
  const days = [];
  let sc = 0, cl = 0;
  for (let i = 0; i < n; i++) { sc += scopeD[i]; cl += closedD[i]; days.push({ at: addDays(start, i), scope: sc, closed: Math.max(0, Math.min(sc, cl)) }); }
  const last = days[n - 1];
  const w = Math.min(windowDays, n - 1);
  const daily = [];
  for (let i = n - w; i < n; i++) daily.push(days[i].closed - days[i - 1].closed);
  const velocity = w ? (last.closed - days[n - 1 - w].closed) / w : 0;
  const growth = w ? (last.scope - days[n - 1 - w].scope) / w : 0;
  const remaining = last.scope - last.closed;
  const targetIdx = target ? diffDays(today, target) : null;

  // Монте-Карло: каждый будущий день закрывается столько, сколько в случайно выбранный день окна.
  const finish = [], atTarget = [];
  const len = HORIZON;
  const mean = new Array(len).fill(0);
  const samples = [];
  const canClose = daily.some((d) => d > 0);
  if (remaining > 0 && canClose) {
    const rand = rng(hash(project.id + ':' + today + ':' + windowDays));
    for (let r = 0; r < RUNS; r++) {
      let rem = remaining, done = -1;
      const path = r < 14 ? [last.closed] : null;
      for (let d = 1; d < HORIZON && (rem > 0 || d < len); d++) {
        if (rem > 0) { rem = Math.min(remaining, rem - daily[Math.floor(rand() * daily.length)]); if (rem <= 0) { rem = 0; done = d; } }
        if (d < len) { mean[d] += last.scope - rem; path?.push(last.scope - rem); if (targetIdx === d) atTarget.push(last.scope - rem); }
      }
      finish.push(done < 0 ? Infinity : done);
      if (path) samples.push(path);
    }
    for (let d = 1; d < len; d++) mean[d] /= RUNS;
  }
  mean[0] = last.closed;
  const forecast = remaining <= 0 ? { done: true } : !canClose ? { none: true } : {
    mean, samples,
    p50: quantile(finish, 0.5), p85: quantile(finish, 0.85),
    probAt: (d) => finish.filter((f) => f <= d).length / RUNS,
    atTarget: atTarget.length ? atTarget.reduce((a, b) => a + b, 0) / atTarget.length : null,
  };
  return { start, today, days, last, velocity, growth, remaining, window: w, forecast, targetIdx };
}

function Forecast({ project, space, tasks, tabs }) {
  const [windowDays, setWindowDays] = usePref('saturn.plan.fcWindow', 28);
  const [mode, setMode] = usePref('saturn.plan.fcMode', 'count');
  const [epics, setEpics] = usePref('saturn.plan.fcEpics', false);
  const [versionId, setVersionId] = useState(null);
  const [targetIso, setTargetIso] = usePref('saturn.plan.target.' + project.id, '');
  const [day, setDay] = useState(dayOf(Date.now()));
  useInterval(() => { const d = dayOf(Date.now()); if (d !== day) setDay(d); }, 60_000);
  const box = useRef();
  const [w, setW] = useState(900);
  useEffect(() => {
    if (!box.current) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(320, Math.round(e.contentRect.width))));
    ro.observe(box.current);
    return () => ro.disconnect();
  }, []);
  const [hover, setHover] = useState(null);

  const today = day;
  const version = versionId ? W.version(project, versionId) : null;
  const items = tasks.filter((t) => (epics || W.typeOf(t) !== 'epic') && (!versionId || t.versionId === versionId));
  // Целевая дата: выбранная вручную, иначе дата выбранной версии, ближайшей открытой версии или самый поздний срок.
  const autoTarget = (() => {
    if (version?.date) return dayOf(version.date);
    const v = (project.versions || []).filter((x) => x.date && x.status !== 'closed' && dayOf(x.date) >= today).sort((a, b) => a.date - b.date)[0];
    if (v) return dayOf(v.date);
    const dues = items.filter((t) => W.isOpen(t) && t.due && dayOf(t.due) > today).map((t) => dayOf(t.due));
    return dues.length ? Math.max(...dues) : addDays(today, 30);
  })();
  const target = Math.max(today, fromIso(targetIso) || autoTarget);
  // Прогноз дорогой (сотни прогонов) — пересчитываем только при изменении задач, параметров или дня, а не при наведении.
  const sig = items.map((t) => `${t.id}:${t.status}:${t.done ? 1 : 0}:${(t.history || []).length}:${t.created}`).join('|');
  const data = useMemo(() => computeForecast(items, project, windowDays, target), [sig, project.id, (project.statuses || []).length, windowDays, target, day]);

  const toolbar = html`<div class="task-toolbar-wrap"><div class="task-toolbar plan-toolbar">
    ${tabs}
    ${(project.versions || []).length ? html`<button class=${'btn task-filter-btn' + (versionId ? ' on' : '')} onClick=${(e) => menu(e.currentTarget, [
      { label: 'Все элементы проекта', icon: 'layers', action: () => setVersionId(null) }, '-',
      ...(project.versions || []).map((v) => ({ label: v.name + (v.date ? ' · ' + fmtFull(v.date) : ''), icon: 'bookmark', action: () => { setVersionId(v.id); setTargetIso(''); } }))])}>
      <${Icon} name="bookmark" size=${14} /> <span class="ellipsis">${version ? version.name : 'Все версии'}</span><${Icon} name="chevron-down" size=${13} /></button>` : null}
    <label class="btn task-filter-btn plan-target" title="Дата, к которой нужно закрыть задачи"><${Icon} name="flag" size=${14} /> Цель
      <input type="date" value=${isoOf(target)} min=${isoOf(today)} aria-label="Целевая дата" onChange=${(e) => setTargetIso(e.target.value)} />
      ${targetIso ? html`<button class="icon-btn" title="Вернуть дату по версии или срокам" aria-label="Сбросить целевую дату" onClick=${(e) => { e.preventDefault(); setTargetIso(''); }}><${Icon} name="x" size=${11} /></button>` : null}</label>
    <span class="grow"></span>
    <div class="seg" aria-label="Скорость по последним">${[[14, '2 нед'], [28, '4 нед'], [56, '8 нед']].map(([d, t]) => html`<button key=${d} class=${'seg-btn' + (windowDays === d ? ' on' : '')} title=${`Скорость закрытия по последним ${d} дням`} onClick=${() => setWindowDays(d)}>${t}</button>`)}</div>
    <div class="seg" aria-label="Единицы">${[['count', 'Штуки'], ['pct', '%']].map(([id, t]) => html`<button key=${id} class=${'seg-btn' + (mode === id ? ' on' : '')} onClick=${() => setMode(id)}>${t}</button>`)}</div>
    <button class="btn tasks-more" title="Параметры прогноза" aria-label="Параметры прогноза" onClick=${(e) => menu(e.currentTarget, [
      { label: 'Учитывать сборники', icon: 'zap', key: epics ? '✓' : undefined, action: () => setEpics(!epics) }], { align: 'end', width: 240 })}><${Icon} name="ellipsis" size=${16} /></button>
  </div></div>`;

  if (!data) return html`<div class="plan-fc-wrap">${toolbar}<div class="empty-state">Нет элементов для прогноза — создайте задачи в проекте</div></div>`;

  const { days, last, forecast: fc } = data;
  const pct = (v, scope) => (scope ? Math.round((v / scope) * 100) : 0);
  const val = (v, scope) => (mode === 'pct' ? (scope ? (v / scope) * 100 : 0) : v);

  // Горизонт графика: история, сегодня, цель и дата завершения с вероятностью 85 %.
  const finite = (d) => Number.isFinite(d) && d < HORIZON;
  const ends = [diffDays(data.start, target), days.length - 1];
  if (fc.p85 != null && finite(fc.p85)) ends.push(days.length - 1 + fc.p85);
  else if (fc.p50 != null && finite(fc.p50)) ends.push(days.length - 1 + fc.p50);
  const total = Math.max(...ends) + Math.max(5, Math.round(Math.max(...ends) * 0.06));
  const H = 340, padL = 44, padR = 24, padT = 46, padB = 58;
  const iw = w - padL - padR, ih = H - padT - padB;
  const maxY = mode === 'pct' ? 100 : Math.max(4, Math.ceil(Math.max(...days.map((d) => d.scope)) * 1.12));
  const X = (i) => padL + (i / total) * iw;
  const Y = (v) => padT + ih - (v / maxY) * ih;
  const t0 = days.length - 1;
  const line = (pts) => pts.map(([i, v], k) => `${k ? 'L' : 'M'}${X(i).toFixed(1)} ${Y(v).toFixed(1)}`).join(' ');
  const histClosed = line(days.map((d, i) => [i, val(d.closed, d.scope)]));
  const histOpen = line(days.map((d, i) => [i, val(d.scope - d.closed, d.scope)]));
  const histScope = mode === 'pct' ? null : line(days.map((d, i) => [i, d.scope]));
  const fcLen = fc.mean ? Math.min(fc.mean.length, total - t0 + 1) : 0;
  const fcClosed = fcLen ? line(fc.mean.slice(0, fcLen).map((v, d) => [t0 + d, val(v, last.scope)])) : null;
  const fcOpen = fcLen ? line(fc.mean.slice(0, fcLen).map((v, d) => [t0 + d, val(last.scope - v, last.scope)])) : null;
  const fan = fcLen ? fc.samples.map((p) => line(p.slice(0, fcLen).map((v, d) => [t0 + d, val(v, last.scope)]))) : [];

  // Значение «закрыто» на день i: история или средняя линия прогноза.
  const closedAt = (i) => (i <= t0 ? days[i].closed : fc.done ? last.closed : fc.mean ? fc.mean[Math.min(fc.mean.length - 1, i - t0)] : last.closed);
  const scopeAt = (i) => (i <= t0 ? days[i].scope : last.scope);

  // Вехи-маркеры (как на эталоне): точки на линии «закрыто» с выносом к оси дат.
  const marks = [];
  const addMark = (i, title) => { if (i >= 0 && i <= total && !marks.some((m) => Math.abs(X(m.i) - X(i)) < 64)) marks.push({ i, title }); };
  addMark(t0, 'Сегодня');
  addMark(diffDays(data.start, target), 'Цель');
  if (fc.p50 != null && finite(fc.p50)) addMark(t0 + fc.p50, 'Завершение (50%)');
  for (const v of project.versions || []) if (v.date) addMark(diffDays(data.start, v.date), v.name);
  for (let i = 0; i < t0; i += Math.max(7, Math.round(t0 / 4))) addMark(i, '');
  marks.sort((a, b) => a.i - b.i);

  // Подписи осей.
  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((k) => Math.round(maxY * k));
  const months = [];
  for (let d = new Date(data.start); d.getTime() <= addDays(data.start, total); d = new Date(d.getFullYear(), d.getMonth() + 1, 1)) {
    const at = Math.max(data.start, new Date(d.getFullYear(), d.getMonth(), 1).getTime());
    months.push({ i: diffDays(data.start, at), label: fmt(at, { month: 'short' }).replace('.', '') });
  }

  const onMove = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    const i = Math.round((((e.clientX - r.left) / viewScale() - padL) / iw) * total);
    setHover(i >= 0 && i <= total ? i : null);
  };
  const hi = hover;
  const tip = hi == null ? null : (() => {
    const sc = scopeAt(hi), cl = closedAt(hi), future = hi > t0;
    return { at: addDays(data.start, hi), sc, cl: Math.round(cl), op: Math.round(sc - cl), future, prob: future && fc.probAt ? fc.probAt(hi - t0) : null };
  })();

  // Итог к цели.
  const targetIdx = data.targetIdx;
  const prob = fc.done ? 1 : fc.probAt ? fc.probAt(targetIdx) : 0;
  const expected = fc.done ? last.closed : fc.atTarget != null ? fc.atTarget : targetIdx === 0 ? last.closed : null;
  const verdict = fc.done ? { cls: 'ok', text: 'Всё закрыто' }
    : fc.none ? { cls: 'bad', text: 'Нет закрытий' }
    : prob >= 0.85 ? { cls: 'ok', text: 'Успеваем' } : prob >= 0.5 ? { cls: 'warn', text: 'Есть риск' } : { cls: 'bad', text: 'Не успеваем' };
  const at = (d) => (finite(d) ? fmtFull(addDays(today, d)) : 'больше 2 лет');

  // Закрыто по типам (как «здоровье ячеек» на эталоне).
  const byType = new Map();
  for (const t of items) { const k = W.typeOf(t); const v = byType.get(k) || { all: 0, closed: 0 }; v.all++; if (!W.isOpen(t)) v.closed++; byType.set(k, v); }

  return html`<div class="plan-fc-wrap">
    ${toolbar}
    <div class="plan-fc" ref=${box}>
      <div class="plan-fc-title">
        <div><b>Закрытые и открытые элементы</b> <span>/ ${mode === 'pct' ? 'в процентах от объёма' : 'по дням'}</span></div>
        <div><b>Прогноз</b> <span>/ Монте-Карло по скорости за ${data.window} ${plural(data.window, 'день', 'дня', 'дней')}</span></div>
      </div>
      <svg class="plan-fc-chart" width=${w} height=${H} onMouseMove=${onMove} onMouseLeave=${() => setHover(null)} role="img" aria-label="График закрытых и открытых элементов с прогнозом">
        ${yTicks.map((v) => html`<g key=${'y' + v}><line class="fc-grid" x1=${padL} x2=${w - padR} y1=${Y(v)} y2=${Y(v)} /><text class="fc-ytick" x=${padL - 8} y=${Y(v) + 4}>${v}${mode === 'pct' ? '%' : ''}</text></g>`)}
        <rect class="fc-future" x=${X(t0)} y=${padT} width=${Math.max(0, X(total) - X(t0))} height=${ih} />
        ${fan.map((d, k) => html`<path key=${'f' + k} class="fc-fan" d=${d} />`)}
        ${histScope ? html`<path class="fc-scope" d=${histScope} /><line class="fc-scope fc-dash" x1=${X(t0)} x2=${X(total)} y1=${Y(last.scope)} y2=${Y(last.scope)} />` : null}
        <path class="fc-open" d=${histOpen} />
        ${fcOpen ? html`<path class="fc-open fc-dash" d=${fcOpen} />` : null}
        <path class="fc-closed" d=${histClosed} />
        ${fcClosed ? html`<path class="fc-closed fc-mean" d=${fcClosed} />` : null}
        <line class="fc-axis" x1=${padL} x2=${w - padR} y1=${padT + ih} y2=${padT + ih} />
        ${months.map((m) => html`<g key=${'m' + m.i}><line class="fc-tick" x1=${X(m.i)} x2=${X(m.i)} y1=${padT + ih} y2=${padT + ih + 5} /></g>`)}
        ${marks.map((m, k) => {
          const sc = scopeAt(m.i), v = val(closedAt(m.i), sc), x = X(m.i), y = Y(v), label = mode === 'pct' ? `${Math.round(v)}%` : `${Math.round(closedAt(m.i))} · ${pct(closedAt(m.i), sc)}%`;
          return html`<g key=${'k' + m.i} class=${'fc-mark' + (m.i > t0 ? ' future' : '') + (m.title === 'Сегодня' ? ' now' : '')}>
            <line class="fc-drop" x1=${x} x2=${x} y1=${y + 6} y2=${padT + ih} />
            <circle class="fc-dot-bottom" cx=${x} cy=${padT + ih} r="2.5" />
            <circle class="fc-ring" cx=${x} cy=${y} r="6" />
            <text class="fc-num" x=${x} y=${y - 13}>${k + 1}</text>
            <text class="fc-val" x=${x} y=${padT + ih + 22}>${label}</text>
            <text class="fc-date" x=${x} y=${padT + ih + 38}>${m.title ? m.title + ' · ' : ''}${fmt(addDays(data.start, m.i))}</text>
          </g>`;
        })}
        ${hi != null ? html`<line class="fc-hover" x1=${X(hi)} x2=${X(hi)} y1=${padT} y2=${padT + ih} />
          <circle class="fc-hover-dot c" cx=${X(hi)} cy=${Y(val(closedAt(hi), scopeAt(hi)))} r="4" />
          <circle class="fc-hover-dot o" cx=${X(hi)} cy=${Y(val(scopeAt(hi) - closedAt(hi), scopeAt(hi)))} r="4" />` : null}
      </svg>
      ${tip ? html`<div class="fc-tip" style=${{ left: Math.min(w - 230, Math.max(8, X(hi) + 12)) + 'px' }}>
        <b>${fmtFull(tip.at)}${tip.future ? ' · прогноз' : ''}</b>
        <span><i class="c"></i>Закрыто ${tip.future ? '≈' : ''}${tip.cl} · ${pct(tip.cl, tip.sc)}%</span>
        <span><i class="o"></i>Открыто ${tip.future ? '≈' : ''}${tip.op} · ${pct(tip.op, tip.sc)}%</span>
        <span class="muted">Объём ${tip.sc}</span>
        ${tip.prob != null ? html`<span class="muted">Шанс закрыть всё к этой дате: ${Math.round(tip.prob * 100)}%</span>` : null}
      </div>` : null}
      <div class="plan-fc-legend">
        <span><i class="c"></i>Закрыто</span><span><i class="o"></i>Открыто</span>${mode === 'count' ? html`<span><i class="s"></i>Объём</span>` : null}
        <span><i class="m"></i>Средняя линия прогноза</span><span><i class="f"></i>Возможные исходы</span>
        <span class="grow"></span><span class="fc-updated">Пересчитано ${fmt(today, { day: 'numeric', month: 'long' })} · по истории статусов</span>
      </div>
      <div class="plan-fc-bottom">
        <section>
          <div class="plan-fc-title"><div><b>Закрыто по типам</b> <span>/ в процентах</span></div></div>
          ${[...byType.entries()].sort((a, b) => b[1].all - a[1].all).map(([k, v]) => html`<div key=${k} class="fc-bar-row">
            <span class="ellipsis">${W.typeMeta(k, project).plural}</span>
            <span class="fc-bar"><i style=${{ width: pct(v.closed, v.all) + '%' }}></i></span>
            <span class="fc-bar-v">${pct(v.closed, v.all)}% · ${v.closed}/${v.all}</span></div>`)}
        </section>
        <section>
          <div class="plan-fc-title"><div><b>Сейчас</b> <span>/ ${fmtFull(today)}</span></div></div>
          <div class="fc-kpis">
            <div><b>${last.scope - last.closed}</b><span>Открыто</span></div>
            <div><b>${last.closed}</b><span>Закрыто</span></div>
            <div><b>${last.scope}</b><span>Всего</span></div>
            <div><b>${data.velocity >= 0.95 ? data.velocity.toFixed(1).replace('.0', '') : (data.velocity * 7).toFixed(1).replace('.0', '')}</b><span>${data.velocity >= 0.95 ? 'в день' : 'в неделю'}</span></div>
          </div>
        </section>
        <section class="fc-verdict">
          <div class="plan-fc-title"><div><b>К цели</b> <span>/ ${fmtFull(target)}</span></div><span class=${'fc-badge ' + verdict.cls}>${verdict.text}</span></div>
          ${fc.done ? html`<p>Все ${last.scope} ${plural(last.scope, 'элемент закрыт', 'элемента закрыты', 'элементов закрыты')}.</p>`
            : fc.none ? html`<p>За последние ${data.window} ${plural(data.window, 'день', 'дня', 'дней')} ничего не закрыто — скорость нулевая, прогноз построить нельзя. Откройте окно шире или закройте первые задачи.</p>`
            : html`<p>Вероятность закрыть все ${data.remaining} ${plural(data.remaining, 'открытый', 'открытых', 'открытых')} к цели — <b>${Math.round(prob * 100)}%</b>.${expected != null ? html` Ожидается закрытых: <b>${pct(expected, last.scope)}%</b> (≈${Math.round(expected)} из ${last.scope}).` : null}</p>
              <p>Завершение: <b>${at(fc.p50)}</b> с вероятностью 50%, <b>${at(fc.p85)}</b> — 85%.${data.growth > 0.01 ? html` <span class="fc-warn">Объём растёт на ${(data.growth * 7).toFixed(1).replace('.0', '')} в неделю — прогноз считается по текущему объёму.</span>` : null}</p>`}
        </section>
      </div>
    </div>
  </div>`;
}
