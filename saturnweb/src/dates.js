// Даты и время в русском тексте — перенос Automation/DateDetector.swift: «30 октября в 15:00», «28.10»,
// «2026-11-03», «завтра», «в следующую пятницу», «через 2 недели». Правилами, без модели.

const MONTHS = [['январ', 1], ['янв', 1], ['феврал', 2], ['фев', 2], ['март', 3], ['мар', 3], ['апрел', 4], ['апр', 4],
  ['ма', 5], ['июн', 6], ['июл', 7], ['август', 8], ['авг', 8], ['сентябр', 9], ['сент', 9], ['сен', 9],
  ['октябр', 10], ['окт', 10], ['ноябр', 11], ['ноя', 11], ['декабр', 12], ['дек', 12]];
const MONTH = '(?:января|февраля|марта|апреля|мая|июня|июля|августа|сентября|октября|ноября|декабря|янв|фев|мар|апр|июн|июл|авг|сент|сен|окт|ноя|дек)\\.?';
// JS: воскресенье — 0, как getDay().
const WEEKDAYS = [['понедельник', 1], ['вторник', 2], ['сред', 3], ['четверг', 4], ['пятниц', 5], ['суббот', 6], ['воскресень', 0]];
const WEEKDAY = '(?:понедельник[а-я]*|вторник[а-я]*|сред[а-я]|четверг[а-я]*|пятниц[а-я]|суббот[а-я]|воскресень[а-я])';
const TIME = '(?:(?:в|к|с|около|до|на)\\s+)?(?:(?<h>[01]?\\d|2[0-3])[:.](?<m>[0-5]\\d)(?!\\d)|(?<h2>[01]?\\d|2[0-3])\\s*(?<part>утра|дня|вечера|ночи|час(?:а|ов)?|ч(?![а-я])))';
const RANGE_END = '\\s*(?:-|–|—|до)\\s*(?<eh>[01]?\\d|2[0-3])[:.](?<em>[0-5]\\d)(?!\\d)';

const DAY_PATTERNS = [
  `(?<!\\d)(?<d>[0-3]?\\d)\\s+(?<mon>${MONTH})(?:\\s+(?<y>20\\d\\d)(?:\\s*(?:г\\.?|года))?)?(?![а-я])`,
  '(?<!\\d)(?<iy>20\\d\\d)-(?<im>[01]\\d)-(?<id>[0-3]\\d)(?!\\d)',
  '(?<![\\d.])(?<dd>[0-3]?\\d)\\.(?<dm>[01]\\d)(?:\\.(?<dy>(?:20)?\\d\\d))?(?![\\d.]\\d)',
  '(?<![а-я])(?<rel>сегодня|завтра|послезавтра)(?![а-я])',
  `(?<![а-я])(?:в|во|до|к|ко)\\s+(?<next>следующ[а-я]+\\s+|эт[а-я]+\\s+)?(?<wd>${WEEKDAY})(?![а-я])`,
  '(?<![а-я])через\\s+(?<n>\\d+\\s+|пару\\s+)?(?<unit>дн[а-я]*|день|недел[а-я]+|месяц[а-я]*)(?![а-я])',
].map((p) => new RegExp(p, 'giu'));
const TIME_AFTER = new RegExp(`^\\s*,?\\s*${TIME}(?:${RANGE_END})?`, 'iu');
const TIME_BEFORE = new RegExp(`${TIME}\\s*,?\\s*$`, 'iu');

const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const num = (v) => (v == null ? null : parseInt(String(v).trim(), 10));

function resolveDay(g, now) {
  const today = startOfDay(now);
  const make = (y, mo, d) => {
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
    let date = new Date(y ?? today.getFullYear(), mo - 1, d);
    if (date.getDate() !== d) return null;
    // Без года: дата, прошедшая больше двух месяцев назад, — уже следующего года («5 января» в октябре).
    if (y == null && date < new Date(today.getFullYear(), today.getMonth() - 2, today.getDate())) date = new Date(date.getFullYear() + 1, mo - 1, d);
    return date;
  };
  if (g.d && g.mon) {
    const mon = g.mon.toLowerCase();
    const month = MONTHS.find(([p]) => mon.startsWith(p))?.[1];
    return month ? make(num(g.y), month, num(g.d)) : null;
  }
  if (g.iy) return make(num(g.iy), num(g.im), num(g.id));
  if (g.dd) { let y = num(g.dy); if (y != null && y < 100) y += 2000; return make(y, num(g.dm), num(g.dd)); }
  if (g.rel) return addDays(today, { сегодня: 0, завтра: 1, послезавтра: 2 }[g.rel.toLowerCase()] ?? 0);
  if (g.wd) {
    const wd = g.wd.toLowerCase();
    const target = WEEKDAYS.find(([p]) => wd.startsWith(p))?.[1];
    if (target == null) return null;
    const current = today.getDay();
    let ahead = (target - current + 7) % 7 || 7;
    // «В следующую пятницу» — пятница следующей недели, а не ближайшая.
    if (g.next?.toLowerCase().startsWith('следующ')) {
      const toSunday = (7 - current) % 7;
      if (ahead <= toSunday) ahead += 7;
    }
    return addDays(today, ahead);
  }
  if (g.unit) {
    const raw = g.n?.trim().toLowerCase();
    const n = raw === 'пару' ? 2 : raw ? num(raw) : 1;
    if (!(n > 0 && n < 400)) return null;
    const u = g.unit.toLowerCase();
    if (u.startsWith('недел')) return addDays(today, 7 * n);
    if (u.startsWith('месяц')) return new Date(today.getFullYear(), today.getMonth() + n, today.getDate());
    return addDays(today, n);
  }
  return null;
}

function time(g) {
  if (g.h != null && g.m != null) return [num(g.h), num(g.m)];
  if (g.h2 == null || !g.part) return null;
  let h = num(g.h2);
  const part = g.part.toLowerCase();
  if ((part === 'дня' || part === 'вечера') && h < 12) h += 12;
  if (part === 'ночи' && h === 12) h = 0;
  return [h, 0];
}

const at = (day, h, m) => new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, m);

/** Найденные даты: {from, to, text, start, end, hasTime}; from/to — индексы в строке (UTF-16, как в редакторе). */
export function detect(text, now = new Date()) {
  const found = [];
  const taken = [];
  const overlaps = (a, b) => taken.some(([x, y]) => a < y && b > x);
  for (const re of DAY_PATTERNS) {
    re.lastIndex = 0;
    for (const m of text.matchAll(re)) {
      let from = m.index, to = m.index + m[0].length;
      if (overlaps(from, to)) continue;
      const day = resolveDay(m.groups, now);
      if (!day) continue;
      let start = day, end = null, hasTime = false;
      const tail = TIME_AFTER.exec(text.slice(to, to + 40));
      const tt = tail && time(tail.groups);
      if (tt) {
        start = at(day, ...tt); hasTime = true; to += tail[0].length;
        if (tail.groups.eh != null) end = at(day, num(tail.groups.eh), num(tail.groups.em));
      } else {
        const lo = Math.max(0, from - 30);
        const head = TIME_BEFORE.exec(text.slice(lo, from));
        const ht = head && time(head.groups);
        if (ht) { start = at(day, ...ht); hasTime = true; from = lo + head.index; }
      }
      if (end && end <= start) end = null;
      while (from < to && /[\s,—–-]/.test(text[from])) from++;
      while (to > from && /[\s,—–-]/.test(text[to - 1])) to--;
      if (overlaps(from, to)) continue;
      taken.push([from, to]);
      found.push({ from, to, text: text.slice(from, to), start, end, hasTime });
    }
  }
  return found.sort((a, b) => a.from - b.from);
}

export const parse = (text, now) => detect(text, now)[0] || null;

/** «пт, 30 октября · 15:00–16:00». */
export function label(m) {
  let s = m.start.toLocaleDateString('ru', { weekday: 'short', day: 'numeric', month: 'long' });
  if (m.hasTime) {
    s += ' · ' + m.start.toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' });
    if (m.end) s += '–' + m.end.toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' });
  }
  return s;
}

/** Короткое название из самого текста — пока (или если) модель не ответила. */
export function fallbackTitle(context, match) {
  const line = context.split('\n').find((l) => l.includes(match)) ?? context;
  const head = line.replace(match, ' ').split(/[—–:;.]/).map((s) => s.trim()).find(Boolean) ?? '';
  let t = head.replace(/^[\s\p{P}]+|[\s\p{P}]+$/gu, '').replace(/\s{2,}/g, ' ');
  if (t.length > 60) t = t.slice(0, 60).trim() + '…';
  return t ? t[0].toUpperCase() + t.slice(1) : 'Событие';
}
