// Содержимое виджетов дашборда — каждый со своей раскладкой под размер (1, 2, 3) и цветным/монохромным стилем.
// Аналог UI/DashboardWidgets*.swift.
import { useEffect, useRef, useState } from '../../vendor/preact-htm.js';
import { account } from '../account.js';
import { api, store } from '../api.js';
import { calendars, useCalendars } from '../calendar/center.js';
import { fromMarkdown, toJson } from '../blocks.js';
import { mail, useMail } from '../mail.js';
import { recorder, startRecording, stopRecording, useRecorder } from '../meetings.js';
import * as S from '../store.js';
import * as W from '../workitems.js';
import { highlighted, html, Icon, popover, relative, SaturnMascot, timeHM, toast, useInterval } from '../ui.js';
import { open } from '../workspace.js';
import { chooseWeather, degrees, locate, rates, RATES, searchPlaces, sky, system, tempColor, weather, weatherIcon, weatherPlace, weatherTitle } from './world.js';
import { widgetConfig } from './kinds.js';
import { buildSql, COLUMN_LABELS, metricOf, PRIORITY_LABELS, STATUS_LABELS, tableColumns, TYPE_LABELS } from './metrics.js';

const Head = ({ icon, title, children }) => html`<div class="w-head"><${Icon} name=${icon} /><span class="grow ellipsis">${title}</span>${children}</div>`;
const plural = (n, a, b, c) => { const m = n % 10, h = n % 100; return m === 1 && h !== 11 ? a : m >= 2 && m <= 4 && (h < 10 || h >= 20) ? b : c; };
const firstSpace = () => S.db.spaces[0]?.id || S.createSpace('Личное', '🪐');

// MARK: - Приветствие

function greeting(h) {
  if (h >= 5 && h < 12) return ['Доброе', 'утро'];
  if (h >= 12 && h < 18) return ['Добрый', 'день'];
  if (h >= 18 && h < 23) return ['Добрый', 'вечер'];
  return ['Доброй', 'ночи'];
}
function Greeting({ size }) {
  const [now, setNow] = useState(new Date());
  useInterval(() => setNow(new Date()), 30_000);
  const [lead, part] = greeting(now.getHours());
  const name = (account.me?.user?.name || '').split(' ')[0];
  const date = now.toLocaleDateString('ru', { weekday: 'long', day: 'numeric', month: 'long' });
  const planet = S.setting('saturn.planet') || 'sky', ring = S.setting('saturn.ring') || 'violet';
  if (size === 1) return html`<div class="w-body" style="justify-content:space-between"><${SaturnMascot} size=${44} planet=${planet} ring=${ring} />
    <div class="big" style="font-size:24px">${lead}<br /><em>${part}</em></div></div>`;
  return html`<div class="w-body row" style="align-items:stretch">
    <div class="col grow" style="justify-content:space-between">
      <div class="dim small" style="text-transform:capitalize">${date}</div>
      <div class="big" style=${{ fontSize: size === 3 ? '40px' : '30px' }}>${lead} <em>${part}</em>${name ? html`,<br />${name}` : ''}</div>
      <div class="dim small">${recorder.phase === 'recording' ? 'Пишу встречу…' : 'Artifact на связи'}</div>
    </div>
    <div style="align-self:center"><${SaturnMascot} size=${size === 3 ? 110 : 80} planet=${planet} ring=${ring} /></div>
  </div>`;
}

// MARK: - Знания

function Recent({ size }) {
  S.useData();
  const list = S.recent().slice(0, size === 1 ? 3 : size === 2 ? 4 : 8);
  return html`<${Head} icon="history" title="Недавние" /><div class="w-body wlist" style=${size === 3 ? { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '2px 16px' } : null}>
    ${list.map((p) => html`<button class="witem" onClick=${() => open({ type: 'page', id: p.id })}>
      <span>${p.icon || html`<${Icon} name="file-text" class="acc" />`}</span><span class="grow ellipsis">${S.title(p)}</span>
      ${size > 1 ? html`<span class="faint" style="font-size:11px">${relative(p.updated)}</span>` : null}</button>`)}
    ${!list.length ? html`<div class="dim small">Страниц пока нет</div>` : null}</div>`;
}

function QuickNote({ size }) {
  const db = S.useData();
  const [text, setText] = useState('');
  const [space, setSpace] = useState(db.spaces[0]?.id || '');
  const save = () => {
    const t = text.trim();
    if (!t) return;
    const [first, ...rest] = t.split('\n');
    S.createPage(space || firstSpace(), null, first.slice(0, 80), toJson(fromMarkdown(rest.join('\n') || '')));
    setText(''); toast('Сохранено в «' + (S.space(space)?.name || '') + '»');
  };
  return html`<${Head} icon="square-pen" title="Быстрая запись" />
    <div class="w-body col" style="gap:8px">
      <textarea class="winput grow" placeholder="Мысль, идея, задача…" value=${text} onInput=${(e) => setText(e.target.value)}
        onKeyDown=${(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) save(); }}></textarea>
      <div class="row">${size > 1 ? html`<select class="winput" style="width:auto;padding:4px 6px" value=${space} onChange=${(e) => setSpace(e.target.value)}>
        ${db.spaces.map((s) => html`<option value=${s.id}>${s.icon} ${s.name}</option>`)}</select>` : null}
        <span class="spacer"></span><button class="wbtn" onClick=${save} disabled=${!text.trim()}>Сохранить</button></div>
    </div>`;
}

function Spaces({ size }) {
  const db = S.useData();
  return html`<${Head} icon="layout-grid" title="Пространства" /><div class="w-body" style=${{ display: 'grid', gridTemplateColumns: `repeat(${size === 1 ? 1 : size === 2 ? 2 : 4}, 1fr)`, gap: '6px', alignContent: 'start' }}>
    ${db.spaces.slice(0, size === 1 ? 4 : size === 2 ? 6 : 8).map((s) => html`<button class="witem" style="margin:0;background:color-mix(in srgb, currentColor 10%, transparent)" onClick=${() => open({ type: 'space', id: s.id })}>
      <span>${s.icon || '🗂️'}</span><span class="grow ellipsis">${s.name}</span><span class="acc" style="font:10.5px var(--mono)">${db.pages.filter((p) => p.spaceId === s.id).length}</span></button>`)}</div>`;
}

function Stats({ size }) {
  const db = S.useData();
  const m = useMail();
  const [st, setSt] = useState(null);
  useEffect(() => { S.stats().then(setSt).catch(() => {}); }, [db.pages.length]);
  const items = [['Страниц', db.pages.length], ['Папок', db.folders.length], ['Слов', st?.words ?? '…'], ['Писем', m.messages.length]];
  // Тепловая карта правок за 4 недели.
  const days = Array.from({ length: 28 }, (_, i) => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime() - (27 - i) * 86400000; });
  const heat = days.map((d) => (st?.edits || []).filter((t) => t >= d && t < d + 86400000).length);
  const max = Math.max(1, ...heat);
  return html`<${Head} icon="chart-column" title="Статистика" />
    <div class="w-body col" style="gap:10px">
      <div style=${{ display: 'grid', gridTemplateColumns: size === 1 ? '1fr 1fr' : 'repeat(4,1fr)', gap: '8px' }}>
        ${items.map(([t, n]) => html`<div><div class="acc" style="font:600 20px var(--sans)">${typeof n === 'number' ? n.toLocaleString('ru') : n}</div><div class="dim" style="font-size:11px">${t}</div></div>`)}</div>
      ${size > 1 ? html`<div style="display:grid;grid-template-columns:repeat(28,1fr);gap:3px;margin-top:auto">${heat.map((n, i) => html`
        <div title=${new Date(days[i]).toLocaleDateString('ru')} style=${{ aspectRatio: '1', borderRadius: '3px', background: n ? 'var(--a)' : 'color-mix(in srgb, currentColor 10%, transparent)', opacity: n ? 0.3 + 0.7 * n / max : 1 }}></div>`)}</div>` : null}
    </div>`;
}

function Search({ size }) {
  const [q, setQ] = useState('');
  const [hits, setHits] = useState([]);
  useEffect(() => { if (!q.trim()) { setHits([]); return; } const t = setTimeout(() => S.search(q).then(setHits), 200); return () => clearTimeout(t); }, [q]);
  return html`<${Head} icon="search" title="Поиск по базе" />
    <div class="w-body col" style="gap:6px"><input class="winput" placeholder="Найти в заметках…" value=${q} onInput=${(e) => setQ(e.target.value)} />
      <div class="wlist">${hits.slice(0, size === 3 ? 4 : 3).map((h) => html`<button class="witem" style="flex-direction:column;align-items:flex-start;gap:0" onClick=${() => open({ type: 'page', id: h.page.id })}>
        <span class="ellipsis" style="max-width:100%;font-weight:600">${h.page.icon} ${S.title(h.page)}</span>
        ${size > 1 ? html`<span class="dim ellipsis" style="max-width:100%;font-size:11.5px">${highlighted(h.snippet)}</span>` : null}</button>`)}
        ${q && !hits.length ? html`<div class="dim small">Совпадений нет.</div>` : null}</div></div>`;
}

export const DAILY_TITLE = () => 'День · ' + new Date().toLocaleDateString('ru', { day: 'numeric', month: 'long', year: 'numeric' });
export function openDailyNote() {
  const t = DAILY_TITLE();
  const p = S.db.pages.find((x) => x.title === t);
  if (p) return open({ type: 'page', id: p.id });
  open({ type: 'page', id: S.createPage(firstSpace(), null, t, toJson(fromMarkdown('## Фокус дня\n- [ ] Главное на сегодня\n\n## Заметки\n\n## Итог дня'))) });
}

function DailyNote({ size }) {
  S.useData();
  const exists = S.db.pages.some((x) => x.title === DAILY_TITLE());
  const now = new Date();
  const part = (now.getHours() * 60 + now.getMinutes()) / 1440;
  return html`<${Head} icon="book-open" title="Ежедневная заметка" />
    <div class="w-body col" style="justify-content:space-between">
      <div><div class="big" style="font-size:28px">${now.getDate()}</div><div class="dim small">${now.toLocaleDateString('ru', { month: 'long', weekday: 'long' })}</div></div>
      <div><div style="height:4px;border-radius:2px;background:color-mix(in srgb, currentColor 10%, transparent)"><div class="barx-fill" style=${{ width: part * 100 + '%', height: '100%', borderRadius: '2px', background: 'var(--a)' }}></div></div>
        <div class="row" style="justify-content:space-between;margin-top:8px"><span class="faint" style="font:9px var(--mono)">${size > 1 ? 'План, мысли и итог' : ''}</span>
        <button class="wbtn" onClick=${openDailyNote}>${exists ? 'Открыть' : 'Начать'} →</button></div></div>
    </div>`;
}

function Discovery({ size }) {
  const db = S.useData();
  const [offset, setOffset] = useState(0);
  // Давно не открывавшиеся страницы — по кругу.
  const old = [...db.pages].sort((a, b) => a.updated - b.updated).slice(0, 12);
  const p = old.length ? old[(offset + new Date().getDate()) % old.length] : null;
  return html`<${Head} icon="shuffle" title="Случайная страница"><button class="wbtn" style="height:22px;padding:0 6px" onClick=${() => setOffset(offset + 1)} title="Другая"><${Icon} name="shuffle" /></button><//>
    <div class="w-body col" style="justify-content:space-between">${p ? html`
      <div><div style="font-size:26px">${p.icon || '📄'}</div><div style="font-family:var(--serif);font-size:20px;line-height:1.15" class="ellipsis">${S.title(p)}</div>
        <div class="dim small">Не открывалась ${relative(p.updated)}</div></div>
      <div><button class="wbtn" onClick=${() => open({ type: 'page', id: p.id })}>Открыть →</button></div>` : html`<div class="dim small">Страниц пока нет</div>`}</div>`;
}

// MARK: - Календарь

function MonthGrid() {
  const now = new Date();
  const first = new Date(now.getFullYear(), now.getMonth(), 1);
  const shift = (first.getDay() + 6) % 7;
  const days = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  return html`<div style="display:grid;grid-template-columns:repeat(7,1fr);gap:2px;font-size:10.5px;text-align:center">
    ${['П', 'В', 'С', 'Ч', 'П', 'С', 'В'].map((d) => html`<div class="faint">${d}</div>`)}
    ${Array.from({ length: shift }, () => html`<div></div>`)}
    ${Array.from({ length: days }, (_, i) => html`<div style=${i + 1 === now.getDate() ? { background: 'var(--a)', color: '#fff', borderRadius: '50%', fontWeight: 700 } : null}>${i + 1}</div>`)}</div>`;
}

function CalendarW({ size }) {
  const c = useCalendars();
  const now = Date.now();
  const today = calendars.on(now).filter((e) => e.end > now || e.allDay);
  const next = calendars.upcoming(1)[0];
  const d = new Date();
  const head = html`<div><div class="acc" style="font:700 11px var(--sans);text-transform:uppercase">${d.toLocaleDateString('ru', { weekday: 'long' })}</div><div class="big">${d.getDate()}</div></div>`;
  const list = (n) => html`<div class="wlist">${(today.length ? today : []).slice(0, n).map((e) => html`<button class="witem" onClick=${() => (e.link ? window.open(e.link, '_blank') : open({ type: 'calendar' }))}>
    <span style=${{ width: '3px', alignSelf: 'stretch', borderRadius: '2px', background: e.color || 'var(--a)' }}></span>
    <span class="grow"><div class="ellipsis">${e.title}</div><div class="dim" style="font-size:11px">${e.allDay ? 'весь день' : `${timeHM(e.start)}–${timeHM(e.end)}`}</div></span>
    ${e.link && size > 1 ? html`<span class="acc" style="font-size:11px;font-weight:600">Подключиться</span>` : null}</button>`)}
    ${!today.length ? html`<div class="dim small">${next ? `Дальше: ${new Date(next.start).toLocaleDateString('ru', { day: 'numeric', month: 'short' })} · ${next.title}` : 'Встреч не запланировано'}</div>` : null}</div>`;
  if (size === 1) return html`<div class="w-body col" style="justify-content:space-between;cursor:pointer" onClick=${() => open({ type: 'calendar' })}>${head}
    <div class="dim small ellipsis">${today[0] ? `${today[0].allDay ? '' : timeHM(today[0].start) + ' '}${today[0].title}` : 'Нет событий сегодня'}</div></div>`;
  return html`<div class="w-body row" style="align-items:stretch;gap:16px">
    <div class="col" style="width:${size === 3 ? '200px' : '96px'};flex:none">${head}${size === 3 ? html`<${MonthGrid} />` : null}</div>
    <div class="grow col">${list(size === 3 ? 4 : 3)}</div></div>`;
}

// MARK: - Почта

function MailW({ size }) {
  const m = useMail();
  const list = m.messages.filter((x) => !x.folderId).slice(0, size === 3 ? 4 : 3);
  const unread = m.unread();
  return html`<${Head} icon="mail" title="Почта">${unread ? html`<span class="acc" style="font:600 11px var(--sans)">${unread} новых</span>` : null}<//>
    <div class="w-body wlist">${size === 1 ? html`<div class="big acc">${unread}</div><div class="dim small">непрочитанных</div>`
      : list.map((x) => html`<button class="witem" onClick=${() => open({ type: 'mail' })}>
        ${x.seen ? html`<span style="width:6px"></span>` : html`<span class="dot"></span>`}
        <span class="grow" style="min-width:0"><div class="ellipsis" style="font-weight:${x.seen ? 400 : 600}">${x.fromName || x.fromAddr} <span class="dim">· ${x.subject}</span></div>
          ${size === 3 ? html`<div class="dim ellipsis" style="font-size:11.5px">${x.snippet}</div>` : null}</span>
        <span class="faint" style="font-size:11px">${relative(x.date)}</span></button>`)}
      ${size > 1 && !list.length ? html`<div class="dim small">${S.db.mailAccounts.length ? 'Писем пока нет.' : html`<button class="wbtn" onClick=${() => open({ type: 'mail' })}>Подключить почту</button>`}</div>` : null}</div>`;
}

// MARK: - Artifact и продуктивность

function SaturnW({ size }) {
  const [log, setLog] = useState([]);
  const r = useRecorder();
  useEffect(() => { api('/v1/w/mcp').then((x) => setLog(x.log)).catch(() => {}); }, []);
  const busy = r.phase !== 'idle';
  return html`<div class="w-body col" style="justify-content:space-between">
    <div class="row"><${SaturnMascot} size=${size === 1 ? 46 : 56} planet=${S.setting('saturn.planet') || 'sky'} ring=${S.setting('saturn.ring') || 'violet'} mood=${busy ? 'busy' : 'idle'} />
      <div class="grow"><div style="font-weight:600">${r.phase === 'recording' ? 'Пишу встречу' : r.phase === 'processing' ? 'Разбираю запись' : 'Агент свободен'}</div>
        <div class="dim small">${busy ? '' : log[0] ? `${log[0].client}: ${log[0].tool} · ${relative(log[0].ts)}` : 'Пока тихо.'}</div></div></div>
    ${size > 1 ? html`<div class="wlist">${log.slice(1, size === 3 ? 4 : 2).map((l) => html`<div class="witem dim" style="font-size:11.5px">${l.ok ? '✓' : '✗'} ${l.tool} ${l.summary}</div>`)}</div>` : null}
  </div>`;
}

/** Чип дедлайна для виджета: цвет по срочности. */
function dueChip(t) {
  if (!t.due) return null;
  const now = Date.now(), dayStart = new Date(now); dayStart.setHours(0, 0, 0, 0);
  const d = new Date(t.due); d.setHours(0, 0, 0, 0);
  const diff = Math.round((d - dayStart) / 86400000);
  const color = diff < 0 ? 'var(--red)' : diff === 0 ? 'var(--accent)' : diff === 1 ? 'var(--indigo)' : 'var(--muted)';
  const label = diff < 0 ? d.toLocaleDateString('ru', { day: 'numeric', month: 'short' })
    : diff === 0 ? 'Сегодня' : diff === 1 ? 'Завтра' : d.toLocaleDateString('ru', { day: 'numeric', month: 'short' });
  return html`<span class="task-chip" style=${{ '--tc': color }}><${Icon} name="calendar" size=${10} /> ${label}</span>`;
}

function Tasks({ size }) {
  const db = S.useData();
  const [list, setList] = useState(null);
  const [draft, setDraft] = useState('');
  const [leaving, setLeaving] = useState(() => new Set());
  const load = () => S.tasks().then(setList).catch(() => setList([]));
  useEffect(() => { load(); }, [db.pages.length]);
  useInterval(load, 60_000);
  const toggle = (t) => {
    if (t.kind === 'check') {
      setList((l) => l.map((x) => (x === t ? { ...x, done: !x.done } : x)));
      S.setTask(t, !t.done).catch(() => load());
      return;
    }
    if (leaving.has(t.key) || t.done) { if (t.done) S.updateTask(t.id, { done: false }); return; }
    setLeaving((s) => new Set(s).add(t.key));
    setTimeout(() => {
      S.updateTask(t.id, { done: true });
      setLeaving((s) => { const n = new Set(s); n.delete(t.key); return n; });
    }, 380);
  };
  const add = () => {
    const v = draft.trim();
    if (!v) return;
    S.createTask({ title: v });
    setDraft('');
  };
  const mine = db.tasks.map((t) => ({ ...t, kind: 'task', key: `t:${t.id}` }));
  const checks = (list || []).map((t) => ({ ...t, kind: 'check', key: `c:${t.pageId}:${t.block}:${t.path.join('.')}` }));
  const open_ = [...mine, ...checks].filter((t) => !t.done).sort((a, b) => (a.due ?? Infinity) - (b.due ?? Infinity));
  const shown = open_.slice(0, size === 3 ? 8 : size === 2 ? 5 : 3);
  return html`<${Head} icon="list-checks" title="Задачи">
      <span class="acc" style="font:600 11px var(--sans)">${list ? open_.length : ''}</span>
      <button class="wbtn" style="height:20px;font-size:11px" onClick=${() => open({ type: 'tasks' })}>Все</button><//>
    <div class="w-body col" style="gap:6px">
      ${size > 1 ? html`<div class="row" style="gap:8px">
        <input class="winput grow" placeholder="Добавить задачу…" aria-label="Добавить задачу" value=${draft}
          onInput=${(e) => setDraft(e.target.value)} onKeyDown=${(e) => { if (e.key === 'Enter') add(); }} /></div>` : null}
      <div class="wlist" style=${{ display: 'grid', gridTemplateColumns: size === 3 ? '1fr 1fr' : '1fr', gap: '0 16px', alignContent: 'start' }}>
        ${list == null ? html`<div class="dim small">…</div>` : shown.map((t) => {
          const page = t.pageId ? S.page(t.pageId) : null;
          return html`<div key=${t.key} class=${'witem wt-task' + (leaving.has(t.key) ? ' completing' : '')}>
            <button class=${'task-check' + (t.done ? ' on' : '')} style="--s:.85" onClick=${() => toggle(t)} aria-pressed=${t.done} title=${t.done ? 'Вернуть в работу' : 'Отметить готовой'}>
              <span class="box"><${Icon} name="check" size=${11} /></span></button>
            <span class="grow ellipsis" style="cursor:pointer" title=${t.title}
              onClick=${() => t.pageId && open({ type: 'page', id: t.pageId })}>${t.title}</span>
            ${dueChip(t)}
            ${size > 1 && page ? html`<span class="faint ellipsis" style="font-size:11px;max-width:34%">${page.icon || ''} ${S.title(page)}</span>` : null}</div>`; })}
        ${list && !open_.length ? html`<div class="dim small">Открытых задач нет — всё сделано.</div>` : null}</div></div>`;
}

const focus = store.get('saturn.focus', null) || { end: 0, total: 25 * 60_000, paused: 0 };
function Focus({ size }) {
  const [, tick] = useState(0);
  const [st, setSt] = useState(focus);
  useInterval(() => tick((x) => x + 1), 1000);
  const set = (s) => { Object.assign(focus, s); store.set('saturn.focus', focus); setSt({ ...focus }); };
  const left = st.paused || Math.max(0, st.end - Date.now());
  const running = st.end > Date.now() && !st.paused;
  useEffect(() => { if (st.end && !st.paused && left === 0) { set({ end: 0 }); toast('Фокус-сессия закончилась'); try { if (S.setting('notify.focus') !== '0') new Notification('Artifact', { body: 'Фокус-сессия закончилась' }); } catch { /* без уведомлений */ } } });
  const start = (min) => { set({ end: Date.now() + min * 60_000, total: min * 60_000, paused: 0 }); if (window.Notification?.permission === 'default') Notification.requestPermission(); };
  const mm = Math.floor(left / 60000), ss = Math.floor(left / 1000) % 60;
  const p = st.total ? 1 - left / st.total : 0;
  const R = 34, C = 2 * Math.PI * R;
  return html`<${Head} icon="timer" title="Фокус" /><div class="w-body row" style="gap:14px">
    <svg width="84" height="84" viewBox="0 0 84 84" style="flex:none"><circle cx="42" cy="42" r=${R} fill="none" stroke="color-mix(in srgb, currentColor 10%, transparent)" stroke-width="6" />
      <circle cx="42" cy="42" r=${R} fill="none" stroke="var(--a)" stroke-width="6" stroke-linecap="round" stroke-dasharray=${C} stroke-dashoffset=${C * (1 - (left ? p : 0))} transform="rotate(-90 42 42)" />
      <text x="42" y="47" text-anchor="middle" fill="currentColor" style="font:600 15px var(--mono)">${left ? `${mm}:${String(ss).padStart(2, '0')}` : '—'}</text></svg>
    <div class="col" style="gap:6px">${left ? html`
      <button class="wbtn" onClick=${() => (running ? set({ paused: left }) : set({ end: Date.now() + st.paused, paused: 0 }))}>${running ? 'Пауза' : 'Дальше'}</button>
      <button class="wbtn" onClick=${() => set({ end: 0, paused: 0 })}>Сброс</button>`
      : (size === 1 ? [25] : [15, 25, 50]).map((m) => html`<button class="wbtn" onClick=${() => start(m)}>${m} мин</button>`)}</div></div>`;
}

function QuickActions({ size }) {
  const acts = [
    ['square-pen', 'Страница', () => open({ type: 'page', id: S.createPage(firstSpace(), null) })],
    ['book-open', 'День', openDailyNote], ['mail', 'Почта', () => open({ type: 'mail' })],
    ['cpu', 'Модели', () => open({ type: 'apps' })], ['waypoints', 'MCP', () => open({ type: 'mcp' })],
    ['mic', 'Встреча', () => (recorder.phase === 'recording' ? stopRecording() : startRecording())], ['settings', 'Настройки', () => open({ type: 'settings' })],
  ].slice(0, size === 1 ? 4 : size === 2 ? 6 : 7);
  return html`<${Head} icon="zap" title="Быстрые действия" /><div class="w-body" style=${{ display: 'grid', gridTemplateColumns: `repeat(${size === 1 ? 2 : size === 2 ? 3 : 7}, 1fr)`, gap: '8px', alignContent: 'center' }}>
    ${acts.map(([i, t, fn]) => html`<button class="wbtn col" style="height:auto;padding:8px 4px;gap:4px;align-items:center" onClick=${fn}><${Icon} name=${i} class="acc" size=${16} /><span style="font-size:11px">${t}</span></button>`)}</div>`;
}

/** В браузере чужие плееры не видны — виджет играет свой трек или радио по ссылке. */
function Music({ size }) {
  const audio = useRef();
  const [url, setUrl] = useState(S.setting('music.url') || '');
  const [playing, setPlaying] = useState(false);
  const change = () => popover(audio.current.parentElement, (close) => html`<form onSubmit=${(e) => { e.preventDefault(); const v = e.target.elements.u.value.trim(); S.setSetting('music.url', v || null); setUrl(v); close(); }} class="col">
    <b>Поток или файл</b><input class="input" name="u" value=${url} placeholder="https://… .mp3 или радио" autofocus /><button class="btn primary">Сохранить</button></form>`, { width: 320 });
  const name = url ? decodeURIComponent(url.split(/[?#]/)[0].split('/').pop() || url) : 'Ничего не играет';
  return html`<${Head} icon="music" title="Сейчас играет" />
    <div class="w-body row" style="gap:12px">
      <audio ref=${audio} src=${url || undefined} onPlay=${() => setPlaying(true)} onPause=${() => setPlaying(false)}></audio>
      <div style="width:${size === 1 ? 48 : 72}px;height:${size === 1 ? 48 : 72}px;border-radius:12px;background:linear-gradient(135deg,var(--a),#7D7AFF);flex:none;display:flex;align-items:flex-end;justify-content:center;gap:3px;padding:12px">
        ${[0, 1, 2, 3].map((i) => html`<span class=${playing ? 'pulse' : ''} style=${{ width: '4px', height: 8 + i * 5 + 'px', background: '#fff', borderRadius: '2px', animationDelay: i * 0.2 + 's' }}></span>`)}</div>
      <div class="grow col" style="gap:6px;min-width:0"><div class="ellipsis" style="font-weight:600">${name}</div>
        <div class="row"><button class="wbtn" disabled=${!url} onClick=${() => (playing ? audio.current.pause() : audio.current.play().catch((e) => toast(e.message, true)))}>${playing ? 'Пауза' : 'Играть'}</button>
          <button class="wbtn" onClick=${change}>Источник</button></div></div>
    </div>`;
}

// MARK: - Мир

function CityPicker({ close }) {
  const [q, setQ] = useState('');
  const [list, setList] = useState([]);
  useEffect(() => { if (q.trim().length < 2) return; const t = setTimeout(() => searchPlaces(q).then(setList), 250); return () => clearTimeout(t); }, [q]);
  return html`<div class="col" style="gap:8px"><b>Город для погоды</b>
    <input class="input" placeholder="Название города" value=${q} onInput=${(e) => setQ(e.target.value)} autofocus />
    <button class="btn" onClick=${() => locate().then((p) => { chooseWeather(p); close(); }).catch((e) => toast(e.message, true))}><${Icon} name="navigation" /> По геопозиции</button>
    ${list.map((p) => html`<button class="mi" style="border:0;background:none;text-align:left;padding:6px;border-radius:7px" onClick=${() => { chooseWeather(p); close(); }}>
      <b>${p.name}</b> <span class="muted small">${p.region}</span></button>`)}</div>`;
}

function Weather({ size }) {
  const w = weather.use();
  const f = w.value;
  const place = weatherPlace();
  const pick = (e) => popover(e.currentTarget, (close) => html`<${CityPicker} close=${close} />`, { width: 300 });
  if (!f) return html`<${Head} icon="cloud-sun" title="Погода" /><div class="w-body dim small">${w.error ? 'Погода недоступна' : 'Загружаю…'}</div>`;
  const hours = f.hours.slice(0, size === 3 ? 12 : 6);
  const lo = Math.min(...f.days.map((d) => d.min)), hi = Math.max(...f.days.map((d) => d.max));
  return html`<div style=${{ position: 'absolute', inset: 0, background: sky(f), opacity: 0.9 }}></div>
    <div class="w-body col" style="position:relative;gap:8px">
      <div class="row" style="align-items:flex-start"><div class="grow">
        <button style="border:0;background:none;color:inherit;padding:0;font-weight:600" onClick=${pick}>${place.here ? '➤ ' : ''}${place.name}</button>
        <div class="big" style="font-family:var(--sans);font-weight:300;font-size:${size === 1 ? 34 : 42}px">${degrees(f.temp)}</div></div>
        <div style="text-align:right"><${Icon} name=${weatherIcon(f.code, f.isDay)} size=${22} /><div style="font-size:12px">${weatherTitle(f.code)}</div>
          <div style="font-size:12px" class="dim">↑${degrees(f.days[0].max)} ↓${degrees(f.days[0].min)}</div></div></div>
      ${size > 1 ? html`<div class="row" style="justify-content:space-between;margin-top:auto">${hours.map((h) => html`<div class="col" style="align-items:center;gap:3px;font-size:11px">
        <span class="dim">${new Date(h.t).getHours()}</span><${Icon} name=${weatherIcon(h.code, new Date(h.t).getHours() > 6 && new Date(h.t).getHours() < 20)} /><span>${degrees(h.temp)}</span></div>`)}</div>` : null}
      ${size === 3 ? html`<div class="col" style="gap:3px">${f.days.slice(1, 6).map((d) => html`<div class="row" style="font-size:12px">
        <span style="width:30px">${new Date(d.t).toLocaleDateString('ru', { weekday: 'short' })}</span><${Icon} name=${weatherIcon(d.code)} />
        <span class="dim" style="width:32px;text-align:right">${degrees(d.min)}</span>
        <span class="grow" style="height:4px;border-radius:2px;background:rgba(255,255,255,.12);position:relative"><span style=${{ position: 'absolute', left: (d.min - lo) / (hi - lo || 1) * 100 + '%', right: (hi - d.max) / (hi - lo || 1) * 100 + '%', top: 0, bottom: 0, borderRadius: '2px', background: `linear-gradient(90deg,${tempColor(d.min)},${tempColor(d.max)})` }}></span></span>
        <span style="width:32px">${degrees(d.max)}</span></div>`)}</div>` : null}
    </div>`;
}

function Rates({ size }) {
  const r = rates.use();
  const v = r.value;
  const fmt = (n, d = 2) => n.toLocaleString('ru', { minimumFractionDigits: d, maximumFractionDigits: d });
  const row = (label, sym, value, prev, d = 2, unit = '₽') => {
    const diff = value - prev, up = diff >= 0;
    return html`<div class="row" style="font-size:13px"><span class="acc" style="width:18px;font-weight:700">${sym}</span><span class="grow dim">${label}</span>
      <b>${fmt(value, d)} ${unit}</b>${size > 1 ? html`<span style=${{ width: '64px', textAlign: 'right', fontSize: '11.5px', color: up ? 'var(--green)' : 'var(--red)' }}>${up ? '▲' : '▼'} ${fmt(Math.abs(diff), d)}</span>` : null}</div>`;
  };
  return html`<${Head} icon="russian-ruble" title="Курсы ЦБ">${v ? html`<span class="faint" style="font-size:10.5px">${new Date(v.date).toLocaleDateString('ru', { day: 'numeric', month: 'short' })}</span>` : null}<//>
    <div class="w-body col" style="gap:6px">${!v ? html`<div class="dim small">${r.error ? 'Курсы недоступны' : 'Загружаю…'}</div>` : html`
      ${v.list.slice(0, size === 1 ? 2 : size === 2 ? 3 : 5).map((x) => row(x.name, RATES[x.code][1], x.value, x.previous))}
      ${v.btc && size > 1 ? row('Биткоин', '₿', v.btc.value, v.btc.previous, 0, '$') : null}`}</div>`;
}

const CITIES = [['Москва', 'Europe/Moscow'], ['Нью-Йорк', 'America/New_York'], ['Лондон', 'Europe/London'], ['Дубай', 'Asia/Dubai'], ['Токио', 'Asia/Tokyo'], ['Сан-Франциско', 'America/Los_Angeles'], ['Пекин', 'Asia/Shanghai'], ['Берлин', 'Europe/Berlin']];
function Clock({ zone, size = 44 }) {
  const t = new Date(new Date().toLocaleString('en-US', { timeZone: zone }));
  const h = t.getHours() % 12 + t.getMinutes() / 60, m = t.getMinutes() + t.getSeconds() / 60;
  const night = t.getHours() < 6 || t.getHours() >= 20;
  const hand = (a, l, w, c) => html`<line x1="22" y1="22" x2=${22 + l * Math.sin(a)} y2=${22 - l * Math.cos(a)} stroke=${c} stroke-width=${w} stroke-linecap="round" />`;
  return html`<svg width=${size} height=${size} viewBox="0 0 44 44"><circle cx="22" cy="22" r="21" fill=${night ? '#2C2C2E' : '#F2F1EC'} />
    ${hand(h / 12 * 6.283, 11, 2.4, night ? '#fff' : '#111')}${hand(m / 60 * 6.283, 16, 1.6, night ? '#fff' : '#111')}<circle cx="22" cy="22" r="1.6" fill="var(--a)" /></svg>`;
}
function WorldClock({ size }) {
  const [, tick] = useState(0);
  useInterval(() => tick((x) => x + 1), 10_000);
  const list = CITIES.slice(0, size === 1 ? 2 : size === 2 ? 4 : 8);
  return html`<${Head} icon="globe" title="Мировое время" /><div class="w-body" style=${{ display: 'grid', gridTemplateColumns: `repeat(${size === 1 ? 1 : 4}, 1fr)`, gap: '8px', alignContent: 'center' }}>
    ${list.map(([n, z]) => html`<div class=${size === 1 ? 'row' : 'col'} style="align-items:center;gap:6px;text-align:center">
      <${Clock} zone=${z} size=${size === 1 ? 32 : 44} /><div style=${size === 1 ? { textAlign: 'left' } : null}><div style="font-size:11.5px" class="ellipsis">${n}</div>
      <div class="dim" style="font-size:11px">${new Date().toLocaleTimeString('ru', { timeZone: z, hour: '2-digit', minute: '2-digit' })}</div></div></div>`)}</div>`;
}

// MARK: - Своя метрика

/** Данные по SQL: запрос при монтировании, после правок данных (debounce) и раз в 90 секунд. */
export function useSqlQuery(sql, debounce = 120) {
  const [result, setResult] = useState(null);
  const [tick, setTick] = useState(0);
  const ver = S.rev();
  useEffect(() => {
    if (!sql || !sql.trim()) return;
    let dead = false;
    const t = setTimeout(() => {
      api('/v1/w/query', { sql })
        .then((res) => { if (!dead) setResult({ sql, res, err: null }); })
        .catch((err) => { if (!dead) setResult({ sql, res: null, err }); });
    }, debounce);
    return () => { dead = true; clearTimeout(t); };
  }, [sql, ver, tick]);
  useInterval(() => setTick((x) => x + 1), 90_000);
  return result?.sql === sql ? result : { res: null, err: null };
}

const PRIORITY_ICON = { high: ['chevron-up', 'var(--red)'], medium: ['equal', 'var(--orange)'], low: ['chevron-down', 'var(--cyan)'] };
/** Ячейка задачи: у типа и приоритета — значок и подпись, как в списке задач. */
const taskCell = (col, v, task) => {
  if (col === 'type' && task) {
    const m = W.typeMeta(W.typeOf(task), S.folder(task.projectId));
    return html`<span class="w-ic-cell" style=${{ '--tc': m.color }}><${Icon} name=${m.icon} size=${13} />${m.title}</span>`;
  }
  if (col === 'priority' && PRIORITY_ICON[v]) {
    const [icon, color] = PRIORITY_ICON[v];
    return html`<span class="w-ic-cell" style=${{ '--tc': color }}><${Icon} name=${icon} size=${13} />${PRIORITY_LABELS[v]}</span>`;
  }
  return cell(col, v);
};
const openTaskRow = (task) => import('../tasks.js').then((m) => m.openTask(task));

const DATE_COLS = new Set(['due', 'start', 'end', 'updated', 'created', 'last_seen', 'joined', 'at']);
const cell = (col, v) => {
  if (v == null || v === '') return html`<span class="faint">—</span>`;
  if (col === 'status') return STATUS_LABELS[v] || String(v);
  if (col === 'type') return TYPE_LABELS[v] || String(v);
  if (col === 'priority') return PRIORITY_LABELS[v] || String(v);
  if (typeof v === 'number' && DATE_COLS.has(col)) return relative(v);
  const s = String(v);
  return s.length > 120 ? s.slice(0, 120) + '…' : s;
};

function MetricBody({ cfg, metric, size, sql }) {
  const { res, err } = useSqlQuery(sql);
  if (err) return html`<div class="w-body col" style="justify-content:center"><span class="sql-error small">${err.message}</span></div>`;
  if (!res) return html`<div class="w-body col" style="justify-content:center"><span class="dim small">…</span></div>`;
  const rows = res.rows || [];
  if (!rows.length) return html`<div class="w-body col" style="justify-content:center"><span class="dim small">Данных нет</span></div>`;
  const display = cfg.display || metric?.display || 'table';
  if (display === 'counter') {
    const v = Object.values(rows[0])[0];
    return html`<div class="w-body" style="justify-content:center">
      <div class="metric-num">${typeof v === 'number' ? v.toLocaleString('ru') : String(v ?? '—')}</div></div>`;
  }
  if (display === 'progress') {
    const r = rows[0];
    const value = Number(r.value ?? Object.values(r)[0] ?? 0);
    const target = Number(r.target ?? r.total ?? cfg.target ?? 100);
    const pct = target > 0 ? Math.max(0, Math.min(1, value / target)) : 0;
    return html`<div class="w-body col" style="justify-content:center;gap:10px">
      <div class="row" style="align-items:baseline;gap:8px"><span class="metric-num" style="font-size:40px">${value.toLocaleString('ru')}</span><span class="dim">/ ${target.toLocaleString('ru')}</span></div>
      <div class="w-track" style="height:8px;border-radius:4px;overflow:hidden"><div class="barx-fill" style=${{ width: pct * 100 + '%', height: '100%', borderRadius: '4px', background: 'var(--a)' }}></div></div></div>`;
  }
  if (display === 'bars') {
    const cols = res.columns;
    const labelCol = cols[0], valueCol = cols[1] ?? cols[0];
    const max = Math.max(1, ...rows.map((r) => Number(r[valueCol]) || 0));
    const top = rows.slice(0, size === 1 ? 4 : size === 2 ? 6 : 8);
    return html`<div class="w-body"><div class="w-bars">${top.map((r) => {
      const n = Number(r[valueCol]) || 0;
      return html`<div class="w-bar-row">
        <span class="ellipsis dim" style="max-width:110px">${String(r[labelCol] ?? '—')}</span>
        <div class="w-bar-track"><div class="w-bar-fill" style=${{ width: n / max * 100 + '%' }}></div></div>
        <b style="font-size:11.5px">${n}</b></div>`;
    })}</div></div>`;
  }
  if (display === 'list') {
    const cols = res.columns;
    const limit = Number(cfg.rowLimit) || (size === 1 ? 3 : size === 2 ? 5 : 8);
    return html`<div class="w-body wlist">${rows.slice(0, limit).map((r) => html`<div class="witem" style="cursor:default">
      <span class="grow ellipsis">${cell(cols[0], r[cols[0]])}</span><span class="faint" style="font-size:11px;white-space:nowrap">${cols[1] != null ? cell(cols[1], r[cols[1]]) : ''}</span></div>`)}
      ${rows.length > limit ? html`<span class="faint small">и ещё ${rows.length - limit}</span>` : null}</div>`;
  }
  const spec = tableColumns(cfg);
  const chosen = cfg.columns?.length ? cfg.columns : spec?.defaults || [];
  const cols = chosen.filter((c) => res.columns.includes(c));
  const shown = cols.length ? cols : res.columns;
  const limit = Number(cfg.rowLimit) || (size === 1 ? 4 : size === 2 ? 7 : 11);
  return html`<div class="w-body" style="overflow:auto"><table class="w-table"><thead><tr>${shown.map((c) => html`<th>${COLUMN_LABELS[c] || c}</th>`)}</tr></thead>
    <tbody>${rows.slice(0, limit).map((r) => {
      const task = r.task_id ? S.db.tasks.find((x) => x.id === r.task_id) : null;
      const go = task ? () => openTaskRow(task) : null;
      return html`<tr class=${go ? 'go' : ''} tabindex=${go ? 0 : null} role=${go ? 'link' : null} title=${go ? 'Открыть задачу' : null}
        onClick=${go} onKeyDown=${go ? (e) => { if (e.key === 'Enter') go(); } : null}>${shown.map((c) => html`<td class="ellipsis" style="max-width:220px">${taskCell(c, r[c], task)}</td>`)}</tr>`;
    })}</tbody></table>
    ${rows.length > limit ? html`<div class="faint small" style="margin-top:6px">показано ${Math.min(limit, rows.length)} из ${rows.length}</div>` : null}</div>`;
}

function Metric({ size, w }) {
  const cfg = widgetConfig(w);
  const sql = cfg.mode === 'sql' ? (cfg.sql || '').trim() : buildSql(cfg);
  const metric = metricOf(cfg.metric);
  const title = cfg.title || (cfg.mode === 'sql' ? 'SQL' : metric?.title) || 'Метрика';
  if (!sql) {
    return html`<${Head} icon="wand-sparkles" title=${title} /><div class="w-body col" style="justify-content:center;align-items:flex-start;gap:8px">
      <span class="dim small">Виджет пока не настроен.</span>
      <button class="wbtn" onClick=${async () => (await import('./metric-editor.js')).openMetricEditor(w)}>Настроить…</button></div>`;
  }
  return html`<${Head} icon="wand-sparkles" title=${title} /><${MetricBody} cfg=${cfg} metric=${metric} size=${size} sql=${sql} />`;
}

function SystemW({ size }) {
  const s = system.use().value;
  const gb = (b) => (b / 1024 ** 3).toFixed(b > 10 * 1024 ** 3 ? 0 : 1);
  const bar = (label, value, text) => html`<div><div class="row" style="font-size:12px"><span class="grow dim">${label}</span><b>${text}</b></div>
    <div style="height:5px;border-radius:3px;background:color-mix(in srgb, currentColor 10%, transparent);margin-top:4px"><div class="barx-fill" style=${{ width: Math.round(value * 100) + '%', height: '100%', borderRadius: '3px', background: value > 0.85 ? 'var(--red)' : 'var(--a)' }}></div></div></div>`;
  if (!s) return html`<${Head} icon="cpu" title="Система" /><div class="w-body dim small">…</div>`;
  const rows = [
    s.battery && bar(s.battery.charging ? 'Батарея · заряжается' : 'Батарея', s.battery.level, Math.round(s.battery.level * 100) + '%'),
    s.memory && bar('Память вкладки', s.memory.used / s.memory.total, gb(s.memory.used) + ' ГБ'),
    s.storage && bar('Хранилище сайта', s.storage.used / s.storage.total, gb(s.storage.used) + ' из ' + gb(s.storage.total) + ' ГБ'),
    bar('Нагрузка', s.load, Math.round(s.load * 100) + '%'),
  ].filter(Boolean).slice(0, size === 1 ? 2 : 4);
  return html`<${Head} icon="cpu" title="Система">${size > 1 ? html`<span class="faint" style="font-size:11px">${[s.cores && s.cores + ' ядер', s.deviceMemory && s.deviceMemory + ' ГБ', s.connection].filter(Boolean).join(' · ')}</span>` : null}<//>
    <div class="w-body col" style="gap:8px;justify-content:center">${rows}</div>`;
}

export const RENDER = {
  greeting: Greeting, recent: Recent, quickNote: QuickNote, mail: MailW, spaces: Spaces, calendar: CalendarW, saturn: SaturnW, stats: Stats,
  tasks: Tasks, search: Search, dailyNote: DailyNote, focus: Focus, quickActions: QuickActions, discovery: Discovery, music: Music,
  weather: Weather, rates: Rates, worldClock: WorldClock, system: SystemW, metric: Metric,
};
