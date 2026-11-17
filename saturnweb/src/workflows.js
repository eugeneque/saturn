// Настройка процесса проекта: таскфлоу (схемы статусов) с графическим редактором, собственные типы элементов
// со значком и таскфлоу, шаблоны задач с набором полей. Данные лежат в записи проекта (statuses, workflows,
// customTypes, templates, fields); правила и проверку повторяет сервер (saturnadmin/src/workitems.ts).
import { useEffect, useRef, useState } from '../vendor/preact-htm.js';
import * as S from './store.js';
import * as D from './settingsdraft.js';
import { confirmBox, html, Icon, menu, modal, popover, promptBox, toast, viewScale } from './ui.js';
import * as W from './workitems.js';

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

/**
 * Стрелка перехода: плавная кривая из точки-порта справа на блоке-источнике в левый край блока-цели. Прямой шаг
 * (цель правее) — S-образная кривая; обратный шаг (цель левее или в том же столбце) огибает блоки дугой сверху
 * или снизу. Встречный переход пары входит чуть ниже центра, чтобы стрелки не сливались.
 */
function edgePath(a, b, back) {
  const PORT = 7;
  const sx = a.x + NODE_W + PORT, sy = a.y + NODE_H / 2;
  const ex = b.x, ey = b.y + NODE_H / 2 + (back && b.x < a.x ? 8 : 0);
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

/**
 * Графический редактор таскфлоу: блоки статусов ставятся куда угодно, стрелки тянутся от точки справа на блоке
 * к другому блоку. Свои блоки (с любым названием, цветом и категорией) создаются здесь же. В модальном окне
 * (embedded=false) и внутри раскрытой карточки на странице «Таскфлоу» (embedded=true).
 */
function WorkflowEditor({ p, wf, onSave, close, embedded = false }) {
  const [draft, setDraft] = useState(() => ({ ...wf, transitions: { ...wf.transitions }, statuses: [...wf.statuses], layout: autoLayout(wf),
    stageRoles: { ...(wf.stageRoles || {}) }, transitionRoles: Object.fromEntries(Object.entries(wf.transitionRoles || {}).map(([k, v]) => [k, { ...v }])) }));
  const roles = list(p.roles);
  const roleOf = (id) => roles.find((r) => r.id === id);
  const namesOf = (ids) => list(ids).map(roleOf).filter(Boolean);
  const [own, setOwn] = useState(() => list(p.statuses).map((x) => ({ ...x })));
  const [sel, setSel] = useState(null); // { node } | { from, to }
  const [link, setLink] = useState(null); // тянется стрелка: { from, x, y }
  const canvas = useRef(null);
  const meta = (s) => { const c = own.find((x) => x.id === s); return c ? { title: c.name, color: c.color, cat: c.cat, custom: true } : W.statusMeta(s, p); };
  const set = (patch) => setDraft((d) => ({ ...d, ...patch }));
  const point = (e) => { const r = canvas.current.getBoundingClientRect(); return { x: (e.clientX - r.left) / viewScale() + canvas.current.scrollLeft, y: (e.clientY - r.top) / viewScale() + canvas.current.scrollTop }; };
  const reach = reachable(draft);

  const freeSpot = () => {
    const pos = Object.values(draft.layout);
    for (let y = 32; ; y += GAP_Y) for (let x = 32; x < 32 + GAP_X * 4; x += GAP_X)
      if (!pos.some((q) => Math.abs(q.x - x) < NODE_W && Math.abs(q.y - y) < NODE_H + 10)) return { x, y };
  };
  const addNode = (s) => {
    if (draft.statuses.includes(s)) return;
    setDraft((d) => ({ ...d, statuses: [...d.statuses, s], layout: { ...d.layout, [s]: freeSpot() } }));
    setSel({ node: s });
  };
  const newBlock = async () => {
    const name = await promptBox('Новый блок статуса', '', { ok: 'Добавить', placeholder: 'Например, «На испытаниях»' });
    if (!name?.trim()) return;
    const s = { id: uid('s'), name: name.trim().slice(0, 60), color: W.COLORS[own.length % W.COLORS.length], cat: 'active' };
    setOwn((o) => [...o, s]);
    addNode(s.id);
  };
  const removeNode = (s) => {
    if (draft.statuses.length < 2) return toast('В пути должен остаться хотя бы один статус', true);
    setDraft((d) => {
      const statuses = d.statuses.filter((x) => x !== s);
      const transitions = Object.fromEntries(Object.entries(d.transitions).filter(([k]) => k !== s).map(([k, v]) => [k, v.filter((x) => x !== s)]));
      const { [s]: _, ...layout } = d.layout;
      const { [s]: __, ...stageRoles } = d.stageRoles || {};
      const transitionRoles = Object.fromEntries(Object.entries(d.transitionRoles || {}).filter(([k]) => k !== s).map(([k, v]) => { const { [s]: ___, ...rest } = v; return [k, rest]; }));
      return { ...d, statuses, transitions, layout, stageRoles, transitionRoles, initial: d.initial === s ? statuses[0] : d.initial };
    });
    setSel(null);
  };
  const toggleEdge = (from, to) => {
    if (from === to) return;
    setDraft((d) => {
      const cur = list(d.transitions[from]);
      const off = cur.includes(to);
      const { [to]: _, ...restRoles } = d.transitionRoles?.[from] || {};
      return { ...d, transitions: { ...d.transitions, [from]: off ? cur.filter((x) => x !== to) : [...cur, to] },
        transitionRoles: off ? { ...d.transitionRoles, [from]: restRoles } : d.transitionRoles };
    });
    setSel({ from, to });
  };
  const toggleStageRole = (s, rid) => setDraft((d) => {
    const cur = list(d.stageRoles?.[s]);
    return { ...d, stageRoles: { ...d.stageRoles, [s]: cur.includes(rid) ? cur.filter((x) => x !== rid) : [...cur, rid] } };
  });
  const toggleEdgeRole = (from, to, rid) => setDraft((d) => {
    const cur = list(d.transitionRoles?.[from]?.[to]);
    return { ...d, transitionRoles: { ...d.transitionRoles, [from]: { ...(d.transitionRoles?.[from] || {}), [to]: cur.includes(rid) ? cur.filter((x) => x !== rid) : [...cur, rid] } } };
  });
  /** Переключатели ролей: этап или переход. Пустой выбор — без ограничения. */
  const RolePick = ({ on, onToggle, empty }) => roles.length
    ? html`<div class="wf-roles">${roles.map((r) => html`<button key=${r.id} class=${'role-toggle' + (on.includes(r.id) ? ' on' : '')} style=${{ '--tc': r.color }}
        aria-pressed=${on.includes(r.id)} onClick=${() => onToggle(r.id)}><span class="board-dot" style=${{ background: r.color }}></span>${r.name}
        <span class="faint small">${list(r.members).length}</span></button>`)}</div>
      <p class="muted small" style="margin:0">${on.filter(roleOf).length ? '' : empty}</p>`
    : html`<p class="muted small" style="margin:0">Ролей в проекте пока нет — создайте их в разделе «Роли» настроек проекта.</p>`;
  const patchOwn = (id, patch) => setOwn((o) => o.map((x) => (x.id === id ? { ...x, ...patch } : x)));

  // Перетаскивание блока и протягивание стрелки — указателем (мышь, перо, палец).
  const dragNode = (e, s) => {
    if (e.button !== 0 || e.target.closest('.wf-port')) return;
    e.preventDefault();
    const start = point(e), origin = draft.layout[s];
    setSel({ node: s });
    const move = (ev) => {
      const q = point(ev);
      setDraft((d) => ({ ...d, layout: { ...d.layout, [s]: { x: Math.max(0, Math.round(origin.x + q.x - start.x)), y: Math.max(0, Math.round(origin.y + q.y - start.y)) } } }));
    };
    const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); };
    addEventListener('pointermove', move); addEventListener('pointerup', up);
  };
  const dragLink = (e, from) => {
    e.preventDefault(); e.stopPropagation();
    setLink({ from, ...point(e) });
    const move = (ev) => setLink({ from, ...point(ev) });
    const up = (ev) => {
      removeEventListener('pointermove', move); removeEventListener('pointerup', up);
      setLink(null);
      const to = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('[data-node]')?.dataset.node;
      if (to && to !== from && !list(draft.transitions[from]).includes(to)) toggleEdge(from, to);
    };
    addEventListener('pointermove', move); addEventListener('pointerup', up);
  };
  const onKey = (e) => {
    if (!['Delete', 'Backspace'].includes(e.key) || e.target.closest('input,select,textarea')) return;
    if (sel?.node) removeNode(sel.node);
    else if (sel?.from) toggleEdge(sel.from, sel.to);
  };

  const edges = draft.statuses.flatMap((from) => list(draft.transitions[from]).filter((to) => draft.layout[to]).map((to) => ({ from, to })));
  const width = Math.max(900, ...Object.values(draft.layout).map((q) => q.x + NODE_W + 80));
  const height = Math.max(420, ...Object.values(draft.layout).map((q) => q.y + NODE_H + 80));
  const palette = [...Object.keys(W.STATUS), ...own.map((x) => x.id)].filter((s) => !draft.statuses.includes(s));
  const used = (s) => S.db.tasks.some((t) => t.projectId === p.id && t.status === s);
  const unused = own.filter((x) => !draft.statuses.includes(x.id) && !list(p.workflows).some((w) => w.id !== draft.id && w.statuses.includes(x.id)) && !used(x.id));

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
    return { ...draft, name: draft.name.trim(), layout, transitions, stageRoles, transitionRoles };
  };
  // Встроенный редактор сразу пишет схему в черновик настроек: общая кнопка «Сохранить» страницы её не потеряет.
  const original = useRef(null);
  useEffect(() => {
    if (!embedded) return;
    const f = D.folder(p.id);
    if (!original.current) { original.current = { patch: D.snapshot(), data: { workflows: f.workflows, statuses: f.statuses } }; return; }
    if (draft.name.trim()) D.updateFolder(p.id, { workflows: list(f.workflows).map((w) => (w.id === draft.id ? normalized() : w)), statuses: own });
  }, [draft, own]);
  const cancel = () => {
    if (embedded && original.current) original.current.patch ? D.restore(original.current.patch) : D.updateFolder(p.id, original.current.data);
    close();
  };
  const save = () => {
    if (!draft.name.trim()) return toast('Назовите таскфлоу', true);
    onSave(normalized(), own);
    close();
  };

  const selMeta = sel?.node ? meta(sel.node) : null;
  const selOwn = sel?.node ? own.find((x) => x.id === sel.node) : null;
  return html`<div class=${'wf-editor' + (embedded ? ' wf-embedded' : '')} tabindex="-1" onKeyDown=${onKey}>
    <div class=${embedded ? 'wf-head-emb' : 'modal-head row'} style=${embedded ? '' : 'gap:10px'}>
      <${Icon} name="waypoints" size=${18} />
      <input class="input wf-name" value=${draft.name} aria-label="Название таскфлоу" onInput=${(e) => set({ name: e.target.value })} />
      <span class="muted small grow">Перетаскивайте блоки; тяните стрелку от точки справа на блоке к другому блоку. Delete — удалить выбранное.</span>
      ${embedded ? html`<button class="icon-btn wf-collapse" title="Свернуть" aria-label="Свернуть редактор" onClick=${close}><${Icon} name="chevron-down" size=${16} /></button>` : null}
    </div>
    <div class="wf-body">
      <aside class="wf-palette">
        <button class="btn primary small" onClick=${newBlock}><${Icon} name="plus" size=${12} /> Новый блок</button>
        <span class="drawer-label">Добавить на схему</span>
        ${palette.length ? palette.map((s) => html`<button key=${s} class="wf-chip" onClick=${() => addNode(s)} title="Добавить на схему">
          <span class="board-dot" style=${{ background: meta(s).color }}></span><span class="ellipsis grow">${meta(s).title}</span>${meta(s).custom ? html`<span class="faint small">свой</span>` : null}</button>`)
          : html`<span class="faint small">Все статусы уже на схеме</span>`}
        ${unused.length ? html`<span class="drawer-label" style="margin-top:8px">Неиспользуемые свои блоки</span>
          ${unused.map((x) => html`<div key=${x.id} class="row small" style="gap:6px"><span class="ellipsis grow">${x.name}</span>
            <button class="icon-btn" title="Удалить блок из проекта" onClick=${() => setOwn((o) => o.filter((y) => y.id !== x.id))}><${Icon} name="trash-2" size=${12} /></button></div>`)}` : null}
      </aside>
      <div class="wf-canvas" ref=${canvas} onPointerDown=${(e) => { if (e.target === canvas.current || e.target.classList.contains('wf-svg')) setSel(null); }}>
        <div class="wf-stage" style=${{ width: width + 'px', height: height + 'px' }}>
          <svg class="wf-svg" width=${width} height=${height}>
            <defs>
              <marker id="wf-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="currentColor" /></marker>
              <marker id="wf-arrow-on" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="var(--accent)" /></marker>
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
            ${link ? (() => { const a = draft.layout[link.from]; return html`<line class="wf-line wf-draft" x1=${a.x + NODE_W} y1=${a.y + NODE_H / 2} x2=${link.x} y2=${link.y} marker-end="url(#wf-arrow-on)" />`; })() : null}
          </svg>
          ${draft.statuses.map((s) => {
            const m = meta(s), q = draft.layout[s];
            return html`<div key=${s} data-node=${s} class=${'wf-node' + (sel?.node === s ? ' on' : '') + (reach.has(s) ? '' : ' lost')} style=${{ left: q.x + 'px', top: q.y + 'px', '--tc': m.color }}
              onPointerDown=${(e) => dragNode(e, s)} title=${reach.has(s) ? m.title : 'В этот статус нельзя попасть из начального'}>
              <span class="wf-node-bar"></span>
              <span class="col wf-node-text"><b class="ellipsis">${m.title}</b><span class="faint small">${draft.initial === s ? 'Начальный · ' : ''}${W.CATEGORIES[m.cat]}</span></span>
              ${draft.initial === s ? html`<span class="wf-start" title="Начальный статус"><${Icon} name="play" size=${11} /></span>` : null}
              <span class="wf-port" title="Потяните к другому блоку, чтобы разрешить переход" onPointerDown=${(e) => dragLink(e, s)}></span>
              ${namesOf(draft.stageRoles?.[s]).length ? html`<span class="wf-node-roles" title="Роли этапа">${namesOf(draft.stageRoles?.[s]).map((r) => html`<span key=${r.id} class="role-chip" style=${{ '--tc': r.color }}>${r.name}</span>`)}</span>` : null}
            </div>`;
          })}
        </div>
      </div>
      <aside class="wf-inspector">
        ${sel?.node ? html`
          <span class="drawer-label">Блок статуса</span>
          ${selOwn ? html`<input class="input" value=${selOwn.name} aria-label="Название блока" maxlength="60" onInput=${(e) => patchOwn(selOwn.id, { name: e.target.value })} />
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
          <div class="col" style="gap:6px;margin-top:auto">
            ${draft.initial !== sel.node ? html`<button class="btn small" onClick=${() => set({ initial: sel.node })}><${Icon} name="play" size=${12} /> Сделать начальным</button>` : null}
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
        : html`<span class="drawer-label">Схема</span>
          <p class="muted small" style="margin:0">Блоков: ${draft.statuses.length} · переходов: ${edges.length}.</p>
          ${draft.statuses.some((s) => !reach.has(s)) ? html`<p class="small wf-warn" style="margin:0"><${Icon} name="triangle-alert" size=${12} /> Пунктирные блоки недостижимы из начального статуса.</p>` : null}
          <p class="muted small" style="margin:0">Выберите блок или стрелку, чтобы изменить их.</p>
          <button class="btn small" onClick=${() => set({ layout: autoLayout({ ...draft, layout: {} }) })}><${Icon} name="layout-grid" size=${12} /> Расставить автоматически</button>`}
      </aside>
    </div>
    <div class=${embedded ? 'wf-foot-emb' : 'modal-foot'}><button class="btn" onClick=${cancel}>Отмена</button><button class="btn primary" onClick=${save}>Сохранить таскфлоу</button></div>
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

export function editWorkflow(p, wf) {
  modal((close) => html`<${WorkflowEditor} p=${p} wf=${wf} close=${close} onSave=${(next, statuses) => saveWorkflow(p, next, statuses)} />`, { size: 'wf-modal', sticky: true });
}

/** Мини-схема пути: блоки по порядку раскладки. */
const FlowPreview = ({ w, p }) => html`<div class="wi-flow">${[...w.statuses].sort((a, b) => (w.layout?.[a]?.x ?? 0) - (w.layout?.[b]?.x ?? 0) || (w.layout?.[a]?.y ?? 0) - (w.layout?.[b]?.y ?? 0))
  .map((s, i) => html`${i ? html`<span class="faint">→</span>` : null}<span class="wi-status"><span class="board-dot" style=${{ background: W.statusColor(s, p) }}></span>${W.statusMeta(s, p).title}</span>`)}</div>`;

const usersOf = (p, wid) => [...Object.entries(p.typeConfig || {}).filter(([, c]) => c.workflow === wid).map(([t]) => W.typeMeta(t, p).title),
  ...list(p.customTypes).filter((t) => t.workflow === wid).map((t) => t.name)];

/** Раздел «Таскфлоу»: схемы статусов, которые назначаются типам. Каждый таскфлоу — раскрывающаяся
 * карточка: внутри сразу открыт графический редактор схемы. */
export function WorkflowsSection({ p, can }) {
  const flows = list(p.workflows);
  const [openId, setOpenId] = useState(null);
  const close = () => setOpenId(null);
  // После сохранения или отмены настроек страницы раскрытая схема сворачивается к общему списку.
  const wasDirty = useRef(D.dirty());
  const dirtyNow = D.dirty();
  useEffect(() => { if (wasDirty.current && !dirtyNow) setOpenId(null); wasDirty.current = dirtyNow; }, [dirtyNow]);
  const add = (w) => { saveWorkflow(p, w); setOpenId(w.id); };
  const create = (e) => menu(e.currentTarget, [
    { label: 'Пустой таскфлоу', icon: 'plus', action: async () => {
      const name = await promptBox('Новый таскфлоу', '', { ok: 'Создать', placeholder: 'Например, «Испытания изделия»' });
      if (!name?.trim()) return;
      add({ id: uid('w'), name: name.trim(), initial: 'todo', statuses: ['todo'], transitions: {}, layout: {} });
    } }, '-',
    ...W.allTypes(p).map((t) => ({ label: `Копия цикла «${W.typeMeta(t, p).title}»`, icon: W.typeMeta(t, p).icon, action: () => add(workflowFromType(t, p)) })),
  ]);
  const duplicate = (w) => {
    const copy = { ...w, id: uid('w'), name: w.name + ' (копия)', layout: { ...w.layout } };
    saveWorkflow(p, copy);
    setOpenId(copy.id);
  };
  const remove = async (w) => {
    const users = usersOf(p, w.id);
    if (users.length) return toast(`Таскфлоу назначен типам: ${users.join(', ')}. Сначала выберите им другой таскфлоу`, true);
    if (await confirmBox('Удалить таскфлоу?', `«${w.name}» будет удалён из проекта.`)) {
      D.updateFolder(p.id, { workflows: flows.filter((x) => x.id !== w.id) });
      if (openId === w.id) setOpenId(null);
    }
  };
  // «Сохранить таскфлоу» во встроенном редакторе сразу записывает настройки проекта на сервер.
  const saveNow = async (next, statuses) => {
    saveWorkflow(p, next, statuses, true);
    try { await D.commit(); toast('Таскфлоу сохранён'); } catch (e) { toast(e.message || 'Не удалось сохранить таскфлоу', true); }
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
    menu(anchor, W.allTypes(f).map((t) => {
      const cur = ref(t), other = cur && cur !== w.id ? list(f.workflows).find((x) => x.id === cur)?.name : '';
      return { label: (cur === w.id ? '✓ ' : '') + W.typeMeta(t, f).title + (other ? ` (сейчас «${other}»)` : ''), icon: W.typeMeta(t, f).icon, action: () => toggle(t) };
    }));
  };
  const countEdges = (w) => w.statuses.reduce((n, s) => n + list(w.transitions?.[s]).filter((x) => w.statuses.includes(x)).length, 0);
  return html`<${Section} title="Таскфлоу" hint="Таскфлоу — схема из блоков статусов и стрелок разрешённых переходов. Один таскфлоу можно назначить нескольким типам. Раскройте карточку, чтобы менять схему прямо здесь. Чтобы задачи шли по таскфлоу, назначьте его типам кнопкой «Назначить типам» — тип выбирается при создании задачи.">
    ${flows.length ? html`<div class="wf-cards">${flows.map((w) => {
      const users = usersOf(p, w.id);
      const open = openId === w.id;
      return html`<div key=${w.id} class=${'wf-card' + (open ? ' open' : '')}>
        <div class="wf-card-head">
          <button class="wf-card-toggle" aria-expanded=${open} onClick=${() => setOpenId(open ? null : w.id)}>
            <${Icon} name="chevron-down" size=${15} class="wf-chev" />
            <span class="wf-card-title"><b>${w.name}</b>
              <span class="muted small">${users.length ? 'Используют: ' + users.join(', ') : 'Не назначен ни одному типу'}</span></span>
            <span class="wf-card-meta">${w.statuses.length} ${pluralStatus(w.statuses.length)} · ${countEdges(w)} ${pluralEdge(countEdges(w))}</span>
          </button>
          ${can ? html`<button class="btn small" title="Задачи выбранных типов пойдут по этому таскфлоу" onClick=${(e) => assign(e.currentTarget, w)}><${Icon} name="tag" size=${12} /> Назначить типам</button>` : null}
          ${can ? html`<button class="icon-btn" title="Ещё" aria-label="Действия с таскфлоу" onClick=${(e) => menu(e.currentTarget, [
            { label: 'Дублировать', icon: 'copy', action: () => duplicate(w) },
            { label: 'Удалить', icon: 'trash-2', action: () => remove(w) },
          ])}><${Icon} name="ellipsis" size=${14} /></button>` : null}
        </div>
        ${open ? html`<div class="wf-card-body"><${WorkflowEditor} embedded p=${p} wf=${w} close=${close} onSave=${saveNow} /></div>`
        : html`<div class="wf-card-preview"><${FlowPreview} w=${w} p=${p} /></div>`}
      </div>`;
    })}</div>` : html`<p class="muted small">Своих таскфлоу пока нет — типы идут по встроенным циклам.</p>`}
    ${can ? html`<div><button class="btn" onClick=${create}><${Icon} name="plus" size=${14} /> Новый таскфлоу</button></div>` : null}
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
export function RolesSection({ p, can }) {
  const roles = list(p.roles);
  const members = S.db.members[p.spaceId] || [];
  const who = (id) => members.find((m) => m.id === id);
  const save = (next) => D.updateFolder(p.id, { roles: next });
  const patch = (id, d) => save(roles.map((r) => (r.id === id ? { ...r, ...d } : r)));
  const add = (name) => {
    const r = { id: uid('r'), name: name.slice(0, 60), color: W.COLORS[(roles.length + 1) % W.COLORS.length], members: [] };
    save([...roles, r]);
  };
  const create = async () => {
    const name = await promptBox('Новая роль', '', { ok: 'Создать', placeholder: 'Например, «Тестировщики»' });
    if (name?.trim()) add(name.trim());
  };
  const remove = async (r) => {
    const used = roleUsage(p, r.id);
    if (!(await confirmBox('Удалить роль?', used.length ? `Роль «${r.name}» убирается из таскфлоу: ${used.join('; ')}. Эти этапы и переходы станут доступны всем.` : `Роль «${r.name}» будет удалена из проекта.`))) return;
    const strip = (ids) => list(ids).filter((x) => x !== r.id);
    D.updateFolder(p.id, { roles: roles.filter((x) => x.id !== r.id), workflows: list(p.workflows).map((w) => ({ ...w,
      stageRoles: Object.fromEntries(Object.entries(w.stageRoles || {}).map(([k, v]) => [k, strip(v)])),
      transitionRoles: Object.fromEntries(Object.entries(w.transitionRoles || {}).map(([k, m]) => [k, Object.fromEntries(Object.entries(m || {}).map(([t, v]) => [t, strip(v)]))])) })) });
  };
  const addMember = (anchor, r) => {
    const free = members.filter((m) => !list(r.members).includes(m.id));
    if (!free.length) return toast('Все участники пространства уже в этой роли');
    menu(anchor, free.map((m) => ({ label: m.name || m.email, icon: 'user', action: () => patch(r.id, { members: [...list(r.members), m.id] }) })));
  };
  const unused = ROLE_PRESETS.filter((x) => !roles.some((r) => r.name === x));
  return html`<${Section} title="Роли проекта" hint="Роль — группа участников со своей зоной работы: аналитики, разработчики, тестировщики. В разделе «Таскфлоу» роли назначаются этапам (кто берёт задачу в работу на этапе) и переходам (кто может перевести задачу дальше). Архитектор и Модераторы не ограничены ролями.">
    ${roles.length ? html`<div class="role-cards">${roles.map((r) => {
      const used = roleUsage(p, r.id);
      return html`<div key=${r.id} class="role-card" style=${{ '--tc': r.color }}>
        <div class="row" style="gap:8px">
          <span class="role-mark"><${Icon} name="users" size=${15} /></span>
          <input class="input grow" disabled=${!can} defaultValue=${r.name} key=${r.name} aria-label="Название роли" maxlength="60"
            onBlur=${(e) => { const v = e.target.value.trim(); if (v && v !== r.name) patch(r.id, { name: v }); else e.target.value = r.name; }} onKeyDown=${(e) => { if (e.key === 'Enter') e.target.blur(); }} />
          ${can ? html`<button class="icon-btn" title="Удалить роль" aria-label=${'Удалить роль ' + r.name} onClick=${() => remove(r)}><${Icon} name="trash-2" size=${14} /></button>` : null}
        </div>
        ${can ? html`<div class="wf-swatches">${W.COLORS.map((c) => html`<button key=${c} class=${'wf-swatch' + (r.color === c ? ' on' : '')} style=${{ background: c }} aria-label=${'Цвет ' + c} onClick=${() => patch(r.id, { color: c })}></button>`)}</div>` : null}
        <span class="drawer-label">Участники · ${list(r.members).length}</span>
        <div class="role-members">
          ${list(r.members).map((id) => { const m = who(id); return html`<span key=${id} class="role-member">${m ? m.name || m.email : 'Участник покинул пространство'}
            ${can ? html`<button class="icon-btn" title="Убрать из роли" aria-label=${'Убрать из роли: ' + (m?.name || m?.email || id)} onClick=${() => patch(r.id, { members: list(r.members).filter((x) => x !== id) })}><${Icon} name="x" size=${11} /></button>` : null}</span>`; })}
          ${can ? html`<button class="btn small" onClick=${(e) => addMember(e.currentTarget, r)}><${Icon} name="user-plus" size=${12} /> Участник</button>` : null}
          ${!list(r.members).length && !can ? html`<span class="faint small">Нет участников</span>` : null}
        </div>
        <span class="muted small">${used.length ? 'В таскфлоу: ' + used.join('; ') : 'Пока не включена в таскфлоу — назначьте её этапу или переходу в разделе «Таскфлоу».'}</span>
      </div>`;
    })}</div>` : html`<p class="muted small">Ролей пока нет — этапы таскфлоу доступны любому участнику.</p>`}
    ${can ? html`<div class="row" style="gap:6px;flex-wrap:wrap"><button class="btn" onClick=${create}><${Icon} name="plus" size=${14} /> Новая роль</button>
      ${unused.slice(0, 4).map((x) => html`<button key=${x} class="btn small" title="Создать роль" onClick=${() => add(x)}>+ ${x}</button>`)}</div>` : null}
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
      <span class="wi-kind-tag">Пользовательский</span>
      <div class="wf-swatches">${W.COLORS.map((c) => html`<button key=${c} disabled=${!can} class=${'wf-swatch' + (t.color === c ? ' on' : '')} style=${{ background: c }} aria-label=${'Цвет ' + c} onClick=${() => patch({ color: c })}></button>`)}</div>
    </div>
    <div class="wi-type-body">${children}</div>
  </div>`;
}

/** Выбор таскфлоу для типа: встроенный цикл (только у встроенных типов) или своя схема. */
export function WorkflowPick({ p, type, can }) {
  const custom = W.customType(p, type);
  const cur = custom ? custom.workflow : p.typeConfig?.[type]?.workflow || '';
  const set = (wid) => {
    if (custom) return D.updateFolder(p.id, { customTypes: list(p.customTypes).map((x) => (x.id === type ? { ...x, workflow: wid } : x)) });
    const cfg = p.typeConfig || {};
    D.updateFolder(p.id, { typeConfig: { ...cfg, [type]: { required: list(cfg[type]?.required), ...(wid ? { workflow: wid } : {}) } } });
  };
  const w = list(p.workflows).find((x) => x.id === cur);
  return html`<div class="row" style="gap:6px;flex-wrap:wrap">
    <span class="muted small">Таскфлоу:</span>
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
  return html`<${Section} title="Шаблоны задач" hint="Шаблон задаёт тип, текст и набор полей с готовыми значениями. Поля шаблона видны только у элементов, созданных по нему.">
    ${tpls.length ? html`<div class="wi-fields">${tpls.map((t) => {
      const n = W.fieldsFor(p, t.type, t.id).length;
      return html`<div key=${t.id} class="wf-tpl-row">
        <${W.TypeBadge} type=${t.type} p=${p} /><b class="ellipsis">${t.name}</b>
        <span class="muted small grow">${W.typeMeta(t.type, p).title} · полей: ${n}${t.title ? ` · «${t.title}»` : ''}</span>
        ${can ? html`<button class="btn small" onClick=${() => editTemplate(p, t)}><${Icon} name="pencil" size=${12} /> Изменить</button>
          <button class="icon-btn" title="Ещё" onClick=${(e) => menu(e.currentTarget, [
            { label: 'Дублировать', icon: 'copy', action: () => {
              const id = uid('tp'), map = {};
              const copies = list(p.fields).filter((f) => list(f.templates).length === 1 && f.templates[0] === t.id).map((f) => { map[f.id] = uid('f'); return { ...f, id: map[f.id], templates: [id] }; });
              const values = Object.fromEntries(Object.entries(t.values || {}).map(([k, v]) => [map[k] || k, v]));
              D.updateFolder(p.id, { templates: [...tpls, { ...t, id, name: t.name + ' (копия)', values }], fields: [...list(p.fields), ...copies] });
            } },
            { label: 'Удалить', icon: 'trash-2', action: () => remove(t) },
          ])}><${Icon} name="ellipsis" size=${14} /></button>` : null}
      </div>`;
    })}</div>` : html`<p class="muted small">Шаблонов пока нет.</p>`}
    ${can ? html`<div><button class="btn" onClick=${create}><${Icon} name="plus" size=${14} /> Новый шаблон</button></div>` : null}
  <//>`;
}

/** Заготовка элемента по шаблону проекта — для окна создания и кнопки «Шаблон» в карточке. */
export function fromTemplate(tpl) {
  return { type: tpl.type, title: tpl.title, notes: tpl.notes, priority: tpl.priority, tags: [...list(tpl.tags)], fields: { ...(tpl.values || {}) }, templateId: tpl.id };
}
