/**
 * Документ редактора — JSON Editor.js: `{"blocks":[{"type":"paragraph","data":{"text":"…"}}]}`.
 * Перевод в простой текст (поиск), в Markdown и обратно (MCP, модели). Тот же разбор, что в
 * saturnmacos/Sources/Saturn/Data/Blocks.swift и saturnweb/src/blocks.js — копии осознанные, правьте вместе.
 */
type Json = any;

export function blocks(json: string): Json[] {
    try {
        const doc = JSON.parse(json || '{}');
        return Array.isArray(doc?.blocks) ? doc.blocks : [];
    } catch {
        return [];
    }
}

export const toJson = (list: Json[]) => JSON.stringify({ time: Date.now(), blocks: list, version: '2.31.7' });

export const plain = (json: string) => markdownOf(blocks(json), true);
export const markdown = (json: string) => markdownOf(blocks(json), false);

const ENTITIES: Record<string, string> = { '&nbsp;': ' ', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&amp;': '&' };

function text(v: unknown, isPlain: boolean) {
    let s = typeof v === 'string' ? v : '';
    if (!isPlain) {
        s = s.replace(/<b>|<\/b>/g, '**').replace(/<i>|<\/i>/g, '*')
            .replace(/<code class="inline-code">/g, '`').replace(/<\/code>/g, '`')
            .replace(/<\/?(s|strike)>/g, '~~')
            .replace(/<span class="sc-math">([\s\S]*?)<\/span>/g, '$$$1$$')
            .replace(/<a [^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g, '[$2]($1)');
    }
    s = s.replace(/<br>/g, isPlain ? ' ' : '\n').replace(/<[^>]+>/g, '');
    for (const [e, c] of Object.entries(ENTITIES)) s = s.split(e).join(c);
    return s.trim();
}

function listLines(items: Json[], style: string, depth: number, isPlain: boolean): string[] {
    const lines: string[] = [];
    items.forEach((raw, i) => {
        const item = raw && typeof raw === 'object' ? raw : null;
        const content = text(item ? item.content : raw, isPlain);
        const checked = !!item?.meta?.checked;
        const marker = style === 'ordered' ? `${i + 1}.` : style === 'checklist' ? (checked ? '- [x]' : '- [ ]') : '-';
        lines.push('  '.repeat(depth) + (isPlain ? content : `${marker} ${content}`));
        lines.push(...listLines(item?.items ?? [], style, depth + 1, isPlain));
    });
    return lines;
}

function database(d: Json, isPlain: boolean) {
    const props: Json[] = d.props ?? [];
    const rows: Json[] = d.rows ?? [];
    const value = (row: Json, p: Json) => {
        const v = (row.cells ?? {})[p.id];
        if (v == null) return '';
        const name = (opt: unknown) => (p.options ?? []).find((o: Json) => o.id === opt)?.name ?? '';
        if (p.type === 'select') return name(v);
        if (p.type === 'multi') return (Array.isArray(v) ? v : []).map(name).filter(Boolean).join(', ');
        if (p.type === 'checkbox') return v ? (isPlain ? '' : '✓') : '';
        return String(v).replace(/\|/g, '/');
    };
    const title = d.title ?? '';
    const table = rows.map((r) => props.map((p) => value(r, p)));
    if (isPlain) return [title, ...table.map((r) => r.join(' '))].join('\n');
    const lines = title ? [`**${title}**`, ''] : [];
    lines.push('| ' + props.map((p) => p.name ?? '').join(' | ') + ' |', '|' + ' --- |'.repeat(props.length));
    lines.push(...table.map((r) => '| ' + r.join(' | ') + ' |'));
    return lines.join('\n');
}

export function markdownOf(list: Json[], isPlain: boolean): string {
    const out: string[] = [];
    for (const b of list) {
        const d = b?.data ?? {};
        switch (b?.type) {
            case 'paragraph': out.push(text(d.text, isPlain)); break;
            case 'header': out.push((isPlain ? '' : '#'.repeat(d.level ?? 2) + ' ') + text(d.text, isPlain)); break;
            case 'list': out.push(listLines(d.items ?? [], d.style ?? 'unordered', 0, isPlain).join('\n')); break;
            case 'table': {
                const rows: string[][] = (d.content ?? []).map((r: Json[]) => r.map((c) => text(c, isPlain)));
                if (isPlain) out.push(rows.map((r) => r.join(' ')).join('\n'));
                else if (rows.length) {
                    out.push(['| ' + rows[0].join(' | ') + ' |', '|' + ' --- |'.repeat(rows[0].length),
                        ...rows.slice(1).map((r) => '| ' + r.join(' | ') + ' |')].join('\n'));
                }
                break;
            }
            case 'quote': {
                const t = text(d.text, isPlain), c = text(d.caption, isPlain);
                out.push(isPlain ? `${t} ${c}` : '> ' + t + (c ? '\n> — ' + c : ''));
                break;
            }
            case 'warning': {
                const t = text(d.title, isPlain), m = text(d.message, isPlain);
                out.push(isPlain ? `${t} ${m}` : `> **${t}** ${m}`);
                break;
            }
            case 'code': {
                let lang = d.language ?? '';
                if (lang === 'auto' || lang === 'plaintext') lang = d.detected ?? '';
                out.push(isPlain ? d.code ?? '' : '```' + lang + '\n' + (d.code ?? '') + '\n```');
                break;
            }
            case 'delimiter': if (!isPlain) out.push('---'); break;
            case 'columns': for (const col of d.columns ?? []) out.push(markdownOf(col.blocks ?? [], isPlain)); break;
            case 'pageLink': out.push(isPlain ? d.title ?? '' : `→ [[${d.title || 'Без названия'}]]`); break;
            case 'database': out.push(database(d, isPlain)); break;
            case 'bookmark': if (d.url) out.push(isPlain ? `${d.title ?? ''} ${d.url}` : `[${d.title || d.url}](${d.url})`); break;
            case 'toggle': {
                const t = text(d.text, isPlain), level = d.level ?? 0;
                out.push(isPlain ? t : (level > 0 ? '#'.repeat(level) + ' ' : '- ') + t);
                out.push(markdownOf(d.blocks ?? [], isPlain));
                break;
            }
            case 'media': {
                const src = d.url || d.file || '';
                if (!src) break;
                const caption = text(d.caption, isPlain), name = d.name ?? '';
                if (isPlain) out.push([caption, name].filter(Boolean).join(' '));
                else out.push(d.kind === 'image' || !d.kind ? `![${caption}](${src})` : `[${name || d.kind}](${src})`);
                break;
            }
            case 'embed': if (d.url && !isPlain) out.push(`<${d.url}>`); break;
            case 'equation': if (d.tex) out.push(isPlain ? d.tex : `$$\n${d.tex}\n$$`); break;
            case 'html': if (d.html && !isPlain) out.push('```html\n' + d.html + '\n```'); break;
        }
    }
    return out.filter(Boolean).join(isPlain ? '\n' : '\n\n');
}

function inline(s: string) {
    let t = s.replace(/&/g, '&amp;').replace(/<(?!br>)/g, '&lt;');
    t = t.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
    t = t.replace(/(?<![*\w])\*(?!\s)(.+?)\*/g, '<i>$1</i>');
    t = t.replace(/~~(.+?)~~/g, '<s>$1</s>');
    t = t.replace(/`(.+?)`/g, '<code class="inline-code">$1</code>');
    t = t.replace(/\[(.+?)\]\((https?:\/\/[^)]+)\)/g, '<a href="$2">$1</a>');
    return t;
}

function listItem(line: string): [string, boolean, string] | null {
    if (line.startsWith('- [ ] ')) return ['checklist', false, line.slice(6)];
    if (/^- \[x\] /i.test(line)) return ['checklist', true, line.slice(6)];
    if (line.startsWith('- ') || line.startsWith('* ')) return ['unordered', false, line.slice(2)];
    const m = /^\d+[.)] /.exec(line);
    return m ? ['ordered', false, line.slice(m[0].length)] : null;
}

const LANGS: Record<string, string> = { js: 'javascript', ts: 'typescript', py: 'python', sh: 'bash', html: 'xml' };

/** Простой разбор Markdown: заголовки, списки, чек-листы, цитаты, код, разделители, таблицы, абзацы. */
export function fromMarkdown(md: string): Json[] {
    const out: Json[] = [];
    let paragraph: string[] = [];
    let list = null as { style: string; items: Json[] } | null;
    let table: string[][] = [];
    let code: string[] | null = null;
    let codeLang = 'auto';
    const flushParagraph = () => { if (paragraph.length) out.push({ type: 'paragraph', data: { text: inline(paragraph.join('<br>')) } }); paragraph = []; };
    const flushList = () => { if (list) out.push({ type: 'list', data: { style: list.style, meta: {}, items: list.items } }); list = null; };
    const flushTable = () => { if (table.length) out.push({ type: 'table', data: { withHeadings: true, content: table } }); table = []; };
    const flushAll = () => { flushParagraph(); flushList(); flushTable(); };

    for (const raw of md.split('\n')) {
        const line = raw.trim();
        if (code) {
            if (line.startsWith('```')) { out.push({ type: 'code', data: { code: code.join('\n'), language: codeLang } }); code = null; }
            else code.push(raw);
            continue;
        }
        if (line.startsWith('```')) {
            flushAll();
            code = [];
            const lang = line.slice(3).trim().toLowerCase();
            codeLang = lang ? LANGS[lang] ?? lang : 'auto';
            continue;
        }
        if (!line) { flushAll(); continue; }
        const h = /^#{1,6} /.exec(line);
        const item = listItem(line);
        if (h) {
            flushAll();
            out.push({ type: 'header', data: { text: inline(line.slice(h[0].length)), level: Math.min(h[0].length - 1, 3) } });
        } else if (line === '---' || line === '***') {
            flushAll(); out.push({ type: 'delimiter', data: {} });
        } else if (line.startsWith('>')) {
            flushAll();
            out.push({ type: 'quote', data: { text: inline(line.slice(1).trim()), caption: '', alignment: 'left' } });
        } else if (line.startsWith('|')) {
            flushParagraph(); flushList();
            const cells = line.replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
            if (!cells.every((c) => /^[-: ]*$/.test(c))) table.push(cells.map(inline));
        } else if (item) {
            flushParagraph(); flushTable();
            const [style, checked, content] = item;
            if (list?.style !== style) { flushList(); list = { style, items: [] }; }
            list!.items.push({ content: inline(content), meta: style === 'checklist' ? { checked } : {}, items: [] });
        } else {
            flushList(); flushTable();
            paragraph.push(line);
        }
    }
    if (code) out.push({ type: 'code', data: { code: code.join('\n'), language: codeLang } });
    flushAll();
    return out;
}
