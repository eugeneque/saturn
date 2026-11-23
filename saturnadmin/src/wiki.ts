// Artifact Wiki — конструктор вики-систем. Отдельно от «Документации» (страницы редактора) и от задач.
// Вики (kind = wiki) — сайт базы знаний в проекте или пространстве; её страницы (kind = wikiPage) — статьи
// из простых блоков: текст, заголовки, списки, цитаты, выноски, код, иллюстрации, разделители, FAQ и карточки
// ссылок на другие страницы вики. Виджетов и комментариев на вики нет: сервер пропускает только эти блоки
// и известные поля, всё остальное (comments, widgets, discussion…) отбрасывается.
import { HttpError } from './http.ts';

export const WIKI_KINDS = new Set(['wiki', 'wikiPage']);

export const WIKI_BLOCKS = ['text', 'h2', 'h3', 'bullets', 'numbers', 'quote', 'callout', 'code', 'image', 'divider', 'faq', 'cards', 'table'] as const;
const BLOCKS = new Set<string>(WIKI_BLOCKS);
const TONES = new Set(['info', 'tip', 'warning', 'note']);
const SIZES = new Set(['normal', 'wide', 'full']);

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');
const line = (v: unknown, max: number) => text(v, max).replace(/[\r\n]+/g, ' ').trim();
const id = (v: unknown) => line(v, 64) || Math.random().toString(36).slice(2, 12);

/** Иллюстрации — только файлы Artifact или внешние https/http-адреса; javascript:, data: и прочее не пропускаем. */
export function safeImage(v: unknown): string {
    const url = line(v, 2000);
    if (/^\/v1\/f\/[\w-]+$/.test(url)) return url;
    try { const u = new URL(url); return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : ''; } catch { return ''; }
}

function block(raw: any): Record<string, unknown> | null {
    if (!raw || typeof raw !== 'object' || !BLOCKS.has(raw.type)) return null;
    const b: Record<string, unknown> = { id: id(raw.id), type: raw.type };
    switch (raw.type) {
        case 'text': case 'quote': b.text = text(raw.text, 20_000); break;
        case 'h2': case 'h3': b.text = line(raw.text, 300); break;
        case 'bullets': case 'numbers':
            b.items = (Array.isArray(raw.items) ? raw.items : []).slice(0, 200).map((x: unknown) => text(x, 4000));
            break;
        case 'callout':
            b.text = text(raw.text, 10_000);
            b.tone = TONES.has(raw.tone) ? raw.tone : 'info';
            b.icon = line(raw.icon, 16);
            break;
        case 'code': b.text = text(raw.text, 50_000); b.lang = line(raw.lang, 30); break;
        case 'image': {
            b.url = safeImage(raw.url);
            b.caption = line(raw.caption, 500);
            b.alt = line(raw.alt, 300);
            b.size = SIZES.has(raw.size) ? raw.size : 'normal';
            break;
        }
        case 'divider': break;
        case 'faq':
            b.title = line(raw.title, 200);
            b.items = (Array.isArray(raw.items) ? raw.items : []).slice(0, 100).map((x: any) => ({ id: id(x?.id), q: line(x?.q, 500), a: text(x?.a, 10_000) }));
            break;
        case 'table': {
            // Таблица: строки ячеек с той же строчной разметкой, что и текст; первая строка — шапка, если header.
            const rows = (Array.isArray(raw.rows) ? raw.rows : []).slice(0, 200).map((r: unknown) => (Array.isArray(r) ? r : []).slice(0, 20).map((x: unknown) => text(x, 2000)));
            const cols = Math.max(1, ...rows.map((r: string[]) => r.length));
            b.rows = rows.map((r: string[]) => [...r, ...Array(cols - r.length).fill('')]);
            b.header = raw.header !== false;
            b.caption = line(raw.caption, 500);
            break;
        }
        case 'cards':
            b.title = line(raw.title, 200);
            b.pages = (Array.isArray(raw.pages) ? raw.pages : []).slice(0, 60).map((x: unknown) => line(x, 64)).filter(Boolean);
            break;
    }
    return b;
}

const tags = (v: unknown) => [...new Set((Array.isArray(v) ? v : []).map((t) => line(t, 40)).filter(Boolean))].slice(0, 12);

/** Вики: название, описание, значок и место (пространство, проект). Только известные поля. */
export function cleanWiki(data: Record<string, any>) {
    const name = line(data.name, 120);
    if (!name) throw new HttpError(400, 'У вики нужно название');
    return {
        spaceId: line(data.spaceId, 200),
        projectId: line(data.projectId, 200) || null,
        name,
        description: text(data.description, 1000).trim(),
        icon: line(data.icon, 16),
        accent: /^#[0-9a-f]{6}$/i.test(String(data.accent || '')) ? String(data.accent) : '',
        createdBy: line(data.createdBy, 64) || null,
    };
}

/** Страница вики: заголовок, вводная, теги, обложка и блоки. Комментариев и виджетов не бывает. */
export function cleanWikiPage(data: Record<string, any>) {
    return {
        wikiId: line(data.wikiId, 200),
        spaceId: line(data.spaceId, 200),
        projectId: line(data.projectId, 200) || null,
        parentId: line(data.parentId, 200) || null,
        title: line(data.title, 300),
        summary: text(data.summary, 2000).trim(),
        icon: line(data.icon, 16),
        label: line(data.label, 40),
        cover: safeImage(data.cover),
        tags: tags(data.tags),
        blocks: (Array.isArray(data.blocks) ? data.blocks : []).slice(0, 1000).map(block).filter(Boolean),
        createdBy: line(data.createdBy, 64) || null,
    };
}

/** Ссылки страницы на другие страницы вики: [текст](wiki:id) в тексте и карточки. */
export function wikiLinks(page: { blocks?: any[] }): string[] {
    const out = new Set<string>();
    const scan = (s: unknown) => { if (typeof s === 'string') for (const m of s.matchAll(/\]\(wiki:([\w-]+)\)/g)) out.add(m[1]); };
    for (const b of page.blocks || []) {
        scan(b.text); scan(b.caption);
        for (const x of b.items || []) typeof x === 'string' ? scan(x) : (scan(x?.a), scan(x?.q));
        for (const r of b.rows || []) for (const x of r) scan(x);
        for (const p of b.pages || []) out.add(p);
    }
    return [...out];
}
