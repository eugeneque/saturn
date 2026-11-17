// Дашборд: сетка виджетов из четырёх колонок — как UI/DashboardView.swift и UI/WidgetGallery.swift.
// «Настроить»: перетаскивание меняет порядок, ручка справа растягивает до 1, 2 или 4 колонок, крестик убирает.
import { useState } from '../vendor/preact-htm.js';
import * as S from './store.js';
import { html, Icon, menu, modal, Mono, SearchField, Serif, viewScale } from './ui.js';
import { CATEGORIES, clampSpan, isMono, KINDS, kindInfo, SIZES } from './widgets/kinds.js';
import { RENDER } from './widgets/widgets.js';

/** Внутренности виджета ловят ошибки сами — один сломанный не роняет весь дашборд. */
function Body({ w }) {
  const R = RENDER[w.kind];
  try { return R ? html`<${R} size=${clampSpan(w.span)} w=${w} />` : null; } catch { return html`<div class="dim small">Виджет не загрузился</div>`; }
}

export function WidgetCard({ w, editing, onDrag, dragging, onDropOn }) {
  const info = kindInfo(w.kind);
  const span = clampSpan(w.span);
  const cols = SIZES[span].cols;
  const resize = (e) => {
    e.preventDefault(); e.stopPropagation();
    const card = e.currentTarget.parentElement, grid = card.parentElement;
    const colW = (grid.clientWidth - 14 * 3) / 4;
    const x0 = e.clientX, w0 = card.offsetWidth;
    const move = (ev) => { card.style.width = Math.max(colW * 0.6, w0 + (ev.clientX - x0) / viewScale()) + 'px'; card.style.zIndex = 5; };
    const up = (ev) => {
      removeEventListener('pointermove', move); removeEventListener('pointerup', up);
      const c = (w0 + (ev.clientX - x0) / viewScale()) / (colW + 14);
      const best = [1, 2, 3].reduce((a, b) => (Math.abs(SIZES[b].cols - c) < Math.abs(SIZES[a].cols - c) ? b : a), span);
      card.style.width = ''; card.style.zIndex = '';
      if (best !== span) S.updateWidget(w.id, { span: best });
    };
    addEventListener('pointermove', move); addEventListener('pointerup', up);
  };
  const context = (e) => {
    e.preventDefault();
    menu(e, [
      { header: info.title },
      { label: 'Размер', items: [1, 2, 3].map((s) => ({ label: (s === span ? '✓ ' : '') + SIZES[s].title, action: () => S.updateWidget(w.id, { span: s }) })) },
      { label: 'Цвет', items: [['theme','Цвет темы'],['60A5FA','Небесный'],['B6CB55','Лайм'],['A78BFA','Лавандовый'],['F2AE72','Тёплый']].map(([c,t]) => ({label:t, action:() => S.setSetting('home.tint.' + w.id,c)})) },
      { label: 'Стиль', items: [['color', 'Цветной'], ['monochrome', 'Монохромный']].map(([k, t]) => ({ label: ((isMono(w) ? 'monochrome' : 'color') === k ? '✓ ' : '') + t, action: () => S.setWidgetStyle(w.id, k) })) },
      ...(w.kind === 'metric' ? [{ label: 'Изменить…', action: async () => (await import('./widgets/metric-editor.js')).openMetricEditor(w) }] : []),
      { label: 'Переместить раньше', action: () => shift(w, -1) },
      { label: 'Переместить позже', action: () => shift(w, 1) }, '-',
      { label: 'Убрать с главной', danger: true, action: () => S.removeWidget(w.id) },
    ]);
  };
  return html`<div class=${'widget' + (isMono(w) ? ' mono-style' : '') + (dragging ? ' dragging' : '') + (cols === 4 ? ' span-4' : '')}
    style=${{ gridColumn: `span ${cols}`, '--a': isMono(w) ? 'var(--muted)' : (S.setting('home.tint.' + w.id) && S.setting('home.tint.' + w.id) !== 'theme' ? '#' + S.setting('home.tint.' + w.id) : 'var(--accent)') }}
    draggable=${editing} onDragStart=${(e) => { e.dataTransfer.setData('text/saturn-widget', w.id); onDrag?.(w.id); }} onDragEnd=${() => onDrag?.(null)}
    onDragOver=${(e) => { if (editing) { e.preventDefault(); onDropOn?.(w.id); } }} onContextMenu=${context}>
    <${Body} w=${w} />
    ${editing ? html`<div class="w-edit">
      <button title="Цветной / монохромный" onClick=${() => S.setWidgetStyle(w.id, isMono(w) ? 'color' : 'monochrome')}><${Icon} name="palette" /></button>
      ${w.kind === 'metric' ? html`<button title="Изменить" onClick=${async () => (await import('./widgets/metric-editor.js')).openMetricEditor(w)}><${Icon} name="pencil" /></button>` : null}
      <button title="Убрать" onClick=${() => S.removeWidget(w.id)}><${Icon} name="x" /></button></div>
      <div class="w-resize" title="Потяните, чтобы сменить размер" onPointerDown=${resize}></div>
      <div style="position:absolute;inset:0;z-index:2"></div>` : null}
  </div>`;
}

function shift(w, by) {
  const ids = S.db.widgets.map((x) => x.id);
  const visible = S.db.widgets.filter(x => ['weather','mail','calendar','rates'].includes(x.kind)).map(x => x.id);
  const at = visible.indexOf(w.id), next = at + by;
  if (next < 0 || next >= visible.length) return;
  const i = ids.indexOf(w.id), j = ids.indexOf(visible[next]);
  [ids[i], ids[j]] = [ids[j], ids[i]];
  S.reorderWidgets(ids);
}

export function openGallery(excluded = []) {
  modal((close) => html`<${Gallery} close=${close} excluded=${excluded} />`, { size: 'xwide' });
}

function Gallery({ close, excluded = [] }) {
  const [cat, setCat] = useState('all');
  const [q, setQ] = useState('');
  const [size, setSize] = useState(2);
  const [style, setStyle] = useState('color');
  const list = Object.keys(KINDS).filter((k) => ['weather','mail','calendar','rates'].includes(k) && !excluded.includes(k) && (cat === 'all' || kindInfo(k).category === cat) &&
    (!q || (kindInfo(k).title + ' ' + kindInfo(k).subtitle).toLowerCase().includes(q.toLowerCase())));
  return html`<div class="modal-head row"><div class="grow"><div style="font:700 26px var(--sans)">Библиотека виджетов</div>
      <div class="muted">4 виджета, у каждого три размера и два стиля</div></div>
      <button class="icon-btn" onClick=${close} title="Закрыть"><${Icon} name="x" /></button></div>
    <div class="modal-body col" style="gap:14px">
      <div class="row" style="flex-wrap:wrap"><div style="width:240px"><${SearchField} value=${q} onInput=${setQ} placeholder="Найти виджет" /></div>
        <div class="seg">${[['all', 'Все'], ...Object.entries(CATEGORIES)].map(([k, t]) => html`<button class=${cat === k ? 'on' : ''} onClick=${() => setCat(k)}>${t}</button>`)}</div>
        <span class="spacer"></span>
        <div class="seg">${[1, 2, 3].map((s) => html`<button class=${size === s ? 'on' : ''} onClick=${() => setSize(s)}>${SIZES[s].title}</button>`)}</div>
        <div class="seg">${[['color', 'Цветной'], ['monochrome', 'Монохромный']].map(([k, t]) => html`<button class=${style === k ? 'on' : ''} onClick=${() => setStyle(k)}>${t}</button>`)}</div></div>
      <div style=${{ display: 'grid', gridTemplateColumns: `repeat(auto-fill, minmax(${size === 1 ? 210 : size === 2 ? 420 : 860}px, 1fr))`, gap: '16px' }}>
        ${list.map((k) => { const info = kindInfo(k); return html`<div class="col" style="gap:8px">
          <div class="wgrid" style="grid-template-columns:repeat(${SIZES[size].cols},1fr);pointer-events:none"><${WidgetCard} w=${{ id: 'preview-' + k, kind: k, span: size, config: style }} /></div>
          <div class="row"><div class="grow"><b>${info.title}</b><div class="muted small">${info.subtitle}</div></div>
            <button class="btn primary small" onClick=${() => { S.addWidget(k, size, style); close(); }}><${Icon} name="plus" /> Добавить</button></div></div>`; })}
        ${!list.length ? html`<div class="empty-state"><b>Ничего не найдено</b><div>Попробуйте другое название или категорию.</div></div>` : null}
      </div>
    </div>`;
}

export function DashboardView() {
  const db = S.useData();
  const [editing, setEditing] = useState(false);
  const [drag, setDrag] = useState(null);
  const [order, setOrder] = useState(null);
  const widgets = order ? order.map((id) => db.widgets.find((w) => w.id === id)).filter(Boolean) : db.widgets;

  // Соседи расступаются на лету: порядок меняется при наведении, записывается на отпускании.
  const over = (target) => {
    if (!drag || drag === target) return;
    const ids = (order || db.widgets.map((w) => w.id)).filter((id) => id !== drag);
    ids.splice(ids.indexOf(target), 0, drag);
    if (ids.join() !== (order || []).join()) setOrder(ids);
  };
  const end = () => { if (order) S.reorderWidgets(order); setOrder(null); setDrag(null); };

  const groups = [
    { title: 'Продолжить работу', description: 'Страницы и записи, к которым легко вернуться', kinds: ['recent', 'quickNote', 'dailyNote', 'spaces', 'search', 'discovery'] },
    { title: 'На сегодня', description: 'Задачи, встречи и входящие', kinds: ['tasks', 'calendar', 'mail', 'focus', 'quickActions'] },
    { title: 'Обзор', description: 'Дополнительная информация и инструменты', kinds: ['greeting', 'saturn', 'weather', 'rates', 'worldClock', 'stats', 'system', 'music'] },
  ];
  const known = new Set(groups.flatMap((g) => g.kinds));
  const renderGrid = (items) => html`<div class="wgrid" onDragEnd=${end} onDrop=${(e) => { e.preventDefault(); end(); }}>
    ${items.map((w) => html`<${WidgetCard} key=${w.id} w=${w} editing=${editing} dragging=${drag === w.id} onDrag=${(id) => (id ? setDrag(id) : end())} onDropOn=${over} />`)}
    ${editing ? html`<button class="wslot" onClick=${openGallery} title="Добавить виджет"><${Icon} name="plus" /></button>` : null}
  </div>`;
  const sections = groups.map((g) => ({ ...g, items: widgets.filter((w) => g.kinds.includes(w.kind) || (g.title === 'Обзор' && !known.has(w.kind))) })).filter((g) => g.items.length);

  return html`<div class="scroll"><div class=${'dash' + (editing ? ' editing' : '')}>
    <div class="section-head dash-header">
      <div class="grow"><${Mono}>${new Date().toLocaleDateString('ru', { weekday: 'long', day: 'numeric', month: 'long' })}<//><${Serif} lead="Главная" size=${34} style=${{ marginTop: '8px' }} /><div class="dash-intro">Всё необходимое, чтобы продолжить свой день.</div></div>
      ${editing ? html`<button class="btn" onClick=${(e) => menu(e.currentTarget, [{ label: 'Цветной', action: () => S.setAllWidgetsStyle('color') }, { label: 'Монохромный', action: () => S.setAllWidgetsStyle('monochrome') }])}><${Icon} name="palette" /> Стиль для всех</button>` : null}
      <button class="btn" onClick=${() => setEditing(!editing)}>${editing ? 'Готово' : html`<${Icon} name="sliders-horizontal" /> Настроить`}</button>
      ${editing ? html`<button class="btn primary" onClick=${openGallery}><${Icon} name="plus" /> Добавить</button>` : null}
    </div>
    ${widgets.length ? editing ? html`<div class="dash-edit-hint">Перетаскивайте карточки, меняйте их размер или убирайте ненужные. На главной они будут сгруппированы по назначению.</div>${renderGrid(widgets)}` : html`
      ${sections.map((g) => g.title === 'Обзор' ? html`<details class="dash-more"><summary><span><strong>${g.title}</strong><small>${g.description}</small></span><span class="dash-more-count">${g.items.length}</span></summary><div class="dash-more-content">${renderGrid(g.items)}</div></details>` : html`<section class="dash-section"><div class="dash-section-head"><h2>${g.title}</h2><p>${g.description}</p></div>${renderGrid(g.items)}</section>`)}
    ` : html`<div class="dash-empty"><${Serif} lead="Ваше" italic="пространство" size=${24} /><div class="muted">Добавьте полезные разделы, чтобы быстро возвращаться к работе.</div><button class="btn" onClick=${openGallery}><${Icon} name="plus" /> Добавить виджет</button></div>`}
  </div></div>`;
}
