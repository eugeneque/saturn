// Календарь: месяц и выбранный день — как UI/CalendarView.swift. События Artifact и подключённых календарей;
// отсюда события Artifact уходят в Яндекс Календарь или другой CalDAV.
import { useMemo, useState } from '../../vendor/preact-htm.js';
import * as S from '../store.js';
import { html, Icon, menu, Mono, Serif, Spinner, timeHM, toast } from '../ui.js';
import { open } from '../workspace.js';
import { calendars, useCalendars } from './center.js';
import { addEventSheet, connectCalendar } from './sheets.js';

const DAY = 86_400_000;
const sod = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
const plural = (n, a, b, c) => { const m = n % 10, h = n % 100; return m === 1 && h !== 11 ? a : m >= 2 && m <= 4 && (h < 10 || h >= 20) ? b : c; };

/** Сегодня — ближайший целый час, другой день — 10:00. */
function newDraft(day) {
  const now = new Date();
  const start = sod(day) === sod(now) ? new Date(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours() + 1).getTime() : sod(day) + 10 * 3600_000;
  return { title: '', start, end: start + 3600_000, hasTime: true, context: '', page: '' };
}

export function eventMenu(e, ev) {
  const page = ev.pageID && S.page(ev.pageID);
  menu(e, [
    { header: ev.title },
    page && { label: `Открыть «${S.title(page)}»`, icon: 'file-text', action: () => open({ type: 'page', id: page.id }) },
    ev.link && { label: 'Подключиться', icon: 'video', action: () => window.open(ev.link, '_blank', 'noopener') },
    ev.localID && !ev.remoteName && calendars.targets.length && { label: 'Отправить в…', icon: 'send', items: calendars.targets.map((t) => ({
      label: t.title, action: () => calendars.push(ev.localID, t).then(() => toast('Отправлено в ' + t.name)).catch((err) => toast(err.message, true)) })) },
    ev.localID && '-',
    ev.localID && { label: 'Удалить', danger: true, action: () => calendars.deleteLocal(ev.localID) },
  ].filter(Boolean));
}

export function CalendarView() {
  const c = useCalendars();
  S.useData();
  const [month, setMonth] = useState(() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1).getTime(); });
  const [selected, setSelected] = useState(sod(Date.now()));
  const [bulk, setBulk] = useState(calendars.target(S.setting('cal.target'))?.id || '');
  const [sending, setSending] = useState(false);

  const m = new Date(month);
  // 6 недель вокруг показанного месяца — сетка не прыгает по высоте.
  const first = sod(new Date(m.getFullYear(), m.getMonth(), 1 - ((m.getDay() + 6) % 7)));
  const days = Array.from({ length: 42 }, (_, i) => sod(first + i * DAY + 3 * 3600_000));
  const byDay = useMemo(() => {
    const map = new Map();
    const lo = days[0], hi = days[41] + DAY;
    for (const e of c.events) {
      if (e.end <= lo || e.start >= hi) continue;
      for (let d = Math.max(sod(e.start), lo); d < Math.min(e.end, hi); d = sod(d + DAY + 3 * 3600_000)) {
        if (!map.has(d)) map.set(d, []);
        map.get(d).push(e);
        if (e.end - e.start < 1) break;
      }
    }
    return map;
  }, [c.events, month]);
  const today = sod(Date.now());
  const go = (t) => { const d = new Date(t); setMonth(new Date(d.getFullYear(), d.getMonth(), 1).getTime()); setSelected(sod(t)); };
  const shift = (n) => setMonth(new Date(m.getFullYear(), m.getMonth() + n, 1).getTime());
  const dayEvents = calendars.on(selected);
  const local = calendars.localOnly;

  async function sendAll() {
    const t = calendars.targets.find((x) => x.id === bulk) || calendars.targets[0];
    setSending(true);
    try { for (const e of local) await calendars.push(e.localID, t); toast('Отправлено'); } catch (e) { toast(e.message, true); }
    setSending(false);
  }

  const title = m.toLocaleDateString('ru', { month: 'long' });
  return html`<div class="cal">
    <div style="padding:22px 24px 14px" class="row">
      <div class="grow"><${Mono}>Календарь<//>
        <${Serif} lead=${title[0].toUpperCase() + title.slice(1)} italic=${String(m.getFullYear())} size=${30} style=${{ marginTop: '6px' }} /></div>
      ${[...c.syncing].length ? html`<${Spinner} />` : null}
      <button class="icon-btn" onClick=${() => shift(-1)} title="Предыдущий месяц"><${Icon} name="chevron-left" /></button>
      <button class="btn" onClick=${() => go(Date.now())}>Сегодня</button>
      <button class="icon-btn" onClick=${() => shift(1)} title="Следующий месяц"><${Icon} name="chevron-right" /></button>
      <button class="btn primary" onClick=${() => addEventSheet(newDraft(selected))}><${Icon} name="plus" /> Новое событие</button>
    </div>
    ${local.length ? html`<div class="row" style="margin:0 24px 12px;padding:10px 14px;border:1px solid var(--line);border-radius:12px;background:var(--bg)">
      <${Icon} name="calendar-plus" style=${{ color: 'var(--muted)' }} />
      <span class="grow">${local.length} ${plural(local.length, 'событие', 'события', 'событий')} только в Artifact</span>
      ${calendars.targets.length ? html`
        <select class="select" style="width:auto;height:28px" value=${bulk} onChange=${(e) => setBulk(e.target.value)}>${calendars.targets.map((t) => html`<option value=${t.id}>${t.title}</option>`)}</select>
        <button class="btn" disabled=${sending} onClick=${sendAll}>${sending ? html`<${Spinner} />` : null} Отправить все</button>`
        : html`<span class="muted small">Подключите iCloud, Яндекс Календарь или CalDAV — туда можно отправлять события</span><button class="btn" onClick=${connectCalendar}>Подключить</button>`}
    </div>` : null}
    <div class="row" style="flex:1;min-height:0;align-items:stretch;gap:0">
      <div class="col" style="flex:1;gap:0;min-width:0">
        <div class="cal-dow">${['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс'].map((d) => html`<div>${d}</div>`)}</div>
        <div class="cal-grid">${days.map((d) => {
          const list = byDay.get(d) || [];
          return html`<div class=${'cal-cell' + (new Date(d).getMonth() !== m.getMonth() ? ' other' : '') + (d === today ? ' today' : '') + (d === selected ? ' sel' : '')}
            onClick=${() => setSelected(d)} onDblClick=${() => addEventSheet(newDraft(d))}>
            <span class="num">${new Date(d).getDate()}</span>
            ${list.slice(0, 3).map((e) => html`<div class="cal-ev" style=${{ '--c': e.color || (e.localID ? 'var(--accent)' : '#8E9BFF') }}
              onClick=${(ev) => { ev.stopPropagation(); eventMenu(ev, e); }} title=${e.title}>${e.allDay ? '' : timeHM(e.start) + ' '}${e.title}</div>`)}
            ${list.length > 3 ? html`<div class="faint" style="font-size:11px;margin-top:2px">ещё ${list.length - 3}</div>` : null}
          </div>`; })}</div>
      </div>
      <aside class="cal-side">
        <div class="row"><div class="grow"><${Mono}>${new Date(selected).toLocaleDateString('ru', { weekday: 'long' })}<//>
          <div class="serif" style="font-size:24px;margin-top:4px">${new Date(selected).toLocaleDateString('ru', { day: 'numeric', month: 'long' })}</div></div>
          <button class="btn small" onClick=${() => addEventSheet(newDraft(selected))}><${Icon} name="plus" /> Добавить</button></div>
        <div class="col" style="margin-top:16px;gap:8px">
          ${dayEvents.length ? dayEvents.map((e) => html`<button class="card" style="text-align:left;padding:10px 12px;border-left:3px solid ${e.color || (e.localID ? 'var(--accent)' : '#8E9BFF')}" onClick=${(ev) => eventMenu(ev, e)}>
            <div class="muted small">${e.allDay ? 'весь день' : `${timeHM(e.start)}–${timeHM(e.end)}`} · ${e.calendar}${e.remoteName ? ' → ' + e.remoteName : ''}</div>
            <div style="font-weight:600;margin-top:2px">${e.title}</div>
            ${e.location ? html`<div class="muted small ellipsis">${e.location}</div>` : null}
            ${e.attendees?.length ? html`<div class="faint small ellipsis">${e.attendees.slice(0, 4).join(', ')}</div>` : null}
          </button>`) : html`<div class="empty-state" style="padding:30px 0"><div style="font-weight:600;color:var(--ink)">В этот день событий нет</div>
            <div class="small" style="margin-top:4px">Напишите дату в заметке — Artifact подсветит её и предложит добавить сюда.</div></div>`}
        </div>
        ${S.db.calAccounts.some((a) => a.error) ? html`<div class="error-text" style="margin-top:16px">${S.db.calAccounts.filter((a) => a.error).map((a) => html`<div>${a.email}: ${a.error}</div>`)}</div>` : null}
      </aside>
    </div>
  </div>`;
}
