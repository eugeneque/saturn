// Минимальный CalDAV-клиент (перенос CalDAVClient из Calendar/CalDAV.swift). Запросы идут через сервер Artifact
// (/v1/w/caldav: пароль хранится там, а браузеру чужие серверы недоступны из-за CORS); XML разбирает DOMParser.
import { api } from '../api.js';

export class CalDAVError extends Error {}

const DAV = 'DAV:', CAL = 'urn:ietf:params:xml:ns:caldav', ICAL = 'http://apple.com/ns/ical/';

export class CalDAV {
  /** auth — {account} для сохранённого аккаунта или {username, password} при подключении. */
  constructor(auth) { this.auth = auth; }

  async request(url, method, { depth, body, contentType } = {}) {
    const r = await api('/v1/w/caldav', { ...this.auth, url, method, depth, body, contentType });
    if (r.status === 401 || r.status === 403) throw new CalDAVError('Неверный логин или пароль приложения');
    if (r.status === 404 && method === 'DELETE') return r;
    if (r.status < 200 || r.status >= 300) throw new CalDAVError(`Сервер календаря ответил ошибкой ${r.status}`);
    return r;
  }

  async multistatus(url, method, depth, body) {
    const r = await this.request(url, method, { depth, body });
    const doc = new DOMParser().parseFromString(r.body, 'application/xml');
    return [...doc.getElementsByTagNameNS(DAV, 'response')].map((resp) => {
      const href = resp.getElementsByTagNameNS(DAV, 'href')[0]?.textContent?.trim() || '';
      // Свойства только из успешных propstat.
      const props = [...resp.getElementsByTagNameNS(DAV, 'propstat')]
        .filter((ps) => /\s2\d\d\s/.test(ps.getElementsByTagNameNS(DAV, 'status')[0]?.textContent || ' 200 '))
        .flatMap((ps) => [...(ps.getElementsByTagNameNS(DAV, 'prop')[0]?.children || [])]);
      return { href, prop: (ns, name) => props.find((p) => p.namespaceURI === ns && p.localName === name) };
    });
  }

  propfind(url, depth, props) {
    return this.multistatus(url, 'PROPFIND', depth, `<?xml version="1.0" encoding="utf-8"?>
<d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:ic="http://apple.com/ns/ical/"><d:prop>${props}</d:prop></d:propfind>`);
  }

  /** current-user-principal → calendar-home-set → календари с событиями (VEVENT). */
  async calendars(base) {
    const href = (el) => el?.getElementsByTagNameNS(DAV, 'href')[0]?.textContent?.trim();
    const p = (await this.propfind(base, 0, '<d:current-user-principal/>'))[0]?.prop(DAV, 'current-user-principal');
    const principal = href(p) ? new URL(href(p), base).toString() : base;
    const h = (await this.propfind(principal, 0, '<c:calendar-home-set/>'))[0]?.prop(CAL, 'calendar-home-set');
    const home = href(h) ? new URL(href(h), principal).toString() : principal;
    const list = await this.propfind(home, 1, '<d:resourcetype/><d:displayname/><ic:calendar-color/><c:supported-calendar-component-set/>');
    const out = list.flatMap((r) => {
      const type = r.prop(DAV, 'resourcetype');
      if (!type || !type.getElementsByTagNameNS(CAL, 'calendar').length) return [];
      const set = r.prop(CAL, 'supported-calendar-component-set');
      const comps = set ? [...set.getElementsByTagNameNS(CAL, 'comp')].map((c) => c.getAttribute('name')) : [];
      if (comps.length && !comps.includes('VEVENT')) return [];
      const url = new URL(r.href, home).toString();
      const color = (r.prop(ICAL, 'calendar-color')?.textContent || '').trim();
      return [{ url, name: r.prop(DAV, 'displayname')?.textContent?.trim() || decodeURIComponent(url.replace(/\/$/, '').split('/').pop()), color: /^#[0-9a-f]{6}/i.test(color) ? color.slice(0, 7) : '' }];
    });
    if (!out.length) throw new CalDAVError('В аккаунте не нашлось календарей с событиями');
    return out;
  }

  /** Тексты .ics всех событий, задевающих период; повторы разворачиваем сами. */
  async events(calendar, from, to) {
    const f = (d) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
    const list = await this.multistatus(calendar, 'REPORT', 1, `<?xml version="1.0" encoding="utf-8"?>
<c:calendar-query xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop><c:calendar-data/></d:prop>
<c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT"><c:time-range start="${f(from)}" end="${f(to)}"/></c:comp-filter></c:comp-filter></c:filter></c:calendar-query>`);
    return list.map((r) => r.prop(CAL, 'calendar-data')?.textContent).filter(Boolean);
  }

  /** Кладёт событие в календарь; возвращает адрес созданного .ics — по нему же событие удаляется. */
  async put(ics, uid, calendar) {
    const url = calendar.replace(/\/?$/, '/') + encodeURIComponent(uid).replace(/[!'()*]/g, '') + '.ics';
    await this.request(url, 'PUT', { body: ics, contentType: 'text/calendar; charset=utf-8' });
    return url;
  }

  delete(url) { return this.request(url, 'DELETE'); }
}
