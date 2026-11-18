import { decode, safeFetch } from './net.ts';

/**
 * Превью ссылок и курсы для веб-версии. В macOS то же делают Data/LinkPreview.swift и Data/News.swift;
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

/** JSON с открытых источников курсов и котировок (у ЦБ, Coinbase, Мосбиржи и Yahoo нет CORS для чужих сайтов). */
const PROXY_HOSTS = ['www.cbr-xml-daily.ru', 'api.coinbase.com', 'iss.moex.com', 'query1.finance.yahoo.com'];

const proxied = new Map<string, { at: number; body: Buffer; type: string }>();

export async function proxy(raw: string): Promise<[Buffer, string]> {
    const url = new URL(raw);
    if (url.protocol !== 'https:' || !PROXY_HOSTS.includes(url.hostname)) throw new Error('host');
    const hit = proxied.get(raw);
    if (hit && Date.now() - hit.at < 5 * 60_000) return [hit.body, hit.type];
    const r = await safeFetch(raw, { timeout: 15_000, max: 2 * 1024 * 1024, hosts: PROXY_HOSTS });
    const type = r.headers.get('content-type') ?? 'application/json';
    if (r.status < 400) {
        proxied.set(raw, { at: Date.now(), body: r.body, type });
        if (proxied.size > 500) proxied.delete(proxied.keys().next().value!);
    }
    return [r.body, type];
}
