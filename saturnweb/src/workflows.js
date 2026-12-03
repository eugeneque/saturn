// Настройка процесса проекта: таскфлоу (схемы статусов) с графическим редактором, собственные типы элементов
// со значком и таскфлоу, шаблоны задач с набором полей. Данные лежат в записи проекта (statuses, workflows,
// customTypes, templates, fields); правила и проверку повторяет сервер (saturnadmin/src/workitems.ts).
import { useEffect, useRef, useState } from '../vendor/preact-htm.js';
import * as S from './store.js';
import * as D from './settingsdraft.js';
import { confirmBox, html, Icon, menu, modal, popover, promptBox, toast, viewScale } from './ui.js';
import * as W from './workitems.js';
import * as U from './settingsui.js';

const list = (v) => (Array.isArray(v) ? v : []);
const uid = (prefix) => prefix + Math.random().toString(36).slice(2, 10);
const Section = ({ title, hint, children }) => html`<section class="wi-set"><h3>${title}</h3>${hint ? html`<p class="muted small">${hint}</p>` : null}${children}</section>`;

// MARK: - Таскфлоу

const NODE_W = 168, NODE_H = 48, GAP_X = 250, GAP_Y = 92;

/** Раскладка по слоям от начального статуса: каждый следующий шаг пути — правее. */
export function autoLayout(w) {
  const layer = new Map([[w.initial, 0]]);
  const queue = [w.initial];
  while (queue.length) {
    const s = queue.shift();
    for (const to of list(w.transitions?.[s])) if (!layer.has(to)) { layer.set(to, layer.get(s) + 1); queue.push(to); }
  }
  const max = Math.max(0, ...layer.values());
  for (const s of w.statuses) if (!layer.has(s)) layer.set(s, max + 1);
  // Слои центрируются по высоте самого длинного — так обратные стрелки меньше пересекают блоки.
  const size = new Map();
  for (const s of w.statuses) size.set(layer.get(s), (size.get(layer.get(s)) || 0) + 1);
  const tallest = Math.max(1, ...size.values());
  const rows = new Map();
  const layout = {};
  for (const s of w.statuses) {
    const l = layer.get(s), r = rows.get(l) || 0;
    rows.set(l, r + 1);
    layout[s] = w.layout?.[s] || { x: 40 + l * GAP_X, y: 40 + Math.round((r + (tallest - size.get(l)) / 2) * GAP_Y) };
  }
  return layout;
}

/** Путь из встроенного цикла типа — отправная точка для своего таскфлоу. */
export function workflowFromType(type, p, name) {
  const base = W.workflowOf(type, p);
  const statuses = W.statusesOfType(type, p);
  const transitions = Object.fromEntries(statuses.map((s) => [s, list(base.transitions[s]).map((x) => x.to)]));
  const w = { id: uid('w'), name: name || `Таскфлоу «${W.typeMeta(type, p).title}»`, initial: base.initial, statuses, transitions };
  return { ...w, layout: autoLayout(w) };
}

const reachable = (w) => {
  const seen = new Set([w.initial]);
  const queue = [w.initial];
  while (queue.length) for (const to of list(w.transitions[queue.shift()])) if (!seen.has(to)) { seen.add(to); queue.push(to); }
  return seen;
};

// MARK: - Условия («Если…»)

const RULE_W = 236, RULE_HEAD = 44;
const PRIORITY_TITLES = { none: 'Без приоритета', low: 'Низкий', medium: 'Средний', high: 'Высокий' };
const daysText = (n) => { const m = n % 10, h = n % 100; return `${n} ${m === 1 && h !== 11 ? 'день' : m >= 2 && m <= 4 && (h < 10 || h >= 20) ? 'дня' : 'дней'}`; };
const condText = (c) => ({
  stale: `в статусе дольше ${daysText(c.days)}`,
  priority: `приоритет — ${(PRIORITY_TITLES[c.value] || '').toLowerCase()}`,
  overdue: 'срок выполнения прошёл',
  unassigned: 'нет исполнителя',
})[c.kind] || '';
const COND_KINDS = [
  { kind: 'stale', label: 'В статусе дольше', make: () => ({ kind: 'stale', days: 7 }) },
  { kind: 'overdue', label: 'Срок прошёл', make: () => ({ kind: 'overdue' }) },
  { kind: 'unassigned', label: 'Нет исполнителя', make: () => ({ kind: 'unassigned' }) },
  { kind: 'priority', label: 'Приоритет равен', make: () => ({ kind: 'priority', value: 'low' }) },
];
const ACTION_KINDS = [
  { id: 'priority:up', label: 'Приоритет выше', make: () => ({ kind: 'priority', mode: 'up' }) },
  { id: 'priority:down', label: 'Приоритет ниже', make: () => ({ kind: 'priority', mode: 'down' }) },
  { id: 'priority:set', label: 'Установить приоритет', make: () => ({ kind: 'priority', mode: 'set', value: 'high' }) },
  { id: 'status', label: 'Перевести в статус', make: (to) => ({ kind: 'status', to }) },
];
const actionId = (a) => (a.kind === 'status' ? 'status' : `priority:${a.mode}`);
/** Готовые условия в нижней панели: перетаскиваются на полотно или добавляются кликом. */
const RULE_PRESETS = [
  { id: 'stale', title: 'Застряла в статусе', hint: 'Больше 7 дней — приоритет выше', icon: 'timer', make: () => ({ conditions: [{ kind: 'stale', days: 7 }], actions: [{ kind: 'priority', mode: 'up' }] }) },
  { id: 'overdue', title: 'Срок прошёл', hint: 'Приоритет — высокий', icon: 'calendar', make: () => ({ conditions: [{ kind: 'overdue' }], actions: [{ kind: 'priority', mode: 'set', value: 'high' }] }) },
  { id: 'idle', title: 'Без исполнителя', hint: '3 дня — приоритет выше', icon: 'user', make: () => ({ conditions: [{ kind: 'stale', days: 3 }, { kind: 'unassigned' }], actions: [{ kind: 'priority', mode: 'up' }] }) },
  { id: 'custom', title: 'Своё условие', hint: 'Настройте в панели справа', icon: 'split', make: () => ({ conditions: [{ kind: 'stale', days: 14 }], actions: [{ kind: 'priority', mode: 'down' }] }) },
];
const ruleHeight = (r) => RULE_HEAD + 14 + list(r.conditions).length * 22 + 26 + list(r.actions).length * 22 + 8;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/**
 * Стрелка перехода: плавная кривая из точки-порта справа на блоке-источнике в левый край блока-цели. Прямой шаг
 * (цель правее) — S-образная кривая; обратный шаг (цель левее или в том же столбце) огибает блоки дугой сверху
 * или снизу. Встречный переход пары входит чуть ниже центра, чтобы стрелки не сливались.
 */
function edgePath(a, b, back, aw = NODE_W, ah = NODE_H, bh = NODE_H) {
  const PORT = 7;
  const sx = a.x + aw + PORT, sy = a.y + ah / 2;
  const ex = b.x, ey = b.y + bh / 2 + (back && b.x < a.x ? 8 : 0);
  const dx = ex - sx;
  if (dx > 30) {
    const c = Math.max(30, dx / 2);
    return { d: `M${sx},${sy} C${sx + c},${sy} ${ex - c},${ey} ${ex},${ey}`, mid: { x: (sx + ex) / 2, y: (sy + ey) / 2 } };
  }
  // Обратный шаг: выходим вправо, уходим над (или под) блоками и заходим в цель слева.
  const c = 50 + Math.min(80, -dx / 4);
  const close = Math.abs(ey - sy) < NODE_H + 24;
  const lift = close ? (back ? NODE_H + 18 : -(NODE_H + 18)) : 0;
  // Середина кубической кривой (t = 0.5) — место подписи ролей перехода.
  return { d: `M${sx},${sy} C${sx + c},${sy + lift} ${ex - c},${ey + lift} ${ex},${ey}`, mid: { x: (sx + 3 * (sx + c) + 3 * (ex - c) + ex) / 8, y: (sy + 3 * (sy + lift) + 3 * (ey + lift) + ey) / 8 } };
}

const cloneState = (s) => JSON.parse(JSON.stringify(s));

/**
 * Графический редактор таскфлоу. Полотно с точечной сеткой на всё окно: колесо мыши масштабирует схему, перетаскивание
 * фона двигает её. Поверх полотна плавают панели: сверху — название, отмена действий, масштаб и сохранение; снизу —
 * блоки статусов и условий («Если…»), которые перетаскиваются на полотно или добавляются кликом; справа — свойства
 * выбранного блока, стрелки или условия. Стрелка тянется от точки справа на блоке к другому блоку.
 * В модальном окне (embedded=false) и внутри раскрытой карточки на странице «Таскфлоу» (embedded=true).
 */
function WorkflowEditor({ p, wf, onSave, close, embedded = false }) {
  const [draft, setDraft] = useState(() => ({ ...wf, transitions: { ...wf.transitions }, statuses: [...wf.statuses], layout: autoLayout(wf),
    stageRoles: { ...(wf.stageRoles || {}) }, transitionRoles: Object.fromEntries(Object.entries(wf.transitionRoles || {}).map(([k, v]) => [k, { ...v }])),
    rules: cloneState(list(wf.rules)) }));
  const roles = list(p.roles);
  const roleOf = (id) => roles.find((r) => r.id === id);
  const namesOf = (ids) => list(ids).map(roleOf).filter(Boolean);
  const [own, setOwn] = useState(() => list(p.statuses).map((x) => ({ ...x })));
  const [sel, setSel] = useState(null); // { node } | { from, to } | { rule }
  const [link, setLink] = useState(null); // тянется стрелка: { from, kind, x, y }
  const [view, setView] = useState({ x: 40, y: 84, z: 1 });
  const [dock, setDock] = useState('status');
  const [ghost, setGhost] = useState(null);
  const canvas = useRef(null);
  const viewRef = useRef(view); viewRef.current = view;
  const meta = (s) => { const c = own.find((x) => x.id === s); return c ? { title: c.name, color: c.color, cat: c.cat, custom: true } : W.statusMeta(s, p); };
  const set = (patch) => setDraft((d) => ({ ...d, ...patch }));
  const rules = list(draft.rules);

  // MARK: Отмена и повтор действий
  const hist = useRef({ past: [], future: [], at: 0, key: '' });
  const cur = useRef(null); cur.current = { draft, own };
  /** Запоминает состояние перед изменением; подряд идущие правки одного поля (key) склеиваются. */
  const snap = (key = '') => {
    const h = hist.current, now = Date.now();
    if (key && h.key === key && now - h.at < 1200) { h.at = now; return; }
    h.key = key; h.at = now; h.future = [];
    h.past.push(JSON.stringify(cur.current));
    if (h.past.length > 80) h.past.shift();
  };
  const travel = (from, to) => {
    const h = hist.current;
    if (!h[from].length) return;
    h[to].push(JSON.stringify(cur.current));
    const s = JSON.parse(h[from].pop());
    h.key = '';
    setDraft(s.draft); setOwn(s.own); setSel(null);
  };
  const undo = () => travel('past', 'future');
  const redo = () => travel('future', 'past');

  // MARK: Масштаб и положение полотна
  const box = () => { const r = canvas.current.getBoundingClientRect(), k = viewScale(); return { r, k, w: r.width / k, h: r.height / k }; };
  /** Точка указателя в координатах схемы (с учётом сдвига и масштаба полотна). */
  const toWorld = (cx, cy) => { const { r, k } = box(), v = viewRef.current; return { x: ((cx - r.left) / k - v.x) / v.z, y: ((cy - r.top) / k - v.y) / v.z }; };
  const point = (e) => toWorld(e.clientX, e.clientY);
  const zoomAt = (lx, ly, factor) => setView((v) => {
    const z = clamp(v.z * factor, 0.3, 2);
    return { z, x: lx - (lx - v.x) * (z / v.z), y: ly - (ly - v.y) * (z / v.z) };
  });
  const zoomBy = (f) => { const { w, h } = box(); zoomAt(w / 2, h / 2, f); };
  useEffect(() => {
    // Колесо масштабирует схему (pinch на трекпаде приходит как wheel с ctrlKey). Слушатель не пассивный — иначе не отменить прокрутку страницы.
    const el = canvas.current;
    const onWheel = (e) => {
      e.preventDefault();
      const r = el.getBoundingClientRect(), k = viewScale();
      const dy = clamp(e.deltaY * (e.deltaMode === 1 ? 16 : 1), -120, 120);
      zoomAt((e.clientX - r.left) / k, (e.clientY - r.top) / k, Math.exp(-dy * (e.ctrlKey ? 0.012 : 0.0016)));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const rulePos = (r) => r.pos || { x: (draft.layout[r.status]?.x ?? 40) + NODE_W + 70, y: (draft.layout[r.status]?.y ?? 40) + NODE_H + 40 };
  /** Вписывает всю схему в свободную от панелей область полотна. */
  const fit = (d = draft) => {
    if (!canvas.current) return;
    const { w, h } = box();
    const items = [...d.statuses.filter((s) => d.layout[s]).map((s) => ({ ...d.layout[s], w: NODE_W, h: NODE_H + 18 })),
      ...list(d.rules).map((r) => { const q = r.pos || { x: (d.layout[r.status]?.x ?? 40) + NODE_W + 70, y: (d.layout[r.status]?.y ?? 40) + NODE_H + 40 }; return { ...q, w: RULE_W, h: ruleHeight(r) }; })];
    if (!items.length) return;
    const x0 = Math.min(...items.map((q) => q.x)), y0 = Math.min(...items.map((q) => q.y));
    const bw = Math.max(...items.map((q) => q.x + q.w)) - x0, bh = Math.max(...items.map((q) => q.y + q.h)) - y0;
    const left = 48, right = 48, top = 96, bottom = 120;
    const aw = Math.max(120, w - left - right), ah = Math.max(120, h - top - bottom);
    const z = clamp(Math.min(1, aw / bw, ah / bh), 0.35, 1);
    setView({ z, x: left + (aw - bw * z) / 2 - x0 * z, y: top + (ah - bh * z) / 2 - y0 * z });
  };
  useEffect(() => { const id = requestAnimationFrame(() => fit()); return () => cancelAnimationFrame(id); }, []);

  // MARK: Изменения схемы
  /** Свободное место для нового блока рядом с точкой (cx, cy) — центром видимой области или местом сброса. */
  const spotNear = (cx, cy, w = NODE_W, h = NODE_H) => {
    const boxes = [...Object.values(draft.layout).map((q) => ({ ...q, w: NODE_W, h: NODE_H + 18 })), ...rules.map((r) => ({ ...rulePos(r), w: RULE_W, h: ruleHeight(r) }))];
    const free = (x, y) => !boxes.some((q) => x < q.x + q.w + 12 && x + w + 12 > q.x && y < q.y + q.h + 12 && y + h + 12 > q.y);
    const cand = [];
    for (let i = -3; i <= 3; i++) for (let j = -4; j <= 4; j++) cand.push({ x: cx - w / 2 + i * (w + 30), y: cy - h / 2 + j * (h + 24) });
    cand.sort((a, b) => Math.hypot(a.x - cx + w / 2, a.y - cy + h / 2) - Math.hypot(b.x - cx + w / 2, b.y - cy + h / 2));
    const s = cand.find((q) => q.x >= 0 && q.y >= 0 && free(q.x, q.y)) || { x: Math.max(0, cx - w / 2), y: Math.max(0, cy - h / 2) };
    return { x: Math.round(s.x), y: Math.round(s.y) };
  };
  const centerSpot = () => { const { w, h } = box(), v = viewRef.current; return { x: (w / 2 - (w > 900 ? 150 : 0) - v.x) / v.z, y: (h / 2 - 20 - v.y) / v.z }; };
  const addNode = (s, at) => {
    if (draft.statuses.includes(s)) return;
    snap();
    const c = at || centerSpot();
    setDraft((d) => ({ ...d, statuses: [...d.statuses, s], layout: { ...d.layout, [s]: spotNear(c.x, c.y) } }));
    setSel({ node: s });
  };
  const newBlock = async () => {
    const name = await promptBox('Новый блок статуса', '', { ok: 'Добавить', placeholder: 'Например, «На испытаниях»' });
    if (!name?.trim()) return;
    const s = { id: uid('s'), name: name.trim().slice(0, 60), color: W.COLORS[own.length % W.COLORS.length], cat: 'active' };
    snap();
    setOwn((o) => [...o, s]);
    addNode(s.id);
  };
  const addRule = (preset, at, status) => {
    snap();
    const c = at || centerSpot();
    // Условие цепляется к ближайшему к месту сброса статусу (или к выбранному).
    const nearest = [...draft.statuses].sort((a, b) => Math.hypot(draft.layout[a].x - c.x, draft.layout[a].y - c.y) - Math.hypot(draft.layout[b].x - c.x, draft.layout[b].y - c.y))[0];
    const base = preset.make();
    const r = { id: uid('r'), name: '', status: status || (at ? nearest : sel?.node) || nearest || draft.initial, ...base,
      pos: spotNear(c.x, c.y, RULE_W, ruleHeight(base)) };
    setDraft((d) => ({ ...d, rules: [...list(d.rules), r] }));
    setSel({ rule: r.id });
  };
  const patchRule = (id, fn, key) => { snap(key); setDraft((d) => ({ ...d, rules: list(d.rules).map((r) => (r.id === id ? fn(r) : r)) })); };
  const removeRule = (id) => { snap(); setDraft((d) => ({ ...d, rules: list(d.rules).filter((r) => r.id !== id) })); setSel(null); };
  const removeNode = (s) => {
    if (draft.statuses.length < 2) return toast('В пути должен остаться хотя бы один статус', true);
    snap();
    setDraft((d) => {
      const statuses = d.statuses.filter((x) => x !== s);
      const transitions = Object.fromEntries(Object.entries(d.transitions).filter(([k]) => k !== s).map(([k, v]) => [k, v.filter((x) => x !== s)]));
      const { [s]: _, ...layout } = d.layout;
      const { [s]: __, ...stageRoles } = d.stageRoles || {};
      const transitionRoles = Object.fromEntries(Object.entries(d.transitionRoles || {}).filter(([k]) => k !== s).map(([k, v]) => { const { [s]: ___, ...rest } = v; return [k, rest]; }));
      // Условия убранного статуса пропадают; действия «перевести в статус» на него — тоже.
      const rules = list(d.rules).filter((r) => r.status !== s).map((r) => ({ ...r, actions: r.actions.filter((a) => a.kind !== 'status' || a.to !== s) })).filter((r) => r.actions.length);
      return { ...d, statuses, transitions, layout, stageRoles, transitionRoles, rules, initial: d.initial === s ? statuses[0] : d.initial };
    });
    setSel(null);
  };
  const toggleEdge = (from, to) => {
    if (from === to) return;
    snap();
    setDraft((d) => {
      const curr = list(d.transitions[from]);
      const off = curr.includes(to);
      const { [to]: _, ...restRoles } = d.transitionRoles?.[from] || {};
      return { ...d, transitions: { ...d.transitions, [from]: off ? curr.filter((x) => x !== to) : [...curr, to] },
        transitionRoles: off ? { ...d.transitionRoles, [from]: restRoles } : d.transitionRoles };
    });
    setSel({ from, to });
  };
  const toggleStageRole = (s, rid) => { snap(); setDraft((d) => {
    const curr = list(d.stageRoles?.[s]);
    return { ...d, stageRoles: { ...d.stageRoles, [s]: curr.includes(rid) ? curr.filter((x) => x !== rid) : [...curr, rid] } };
  }); };
  const toggleEdgeRole = (from, to, rid) => { snap(); setDraft((d) => {
    const curr = list(d.transitionRoles?.[from]?.[to]);
    return { ...d, transitionRoles: { ...d.transitionRoles, [from]: { ...(d.transitionRoles?.[from] || {}), [to]: curr.includes(rid) ? curr.filter((x) => x !== rid) : [...curr, rid] } } };
  }); };
  /** Переключатели ролей: этап или переход. Пустой выбор — без ограничения. */
  const RolePick = ({ on, onToggle, empty }) => roles.length
    ? html`<div class="wf-roles">${roles.map((r) => html`<button key=${r.id} class=${'role-toggle' + (on.includes(r.id) ? ' on' : '')} style=${{ '--tc': r.color }}
        aria-pressed=${on.includes(r.id)} onClick=${() => onToggle(r.id)}><span class="board-dot" style=${{ background: r.color }}></span>${r.name}
        <span class="faint small">${list(r.members).length}</span></button>`)}</div>
      <p class="muted small" style="margin:0">${on.filter(roleOf).length ? '' : empty}</p>`
    : html`<p class="muted small" style="margin:0">Ролей в проекте пока нет — создайте их в разделе «Роли» настроек проекта.</p>`;
  const patchOwn = (id, patch, key) => { snap(key); setOwn((o) => o.map((x) => (x.id === id ? { ...x, ...patch } : x))); };

  // MARK: Указатель: перенос блоков, стрелки, фон, блоки из нижней панели
  const dragThing = (e, kind, id) => {
    if (e.button !== 0 || e.target.closest('.wf-port,.wf-rule-port')) return;
    e.preventDefault();
    const start = point(e), origin = kind === 'node' ? draft.layout[id] : rulePos(rules.find((r) => r.id === id));
    setSel(kind === 'node' ? { node: id } : { rule: id });
    let moved = false;
    const move = (ev) => {
      const q = point(ev);
      if (!moved) { moved = true; snap(); }
      const pos = { x: Math.max(0, Math.round(origin.x + q.x - start.x)), y: Math.max(0, Math.round(origin.y + q.y - start.y)) };
      setDraft((d) => (kind === 'node' ? { ...d, layout: { ...d.layout, [id]: pos } } : { ...d, rules: list(d.rules).map((r) => (r.id === id ? { ...r, pos } : r)) }));
    };
    const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); };
    addEventListener('pointermove', move); addEventListener('pointerup', up);
  };
  /** Стрелка от статуса к статусу — переход; от статуса к условию — «когда»; от условия к статусу — действие «перевести». */
  const dragLink = (e, from, kind = 'node') => {
    e.preventDefault(); e.stopPropagation();
    setLink({ from, kind, ...point(e) });
    const move = (ev) => setLink({ from, kind, ...point(ev) });
    const up = (ev) => {
      removeEventListener('pointermove', move); removeEventListener('pointerup', up);
      setLink(null);
      const over = document.elementFromPoint(ev.clientX, ev.clientY);
      const to = over?.closest('[data-node]')?.dataset.node, rule = over?.closest('[data-rule]')?.dataset.rule;
      if (kind === 'node') {
        if (to && to !== from && !list(draft.transitions[from]).includes(to)) toggleEdge(from, to);
        else if (rule) { patchRule(rule, (r) => ({ ...r, status: from })); setSel({ rule }); }
      } else if (to) {
        patchRule(from, (r) => ({ ...r, actions: [...r.actions.filter((a) => a.kind !== 'status'), { kind: 'status', to }] }));
        setSel({ rule: from });
      }
    };
    addEventListener('pointermove', move); addEventListener('pointerup', up);
  };
  const panStart = (e) => {
    if (e.button !== 0 || !(e.target === canvas.current || e.target.classList.contains('wf-stage') || e.target.classList.contains('wf-svg'))) return;
    const v0 = viewRef.current, sx = e.clientX, sy = e.clientY, k = viewScale();
    let moved = false;
    const move = (ev) => {
      if (Math.hypot(ev.clientX - sx, ev.clientY - sy) > 3) moved = true;
      if (moved) setView({ ...v0, x: v0.x + (ev.clientX - sx) / k, y: v0.y + (ev.clientY - sy) / k });
    };
    const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); if (!moved) setSel(null); };
    addEventListener('pointermove', move); addEventListener('pointerup', up);
  };
  /** Блок нижней панели: клик добавляет на полотно, перетаскивание — ставит там, где отпустили. */
  const justDragged = useRef(false);
  const tileDown = (e, item) => {
    if (e.button !== 0) return;
    const sx = e.clientX, sy = e.clientY;
    let dragging = false;
    const move = (ev) => {
      if (!dragging && Math.hypot(ev.clientX - sx, ev.clientY - sy) > 6) dragging = true;
      if (dragging) setGhost({ item, x: ev.clientX, y: ev.clientY });
    };
    const up = (ev) => {
      removeEventListener('pointermove', move); removeEventListener('pointerup', up);
      setGhost(null);
      if (!dragging) return;
      justDragged.current = true;
      const over = document.elementFromPoint(ev.clientX, ev.clientY);
      if (over?.closest('.wf-canvas')) item.drop(toWorld(ev.clientX, ev.clientY));
    };
    addEventListener('pointermove', move); addEventListener('pointerup', up);
  };
  const tileClick = (item) => { if (justDragged.current) { justDragged.current = false; return; } item.add(); };
  const onKey = (e) => {
    if (e.key === 'Escape' && sel && !e.target.closest('input,select,textarea')) { e.stopPropagation(); setSel(null); return; }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && !e.target.closest('input,select,textarea')) { e.preventDefault(); (e.shiftKey ? redo : undo)(); return; }
    if (!['Delete', 'Backspace'].includes(e.key) || e.target.closest('input,select,textarea')) return;
    if (sel?.node) removeNode(sel.node);
    else if (sel?.rule) removeRule(sel.rule);
    else if (sel?.from) toggleEdge(sel.from, sel.to);
  };
  const autoArrange = () => {
    snap();
    const layout = autoLayout({ ...draft, layout: {} });
    const right = Math.max(0, ...Object.values(layout).map((q) => q.x)) + GAP_X;
    let y = 40;
    const placed = rules.map((r) => { const pos = { x: right, y }; y += ruleHeight(r) + 24; return { ...r, pos }; });
    const next = { ...draft, layout, rules: placed };
    setDraft(next);
    requestAnimationFrame(() => fit(next));
  };

  const reach = reachable(draft);
  const edges = draft.statuses.flatMap((from) => list(draft.transitions[from]).filter((to) => draft.layout[to]).map((to) => ({ from, to })));
  const palette = [...Object.keys(W.STATUS), ...own.map((x) => x.id)].filter((s) => !draft.statuses.includes(s));
  const used = (s) => S.db.tasks.some((t) => t.projectId === p.id && t.status === s);
  const unused = (id) => own.some((x) => x.id === id) && !list(p.workflows).some((w) => w.id !== draft.id && w.statuses.includes(id)) && !used(id);

  const normalized = () => {
    const layout = Object.fromEntries(draft.statuses.map((s) => [s, draft.layout[s]]));
    const transitions = Object.fromEntries(draft.statuses.map((s) => [s, list(draft.transitions[s]).filter((x) => draft.statuses.includes(x))]).filter(([, v]) => v.length));
    const known = (ids) => list(ids).filter(roleOf);
    const stageRoles = Object.fromEntries(draft.statuses.map((s) => [s, known(draft.stageRoles?.[s])]).filter(([, v]) => v.length));
    const transitionRoles = {};
    for (const [from, tos] of Object.entries(transitions)) for (const to of tos) {
      const r = known(draft.transitionRoles?.[from]?.[to]);
      if (r.length) (transitionRoles[from] ||= {})[to] = r;
    }
    const rulesOut = rules.filter((r) => draft.statuses.includes(r.status)).map((r) => ({ ...r, pos: rulePos(r),
      actions: r.actions.filter((a) => a.kind !== 'status' || draft.statuses.includes(a.to)) })).filter((r) => r.conditions.length && r.actions.length);
    return { ...draft, name: draft.name.trim(), layout, transitions, stageRoles, transitionRoles, rules: rulesOut };
  };
  // Встроенный редактор сразу пишет схему в черновик настроек: общая кнопка «Сохранить» страницы её не потеряет.
  const original = useRef(null);
  useEffect(() => {
    if (!embedded) return;
    const f = D.folder(p.id);
    if (!original.current) { original.current = { patch: D.snapshot(), data: { workflows: f.workflows, statuses: f.statuses } }; return; }
    if (draft.name.trim()) D.updateFolder(p.id, { workflows: list(f.workflows).map((w) => (w.id === draft.id ? normalized() : w)), statuses: own });
  }, [draft, own]);
  const cancel = async () => {
    if (!embedded && changed && !(await confirmBox('Закрыть без сохранения?', 'Изменения схемы будут потеряны.', { ok: 'Закрыть' }))) return;
    if (embedded && original.current) original.current.patch ? D.restore(original.current.patch) : D.updateFolder(p.id, original.current.data);
    close();
  };
  const save = () => {
    if (!draft.name.trim()) return toast('Назовите таскфлоу', true);
    onSave(normalized(), own);
    close();
  };
  // Esc: сначала снимает выбор, затем закрывает редактор (с вопросом, если схема изменена) — где бы ни был фокус.
  const escRef = useRef(null);
  escRef.current = () => { if (sel) setSel(null); else cancel(); };
  useEffect(() => {
    if (embedded) return;
    const onEsc = (e) => {
      if (e.key !== 'Escape' || document.querySelector('.pop') || document.querySelectorAll('.modal-back').length > 1 || e.target.closest?.('input, select, textarea')) return;
      e.preventDefault(); e.stopImmediatePropagation();
      escRef.current();
    };
    window.addEventListener('keydown', onEsc, true);
    return () => window.removeEventListener('keydown', onEsc, true);
  }, []);
  const base = useRef(null);
  const snapshotNow = JSON.stringify({ d: normalized(), o: own });
  if (base.current === null) base.current = snapshotNow;
  const changed = snapshotNow !== base.current;

  const selMeta = sel?.node ? meta(sel.node) : null;
  const selOwn = sel?.node ? own.find((x) => x.id === sel.node) : null;
  const selRule = sel?.rule ? rules.find((r) => r.id === sel.rule) : null;
  const statusOptions = (skip) => draft.statuses.filter((s) => s !== skip).map((s) => html`<option key=${s} value=${s}>${meta(s).title}</option>`);
  const priorityOptions = (none = true) => Object.entries(PRIORITY_TITLES).filter(([k]) => none || k !== 'none').map(([k, v]) => html`<option key=${k} value=${k}>${v}</option>`);

  /** Свойства условия: статус, при каких обстоятельствах и что произойдёт. */
  const RuleInspector = ({ r }) => html`
    <span class="drawer-label">Условие «Если»</span>
    <label class="wf-field"><span class="muted small">Задача в статусе</span>
      <select class="input" aria-label="Статус условия" value=${r.status} onChange=${(e) => patchRule(r.id, (x) => ({ ...x, status: e.target.value }))}>${statusOptions('')}</select></label>
    <span class="drawer-label">И при этом</span>
    ${r.conditions.map((c, i) => html`<div key=${i} class="wf-rule-row">
      <select class="input" aria-label="Условие" value=${c.kind} onChange=${(e) => patchRule(r.id, (x) => ({ ...x, conditions: x.conditions.map((y, j) => (j === i ? COND_KINDS.find((k) => k.kind === e.target.value).make() : y)) }))}>
        ${COND_KINDS.map((k) => html`<option key=${k.kind} value=${k.kind}>${k.label}</option>`)}</select>
      ${c.kind === 'stale' ? html`<span class="row" style="gap:6px"><input class="input wf-days" type="number" min="1" max="3650" aria-label="Дней" value=${c.days}
        onInput=${(e) => patchRule(r.id, (x) => ({ ...x, conditions: x.conditions.map((y, j) => (j === i ? { ...y, days: clamp(Math.round(Number(e.target.value)) || 1, 1, 3650) } : y)) }), 'days' + i)} /><span class="muted small">${daysText(c.days).replace(/^\d+ /, '')}</span></span>` : null}
      ${c.kind === 'priority' ? html`<select class="input" aria-label="Приоритет" value=${c.value} onChange=${(e) => patchRule(r.id, (x) => ({ ...x, conditions: x.conditions.map((y, j) => (j === i ? { ...y, value: e.target.value } : y)) }))}>${priorityOptions()}</select>` : null}
      <button class="icon-btn" title="Убрать условие" aria-label="Убрать условие" disabled=${r.conditions.length < 2} onClick=${() => patchRule(r.id, (x) => ({ ...x, conditions: x.conditions.filter((_, j) => j !== i) }))}><${Icon} name="x" size=${12} /></button>
    </div>`)}
    <button class="btn small" onClick=${(e) => menu(e.currentTarget, COND_KINDS.map((k) => ({ label: k.label, action: () => patchRule(r.id, (x) => ({ ...x, conditions: [...x.conditions, k.make()] })) })))}><${Icon} name="plus" size=${12} /> Условие</button>
    <span class="drawer-label">То</span>
    ${r.actions.map((a, i) => html`<div key=${i} class="wf-rule-row">
      <select class="input" aria-label="Действие" value=${actionId(a)} onChange=${(e) => patchRule(r.id, (x) => ({ ...x, actions: x.actions.map((y, j) => (j === i ? ACTION_KINDS.find((k) => k.id === e.target.value).make(draft.statuses.find((s) => s !== x.status) || x.status) : y)) }))}>
        ${ACTION_KINDS.map((k) => html`<option key=${k.id} value=${k.id}>${k.label}</option>`)}</select>
      ${a.kind === 'priority' && a.mode === 'set' ? html`<select class="input" aria-label="Приоритет" value=${a.value} onChange=${(e) => patchRule(r.id, (x) => ({ ...x, actions: x.actions.map((y, j) => (j === i ? { ...y, value: e.target.value } : y)) }))}>${priorityOptions()}</select>` : null}
      ${a.kind === 'status' ? html`<select class="input" aria-label="Новый статус" value=${a.to} onChange=${(e) => patchRule(r.id, (x) => ({ ...x, actions: x.actions.map((y, j) => (j === i ? { ...y, to: e.target.value } : y)) }))}>${statusOptions('')}</select>` : null}
      <button class="icon-btn" title="Убрать действие" aria-label="Убрать действие" disabled=${r.actions.length < 2} onClick=${() => patchRule(r.id, (x) => ({ ...x, actions: x.actions.filter((_, j) => j !== i) }))}><${Icon} name="x" size=${12} /></button>
    </div>`)}
    <button class="btn small" onClick=${(e) => menu(e.currentTarget, ACTION_KINDS.map((k) => ({ label: k.label, action: () => patchRule(r.id, (x) => ({ ...x, actions: [...x.actions, k.make(draft.statuses.find((s) => s !== x.status) || x.status)] })) })))}><${Icon} name="plus" size=${12} /> Действие</button>
    <p class="muted small" style="margin:0">Проверка идёт на сервере раз в десять минут. Условие срабатывает один раз за пребывание задачи в статусе — повторно, если задача вышла из него и вернулась.</p>
    <div class="col" style="gap:6px;margin-top:auto"><button class="btn small danger" onClick=${() => removeRule(r.id)}><${Icon} name="trash-2" size=${12} /> Удалить условие</button></div>`;

  const statusTiles = [...palette.map((s) => ({ key: s, kind: 'status', m: meta(s), add: () => addNode(s), drop: (pt) => addNode(s, pt), del: unused(s) ? () => { snap(); setOwn((o) => o.filter((y) => y.id !== s)); } : null }))];
  const ruleTiles = RULE_PRESETS.map((pr) => ({ key: pr.id, kind: 'rule', pr, add: () => addRule(pr), drop: (pt) => addRule(pr, pt) }));

  return html`<div class=${'wf-editor' + (embedded ? ' wf-embedded' : '')} tabindex="-1" onKeyDown=${onKey}>
    <div class="wf-canvas" ref=${canvas} onPointerDown=${panStart}
      style=${{ backgroundSize: `${22 * view.z}px ${22 * view.z}px`, backgroundPosition: `${view.x}px ${view.y}px` }}>
      <div class="wf-stage" style=${{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.z})` }}>
        <svg class="wf-svg" width="1" height="1">
          <defs>
            <marker id="wf-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="currentColor" /></marker>
            <marker id="wf-arrow-on" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="var(--accent)" /></marker>
            <marker id="wf-arrow-rule" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" style="fill: var(--orange)" /></marker>
          </defs>
          ${edges.map(({ from, to }) => {
            const back = list(draft.transitions[to]).includes(from);
            const { d, mid } = edgePath(draft.layout[from], draft.layout[to], back);
            const on = sel?.from === from && sel?.to === to;
            const who = namesOf(draft.transitionRoles?.[from]?.[to]).map((r) => r.name).join(', ');
            return html`<g key=${from + '>' + to} class=${'wf-edge' + (on ? ' on' : '') + (who ? ' guarded' : '')} onPointerDown=${(e) => { e.stopPropagation(); setSel({ from, to }); }}>
              <path d=${d} class="wf-hit" /><path d=${d} class="wf-line" marker-end=${on ? 'url(#wf-arrow-on)' : 'url(#wf-arrow)'} />
              ${who ? html`<text class="wf-edge-roles" x=${mid.x} y=${mid.y - 6} text-anchor="middle">${who.length > 28 ? who.slice(0, 27) + '…' : who}</text>` : null}
              <title>${meta(from).title} → ${meta(to).title}${who ? ' · выполняют: ' + who : ''}</title></g>`;
          })}
          ${rules.filter((r) => draft.layout[r.status]).flatMap((r) => {
            const q = rulePos(r), on = sel?.rule === r.id;
            const out = [{ key: r.id + ':in', ...edgePath(draft.layout[r.status], q, false, NODE_W, NODE_H, RULE_HEAD) }];
            for (const a of r.actions) if (a.kind === 'status' && draft.layout[a.to]) out.push({ key: r.id + ':to:' + a.to, ...edgePath(q, draft.layout[a.to], false, RULE_W, RULE_HEAD, NODE_H) });
            return out.map(({ key, d }) => html`<g key=${key} class=${'wf-rule-edge' + (on ? ' on' : '')} onPointerDown=${(e) => { e.stopPropagation(); setSel({ rule: r.id }); }}>
              <path d=${d} class="wf-hit" /><path d=${d} class="wf-line" marker-end="url(#wf-arrow-rule)" /></g>`);
          })}
          ${link ? (() => {
            const a = link.kind === 'node' ? { x: draft.layout[link.from].x + NODE_W, y: draft.layout[link.from].y + NODE_H / 2 } : { x: rulePos(rules.find((r) => r.id === link.from)).x + RULE_W, y: rulePos(rules.find((r) => r.id === link.from)).y + RULE_HEAD / 2 };
            return html`<line class="wf-line wf-draft" x1=${a.x} y1=${a.y} x2=${link.x} y2=${link.y} marker-end="url(#wf-arrow-on)" />`;
          })() : null}
        </svg>
        ${draft.statuses.map((s) => {
          const m = meta(s), q = draft.layout[s];
          return html`<div key=${s} data-node=${s} class=${'wf-node' + (sel?.node === s ? ' on' : '') + (reach.has(s) ? '' : ' lost')} style=${{ left: q.x + 'px', top: q.y + 'px', '--tc': m.color }}
            onPointerDown=${(e) => dragThing(e, 'node', s)} title=${reach.has(s) ? m.title : 'В этот статус нельзя попасть из начального'}>
            <span class="wf-node-bar"></span>
            <span class="col wf-node-text"><b class="ellipsis">${m.title}</b><span class="faint small">${draft.initial === s ? 'Начальный · ' : ''}${W.CATEGORIES[m.cat]}</span></span>
            ${draft.initial === s ? html`<span class="wf-start" title="Начальный статус"><${Icon} name="play" size=${11} /></span>` : null}
            <span class="wf-port" title="Потяните к другому блоку, чтобы разрешить переход, или к условию, чтобы привязать его" onPointerDown=${(e) => dragLink(e, s)}></span>
            ${namesOf(draft.stageRoles?.[s]).length ? html`<span class="wf-node-roles" title="Роли этапа">${namesOf(draft.stageRoles?.[s]).map((r) => html`<span key=${r.id} class="role-chip" style=${{ '--tc': r.color }}>${r.name}</span>`)}</span>` : null}
          </div>`;
        })}
        ${rules.map((r) => {
          const q = rulePos(r), m = meta(r.status);
          return html`<div key=${r.id} data-rule=${r.id} class=${'wf-rule' + (sel?.rule === r.id ? ' on' : '')} style=${{ left: q.x + 'px', top: q.y + 'px', width: RULE_W + 'px' }}
            onPointerDown=${(e) => dragThing(e, 'rule', r.id)}>
            <div class="wf-rule-head" style=${{ height: RULE_HEAD + 'px' }}>
              <span class="wf-rule-ic"><${Icon} name="split" size=${14} /></span><b>Если</b>
              <span class="wf-rule-when ellipsis" title=${'Задача в статусе «' + m.title + '»'}><span class="board-dot" style=${{ background: m.color }}></span>${m.title}</span>
              <span class="wf-rule-port" title="Потяните к статусу, в который задача перейдёт" onPointerDown=${(e) => dragLink(e, r.id, 'rule')}></span>
            </div>
            <div class="wf-rule-body">
              ${r.conditions.map((c, i) => html`<div key=${i} class="wf-rule-line"><span class="wf-rule-k">${i ? 'и' : 'когда'}</span><span>${condText(c)}</span></div>`)}
              <div class="wf-rule-sep"><span>то</span></div>
              ${r.actions.map((a, i) => html`<div key=${i} class="wf-rule-line act"><${Icon} name=${a.kind === 'status' ? 'arrow-up-right' : 'flag'} size=${12} />
                <span>${a.kind === 'status' ? 'Статус → ' + meta(a.to).title : a.mode === 'up' ? 'Приоритет выше' : a.mode === 'down' ? 'Приоритет ниже' : 'Приоритет: ' + PRIORITY_TITLES[a.value]}</span></div>`)}
            </div>
          </div>`;
        })}
      </div>
    </div>

    <header class="wf-top">
      ${embedded ? html`<button class="icon-btn wf-collapse" title="Свернуть" aria-label="Свернуть редактор" onClick=${close}><${Icon} name="chevron-down" size=${16} /></button>`
        : html`<button class="icon-btn" title="Закрыть (Esc)" aria-label="Закрыть редактор" onClick=${cancel}><${Icon} name="x" size=${16} /></button>`}
      <span class="wf-head-ic"><${Icon} name="waypoints" size=${16} /></span>
      <input class="wf-name" value=${draft.name} aria-label="Название таскфлоу" onInput=${(e) => { snap('name'); set({ name: e.target.value }); }} />
      <span class=${'wf-badge' + (changed ? ' on' : '')}>${changed ? 'Есть изменения' : 'Сохранено'}</span>
      ${draft.statuses.some((s) => !reach.has(s)) ? html`<span class="sr-pill warn" title="Пунктирные блоки недостижимы из начального статуса"><${Icon} name="triangle-alert" size=${12} />Недостижимые блоки</span>` : null}
      <span class="grow"></span>
      <div class="wf-tools" role="toolbar" aria-label="Схема">
        <button class="icon-btn" title="Отменить (⌘Z)" aria-label="Отменить действие" disabled=${!hist.current.past.length} onClick=${undo}><${Icon} name="undo-2" size=${15} /></button>
        <button class="icon-btn" title="Повторить (⇧⌘Z)" aria-label="Повторить действие" disabled=${!hist.current.future.length} onClick=${redo}><${Icon} name="redo-2" size=${15} /></button>
        <span class="wf-sep"></span>
        <button class="icon-btn" title="Уменьшить" aria-label="Уменьшить масштаб" onClick=${() => zoomBy(1 / 1.2)}><${Icon} name="minus" size=${15} /></button>
        <button class="wf-zoom" title="Показать всю схему" aria-label="Масштаб — показать всю схему" onClick=${() => fit()}>${Math.round(view.z * 100)}%</button>
        <button class="icon-btn" title="Увеличить" aria-label="Увеличить масштаб" onClick=${() => zoomBy(1.2)}><${Icon} name="plus" size=${15} /></button>
        <span class="wf-sep"></span>
        <button class="icon-btn" title="Расставить автоматически" aria-label="Расставить автоматически" onClick=${autoArrange}><${Icon} name="layout-grid" size=${15} /></button>
        <button class="icon-btn" title="Подсказки" aria-label="Подсказки по схеме" onClick=${(e) => popover(e.currentTarget, () => html`<div class="wf-help-pop">
          <b>Схема</b><p class="muted small">Блоков: ${draft.statuses.length} · переходов: ${edges.length} · условий: ${rules.length}</p>
          <ul class="wf-help"><li>Колесо мыши — масштаб, перетаскивание фона — сдвиг.</li><li>Блоки снизу перетащите на полотно или нажмите на них.</li>
          <li>Тяните стрелку от точки справа на блоке к другому блоку.</li><li>«Если» меняет приоритет или статус задач, застрявших в статусе.</li>
          <li>Delete — удалить выбранное, Esc — снять выбор, ⌘Z — отменить.</li></ul></div>`, { align: 'end', width: 300 })}><${Icon} name="circle-help" size=${15} /></button>
      </div>
      <button class="btn" onClick=${cancel}>Отмена</button><button class="btn primary" aria-label="Сохранить таскфлоу" onClick=${save}>Сохранить</button>
    </header>

    ${sel ? html`<aside class="wf-float wf-inspector" key=${sel.node || sel.rule || sel.from + '>' + sel.to}>
      <button class="icon-btn wf-insp-close" title="Снять выбор (Esc)" aria-label="Снять выбор" onClick=${() => setSel(null)}><${Icon} name="x" size=${14} /></button>
      ${selRule ? html`<${RuleInspector} r=${selRule} />`
      : sel?.node ? html`
        <span class="drawer-label">Блок статуса</span>
        ${selOwn ? html`<input class="input" value=${selOwn.name} aria-label="Название блока" maxlength="60" onInput=${(e) => patchOwn(selOwn.id, { name: e.target.value }, 'own' + selOwn.id)} />
          <span class="drawer-label">Цвет</span>
          <div class="wf-swatches">${W.COLORS.map((c) => html`<button key=${c} class=${'wf-swatch' + (selOwn.color === c ? ' on' : '')} style=${{ background: c }} aria-label=${'Цвет ' + c} onClick=${() => patchOwn(selOwn.id, { color: c })}></button>`)}</div>
          <span class="drawer-label">Категория</span>
          <select class="input" value=${selOwn.cat} aria-label="Категория статуса" onChange=${(e) => patchOwn(selOwn.id, { cat: e.target.value })}>
            ${Object.entries(W.CATEGORIES).map(([k, v]) => html`<option value=${k}>${v}</option>`)}</select>
          <p class="muted small" style="margin:0">Категория задаёт колонку доски; «Готово» отмечает элемент выполненным.</p>`
        : html`<b>${selMeta.title}</b><p class="muted small" style="margin:0">Встроенный статус · ${W.CATEGORIES[selMeta.cat]}. Название меняется только у своих блоков.</p>`}
        <span class="drawer-label">Роли этапа</span>
        <${RolePick} on=${list(draft.stageRoles?.[sel.node])} onToggle=${(rid) => toggleStageRole(sel.node, rid)}
          empty="Не выбрано — исполнитель любой. С ролями задача на этом этапе ждёт их участников: они берут её в работу." />
        <span class="drawer-label">Переходы отсюда</span>
        ${list(draft.transitions[sel.node]).length ? list(draft.transitions[sel.node]).map((to) => html`<div key=${to} class="row small" style="gap:6px">
          <${Icon} name="arrow-up-right" size=${12} /><span class="ellipsis grow">${meta(to).title}</span>
          <button class="icon-btn" title="Убрать переход" onClick=${() => toggleEdge(sel.node, to)}><${Icon} name="x" size=${11} /></button></div>`)
          : html`<span class="faint small">Нет — конечный статус</span>`}
        <button class="btn small" onClick=${(e) => menu(e.currentTarget, draft.statuses.filter((x) => x !== sel.node && !list(draft.transitions[sel.node]).includes(x)).map((x) => ({ label: meta(x).title, action: () => toggleEdge(sel.node, x) })))}>
          <${Icon} name="plus" size=${12} /> Переход</button>
        <span class="drawer-label">Условия «Если»</span>
        ${rules.filter((r) => r.status === sel.node).map((r) => html`<button key=${r.id} class="wf-chip" onClick=${() => setSel({ rule: r.id })}><${Icon} name="split" size=${12} /><span class="ellipsis grow">${condText(r.conditions[0])}${r.conditions.length > 1 ? ' …' : ''}</span></button>`)}
        <button class="btn small" onClick=${() => addRule(RULE_PRESETS[0], draft.layout[sel.node] && { x: draft.layout[sel.node].x + NODE_W / 2, y: draft.layout[sel.node].y + NODE_H + 110 }, sel.node)}><${Icon} name="plus" size=${12} /> Условие для статуса</button>
        <div class="col" style="gap:6px;margin-top:auto">
          ${draft.initial !== sel.node ? html`<button class="btn small" onClick=${() => { snap(); set({ initial: sel.node }); }}><${Icon} name="play" size=${12} /> Сделать начальным</button>` : null}
          <button class="btn small danger" onClick=${() => removeNode(sel.node)}><${Icon} name="trash-2" size=${12} /> Убрать со схемы</button>
        </div>`
      : sel?.from ? html`
        <span class="drawer-label">Переход</span>
        <div class="row small" style="gap:6px;flex-wrap:wrap"><b>${meta(sel.from).title}</b><${Icon} name="arrow-up-right" size=${12} /><b>${meta(sel.to).title}</b></div>
        <p class="muted small" style="margin:0">Первый переход из статуса — основная кнопка в карточке элемента.</p>
        <span class="drawer-label">Кто выполняет переход</span>
        <${RolePick} on=${list(draft.transitionRoles?.[sel.from]?.[sel.to])} onToggle=${(rid) => toggleEdgeRole(sel.from, sel.to, rid)}
          empty="Не выбрано — любой участник с правом редактирования." />
        ${list(draft.transitions[sel.from]).includes(sel.to) ? html`<button class="btn small danger" onClick=${() => toggleEdge(sel.from, sel.to)}><${Icon} name="trash-2" size=${12} /> Удалить переход</button>` : null}`
      : null}
    </aside>` : null}

    <div class="wf-float wf-dock">
      <div class=${'wf-seg seg-thumb' + (dock === 'rule' ? ' second' : '')} role="tablist"><span class="seg-knob" aria-hidden="true"></span>
        <button role="tab" aria-selected=${dock === 'status'} class=${dock === 'status' ? 'on' : ''} onClick=${() => setDock('status')}><${Icon} name="blocks" size=${13} /> Статусы</button>
        <button role="tab" aria-selected=${dock === 'rule'} class=${dock === 'rule' ? 'on' : ''} onClick=${() => setDock('rule')}><${Icon} name="split" size=${13} /> Условия</button>
      </div>
      <div class="wf-tiles">
        ${dock === 'status' ? html`
          ${statusTiles.map((t) => html`<div key=${t.key} class="wf-tile-wrap"><button class="wf-tile" style=${{ '--tc': t.m.color }} title="Нажмите или перетащите на полотно"
            onPointerDown=${(e) => tileDown(e, t)} onClick=${() => tileClick(t)}>
            <span class="wf-node-bar"></span><span class="col wf-node-text"><b class="ellipsis">${t.m.title}</b><span class="faint small">${t.m.custom ? 'Свой · ' : ''}${W.CATEGORIES[t.m.cat]}</span></span></button>
            ${t.del ? html`<button class="icon-btn wf-tile-del" title="Удалить блок из проекта" aria-label=${'Удалить блок ' + t.m.title} onClick=${t.del}><${Icon} name="trash-2" size=${11} /></button>` : null}</div>`)}
          ${statusTiles.length ? null : html`<span class="faint small wf-tiles-empty">Все статусы уже на схеме</span>`}
          <button class="wf-tile wf-tile-new" onClick=${newBlock}><${Icon} name="plus" size=${14} /> Новый блок</button>`
        : ruleTiles.map((t) => html`<div key=${t.key} class="wf-tile-wrap"><button class="wf-tile wf-tile-rule" title="Нажмите или перетащите на полотно"
            onPointerDown=${(e) => tileDown(e, t)} onClick=${() => tileClick(t)}>
            <span class="wf-rule-ic"><${Icon} name=${t.pr.icon} size=${14} /></span><span class="col wf-node-text"><b class="ellipsis">${t.pr.title}</b><span class="faint small ellipsis">${t.pr.hint}</span></span></button></div>`)}
      </div>
    </div>
    ${ghost ? html`<div class="wf-ghost" style=${{ left: ghost.x / viewScale() + 'px', top: ghost.y / viewScale() + 'px', '--tc': ghost.item.m?.color || 'var(--orange)' }}>
      <span class="wf-node-bar"></span><b class="ellipsis">${ghost.item.m?.title || ghost.item.pr.title}</b></div>` : null}
  </div>`;
}

/** Сохранение таскфлоу в черновик настроек проекта; свои блоки сохраняются вместе с ним, если переданы. */
export function saveWorkflow(p, next, statuses, quiet = false) {
  const p2 = D.folder(p.id);
  const exists = list(p2.workflows).some((w) => w.id === next.id);
  const patch = { workflows: exists ? list(p2.workflows).map((w) => (w.id === next.id ? next : w)) : [...list(p2.workflows), next] };
  if (statuses) patch.statuses = statuses;
  D.updateFolder(p.id, patch);
  if (!quiet) toast(D.dirty() ? 'Таскфлоу изменён — сохраните настройки проекта' : 'Таскфлоу сохранён');
}

/**
 * Редактор схемы — во всю страницу поверх настроек. «Сохранить» в нём сразу записывает настройки проекта:
 * второй, «внешней» кнопки сохранения для схемы не нужно.
 */
export function editWorkflow(p, wf) {
  modal((close) => html`<${WorkflowEditor} p=${p} wf=${wf} close=${close} onSave=${async (next, statuses) => {
    saveWorkflow(p, next, statuses, true);
    try { await D.commit(); toast('Таскфлоу сохранён'); } catch (e) { toast(e.message || 'Не удалось сохранить таскфлоу', true); }
  }} />`, { size: 'wf-modal', sticky: true, motion: 'rise', label: 'Редактор таскфлоу' });
}

/** Мини-схема пути: блоки по порядку раскладки. */
const FlowPreview = ({ w, p }) => html`<div class="wi-flow">${[...w.statuses].sort((a, b) => (w.layout?.[a]?.x ?? 0) - (w.layout?.[b]?.x ?? 0) || (w.layout?.[a]?.y ?? 0) - (w.layout?.[b]?.y ?? 0))
  .map((s, i) => html`${i ? html`<span class="faint">→</span>` : null}<span class="wi-status"><span class="board-dot" style=${{ background: W.statusColor(s, p) }}></span>${W.statusMeta(s, p).title}</span>`)}</div>`;

const usersOf = (p, wid) => [...Object.entries(p.typeConfig || {}).filter(([, c]) => c.workflow === wid).map(([t]) => W.typeMeta(t, p).title),
  ...list(p.customTypes).filter((t) => t.workflow === wid).map((t) => t.name)];

/** Раздел «Таскфлоу»: список схем статусов; схема открывается в редакторе во всю страницу. */
export function WorkflowsSection({ p, can }) {
  const flows = list(p.workflows);
  const open = (w) => editWorkflow(D.folder(p.id), w);
  const add = (w) => { saveWorkflow(p, w, null, true); open(w); };
  const create = (e) => menu(e.currentTarget, [
    { label: 'Пустой таскфлоу', icon: 'plus', action: async () => {
      const name = await promptBox('Новый таскфлоу', '', { ok: 'Создать', placeholder: 'Например, «Испытания изделия»' });
      if (!name?.trim()) return;
      add({ id: uid('w'), name: name.trim(), initial: 'todo', statuses: ['todo'], transitions: {}, layout: {} });
    } }, '-', { header: 'Копия встроенного цикла' },
    ...W.allTypes(p).map((t) => ({ label: W.typeMeta(t, p).title, icon: W.typeMeta(t, p).icon, action: () => add(workflowFromType(t, p)) })),
  ]);
  const duplicate = (w) => saveWorkflow(p, { ...w, id: uid('w'), name: w.name + ' (копия)', layout: { ...w.layout } }, null, true);
  const remove = async (w) => {
    const users = usersOf(p, w.id);
    if (users.length) return toast(`Таскфлоу назначен типам: ${users.join(', ')}. Сначала выберите им другой таскфлоу`, true);
    if (await confirmBox('Удалить таскфлоу?', `«${w.name}» будет удалён из проекта.`)) D.updateFolder(p.id, { workflows: flows.filter((x) => x.id !== w.id) });
  };
  // Назначение типам: задачи типа идут по статусам и стрелкам этого таскфлоу. Свой тип всегда с таскфлоу.
  const assign = (anchor, w) => {
    const f = D.folder(p.id);
    const ref = (t) => W.customType(f, t)?.workflow || f.typeConfig?.[t]?.workflow || '';
    const toggle = (t) => {
      const on = ref(t) === w.id;
      if (W.customType(f, t)) {
        if (on) return toast('У пользовательского типа всегда есть таскфлоу — назначьте ему другой', true);
        return D.updateFolder(p.id, { customTypes: list(f.customTypes).map((x) => (x.id === t ? { ...x, workflow: w.id } : x)) });
      }
      const cfg = f.typeConfig || {};
      D.updateFolder(p.id, { typeConfig: { ...cfg, [t]: { required: list(cfg[t]?.required), ...(on ? {} : { workflow: w.id }) } } });
    };
    menu(anchor, [{ header: 'Задачи этих типов пойдут по схеме' }, ...W.allTypes(f).map((t) => {
      const cur = ref(t), other = cur && cur !== w.id ? list(f.workflows).find((x) => x.id === cur)?.name : '';
      return { label: (cur === w.id ? '✓ ' : '') + W.typeMeta(t, f).title + (other ? ` (сейчас «${other}»)` : ''), icon: W.typeMeta(t, f).icon, action: () => toggle(t) };
    })]);
  };
  const countEdges = (w) => w.statuses.reduce((n, s) => n + list(w.transitions?.[s]).filter((x) => w.statuses.includes(x)).length, 0);
  const startNew = can ? html`<button class="btn" onClick=${create}><${Icon} name="plus" size=${14} />Новый таскфлоу</button>` : null;
  return html`<${U.Group} label="Схемы статусов" hint="Один таскфлоу можно назначить нескольким типам"
      action=${can && flows.length ? html`<button class="btn small" onClick=${create}><${Icon} name="plus" size=${13} />Новый таскфлоу</button>` : null}>
    ${flows.length ? flows.map((w) => {
      const users = usersOf(p, w.id);
      return html`<${U.Row} key=${w.id} icon="waypoints" tone="var(--accent)" title=${w.name} label=${'Открыть схему ' + w.name} class="wf-row"
        detail=${html`<span>${users.length ? 'Используют: ' + users.join(', ') : 'Не назначен ни одному типу'}</span><${FlowPreview} w=${w} p=${p} />`}
        onClick=${can ? () => open(w) : null}>
        <span class="sr-meta">${w.statuses.length} ${pluralStatus(w.statuses.length)} · ${countEdges(w)} ${pluralEdge(countEdges(w))}</span>
        ${can ? html`<button class="icon-btn" title="Действия" aria-label=${'Действия с таскфлоу ' + w.name} onClick=${(e) => menu(e.currentTarget, [
          { label: 'Открыть схему', icon: 'waypoints', action: () => open(w) },
          { label: 'Назначить типам…', icon: 'tag', action: () => assign(e.currentTarget, w) },
          { label: 'Дублировать', icon: 'copy', action: () => duplicate(w) }, '-',
          { label: 'Удалить', icon: 'trash-2', danger: true, action: () => remove(w) },
        ])}><${Icon} name="ellipsis" size=${15} /></button>` : null}<//>`;
    }) : html`<${U.Empty} icon="waypoints" title="Своих таскфлоу пока нет" text="Типы идут по встроенным циклам. Создайте схему из блоков статусов и стрелок переходов — или возьмите встроенный цикл за основу." action=${startNew} />`}
  <//>`;
}

const pluralStatus = (n) => { const m = n % 10, h = n % 100; return m === 1 && h !== 11 ? 'статус' : m >= 2 && m <= 4 && (h < 10 || h >= 20) ? 'статуса' : 'статусов'; };
const pluralEdge = (n) => { const m = n % 10, h = n % 100; return m === 1 && h !== 11 ? 'переход' : m >= 2 && m <= 4 && (h < 10 || h >= 20) ? 'перехода' : 'переходов'; };

// MARK: - Роли проекта

const ROLE_PRESETS = ['Аналитики', 'Разработчики', 'Тестировщики', 'Метрологи', 'Конструкторы'];

/** Где роль включена в таскфлоу: этапы и переходы. */
function roleUsage(p, rid) {
  const out = [];
  for (const w of list(p.workflows)) {
    for (const [st, ids] of Object.entries(w.stageRoles || {})) if (list(ids).includes(rid) && w.statuses.includes(st)) out.push(`этап «${W.statusMeta(st, p).title}» (${w.name})`);
    for (const [from, m] of Object.entries(w.transitionRoles || {})) for (const [to, ids] of Object.entries(m || {}))
      if (list(ids).includes(rid)) out.push(`переход «${W.statusMeta(from, p).title} → ${W.statusMeta(to, p).title}» (${w.name})`);
  }
  return out;
}

/**
 * Раздел «Роли»: свои роли проекта (Тестировщики, Аналитики…) и их участники из пространства. Роли включаются
 * в таскфлоу: этапу назначаются роли-исполнители, стрелке — роли, которым разрешён переход.
 */
function RoleSheet({ pid, id, can, close }) {
  D.useDraft(); S.useData();
  const p = D.folder(pid);
  const roles = list(p?.roles);
  const r = roles.find((x) => x.id === id);
  if (!r) return html`<p class="muted">Роль удалена.</p>`;
  const members = S.db.members[p.spaceId] || [];
  const who = (mid) => members.find((m) => m.id === mid);
  const patch = (d) => D.updateFolder(pid, { roles: roles.map((x) => (x.id === id ? { ...x, ...d } : x)) });
  const free = members.filter((m) => !list(r.members).includes(m.id));
  const used = roleUsage(p, id);
  return html`
    <${U.Field} label="Название"><input class="input" disabled=${!can} defaultValue=${r.name} key=${r.name} aria-label="Название роли" maxlength="60"
      onBlur=${(e) => { const v = e.target.value.trim(); if (v && v !== r.name) patch({ name: v }); else e.target.value = r.name; }} onKeyDown=${(e) => { if (e.key === 'Enter') e.target.blur(); }} /><//>
    <${U.Field} label="Цвет"><div class="wf-swatches">${W.COLORS.map((c) => html`<button key=${c} disabled=${!can} class=${'wf-swatch' + (r.color === c ? ' on' : '')} style=${{ background: c }} aria-label=${'Цвет ' + c} onClick=${() => patch({ color: c })}></button>`)}</div><//>
    <${U.Field} label=${'Участники · ' + list(r.members).length}>
      <div class="sg-card role-sheet-list">${list(r.members).map((mid) => { const m = who(mid); return html`<${U.Row} key=${mid} icon="user" title=${m ? m.name || m.email : 'Участник покинул пространство'} detail=${m?.name ? m.email : null}>
          ${can ? html`<button class="icon-btn" title="Убрать из роли" aria-label=${'Убрать из роли: ' + (m?.name || m?.email || mid)} onClick=${() => patch({ members: list(r.members).filter((x) => x !== mid) })}><${Icon} name="x" size=${13} /></button>` : null}<//>`; })}
        ${!list(r.members).length ? html`<div class="sr"><span class="sr-detail">В роли пока никого</span></div>` : null}</div>
      ${can ? html`<div><button class="btn small" disabled=${!free.length} onClick=${(e) => menu(e.currentTarget, free.map((m) => ({ label: m.name || m.email, icon: 'user', action: () => patch({ members: [...list(r.members), m.id] }) })))}>
        <${Icon} name="user-plus" size=${13} />Добавить участника</button></div>` : null}<//>
    <${U.Field} label="Где действует" hint="Роли назначаются этапам и переходам в редакторе таскфлоу. Архитектор и Модераторы не ограничены ролями.">
      <span class="small">${used.length ? used.join('; ') : 'Пока не включена в таскфлоу'}</span><//>
    ${can ? html`<div class="sf-danger"><button class="btn danger-ghost" onClick=${async () => {
      if (!(await confirmBox('Удалить роль?', used.length ? `Роль «${r.name}» убирается из таскфлоу: ${used.join('; ')}. Эти этапы и переходы станут доступны всем.` : `Роль «${r.name}» будет удалена из проекта.`))) return;
      const strip = (ids) => list(ids).filter((x) => x !== id);
      D.updateFolder(pid, { roles: roles.filter((x) => x.id !== id), workflows: list(p.workflows).map((w) => ({ ...w,
        stageRoles: Object.fromEntries(Object.entries(w.stageRoles || {}).map(([k, v]) => [k, strip(v)])),
        transitionRoles: Object.fromEntries(Object.entries(w.transitionRoles || {}).map(([k, m]) => [k, Object.fromEntries(Object.entries(m || {}).map(([t, v]) => [t, strip(v)]))])) })) });
      close();
    }}><${Icon} name="trash-2" size=${14} />Удалить роль</button></div>` : null}`;
}

export function RolesSection({ p, can }) {
  const roles = list(p.roles);
  const members = S.db.members[p.spaceId] || [];
  const open = (r) => U.sheet('Роль «' + r.name + '»', (close) => html`<${RoleSheet} pid=${p.id} id=${r.id} can=${can} close=${close} />`);
  const add = (name) => {
    const r = { id: uid('r'), name: name.slice(0, 60), color: W.COLORS[(roles.length + 1) % W.COLORS.length], members: [] };
    D.updateFolder(p.id, { roles: [...roles, r] });
    return r;
  };
  const create = async () => {
    const name = await promptBox('Новая роль', '', { ok: 'Создать', placeholder: 'Например, «Тестировщики»' });
    if (name?.trim()) open(add(name.trim()));
  };
  const unused = ROLE_PRESETS.filter((x) => !roles.some((r) => r.name === x));
  const names = (r) => list(r.members).map((id) => { const m = members.find((x) => x.id === id); return m ? m.name || m.email : null; }).filter(Boolean);
  return html`<${U.Group} label="Роли проекта" hint="Кто работает на этапах таскфлоу и переводит задачи дальше"
      action=${can && roles.length ? html`<button class="btn small" onClick=${create}><${Icon} name="plus" size=${13} />Роль</button>` : null}>
    ${roles.length ? roles.map((r) => {
      const used = roleUsage(p, r.id).length;
      const n = names(r);
      return html`<${U.Row} key=${r.id} icon="users" tone=${r.color} title=${r.name} onClick=${() => open(r)}
        detail=${(n.length ? n.slice(0, 3).join(', ') + (n.length > 3 ? ` и ещё ${n.length - 3}` : '') : 'Нет участников') + ' · ' + (used ? `в таскфлоу: ${used}` : 'не в таскфлоу')} />`;
    }) : html`<${U.Empty} icon="users" title="Ролей пока нет" text="Без ролей этапы таскфлоу доступны любому участнику. Начните с типовой роли:"
        action=${can ? html`<div class="sg-chips" style="justify-content:center">${unused.slice(0, 4).map((x) => html`<button key=${x} class="btn small" onClick=${() => add(x)}>+ ${x}</button>`)}
          <button class="btn small primary" onClick=${create}><${Icon} name="plus" size=${13} />Своя роль</button></div>` : null} />`}
  <//>`;
}

// MARK: - Собственные типы

export function pickIcon(anchor, current, onPick) {
  popover(anchor, (close) => html`<div class="wf-icons" role="listbox" aria-label="Значок типа">${W.TYPE_ICONS.map((name) => html`<button key=${name} role="option" aria-selected=${name === current}
    class=${'wf-icon' + (name === current ? ' on' : '')} title=${name} onClick=${() => { close(); onPick(name); }}><${Icon} name=${name} size=${16} /></button>`)}</div>`, { width: 236 });
}

/** Новый тип: название, затем таскфлоу — существующий или копия встроенного цикла задачи.
 *  После создания сразу открывается выбор значка: у пользовательского типа он свой. */
export async function addCustomType(p, anchor) {
  const name = await promptBox('Новый тип элемента', '', { ok: 'Создать', placeholder: 'Например, «Испытание» или «Заявка заказчика»' });
  if (!name?.trim()) return;
  let workflows = list(p.workflows);
  let wid = workflows[0]?.id;
  if (!wid) { const w = workflowFromType('task', p, `Таскфлоу «${name.trim()}»`); workflows = [...workflows, w]; wid = w.id; }
  const t = { id: uid('t'), name: name.trim().slice(0, 60), icon: W.TYPE_ICONS[(list(p.customTypes).length + 2) % W.TYPE_ICONS.length], color: W.COLORS[list(p.customTypes).length % W.COLORS.length], workflow: wid };
  const types = list(p.types).length ? [...p.types, t.id] : [];
  D.updateFolder(p.id, { workflows, customTypes: [...list(p.customTypes), t], types });
  if (anchor) pickIcon(anchor, t.icon, (icon) => {
    const cur = D.folder(p.id);
    D.updateFolder(p.id, { customTypes: list(cur.customTypes).map((x) => (x.id === t.id ? { ...x, icon } : x)) });
  });
}

export function CustomTypeCard({ p, t, can, enabled, onToggle, children }) {
  const patch = (d) => D.updateFolder(p.id, { customTypes: list(p.customTypes).map((x) => (x.id === t.id ? { ...x, ...d } : x)) });
  const remove = async () => {
    const n = S.db.tasks.filter((x) => x.projectId === p.id && x.type === t.id).length;
    if (n) return toast(`Тип используют элементы (${n}) — сначала смените им тип`, true);
    if (!(await confirmBox('Удалить тип?', `Тип «${t.name}» исчезнет из проекта.`))) return;
    D.updateFolder(p.id, { customTypes: list(p.customTypes).filter((x) => x.id !== t.id), types: list(p.types).filter((x) => x !== t.id),
      templates: list(p.templates).filter((x) => x.type !== t.id) });
  };
  return html`<div class=${'wi-type-card' + (enabled ? ' on' : '')}>
    <div class="wi-type-id">
      <div class="row" style="gap:8px">
        <input type="checkbox" disabled=${!can} checked=${enabled} onChange=${onToggle} aria-label=${'Тип ' + t.name} />
        <button class="wf-type-icon" style=${{ '--tc': t.color }} disabled=${!can} title="Сменить значок" aria-label="Сменить значок типа" onClick=${(e) => pickIcon(e.currentTarget, t.icon, (icon) => patch({ icon }))}>
          <${Icon} name=${t.icon} size=${15} /></button>
        <input class="input grow" disabled=${!can} defaultValue=${t.name} key=${t.name} aria-label="Название типа" maxlength="60"
          onBlur=${(e) => { const v = e.target.value.trim(); if (v && v !== t.name) patch({ name: v }); }} onKeyDown=${(e) => { if (e.key === 'Enter') e.target.blur(); }} />
        ${can ? html`<button class="icon-btn" title="Удалить тип" onClick=${remove}><${Icon} name="trash-2" size=${14} /></button>` : null}
      </div>
      <span class="wi-kind-tag">Свой тип</span>
      <div class="wf-swatches">${W.COLORS.map((c) => html`<button key=${c} disabled=${!can} class=${'wf-swatch' + (t.color === c ? ' on' : '')} style=${{ background: c }} aria-label=${'Цвет ' + c} onClick=${() => patch({ color: c })}></button>`)}</div>
    </div>
    <div class="wi-type-body">${children}</div>
  </div>`;
}

/** Выбор таскфлоу для типа: встроенный цикл (только у встроенных типов) или своя схема. */
export function WorkflowPick({ p, type, can, bare }) {
  const custom = W.customType(p, type);
  const cur = custom ? custom.workflow : p.typeConfig?.[type]?.workflow || '';
  const set = (wid) => {
    if (custom) return D.updateFolder(p.id, { customTypes: list(p.customTypes).map((x) => (x.id === type ? { ...x, workflow: wid } : x)) });
    const cfg = p.typeConfig || {};
    D.updateFolder(p.id, { typeConfig: { ...cfg, [type]: { required: list(cfg[type]?.required), ...(wid ? { workflow: wid } : {}) } } });
  };
  const w = list(p.workflows).find((x) => x.id === cur);
  return html`<div class="row" style="gap:6px;flex-wrap:wrap">
    ${bare ? null : html`<span class="muted small">Таскфлоу:</span>`}
    <select class="input wi-select" disabled=${!can} value=${cur} aria-label=${'Таскфлоу типа ' + W.typeMeta(type, p).title} onChange=${(e) => set(e.target.value)}>
      ${custom ? null : html`<option value="">Встроенный цикл</option>`}
      ${list(p.workflows).map((x) => html`<option value=${x.id}>${x.name}</option>`)}</select>
    ${can && w ? html`<button class="btn small" onClick=${() => editWorkflow(p, w)}><${Icon} name="waypoints" size=${12} /> Схема</button>` : null}
    ${can && !w ? html`<button class="btn small" title="Создать свой таскфлоу на основе встроенного цикла и назначить его типу" onClick=${() => {
      const nw = workflowFromType(type, p);
      const cfg = p.typeConfig || {};
      D.updateFolder(p.id, { workflows: [...list(p.workflows), nw], typeConfig: { ...cfg, [type]: { required: list(cfg[type]?.required), workflow: nw.id } } });
      editWorkflow(D.folder(p.id), nw);
    }}><${Icon} name="waypoints" size=${12} /> Настроить таскфлоу</button>` : null}
  </div>`;
}

// MARK: - Шаблоны задач

/** Окно шаблона: тип, название, описание, приоритет, теги и поля со значениями по умолчанию; свои поля шаблона создаются здесь же. */
function TemplateEditor({ p, tpl, close }) {
  const [d, setD] = useState(() => ({ ...tpl, tags: [...list(tpl.tags)], values: { ...(tpl.values || {}) } }));
  const [fields, setFields] = useState(() => list(p.fields).map((f) => ({ ...f })));
  const set = (patch) => setD((x) => ({ ...x, ...patch }));
  const proj = { ...p, fields };
  const shown = W.fieldsFor(proj, d.type, d.id);
  const own = (f) => list(f.templates).length > 0;
  const addField = async () => {
    const name = await promptBox('Поле шаблона', '', { ok: 'Добавить', placeholder: 'Например, «Температура испытаний»' });
    if (!name?.trim()) return;
    setFields((fs) => [...fs, { id: uid('f'), name: name.trim().slice(0, 80), kind: 'text', types: [], templates: [d.id], required: false }]);
  };
  const patchField = (id, patch) => setFields((fs) => fs.map((f) => (f.id === id ? { ...f, ...patch } : f)));
  const dropField = (f) => {
    setFields((fs) => fs.flatMap((x) => {
      if (x.id !== f.id) return [x];
      const rest = list(x.templates).filter((t) => t !== d.id);
      return rest.length ? [{ ...x, templates: rest }] : [];
    }));
    setD((x) => { const { [f.id]: _, ...values } = x.values; return { ...x, values }; });
  };
  const save = () => {
    if (!d.name.trim()) return toast('Назовите шаблон', true);
    const ids = new Set(W.fieldsFor({ ...p, fields }, d.type, d.id).map((f) => f.id));
    const values = Object.fromEntries(Object.entries(d.values).filter(([k, v]) => ids.has(k) && v != null && v !== '' && !(Array.isArray(v) && !v.length)));
    const next = { ...d, name: d.name.trim(), values };
    const cur = D.folder(p.id);
    const templates = list(cur.templates).some((x) => x.id === d.id) ? list(cur.templates).map((x) => (x.id === d.id ? next : x)) : [...list(cur.templates), next];
    D.updateFolder(p.id, { templates, fields });
    toast(D.dirty() ? 'Шаблон изменён — сохраните настройки проекта' : 'Шаблон сохранён');
    close();
  };
  const types = W.enabledTypes(p);
  return html`<div class="col" style="min-height:0">
    <div class="modal-head"><div class="task-modal-title">Шаблон задачи</div><p class="muted small">При создании элемента по шаблону подставятся тип, текст и поля со значениями.</p></div>
    <div class="modal-body col">
      <div class="task-form-grid">
        <label class="task-form-field"><span>Название шаблона <b>*</b></span><input class="input" value=${d.name} maxlength="80" onInput=${(e) => set({ name: e.target.value })} /></label>
        <div class="task-form-field"><span>Тип элемента</span><select class="input" value=${d.type} aria-label="Тип элемента" onChange=${(e) => set({ type: e.target.value })}>
          ${types.map((id) => html`<option value=${id}>${W.typeMeta(id, p).title}</option>`)}</select></div>
      </div>
      <label class="task-form-field"><span>Название элемента</span><input class="input" value=${d.title} maxlength="500" placeholder="Можно оставить пустым" onInput=${(e) => set({ title: e.target.value })} /></label>
      <label class="task-form-field"><span>Описание</span><textarea class="textarea" rows="5" value=${d.notes} placeholder="Структура описания: разделы, чек-лист…" onInput=${(e) => set({ notes: e.target.value })}></textarea></label>
      <div class="task-form-grid">
        <label class="task-form-field"><span>Приоритет</span><select class="input" value=${d.priority} onChange=${(e) => set({ priority: e.target.value })}>
          <option value="none">Без приоритета</option><option value="high">Высокий</option><option value="medium">Средний</option><option value="low">Низкий</option></select></label>
        <label class="task-form-field"><span>Теги</span><input class="input" defaultValue=${d.tags.join(', ')} placeholder="Через запятую"
          onBlur=${(e) => set({ tags: [...new Set(e.target.value.split(',').map((x) => x.trim()).filter(Boolean))] })} /></label>
      </div>
      <div class="row"><b class="grow small">Поля · ${shown.length}</b><button class="btn small" onClick=${addField}><${Icon} name="plus" size=${12} /> Поле шаблона</button></div>
      ${shown.length ? html`<div class="col wf-tpl-fields">${shown.map((f) => html`<div key=${f.id} class="wf-tpl-field">
        ${own(f) ? html`<input class="input" value=${f.name} aria-label="Название поля" maxlength="80" onInput=${(e) => patchField(f.id, { name: e.target.value })} />
          <select class="input" value=${f.kind} aria-label="Вид поля" onChange=${(e) => patchField(f.id, { kind: e.target.value, options: ['list', 'multi'].includes(e.target.value) ? (f.options?.length ? f.options : ['Вариант 1']) : undefined })}>
            ${Object.entries(W.FIELD_KINDS).map(([k, v]) => html`<option value=${k}>${v}</option>`)}</select>`
          : html`<span class="ellipsis" title="Общее поле проекта">${f.name}</span><span class="muted small">${W.FIELD_KINDS[f.kind]} · общее</span>`}
        ${own(f) && ['list', 'multi'].includes(f.kind) ? html`<input class="input wf-span" defaultValue=${list(f.options).join(', ')} aria-label="Значения через запятую" placeholder="Значения через запятую"
          onBlur=${(e) => { const o = e.target.value.split(',').map((x) => x.trim()).filter(Boolean); if (o.length) patchField(f.id, { options: o }); }} />` : null}
        <div class="wf-span row" style="gap:8px">
          <span class="muted small">По умолчанию</span>
          <div class="grow"><${W.FieldInput} f=${f} value=${d.values[f.id]} space=${S.space(p.spaceId)} onChange=${(v) => set({ values: { ...d.values, [f.id]: v } })} /></div>
          ${own(f) ? html`<label class="wi-check small"><input type="checkbox" checked=${!!f.required} onChange=${(e) => patchField(f.id, { required: e.target.checked })} /> Обязательное</label>
            <button class="icon-btn" title="Убрать поле из шаблона" onClick=${() => dropField(f)}><${Icon} name="trash-2" size=${13} /></button>` : null}
        </div>
      </div>`)}</div>` : html`<p class="muted small" style="margin:0">У типа нет полей. Добавьте поле шаблона — оно появится только у элементов, созданных по этому шаблону.</p>`}
    </div>
    <div class="modal-foot"><button class="btn" onClick=${close}>Отмена</button><button class="btn primary" onClick=${save}>Сохранить шаблон</button></div>
  </div>`;
}

export const editTemplate = (p, tpl) => modal((close) => html`<${TemplateEditor} p=${p} tpl=${tpl} close=${close} />`, { size: 'wide', sticky: true });

export function TemplatesSection({ p, can }) {
  const tpls = list(p.templates);
  const create = async () => {
    const name = await promptBox('Новый шаблон задачи', '', { ok: 'Создать', placeholder: 'Например, «Протокол испытаний»' });
    if (name?.trim()) editTemplate(p, { id: uid('tp'), name: name.trim(), type: W.enabledTypes(p)[0], title: '', notes: '', priority: 'none', tags: [], values: {} });
  };
  const remove = async (t) => {
    if (!(await confirmBox('Удалить шаблон?', `Поля, созданные только для «${t.name}», тоже будут удалены.`))) return;
    const fields = list(p.fields).flatMap((f) => {
      if (!list(f.templates).includes(t.id)) return [f];
      const rest = f.templates.filter((x) => x !== t.id);
      return rest.length ? [{ ...f, templates: rest }] : [];
    });
    D.updateFolder(p.id, { fields, templates: tpls.filter((x) => x.id !== t.id) });
  };
  const duplicate = (t) => {
    const id = uid('tp'), map = {};
    const copies = list(p.fields).filter((f) => list(f.templates).length === 1 && f.templates[0] === t.id).map((f) => { map[f.id] = uid('f'); return { ...f, id: map[f.id], templates: [id] }; });
    const values = Object.fromEntries(Object.entries(t.values || {}).map(([k, v]) => [map[k] || k, v]));
    D.updateFolder(p.id, { templates: [...tpls, { ...t, id, name: t.name + ' (копия)', values }], fields: [...list(p.fields), ...copies] });
  };
  return html`<${U.Group} label="Шаблоны" hint="Тип, текст и поля с готовыми значениями"
      action=${can && tpls.length ? html`<button class="btn small" onClick=${create}><${Icon} name="plus" size=${13} />Шаблон</button>` : null}>
    ${tpls.length ? tpls.map((t) => {
      const m = W.typeMeta(t.type, p), n = W.fieldsFor(p, t.type, t.id).length;
      return html`<${U.Row} key=${t.id} icon=${m.icon} tone=${m.color} title=${t.name} onClick=${can ? () => editTemplate(p, t) : null}
        detail=${[m.title, `полей: ${n}`, t.title ? `«${t.title}»` : ''].filter(Boolean).join(' · ')}>
        ${can ? html`<button class="icon-btn" title="Действия" aria-label=${'Действия с шаблоном ' + t.name} onClick=${(e) => menu(e.currentTarget, [
          { label: 'Изменить', icon: 'pencil', action: () => editTemplate(p, t) },
          { label: 'Дублировать', icon: 'copy', action: () => duplicate(t) }, '-',
          { label: 'Удалить', icon: 'trash-2', danger: true, action: () => remove(t) },
        ])}><${Icon} name="ellipsis" size=${15} /></button>` : null}<//>`;
    }) : html`<${U.Empty} icon="file-plus" title="Шаблонов пока нет" text="Поля шаблона видны только у элементов, созданных по нему."
        action=${can ? html`<button class="btn" onClick=${create}><${Icon} name="plus" size=${14} />Новый шаблон</button>` : null} />`}
  <//>`;
}

/** Заготовка элемента по шаблону проекта — для окна создания и кнопки «Шаблон» в карточке. */
export function fromTemplate(tpl) {
  return { type: tpl.type, title: tpl.title, notes: tpl.notes, priority: tpl.priority, tags: [...list(tpl.tags)], fields: { ...(tpl.values || {}) }, templateId: tpl.id };
}
