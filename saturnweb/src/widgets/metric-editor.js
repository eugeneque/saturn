// Редактор виджета «Пользовательская схема» (на дашборде — «Своя метрика»): конструктор (источник → формат → фильтры → колонки) и продвинутый
// режим с произвольным SQL. Запрос проверяется на лету, рядом живой предпросмотр карточки.
import { useState } from '../../vendor/preact-htm.js';
import * as S from '../store.js';
import { html, Icon, modal, toast } from '../ui.js';
import { WidgetCard } from '../legacy-dashboard.js';
import { clampSpan, SIZES, widgetConfig } from './kinds.js';
import { buildSql, COLUMN_LABELS, formatsOf, metricOf, METRICS, ROW_LIMITS, tableColumns } from './metrics.js';
import { useSqlQuery } from './widgets.js';
import { allSavedFilters } from '../savedfilters.js';

const DISPLAYS = [['counter', 'Счётчик'], ['progress', 'Прогресс'], ['bars', 'Столбики'], ['list', 'Список'], ['table', 'Таблица']];
/** Виды виджета для первого шага: миниатюра, название, описание и метрика, с которой удобно начать. */
const FORMATS = [
  { id: 'counter', title: 'Счётчик', text: 'Одно крупное число', metric: 'tasks.open' },
  { id: 'progress', title: 'Прогресс', text: 'Доля выполненного', metric: 'tasks.progress' },
  { id: 'bars', title: 'Столбики', text: 'Сравнение по группам', metric: 'tasks.byStatus' },
  { id: 'list', title: 'Список', text: 'Короткие строки', metric: 'tasks.list' },
  { id: 'table', title: 'Таблица', text: 'Задачи со столбцами данных', metric: 'tasks.list' },
];

/** Миниатюра вида виджета: схематичный рисунок. */
const Thumb = ({ id }) => {
  const line = (x, y, w, o = 0.25) => html`<rect x=${x} y=${y} width=${w} height="5" rx="2.5" fill="currentColor" opacity=${o} />`;
  const art = {
    counter: html`<text x="70" y="52" text-anchor="middle" font-size="34" font-weight="700" fill="var(--accent)">24</text>${line(46, 64, 48)}`,
    progress: html`<text x="22" y="40" font-size="22" font-weight="700" fill="var(--accent)">68</text><text x="52" y="40" font-size="11" fill="currentColor" opacity=".5">/ 100</text>
      <rect x="22" y="52" width="96" height="9" rx="4.5" fill="currentColor" opacity=".12" /><rect x="22" y="52" width="65" height="9" rx="4.5" fill="var(--accent)" />`,
    bars: html`${[[14, 90], [30, 66], [46, 44], [62, 26]].map(([y, w]) => html`${line(20, y, 18, 0.22)}<rect x="44" y=${y} width=${w} height="6" rx="3" fill="var(--accent)" opacity=${0.35 + w / 160} />`)}`,
    list: html`${[14, 30, 46, 62].map((y, i) => html`<circle cx="24" cy=${y + 3} r="3.5" fill="var(--accent)" opacity=".7" />${line(34, y, 52 + (i % 3) * 14)}${line(106, y, 16, 0.14)}`)}`,
    table: html`<rect x="14" y="10" width="112" height="14" rx="4" fill="var(--accent)" opacity=".2" />
      ${[0, 1, 2].map((i) => html`<rect x="14" y=${30 + i * 16} width="112" height="12" rx="3" fill="currentColor" opacity=${i % 2 ? 0.05 : 0.1} />`)}
      ${[22, 56, 90].map((x) => line(x, 15, 20, 0.5))}${[0, 1, 2].map((i) => [22, 56, 90].map((x, j) => line(x, 33 + i * 16, 14 + ((i + j) % 3) * 6, 0.3)))}`,
  }[id];
  return html`<svg viewBox="0 0 140 84" class="fmt-thumb" aria-hidden="true">${art}</svg>`;
};

const CATS = { productivity: 'Задачи и календарь', knowledge: 'Страницы и база', team: 'Команда' };

const SCHEMA_HINT = `Доступные представления (только ваши данные):
tasks(id, number, type, title, status, done, priority, due, start, assignee, creator, project_id, parent_id, space_id, page_id, tags, created, updated, data)
pages(id, space_id, folder_id, title, icon, chars, sort, created, updated, changed)
spaces(id, name, icon, type, updated, data)
folders(id, space_id, parent_id, name, type, code, updated, data)
projects — папки с type = 'project'
members(id, name, nickname, email, last_seen, joined)
events(id, title, start, end, all_day, notes, page_id, created, updated, data)
meetings(id, page_id, space_id, updated, data)
widgets(id, kind, span, updated, data) · settings(id, value, updated) · page_edits(page_id, user_id, at)

Свободные поля объектов: json_extract(data, '$.поле'). Ключ задачи:
(SELECT f.code FROM folders f WHERE f.id = t.project_id) || '-' || t.number
Только SELECT, одна инструкция, не более 200 строк.`;

/** Точка входа: новый виджет или правка существующего (w). */
export function openMetricEditor(w, options = {}) {
  return modal((close) => html`<${MetricEditor} close=${close} w=${w} options=${options} />`, { onClose: options.onClose, size: 'wide' });
}

const memberOptions = () => {
  const out = new Map();
  for (const list of Object.values(S.db.members || {})) for (const m of list) out.set(m.id, m.name || m.email);
  return [...out.entries()];
};

function MetricEditor({ close, w, options }) {
  const base = w ? widgetConfig(w) : {};
  const [title, setTitle] = useState(base.title || '');
  const [mode, setMode] = useState(base.mode || 'builder');
  const [metricKey, setMetricKey] = useState(base.metric || 'tasks.open');
  const [display, setDisplay] = useState(base.display || metricOf(metricKey)?.display || 'counter');
  const [params, setParams] = useState(base.params || {});
  const [columns, setColumns] = useState(base.columns || null);
  const [sql, setSql] = useState(base.sql || 'SELECT count(*) AS n FROM tasks');
  const [size, setSize] = useState(clampSpan(w?.span || 2));
  const [rowLimit, setRowLimit] = useState(base.rowLimit || 10);
  const [step, setStep] = useState(w ? 'config' : 'format'); // новый виджет начинается с выбора вида
  S.useData();

  const metric = metricOf(metricKey);
  const grouped = {};
  for (const m of METRICS) (grouped[m.cat] ||= []).push(m);

  const draft = () => ({
    ...(w ? base : { style: 'color' }), mode, title: title.trim(), metric: metricKey, display, params,
    columns: mode === 'builder' && columns?.length ? columns : undefined, sql: sql.trim(),
    rowLimit: display === 'table' || display === 'list' ? rowLimit : undefined,
  });
  const built = mode === 'sql' ? sql.trim() : buildSql({ ...draft(), metric: metricKey });
  // Предпросмотр трогает сервер реже, чем поле ввода: только когда запрос не менялся 0,8 с.
  const { res, err } = useSqlQuery(built, 800);

  const pickMetric = (k) => {
    setMetricKey(k);
    const m = metricOf(k);
    if (m) { setDisplay(formatsOf(m).includes(display) ? display : m.display); setParams({}); setColumns(null); }
  };
  const pickFormat = (f) => {
    setDisplay(f.id);
    if (!formatsOf(metric).includes(f.id)) { setMetricKey(f.metric); setParams({}); setColumns(null); }
    setStep('config');
  };
  const setParam = (k, v) => setParams({ ...params, [k]: v });

  const save = () => {
    if (!built.trim() || err || !res) return toast('Дождитесь успешной проверки запроса', true);
    const cfg = draft();
    if (cfg.mode === 'builder') delete cfg.sql;
    if (options.onSave) options.onSave(cfg);
    else if (w) S.updateWidget(w.id, { span: size, config: { ...base, ...cfg } });
    else S.addWidget('metric', size, cfg);
    close();
  };

  const field = (p) => {
    const v = params[p.key] ?? '';
    const change = (e) => setParam(p.key, e.target.value);
    if (p.kind === 'select') return html`<label class="mfield"><span>${p.title}</span>
      <select class="winput" value=${v} onChange=${change}>${p.options.map(([val, label]) => html`<option value=${val}>${label}</option>`)}</select></label>`;
    if (p.kind === 'member') return html`<label class="mfield"><span>${p.title}</span>
      <select class="winput" value=${v} onChange=${change}><option value="">Все</option><option value="me">Я</option>
      ${memberOptions().map(([id, name]) => html`<option value=${id}>${name}</option>`)}</select></label>`;
    if (p.kind === 'filter') {
      const groups = new Map();
      for (const { project, view } of allSavedFilters()) (groups.get(project.id) || groups.set(project.id, { project, items: [] }).get(project.id)).items.push(view);
      const cur = allSavedFilters().find((x) => x.view.id === v)?.view;
      return html`<label class="mfield"><span>${p.title}</span>
        <select class="winput" value=${v} onChange=${change}><option value="">Без фильтра</option>
        ${[...groups.values()].map(({ project, items }) => html`<optgroup label=${project.name}>${items.map((x) => html`<option value=${x.id}>${x.name}</option>`)}</optgroup>`)}</select>
        ${cur?.description ? html`<small class="muted">${cur.description}</small>` : null}</label>`;
    }
    if (p.kind === 'project') return html`<label class="mfield"><span>${p.title}</span>
      <select class="winput" value=${v} onChange=${change}><option value="">Все проекты</option>
      ${S.db.folders.filter((f) => f.type === 'project').map((f) => html`<option value=${f.id}>${f.name}</option>`)}</select></label>`;
    return html`<label class="mfield"><span>${p.title}</span>
      <select class="winput" value=${v} onChange=${change}><option value="">Все пространства</option>
      ${S.db.spaces.map((s) => html`<option value=${s.id}>${s.icon} ${s.name}</option>`)}</select></label>`;
  };

  const spec = mode === 'builder' && display === 'table' ? tableColumns({ mode, metric: metricKey }) : null;
  const eff = columns?.length ? columns : spec?.defaults || [];
  const toggleColumn = (c) => {
    const next = new Set(eff);
    if (next.has(c)) next.delete(c); else next.add(c);
    setColumns(spec.available.filter((x) => next.has(x)));
  };
  const colChips = spec ? html`<div><span class="mlabel">Столбцы · ${eff.length} из ${spec.available.length}</span>
    <div class="row" style="gap:6px;flex-wrap:wrap">${spec.available.map((c) => {
      const on = eff.includes(c);
      return html`<button class=${'chip' + (on ? ' on' : '')} disabled=${on && eff.length === 1} onClick=${() => toggleColumn(c)}>${COLUMN_LABELS[c] || c}</button>`;
    })}</div></div>` : null;
  const rowsPick = display === 'table' || display === 'list' ? html`<label class="mfield"><span>Строк в виджете</span>
    <select class="winput" value=${rowLimit} onChange=${(e) => setRowLimit(Number(e.target.value))}>
      ${[...new Set([...ROW_LIMITS, rowLimit])].sort((a, b) => a - b).map((n) => html`<option value=${n}>${n}</option>`)}</select></label>` : null;

  if (step === 'format') return html`<div class="modal-head row"><div class="grow"><div style="font:700 22px var(--sans)">Пользовательская схема</div>
      <div class="muted">Выберите вид виджета — данные и фильтры настроите на следующем шаге</div></div>
      <button class="icon-btn" onClick=${close} title="Закрыть"><${Icon} name="x" /></button></div>
    <div class="modal-body"><div class="fmt-grid">${FORMATS.map((f) => html`<button key=${f.id} class="fmt-card" aria-label=${f.title} onClick=${() => pickFormat(f)}>
      <${Thumb} id=${f.id} /><b>${f.title}</b><small>${f.text}</small></button>`)}</div></div>
    <div class="modal-foot"><button class="btn" onClick=${close}>Отмена</button></div>`;

  return html`<div class="modal-head row"><div class="grow"><div style="font:700 22px var(--sans)">Пользовательская схема</div>
      <div class="muted">Счётчики, таблицы и графики по данным вашего пространства</div></div>
      <button class="icon-btn" onClick=${close} title="Закрыть"><${Icon} name="x" /></button></div>
    <div class="modal-body col" style="gap:14px">
      <div class="row" style="gap:8px;flex-wrap:wrap">
        <input class="winput" style=${{ width: '260px' }} placeholder="Название виджета" value=${title} onInput=${(e) => setTitle(e.target.value)} autofocus />
        <span class="spacer"></span>
        <div class="seg">${[['builder', 'Конструктор'], ['sql', 'SQL']].map(([k, t]) => html`<button class=${mode === k ? 'on' : ''} onClick=${() => setMode(k)}>${t}</button>`)}</div>
        ${!options.polygon && html`<div class="seg">${[1, 2, 3].map((s) => html`<button class=${size === s ? 'on' : ''} onClick=${() => setSize(s)}>${SIZES[s].title}</button>`)}</div>`}
      </div>
      ${mode === 'builder' ? html`<div class="row" style="gap:10px;flex-wrap:wrap;align-items:flex-end">
          <label class="mfield"><span>Данные</span>
            <select class="winput" style=${{ minWidth: '240px' }} value=${metricKey} onChange=${(e) => pickMetric(e.target.value)}>
              ${Object.entries(grouped).map(([cat, list]) => html`<optgroup label=${CATS[cat] || cat}>${list.map((m) => html`<option value=${m.key}>${m.title}</option>`)}</optgroup>`)}
            </select></label>
          <div><span class="mlabel">Формат</span>
            <div class="seg">${DISPLAYS.map(([k, t]) => html`<button class=${display === k ? 'on' : ''} onClick=${() => setDisplay(k)}>${t}</button>`)}</div></div>
          ${rowsPick}
        </div>
        ${metric?.params?.length ? html`<div class="row" style="gap:10px;flex-wrap:wrap">${metric.params.map(field)}</div>` : null}
        ${colChips}`
      : html`<div class="row" style="gap:10px;flex-wrap:wrap;align-items:flex-end">
          <div><span class="mlabel">Формат</span>
            <div class="seg">${DISPLAYS.map(([k, t]) => html`<button class=${display === k ? 'on' : ''} onClick=${() => setDisplay(k)}>${t}</button>`)}</div></div>
          ${rowsPick}
          <span class="spacer"></span>
        </div>
        <div class="col" style="gap:8px">
          <textarea class="code-input" rows="7" spellcheck="false" placeholder="SELECT status AS label, count(*) AS value FROM tasks WHERE done = 0 GROUP BY status"
            value=${sql} onInput=${(e) => setSql(e.target.value)}></textarea>
          <details class="sql-hint"><summary>Схема данных</summary>${SCHEMA_HINT}</details>
        </div>`}
      <div class="row" style="gap:8px">
        ${err ? html`<span class="sql-error small grow">${err.message}</span>`
        : res ? html`<span class="muted small grow">${res.rows.length} строк${res.truncated ? ' (лимит 200)' : ''} · ${res.ms} мс</span>`
        : html`<span class="muted small grow">…</span>`}
      </div>
      <div><span class="mlabel">Предпросмотр виджета</span>
        <div class="wgrid" style="grid-template-columns:repeat(${SIZES[size].cols},1fr);pointer-events:none"><${WidgetCard} w=${{ id: 'metric-preview', kind: 'metric', span: size, config: draft() }} /></div></div>
    </div>
    <div class="modal-foot">
      ${w ? null : html`<button class="btn" onClick=${() => setStep('format')}><${Icon} name="chevron-left" size=${14} /> Вид виджета</button>`}
      <span class="spacer"></span>
      <button class="btn" onClick=${close}>Отмена</button>
      <button class="btn primary" disabled=${!built.trim() || !!err || !res} onClick=${save}>Сохранить</button>
    </div>`;
}
