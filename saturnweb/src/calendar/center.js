// Календари профиля — перенос Calendar/CalendarCenter.swift: свой календарь Artifact (события из заметок и встреч,
// хранятся на сервере) и календари по CalDAV, чьи события кэшируются в этом браузере на ~15 месяцев.
import { useEffect, useState } from '../../vendor/preact-htm.js';
import { api, store, uid } from '../api.js';
import * as S from '../store.js';
import { CalDAV } from './caldav.js';
import { eventICS, occurrences } from './ical.js';

export const PROVIDERS = {
  yandex: { title: 'Яндекс Календарь', server: 'https://caldav.yandex.ru/', placeholder: 'you@yandex.ru', helpURL: 'https://id.yandex.ru/security/app-passwords',
    hint: 'Нужен пароль приложения: Яндекс ID → Безопасность → Пароли приложений → Календарь (CalDAV). Пароль от Почты сюда не подойдёт.' },
  icloud: { title: 'iCloud', server: 'https://caldav.icloud.com/', placeholder: 'you@icloud.com', helpURL: 'https://account.apple.com/account/manage',
    hint: 'Нужен пароль для приложения: Apple ID → Вход и безопасность → Пароли для приложений. Обычный пароль Apple ID не подойдёт.' },
  google: { title: 'Google Календарь', ics: true, placeholder: 'you@gmail.com', helpURL: 'https://calendar.google.com/calendar/r/settings',
    hint: 'Google Календарь → Настройки → ваш календарь → «Интеграция календаря» → «Секретный адрес в формате iCal». Только чтение: события из Artifact в Google не отправляются.' },
  outlook: { title: 'Outlook', ics: true, placeholder: 'you@outlook.com', helpURL: 'https://outlook.live.com/calendar/0/options/calendar/SharedCalendars',
    hint: 'Outlook → Параметры → Календарь → «Общие календари» → «Опубликовать календарь» → ссылка ICS. Только чтение: события из Artifact в Outlook не отправляются.' },
  custom: { title: 'Другой CalDAV', server: '', placeholder: 'you@example.com', helpURL: null,
    hint: 'Укажите адрес CalDAV-сервера — Artifact сам найдёт календари аккаунта.' },
};

const DAY = 86_400_000;
const PAST = 92, FUTURE = 92 + 365;
export const LOCAL = 'local';
export const localUID = (id) => `saturn-${id}`;
/** Календари по ссылке iCal (Google, Outlook): читаются целиком, записывать в них нельзя. */
export const isICS = (a) => !!PROVIDERS[a?.provider]?.ics;
const calName = (text, fallback) => (/^X-WR-CALNAME:(.+)$/m.exec(text)?.[1] || '').trim().replace(/\\([,;\\])/g, '$1') || fallback;
const startOfDay = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };

export const calendars = {
  events: [],
  syncing: new Set(),
  pushing: new Set(),
  timer: null,
  /** Разобранный кэш событий аккаунтов: localStorage читается один раз. */
  cache: {},

  start() {
    this.rebuild();
    this.unsub = S.subscribe(() => this.rebuild());
    this.syncAll();
    this.timer = setInterval(() => this.syncAll(), 15 * 60_000);
  },
  stop() { clearInterval(this.timer); this.unsub?.(); },

  /** Календари интеграций, в которые можно записывать. */
  get targets() {
    return S.db.calAccounts.filter((a) => !isICS(a)).flatMap((a) => (a.calendars || []).map((c) => ({ id: `${a.id}|${c.url}`, accountId: a.id, url: c.url, name: c.name, color: c.color, email: a.email, title: `${c.name} · ${a.email}` })));
  },
  target(id) { return this.targets.find((t) => t.id === id) || this.targets[0] || null; },

  cacheKey: (id) => `saturn.cal.${id}`,

  rebuild() {
    const names = Object.fromEntries(this.targets.map((t) => [t.id, t.name]));
    const since = startOfDay(Date.now()) - PAST * DAY;
    const local = S.db.events.filter((e) => e.end >= since).map((e) => ({
      id: `${LOCAL}|${e.id}`, accountId: LOCAL, uid: localUID(e.id), calendar: 'Artifact', color: '', title: e.title, start: e.start, end: e.end,
      allDay: !!e.allDay, location: '', link: '', attendees: [], localID: e.id, pageID: e.pageId || '', notes: e.notes || '',
      remoteName: e.remoteAccount ? names[`${e.remoteAccount}|${e.remoteCalendar}`] || 'календарь' : '',
    }));
    const mine = new Set(local.map((e) => e.uid));
    const remote = S.db.calAccounts.flatMap((a) => (this.cache[a.id] ??= store.get(this.cacheKey(a.id), []) || []).map((e) => ({ ...e, accountId: a.id, id: `${a.id}|${e.uid}|${e.start}` })));
    // Отправленное в интеграцию событие возвращается при синхронизации — показываем его один раз, своим.
    this.events = [...remote.filter((e) => !mine.has(e.uid)), ...local].sort((x, y) => x.start - y.start);
    emit();
  },

  syncAll() { for (const a of S.db.calAccounts) this.sync(a.id); },

  async sync(id) {
    const a = S.db.calAccounts.find((x) => x.id === id);
    if (!a || this.syncing.has(id)) return;
    this.syncing.add(id); emit();
    const from = new Date(startOfDay(Date.now()) - PAST * DAY), to = new Date(from.getTime() + FUTURE * DAY);
    try {
      const found = [];
      let remotes;
      if (isICS(a)) {
        const { body } = await api('/v1/w/ics', { account: id });
        remotes = [{ url: a.server, name: calName(body, PROVIDERS[a.provider].title), color: '' }];
        for (const o of occurrences(body, from, to)) found.push({ ...o, calendar: remotes[0].name, color: '' });
      } else {
        const client = new CalDAV({ account: id });
        remotes = await client.calendars(a.server);
        for (const r of remotes) {
          const texts = await client.events(r.url, from, to);
          for (const t of texts) for (const o of occurrences(t, from, to)) found.push({ ...o, calendar: r.name, color: r.color });
        }
      }
      store.set(this.cacheKey(id), found);
      this.cache[id] = found;
      await S.put('calAccount', { ...a, calendars: remotes, lastSync: Date.now(), error: '' });
    } catch (e) {
      await S.put('calAccount', { ...a, error: e.message });
    } finally {
      this.syncing.delete(id);
      this.rebuild();
    }
  },

  /** Проверяет вход (находит хотя бы один календарь) и сохраняет аккаунт; пароль — на сервере. */
  async add(email, provider, server, password) {
    if (PROVIDERS[provider]?.ics) return this.addICS(email, provider, password);
    const base = server.includes('://') ? server : 'https://' + server;
    try { new URL(base); } catch { throw new Error('Неверный адрес сервера'); }
    const remotes = await new CalDAV({ username: email, password }).calendars(base);
    const id = uid();
    await S.put('calAccount', { id, email, provider, server: base, username: email, calendars: remotes, lastSync: 0, error: '', created: Date.now() });
    await S.setSecret(`calAccount/${id}`, password);
    // Встречи видно на виджете «Календарь» — ставим его на дашборд, если его там нет.
    if (!S.db.widgets.some((w) => w.kind === 'calendar')) S.addWidget('calendar', 3, 'color');
    this.sync(id);
  },

  /** Календарь по секретной ссылке iCal: ссылка проверяется сервером и хранится там же, как пароль. */
  async addICS(email, provider, link) {
    const url = link.trim().replace(/^webcal:/i, 'https:');
    const { body } = await api('/v1/w/ics', { url });
    const id = uid();
    const server = new URL(url).origin + '/';
    await S.put('calAccount', { id, email, provider, server, username: email, calendars: [{ url: server, name: calName(body, PROVIDERS[provider].title), color: '' }], lastSync: 0, error: '', created: Date.now() });
    await S.setSecret(`calAccount/${id}`, url);
    if (!S.db.widgets.some((w) => w.kind === 'calendar')) S.addWidget('calendar', 3, 'color');
    this.sync(id);
  },

  remove(id) { store.set(this.cacheKey(id), null); delete this.cache[id]; S.remove('calAccount', id); this.rebuild(); },

  // MARK: Календарь Artifact

  addLocal({ title, start, end, allDay, notes = '', page = '' }) {
    const id = uid();
    S.put('event', { id, title, start, end, allDay, notes, pageId: page, created: Date.now(), remoteAccount: '', remoteCalendar: '', remoteHref: '' });
    return id;
  },

  async deleteLocal(id) {
    const e = S.db.events.find((x) => x.id === id);
    if (!e) return;
    S.remove('event', id);
    if (e.remoteAccount && e.remoteHref) {
      try { await new CalDAV({ account: e.remoteAccount }).delete(e.remoteHref); } catch { /* уже нет */ }
      this.sync(e.remoteAccount);
    }
  },

  updateLocal(id, patch) {
    const e = S.db.events.find((x) => x.id === id);
    if (e) S.put('event', { ...e, ...patch });
  },

  /** Отправляет событие Artifact в календарь интеграции; в описании — ссылка на страницу. */
  async push(localID, target) {
    const e = S.db.events.find((x) => x.id === localID);
    if (!e || !target) throw new Error('Календарь не найден — переподключите его в «Приложениях»');
    this.pushing.add(localID); emit();
    try {
      const page = e.pageId && S.page(e.pageId);
      const link = page ? `${location.origin}/app/#/page/${page.id}` : '';
      const description = [e.notes, page ? `Заметка в Artifact: «${S.title(page)}» — ${link}` : ''].filter(Boolean).join('\n\n');
      const ics = eventICS({ uid: localUID(e.id), title: e.title, start: e.start, end: e.end, allDay: e.allDay, notes: description, url: link });
      const href = await new CalDAV({ account: target.accountId }).put(ics, localUID(e.id), target.url);
      await S.put('event', { ...e, remoteAccount: target.accountId, remoteCalendar: target.url, remoteHref: href });
      this.sync(target.accountId);
    } finally {
      this.pushing.delete(localID); emit();
    }
  },

  /** Создаёт событие Artifact и, если выбран календарь интеграции, отправляет его туда (Automation.commit). */
  async commit(r, page) {
    const notes = (r.todos || []).map((t) => '☐ ' + t).join('\n');
    const id = this.addLocal({ title: r.title, start: r.start, end: r.end, allDay: r.allDay, notes, page });
    if (r.target) await this.push(id, r.target);
    return id;
  },

  get localOnly() { return this.events.filter((e) => e.localID && !e.remoteName && e.end > Date.now()); },

  /** Что в календаре на дату из текста страницы `page`: free | busy | linked | past. */
  status(m, page, now = Date.now()) {
    const dayStart = startOfDay(m.start), dayEnd = dayStart + DAY;
    const from = m.hasTime ? +m.start : dayStart;
    const to = m.hasTime ? +(m.end || +m.start + 3600_000) : dayEnd;
    const day = this.events.filter((e) => e.start < dayEnd && e.end > dayStart);
    if (page) {
      const linked = day.filter((e) => e.pageID === page && (!m.hasTime || e.allDay || (e.start < to && e.end > from)));
      if (linked.length) return { state: 'linked', events: linked };
    }
    if ((m.hasTime ? +m.start : dayEnd) <= now) return { state: 'past', events: [] };
    const busy = m.hasTime ? day.filter((e) => e.allDay || (e.start < to && e.end > from)) : day;
    return { state: busy.length ? 'busy' : 'free', events: busy.length ? busy : day };
  },

  upcoming(limit, now = Date.now()) {
    return this.events.filter((e) => e.end > now || (e.allDay && startOfDay(e.start) === startOfDay(now))).slice(0, limit);
  },

  on(day) {
    const s = startOfDay(day), e = s + DAY;
    return this.events.filter((x) => x.start < e && x.end > s);
  },
};

const listeners = new Set();
function emit() { listeners.forEach((fn) => fn({})); }
export function useCalendars() {
  const [, set] = useState(0);
  useEffect(() => { listeners.add(set); return () => listeners.delete(set); }, []);
  return calendars;
}
