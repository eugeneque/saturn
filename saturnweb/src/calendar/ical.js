// iCalendar (RFC 5545): разбор VEVENT, разворот повторов и одно событие Artifact в .ics.
// Перенос ICS из Calendar/CalDAV.swift. Повторы считаются в «настенном» времени пояса события —
// так переход на летнее время не сдвигает встречу.

const DAY = 86_400_000;

/** Настенное время (компоненты в UTC-обёртке) → настоящий момент в поясе `zone`. */
function instant(wall, zone) {
  if (zone === 'UTC') return wall;
  const y = wall.getUTCFullYear(), mo = wall.getUTCMonth(), d = wall.getUTCDate(), h = wall.getUTCHours(), mi = wall.getUTCMinutes(), s = wall.getUTCSeconds();
  if (!zone || zone === 'local') return new Date(y, mo, d, h, mi, s);
  try {
    const guess = Date.UTC(y, mo, d, h, mi, s);
    const offset = (t) => {
      const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' })
        .formatToParts(new Date(t)).map((x) => [x.type, +x.value]));
      return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - t;
    };
    const o1 = offset(guess);
    const o2 = offset(guess - o1);
    return new Date(guess - o2);
  } catch {
    return new Date(y, mo, d, h, mi, s);
  }
}

/** Outlook и Exchange пишут пояса по-виндовски; самые частые для нас — московский и UTC. */
function zoneOf(tzid) {
  if (!tzid) return 'local';
  try { new Intl.DateTimeFormat('en', { timeZone: tzid }); return tzid; } catch { /* не IANA */ }
  if (/Russian|Moscow/.test(tzid)) return 'Europe/Moscow';
  if (/UTC|GMT/.test(tzid)) return 'UTC';
  return 'local';
}

function stamp(p) {
  if (!p) return null;
  const v = p.value.trim();
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z?))?/.exec(v);
  if (!m) return null;
  if (p.params.VALUE === 'DATE' || !m[4]) {
    const wall = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
    return { wall, allDay: true, zone: 'local', date: instant(wall, 'local') };
  }
  const wall = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]));
  const zone = m[7] ? 'UTC' : zoneOf(p.params.TZID);
  return { wall, allDay: false, zone, date: instant(wall, zone) };
}

function parseLine(line) {
  let quoted = false, colon = -1;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '"') quoted = !quoted;
    else if (line[i] === ':' && !quoted) { colon = i; break; }
  }
  if (colon < 0) return null;
  const [name, ...params] = line.slice(0, colon).split(';');
  const out = {};
  for (const p of params) { const i = p.indexOf('='); if (i > 0) out[p.slice(0, i).toUpperCase()] = p.slice(i + 1).replace(/^"|"$/g, ''); }
  return [name.toUpperCase(), { value: line.slice(colon + 1), params: out }];
}

function parse(text) {
  const lines = text.replace(/\r\n/g, '\n').replace(/\n[ \t]/g, '').split('\n');
  const events = [];
  let cur = null, nested = 0;
  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') { cur = {}; nested = 0; continue; }
    if (line === 'END:VEVENT') { if (cur) events.push(cur); cur = null; continue; }
    if (!cur) continue;
    // Напоминания (VALARM) внутри события пропускаем целиком.
    if (line.startsWith('BEGIN:')) { nested++; continue; }
    if (line.startsWith('END:')) { nested--; continue; }
    const kv = nested === 0 && parseLine(line);
    if (kv) (cur[kv[0]] ||= []).push(kv[1]);
  }
  return events;
}

const first = (e, n) => e[n]?.[0];
const unescape = (s) => s.replace(/\\[nN]/g, '\n').replace(/\\,/g, ',').replace(/\\;/g, ';').replace(/\\\\/g, '\\');
const firstLink = (s) => /https?:\/\/[^\s"<>]+/.exec(s || '')?.[0];

/** P1W, P2D, PT1H30M, -PT15M → миллисекунды. */
function duration(s) {
  const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/i.exec(s.trim());
  if (!m) return null;
  const ms = ((+m[2] || 0) * 7 * DAY) + ((+m[3] || 0) * DAY) + ((+m[4] || 0) * 3600_000) + ((+m[5] || 0) * 60_000) + ((+m[6] || 0) * 1000);
  return m[1] === '-' ? -ms : ms;
}

// MARK: - Повторы

const WD = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
const utcDay = (y, m, d) => new Date(Date.UTC(y, m, d));

/** Начала повторов по RRULE (FREQ, INTERVAL, COUNT, UNTIL, BYDAY, BYMONTHDAY) — в настенном времени. */
function expand(rule, start, limit) {
  const parts = Object.fromEntries(rule.split(';').map((p) => p.split('=')).filter((kv) => kv.length === 2).map(([k, v]) => [k.toUpperCase(), v]));
  const interval = Math.max(+parts.INTERVAL || 1, 1);
  const count = parts.COUNT ? +parts.COUNT : null;
  let until = limit;
  if (parts.UNTIL) { const u = stamp({ value: parts.UNTIL, params: {} }); if (u && u.date < limit) until = u.date; }
  const w = start.wall;
  const [H, M, S] = [w.getUTCHours(), w.getUTCMinutes(), w.getUTCSeconds()];
  const at = (d) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), H, M, S));
  const byDay = (parts.BYDAY || '').split(',').filter(Boolean).map((d) => [WD.indexOf(d.slice(-2)), d.length > 2 ? parseInt(d.slice(0, -2), 10) : null]).filter(([i]) => i >= 0);
  const byMonthDay = (parts.BYMONTHDAY || '').split(',').filter(Boolean).map(Number);

  const out = [];
  let emitted = 0;
  for (let k = 0; k < 20000; k++) {
    let cands = [];
    switch (parts.FREQ) {
      case 'DAILY': cands = [new Date(w.getTime() + k * interval * DAY)]; break;
      case 'WEEKLY':
        if (!byDay.length) cands = [new Date(w.getTime() + k * interval * 7 * DAY)];
        else {
          const mondayShift = (w.getUTCDay() + 6) % 7;
          const base = utcDay(w.getUTCFullYear(), w.getUTCMonth(), w.getUTCDate() - mondayShift + k * interval * 7);
          for (let i = 0; i < 7; i++) {
            const d = new Date(base.getTime() + i * DAY);
            if (byDay.some(([wd]) => wd === d.getUTCDay())) cands.push(at(d));
          }
        }
        break;
      case 'MONTHLY': {
        const y = w.getUTCFullYear(), mo = w.getUTCMonth() + k * interval;
        const days = new Date(Date.UTC(y, mo + 1, 0)).getUTCDate();
        const all = Array.from({ length: days }, (_, i) => utcDay(y, mo, i + 1));
        if (byMonthDay.length) cands = byMonthDay.map((n) => (n > 0 ? all[n - 1] : all[days + n])).filter(Boolean);
        else if (byDay.length) {
          for (const [wd, nth] of byDay) {
            const match = all.filter((d) => d.getUTCDay() === wd);
            if (nth == null) cands.push(...match);
            else if (nth > 0 && nth <= match.length) cands.push(match[nth - 1]);
            else if (nth < 0 && -nth <= match.length) cands.push(match[match.length + nth]);
          }
        } else if (w.getUTCDate() <= days) cands = [all[w.getUTCDate() - 1]];
        cands = cands.map(at);
        break;
      }
      case 'YEARLY': {
        // Повтор 29 февраля в невисокосный год пропускаем, а не переносим.
        const d = new Date(Date.UTC(w.getUTCFullYear() + k * interval, w.getUTCMonth(), w.getUTCDate(), H, M, S));
        if (d.getUTCDate() === w.getUTCDate()) cands = [d];
        break;
      }
      default: return [w];
    }
    for (const c of cands.sort((a, b) => a - b)) {
      if (c < w) continue;
      if (instant(c, start.zone) > until) return out;
      if (count != null && emitted >= count) return out;
      emitted++;
      out.push(c);
    }
    if (count != null && emitted >= count) return out;
  }
  return out;
}

/** Все экземпляры событий из текста .ics, задевающие период [from, to). */
export function occurrences(text, from, to) {
  const events = parse(text);
  // Изменённые экземпляры повторяющейся встречи: UID + исходное время → новая версия.
  const overrides = {};
  for (const e of events) {
    const uid = first(e, 'UID')?.value, rid = stamp(first(e, 'RECURRENCE-ID'));
    if (uid && rid) (overrides[uid] ||= new Set()).add(rid.date.getTime());
  }
  const out = [];
  for (const e of events) {
    const start = stamp(first(e, 'DTSTART'));
    if (!start || first(e, 'STATUS')?.value.toUpperCase() === 'CANCELLED') continue;
    const uid = first(e, 'UID')?.value || (crypto.randomUUID?.() ?? `${start.date.getTime()}-${out.length}`); // без HTTPS randomUUID нет
    const end = stamp(first(e, 'DTEND'));
    const dur = end ? end.date - start.date : first(e, 'DURATION') ? duration(first(e, 'DURATION').value) ?? 0 : start.allDay ? DAY : 0;
    const title = unescape(first(e, 'SUMMARY')?.value || '');
    const location = unescape(first(e, 'LOCATION')?.value || '');
    const link = [first(e, 'URL')?.value, location, unescape(first(e, 'DESCRIPTION')?.value || '')].map(firstLink).find(Boolean) || '';
    const attendees = [];
    for (const p of [...(e.ORGANIZER || []), ...(e.ATTENDEE || [])]) {
      const who = unescape(p.params.CN || '').trim() || p.value.replace(/^mailto:/i, '');
      if (who && !attendees.includes(who)) attendees.push(who);
    }
    let starts = [start.date];
    const rule = first(e, 'RRULE')?.value;
    if (!first(e, 'RECURRENCE-ID') && rule) {
      const excluded = new Set(overrides[uid] || []);
      for (const p of e.EXDATE || []) for (const v of p.value.split(',')) { const s = stamp({ value: v, params: p.params }); if (s) excluded.add(s.date.getTime()); }
      starts = expand(rule, start, to).map((w) => instant(w, start.zone)).filter((d) => !excluded.has(d.getTime()));
    }
    for (const s of starts) {
      if (s < to && s.getTime() + Math.max(dur, 1) > from) {
        out.push({ uid, title: title || 'Без названия', start: s.getTime(), end: s.getTime() + dur, allDay: start.allDay, location, link, attendees });
      }
    }
  }
  return out;
}

const pad = (n) => String(n).padStart(2, '0');
const utc = (d) => `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
const day = (d) => `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
const esc = (s) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');

/** Строки длиннее 75 байт переносятся с пробелом в начале — не разрывая символы UTF-8. */
function fold(line) {
  let out = '', n = 0;
  const enc = new TextEncoder();
  for (const ch of line) {
    const b = enc.encode(ch).length;
    if (n + b > 75) { out += '\r\n '; n = 1; }
    out += ch; n += b;
  }
  return out;
}

/** Одно событие из календаря Artifact: время — в UTC, событие на весь день — датами. */
export function eventICS({ uid, title, start, end, allDay, notes, url }) {
  const s = new Date(start), e = new Date(end);
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Saturn//Saturn//RU', 'CALSCALE:GREGORIAN', 'BEGIN:VEVENT', `UID:${uid}`, `DTSTAMP:${utc(new Date())}`];
  if (allDay) lines.push(`DTSTART;VALUE=DATE:${day(s)}`, `DTEND;VALUE=DATE:${day(new Date(Math.max(e, s.getTime() + DAY)))}`);
  else lines.push(`DTSTART:${utc(s)}`, `DTEND:${utc(e)}`);
  lines.push(`SUMMARY:${esc(title)}`);
  if (notes) lines.push(`DESCRIPTION:${esc(notes)}`);
  if (url) lines.push(`URL:${url}`);
  lines.push('END:VEVENT', 'END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}
