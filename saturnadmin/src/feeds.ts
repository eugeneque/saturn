import { decode, safeFetch } from './net.ts';

/**
 * Превью ссылок и новости для веб-версии. В macOS то же делают Data/LinkPreview.swift и Data/News.swift;
 * браузеру чужие сайты читать не дают (CORS), поэтому здесь — на сервере.
 */

const SERVICES: [string, string][] = [
    ['youtube.com', 'YouTube'], ['youtu.be', 'YouTube'], ['music.youtube.com', 'YouTube Music'], ['github.com', 'GitHub'],
    ['gist.github.com', 'GitHub Gist'], ['figma.com', 'Figma'], ['notion.so', 'Notion'], ['notion.site', 'Notion'],
    ['x.com', 'X'], ['twitter.com', 'X'], ['t.me', 'Telegram'], ['vk.com', 'ВКонтакте'], ['vkvideo.ru', 'VK Видео'],
    ['habr.com', 'Хабр'], ['wikipedia.org', 'Википедия'], ['docs.google.com', 'Google Docs'],
    ['drive.google.com', 'Google Drive'], ['music.yandex.ru', 'Яндекс Музыка'], ['music.yandex.com', 'Яндекс Музыка'],
    ['open.spotify.com', 'Spotify'], ['spotify.com', 'Spotify'], ['medium.com', 'Medium'], ['reddit.com', 'Reddit'],
    ['stackoverflow.com', 'Stack Overflow'], ['linear.app', 'Linear'], ['vimeo.com', 'Vimeo'], ['instagram.com', 'Instagram'],
    ['dribbble.com', 'Dribbble'], ['behance.net', 'Behance'], ['apple.com', 'Apple'], ['npmjs.com', 'npm'],
    ['arxiv.org', 'arXiv'], ['dzen.ru', 'Дзен'], ['rutube.ru', 'Rutube'], ['twitch.tv', 'Twitch'], ['tiktok.com', 'TikTok'],
    ['linkedin.com', 'LinkedIn'], ['miro.com', 'Miro'], ['trello.com', 'Trello'], ['loom.com', 'Loom'],
];

const siteName = (host: string) => SERVICES.find(([h]) => host === h || host.endsWith('.' + h))?.[1];

const NAMED: Record<string, string> = {
    '&quot;': '"', '&#39;': "'", '&#x27;': "'", '&apos;': "'", '&lt;': '<', '&gt;': '>', '&nbsp;': ' ', '&mdash;': '—',
    '&ndash;': '–', '&laquo;': '«', '&raquo;': '»', '&hellip;': '…', '&#8217;': '’', '&#8220;': '“', '&#8221;': '”',
};

export function entities(s: string) {
    if (!s.includes('&')) return s;
    let t = s.replace(/&[#\w]+;/g, (e) => NAMED[e] ?? e);
    t = t.replace(/&#(x?)([0-9a-f]+);/gi, (_, hex, n) => {
        const code = parseInt(n, hex ? 16 : 10);
        return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : '';
    });
    return t.replace(/&amp;/g, '&');
}

const clean = (s: string) => entities(s).replace(/\s+/g, ' ').trim();
const plainText = (html: string) => clean(html.replace(/<[^>]+>/g, ' '));

function attribute(name: string, tag: string) {
    const m = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag);
    return m ? m[1] ?? m[2] ?? m[3] : undefined;
}

function youTubeID(url: URL) {
    const host = url.hostname.toLowerCase();
    if (host === 'youtu.be') return url.pathname.split('/')[1];
    if (!host.endsWith('youtube.com')) return undefined;
    const v = url.searchParams.get('v');
    if (v) return v;
    const parts = url.pathname.split('/');
    const i = parts.findIndex((p) => ['shorts', 'embed', 'live'].includes(p));
    return i >= 0 ? parts[i + 1] : undefined;
}

export async function unfurl(raw: string): Promise<Record<string, string>> {
    let url: URL;
    try { url = new URL(raw); } catch { return {}; }
    const host = url.hostname.toLowerCase();
    const meta: Record<string, string> = { url: raw, site: siteName(host) ?? host.replace(/^www\./, ''), icon: `${url.protocol}//${host}/favicon.ico` };

    const video = youTubeID(url);
    if (video) {
        try {
            const r = await safeFetch('https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent(raw), { timeout: 8000 });
            const o = JSON.parse(r.body.toString('utf8'));
            return { ...meta, title: o.title ?? '', description: o.author_name ?? '', image: `https://i.ytimg.com/vi/${video}/hqdefault.jpg`, icon: 'https://www.youtube.com/favicon.ico' };
        } catch { /* обычная страница ниже */ }
    }

    let r;
    try {
        r = await safeFetch(raw, { timeout: 10_000, max: 600_000, headers: { 'accept-language': 'ru,en;q=0.8' } });
    } catch {
        return meta;
    }
    const type = r.headers.get('content-type') ?? '';
    if (type.startsWith('image/')) return { ...meta, image: raw, title: url.pathname.split('/').pop() ?? '' };

    const html = decode(r.body, type);
    const end = html.search(/<\/head>/i);
    const head = end > 0 ? html.slice(0, end) : html;
    const tags: Record<string, string> = {};
    for (const tag of head.match(/<meta\s[^>]*>/gi) ?? []) {
        const key = attribute('property', tag) ?? attribute('name', tag) ?? attribute('itemprop', tag);
        const content = attribute('content', tag);
        if (key && content != null && !(key.toLowerCase() in tags)) tags[key.toLowerCase()] = content;
    }
    const first = (...keys: string[]) => keys.map((k) => tags[k]).find((v) => v);
    const base = new URL(r.url);
    const abs = (s: string) => { try { return new URL(entities(s), base).toString(); } catch { return undefined; } };

    const title = first('og:title', 'twitter:title') ?? /<title[^>]*>([\s\S]*?)<\/title>/i.exec(head)?.[1];
    if (title) meta.title = clean(title);
    const d = first('og:description', 'twitter:description', 'description');
    if (d) meta.description = clean(d);
    const image = first('og:image', 'og:image:url', 'og:image:secure_url', 'twitter:image', 'twitter:image:src');
    if (image && abs(image)) meta.image = abs(image)!;
    if (!siteName(host)) {
        const site = first('og:site_name', 'application-name');
        if (site) meta.site = clean(site);
    }
    const links = (head.match(/<link\s[^>]*>/gi) ?? []).flatMap((tag) => {
        const rel = attribute('rel', tag)?.toLowerCase(), href = attribute('href', tag);
        return rel?.includes('icon') && href ? [[rel, href] as const] : [];
    });
    const icon = (links.find(([rel]) => rel.includes('apple-touch-icon')) ?? links.find(([rel]) => !rel.includes('mask')))?.[1];
    if (icon && abs(icon)) meta.icon = abs(icon)!;
    return meta;
}

// MARK: - Новости

export const NEWS_SOURCES = [
    { id: 'ria', name: 'РИА Новости', region: 'russia', url: 'https://ria.ru/export/rss2/archive/index.xml', color: '#2A6CD6' },
    { id: 'tass', name: 'ТАСС', region: 'russia', url: 'https://tass.ru/rss/v2.xml', color: '#1F4E9B' },
    { id: 'interfax', name: 'Интерфакс', region: 'russia', url: 'https://www.interfax.ru/rss.asp', color: '#C8102E' },
    { id: 'rbc', name: 'РБК', region: 'russia', url: 'https://rssexport.rbc.ru/rbcnews/news/30/full.rss', color: '#00A651' },
    { id: 'kommersant', name: 'Коммерсантъ', region: 'russia', url: 'https://www.kommersant.ru/RSS/news.xml', color: '#B8B8B8' },
    { id: 'vedomosti', name: 'Ведомости', region: 'russia', url: 'https://www.vedomosti.ru/rss/news', color: '#E8A33D' },
    { id: 'lenta', name: 'Лента.ру', region: 'russia', url: 'https://lenta.ru/rss/news', color: '#5B8DEF' },
    { id: 'meduza', name: 'Медуза', region: 'russia', url: 'https://meduza.io/rss/all', color: '#B88B58' },
    { id: 'nyt', name: 'The New York Times', region: 'usa', url: 'https://rss.nytimes.com/services/xml/rss/nyt/HomePage.xml', color: '#D9D9D9' },
    { id: 'wsj', name: 'Wall Street Journal', region: 'usa', url: 'https://feeds.a.dj.com/rss/RSSWorldNews.xml', color: '#9C9C9C' },
    { id: 'npr', name: 'NPR', region: 'usa', url: 'https://feeds.npr.org/1001/rss.xml', color: '#D62021' },
    { id: 'cnbc', name: 'CNBC', region: 'usa', url: 'https://www.cnbc.com/id/100003114/device/rss/rss.html', color: '#005594' },
    { id: 'bloomberg', name: 'Bloomberg', region: 'usa', url: 'https://feeds.bloomberg.com/markets/news.rss', color: '#7B61FF' },
    { id: 'abc', name: 'ABC News', region: 'usa', url: 'https://abcnews.go.com/abcnews/topstories', color: '#3A6EA5' },
    { id: 'cbs', name: 'CBS News', region: 'usa', url: 'https://www.cbsnews.com/latest/rss/main', color: '#4C8BF5' },
    { id: 'fox', name: 'Fox News', region: 'usa', url: 'https://moxie.foxnews.com/google-publisher/latest.xml', color: '#1E5AA8' },
];

export interface NewsItem { id: string; source: string; title: string; summary: string; link: string; date: number; image: string | null }

const MONTHS: Record<string, number> = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };

function feedDate(s: string) {
    const t = Date.parse(s);
    if (!Number.isNaN(t)) return t;
    // «28 Oct 2026 10:15:00 +0300» без дня недели и прочие вольности RSS.
    const m = /(\d{1,2}) (\w{3})\w* (\d{4}) (\d{1,2}):(\d{2})(?::(\d{2}))? ?([+-]\d{4})?/.exec(s);
    if (!m) return 0;
    const tz = m[7] ? (m[7][0] === '-' ? -1 : 1) * (Number(m[7].slice(1, 3)) * 60 + Number(m[7].slice(3))) : 0;
    return Date.UTC(+m[3], MONTHS[m[2].toLowerCase()] ?? 0, +m[1], +m[4], +m[5], +(m[6] ?? 0)) - tz * 60_000;
}

const cdata = (s: string) => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');

/** RSS 2.0 и Atom регулярными выражениями: ленты простые, а XML-парсера в Node нет. */
export function parseFeed(xml: string, source: string): NewsItem[] {
    const out: NewsItem[] = [];
    for (const m of xml.matchAll(/<(item|entry)[\s>]([\s\S]*?)<\/\1>/g)) {
        const body = m[2];
        const tag = (...names: string[]) => {
            for (const n of names) {
                const r = new RegExp(`<${n}(?:\\s[^>]*)?>([\\s\\S]*?)</${n}>`, 'i').exec(body);
                if (r && r[1].trim()) return cdata(r[1]).trim();
            }
            return '';
        };
        const title = plainText(tag('title'));
        let link = tag('link');
        if (!link) {
            const atom = [...body.matchAll(/<link\s[^>]*>/gi)].map((x) => x[0])
                .find((t) => (attribute('rel', t) ?? 'alternate') === 'alternate');
            link = atom ? attribute('href', atom) ?? '' : '';
        }
        link = entities(link.trim());
        if (!title || !/^https?:\/\//.test(link)) continue;
        const html = tag('description', 'summary', 'content', 'yandex:full-text', 'content:encoded');
        let image: string | null = null;
        for (const t of body.match(/<(enclosure|media:content|media:thumbnail)\s[^>]*>/gi) ?? []) {
            const url = attribute('url', t), type = attribute('type', t) ?? '', medium = attribute('medium', t) ?? '';
            if (url && (type.startsWith('image') || medium === 'image' || (!type && !medium))) { image = entities(url); if (t.toLowerCase().startsWith('<media:content')) break; }
        }
        if (!image) image = /<img[^>]+src="([^"]+)"/i.exec(cdata(html))?.[1] ?? null;
        if (!image) { const i = tag('image'); if (i.startsWith('http')) image = i; }
        const date = feedDate(tag('pubDate', 'published', 'updated', 'dc:date'));
        out.push({ id: `${source}|${link}`, source, title, summary: plainText(cdata(html)).slice(0, 400), link, date, image });
        if (out.length >= 40) break;
    }
    return out;
}

/** Ленты кэшируются на 10 минут на весь сервер — у всех пользователей они одинаковые. */
const cache = new Map<string, { at: number; items: NewsItem[] }>();

export async function news(ids: string[]) {
    const list = NEWS_SOURCES.filter((s) => ids.includes(s.id));
    const failed: string[] = [];
    const results = await Promise.all(list.map(async (s) => {
        const hit = cache.get(s.id);
        if (hit && Date.now() - hit.at < 10 * 60_000) return hit.items;
        try {
            const r = await safeFetch(s.url, { timeout: 20_000, max: 4 * 1024 * 1024 });
            if (r.status >= 400) throw new Error(String(r.status));
            const items = parseFeed(decode(r.body, r.headers.get('content-type')), s.id);
            if (!items.length) throw new Error('пусто');
            cache.set(s.id, { at: Date.now(), items });
            return items;
        } catch {
            failed.push(s.id);
            return hit?.items ?? [];
        }
    }));
    const seen = new Set<string>();
    const limit = Date.now() + 600_000;
    const items = results.flat().filter((i) => !seen.has(i.id) && (seen.add(i.id), i.date <= limit)).sort((a, b) => b.date - a.date);
    return { items, failed };
}

/** JSON с открытых источников курсов и котировок (у ЦБ, Coinbase, Мосбиржи и Yahoo нет CORS для чужих сайтов). */
const PROXY_HOSTS = ['www.cbr-xml-daily.ru', 'api.coinbase.com', 'iss.moex.com', 'query1.finance.yahoo.com'];

const proxied = new Map<string, { at: number; body: Buffer; type: string }>();

export async function proxy(raw: string): Promise<[Buffer, string]> {
    const url = new URL(raw);
    if (url.protocol !== 'https:' || !PROXY_HOSTS.includes(url.hostname)) throw new Error('host');
    const hit = proxied.get(raw);
    if (hit && Date.now() - hit.at < 5 * 60_000) return [hit.body, hit.type];
    const r = await safeFetch(raw, { timeout: 15_000, max: 2 * 1024 * 1024 });
    const type = r.headers.get('content-type') ?? 'application/json';
    if (r.status < 400) {
        proxied.set(raw, { at: Date.now(), body: r.body, type });
        if (proxied.size > 500) proxied.delete(proxied.keys().next().value!);
    }
    return [r.body, type];
}
