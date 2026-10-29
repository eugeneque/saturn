import { createHash } from 'node:crypto';
import type { SQLInputValue } from 'node:sqlite';
import { plain } from '../blocks.ts';
import { all, one, run, tx } from '../db.ts';
import { HttpError, redirect, str, type Ctx } from '../http.ts';
import { audit } from '../store.ts';
import { tombstone } from '../workspace.ts';
import { csrfField, fmt, html, page, Safe, type AdminView } from './html.ts';
import { admin, flash, requireAdmin, sendHtml as send } from './routes.ts';

/**
 * Раздел «База данных»: те же таблицы, что у API, без копии. Правка здесь — сразу правка в saturn.sqlite.
 * Для страниц и записей веб-версии двигаем метки синхронизации и пишем удалённое в w_deleted —
 * иначе macOS не узнает о правке админа.
 */

const TABLES: Record<string, string> = {
    users: 'Пользователи',
    beta_requests: 'Заявки в бету',
    entitlements: 'Периоды подписки',
    sessions: 'Сеансы приложений и админки',
    login_codes: 'Коды входа',
    login_links: 'Ссылки входа из письма',
    audit: 'Журнал действий',
    w_pages: 'Страницы',
    w_records: 'Записи: пространства, папки, ящики, модели, виджеты…',
    w_deleted: 'Удалённое — для синхронизации',
    w_secrets: 'Пароли и ключи (зашифрованы)',
    w_files: 'Файлы (сами файлы — на диске)',
    w_mail: 'Кэш писем',
    w_mcp_tokens: 'Токены MCP',
};

/** Колонки, правка которых видна приложениям только со свежей меткой времени. */
const PAGE_EDIT = ['title', 'content', 'icon', 'cover'];
const PAGE_SIZE = 50;

interface Col { name: string; type: string; notnull: number; dflt_value: string | null; pk: number }
type Row = Record<string, SQLInputValue>;

const q = (name: string) => `"${name.replace(/"/g, '""')}"`;

function tableNames() {
    return all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").map((t) => t.name);
}

function tableOr404(name: string) {
    if (!tableNames().includes(name)) throw new HttpError(404, 'Нет такой таблицы');
    const cols = all<Col>(`PRAGMA table_info(${q(name)})`);
    const pk = cols.filter((c) => c.pk > 0).sort((a, b) => a.pk - b.pk).map((c) => c.name);
    return { name, cols, key: pk.length ? pk : ['rowid'] };
}
type Table = ReturnType<typeof tableOr404>;

const selectAll = (t: Table) => (t.key[0] === 'rowid' ? 'rowid, *' : '*');
const where = (t: Table) => t.key.map((k) => `${q(k)} = ?`).join(' AND ');
const keyOf = (t: Table, r: Row) => JSON.stringify(t.key.map((k) => r[k]));
const keyText = (t: Table, r: Row) => t.key.map((k) => String(r[k])).join(' · ');
const rowUrl = (t: Table, r: Row) => `/admin/db/${t.name}/row?key=${encodeURIComponent(keyOf(t, r))}`;
/** Отпечаток строки: если её изменили, пока админ держал форму открытой, сохранение откажет. */
const stamp = (r: Row) => createHash('sha256').update(JSON.stringify(r, (_, v) => (typeof v === 'bigint' ? String(v) : v instanceof Uint8Array ? Buffer.from(v).toString('base64') : v))).digest('base64url').slice(0, 22);

function findRow(t: Table, rawKey: unknown) {
    let key: unknown;
    try {
        key = JSON.parse(str(rawKey, 4000));
    } catch {
        throw new HttpError(400, 'Не понял ключ строки');
    }
    if (!Array.isArray(key) || key.length !== t.key.length) throw new HttpError(400, 'Не понял ключ строки');
    const r = one<Row>(`SELECT ${selectAll(t)} FROM ${q(t.name)} WHERE ${where(t)}`, ...(key as SQLInputValue[]));
    if (!r) throw new HttpError(404, 'Строка не найдена — возможно, её уже удалили');
    return r;
}

const isInt = (c: Col) => /INT/i.test(c.type);
const isReal = (c: Col) => /REAL|FLOA|DOUB|NUM/i.test(c.type);
const isTime = (c: Col) => isInt(c) && (/_at$/.test(c.name) || ['at', 'date', 'until'].includes(c.name));
const isJson = (v: unknown) => {
    if (typeof v !== 'string' || !/^\s*[[{]/.test(v)) return false;
    try {
        JSON.parse(v);
        return true;
    } catch {
        return false;
    }
};
const LONG = new Set(['content', 'plain', 'data', 'body', 'comment', 'note', 'details', 'cover', 'value', 'snippet']);
const isLong = (c: Col, v: unknown) => LONG.has(c.name) || (typeof v === 'string' && (v.length > 80 || v.includes('\n')));

/** Значение из формы в тип колонки. `old` — прежнее значение: если там был JSON, новый тоже должен разбираться. */
function coerce(c: Col, body: Ctx['body'], old?: SQLInputValue): SQLInputValue | undefined {
    if (body[`null_${c.name}`] === '1') return null;
    const raw = body[`v_${c.name}`];
    if (typeof raw !== 'string') return undefined;
    const v = raw.replace(/\r\n/g, '\n');
    if (isInt(c)) {
        if (!/^-?\d+$/.test(v.trim())) throw new HttpError(400, `«${c.name}» — целое число`);
        return Number(v.trim());
    }
    if (isReal(c)) {
        const n = Number(v.trim());
        if (!v.trim() || Number.isNaN(n)) throw new HttpError(400, `«${c.name}» — число`);
        return n;
    }
    if (isJson(old) && !isJson(v)) throw new HttpError(400, `«${c.name}» — должен остаться корректным JSON`);
    return v;
}

const same = (a: SQLInputValue, b: SQLInputValue) => a === b || (a !== null && b !== null && String(a) === String(b));
const ownerOf = (t: Table, r: Row) => (t.name === 'users' ? r.id : 'user_id' in r ? r.user_id : null) as string | null;

/** Синхронизация с приложениями: правку видно по changed_at / updated_at, удалённое — по w_deleted. */
function syncPatch(t: Table, old: Row | null, next: Row, changed: Set<string>) {
    const now = Date.now();
    if (t.name === 'w_pages') {
        if (changed.has('content') && !changed.has('plain')) next.plain = plain(String(next.content ?? ''));
        if (!changed.has('changed_at')) next.changed_at = now;
        if (!changed.has('updated_at') && (!old || PAGE_EDIT.some((k) => changed.has(k)))) next.updated_at = now;
    }
    if (t.name === 'w_records' && !changed.has('updated_at')) next.updated_at = now;
}

const syncKind = (t: Table, r: Row) => (t.name === 'w_pages' ? 'page' : t.name === 'w_records' ? String(r.kind) : null);
function forget(t: Table, r: Row) {
    const kind = syncKind(t, r);
    if (kind) tombstone(String(r.user_id), kind, String(r.id));
}
function revive(t: Table, r: Row) {
    const kind = syncKind(t, r);
    if (kind) run('DELETE FROM w_deleted WHERE user_id = ? AND kind = ? AND id = ?', String(r.user_id), kind, String(r.id));
}

function sqlError(e: unknown): never {
    if (e instanceof HttpError) throw e;
    const m = e instanceof Error ? e.message : String(e);
    if (/UNIQUE/.test(m)) throw new HttpError(409, 'Такая строка уже есть: ' + m);
    if (/FOREIGN KEY/.test(m)) throw new HttpError(409, 'Ссылка на несуществующую строку (например, нет такого user_id)');
    if (/NOT NULL/.test(m)) throw new HttpError(400, 'Обязательное поле пустое: ' + m);
    throw new HttpError(400, 'База не приняла правку: ' + m);
}

// ── Отображение ───────────────────────────────────────────────────

function cell(c: Col | undefined, v: SQLInputValue) {
    if (v === null || v === undefined) return html`<span class="muted">NULL</span>`;
    if (v instanceof Uint8Array) return html`<span class="muted">BLOB ${v.length} байт</span>`;
    const s = String(v);
    const short = s.length > 60 ? s.slice(0, 60) + '…' : s;
    if (c && isTime(c) && typeof v === 'number' && v > 0) return html`<span title="${s}" class="nowrap">${fmt(v)}</span>`;
    if (c && (c.name === 'user_id' || (c.name === 'subject' && s.startsWith('u_')))) return html`<a href="/admin/users/${s}">${short}</a>`;
    return html`<span title="${s.length > 60 ? s.slice(0, 500) : ''}">${short}</span>`;
}

function field(c: Col, v: SQLInputValue | undefined, t: Table) {
    const blob = v instanceof Uint8Array;
    const text = v === null || v === undefined || blob ? '' : String(v);
    const nullable = !c.notnull && !c.pk;
    const tags = [c.type || 'ANY', c.pk ? 'ключ' : '', c.notnull ? 'обязательно' : '', c.dflt_value !== null ? `по умолчанию ${c.dflt_value}` : ''].filter(Boolean).join(' · ');
    const auto = t.name === 'w_pages' && ['plain', 'changed_at', 'updated_at'].includes(c.name) || t.name === 'w_records' && c.name === 'updated_at';
    const input = blob
        ? html`<input value="BLOB ${(v as Uint8Array).length} байт" disabled>`
        : isLong(c, v)
            ? html`<textarea name="v_${c.name}" rows="${Math.min(16, Math.max(3, text.split('\n').length + 1))}" class="mono">${text}</textarea>`
            : html`<input name="v_${c.name}" value="${text}" class="mono" ${isInt(c) || isReal(c) ? new Safe('inputmode="decimal"') : ''}>`;
    return html`<div class="db-field">
  <div class="db-label"><b>${c.name}</b> <span class="muted">${tags}</span>${auto ? html` <span class="chip">ставится само</span>` : ''}</div>
  ${input}
  <div class="row muted">${nullable && !blob ? html`<label class="check"><input type="checkbox" name="null_${c.name}" value="1" ${v === null ? new Safe('checked') : ''}> NULL</label>` : ''}${isTime(c) && typeof v === 'number' && v > 0 ? html`<span>${fmt(v)}</span>` : ''}${isJson(v) ? html`<span>JSON</span>` : ''}</div>
</div>`;
}

const syncNote = (t: Table) => (t.name === 'w_pages' || t.name === 'w_records'
    ? html`<p class="muted">Правка уйдёт в приложения при следующей синхронизации: метки времени обновятся сами, удалённое попадёт в w_deleted.</p>`
    : '');

// ── Список таблиц ─────────────────────────────────────────────────

admin.on('GET', '/admin/db', (c) => {
    const a = requireAdmin(c);
    const rows = tableNames().map((name) => ({ name, count: one<{ n: number }>(`SELECT count(*) AS n FROM ${q(name)}`)!.n }));
    const body = html`
<div class="head"><h1>База данных</h1><span class="muted">saturn.sqlite — та же база, что у приложений; правки применяются сразу</span></div>
<div class="table-wrap"><table>
  <thead><tr><th>Таблица</th><th>Что в ней</th><th>Строк</th></tr></thead>
  <tbody>${rows.map((r) => html`<tr>
    <td><a href="/admin/db/${r.name}"><code>${r.name}</code></a></td>
    <td class="muted">${TABLES[r.name] ?? ''}</td>
    <td>${r.count}</td>
  </tr>`)}</tbody>
</table></div>`;
    send(c.res, 200, page('База данных', body, a, 'db', flash(c)));
});

// ── Таблица ───────────────────────────────────────────────────────

admin.on('GET', '/admin/db/:table', (c) => {
    const a = requireAdmin(c);
    const t = tableOr404(c.params.table);
    const sp = c.url.searchParams;
    const search = str(sp.get('q'), 200);
    const sortCol = t.cols.find((x) => x.name === sp.get('sort'))?.name;
    const dir = sp.get('dir') === 'asc' ? 'ASC' : 'DESC';
    const pageNo = Math.max(1, Number(sp.get('p')) || 1);

    const like = '%' + search.replace(/[\\%_]/g, (m) => '\\' + m) + '%';
    const filter = search ? 'WHERE ' + t.cols.map((x) => `CAST(${q(x.name)} AS TEXT) LIKE ? ESCAPE '\\'`).join(' OR ') : '';
    const params = search ? t.cols.map(() => like) : [];
    const total = one<{ n: number }>(`SELECT count(*) AS n FROM ${q(t.name)} ${filter}`, ...params)!.n;
    const order = sortCol ? `${q(sortCol)} ${dir}` : `rowid ${dir}`;
    const rows = all<Row>(`SELECT ${selectAll(t)} FROM ${q(t.name)} ${filter} ORDER BY ${order} LIMIT ? OFFSET ?`, ...params, PAGE_SIZE, (pageNo - 1) * PAGE_SIZE);
    const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));

    const link = (over: Record<string, string | number | null>) => {
        const p = new URLSearchParams(sp);
        for (const [k, v] of Object.entries(over)) v === null ? p.delete(k) : p.set(k, String(v));
        return `/admin/db/${t.name}?${p}`;
    };
    const th = (col: Col) => {
        const active = sortCol === col.name;
        const next = active && dir === 'DESC' ? 'asc' : 'desc';
        return html`<th><a href="${link({ sort: col.name, dir: next, p: null })}" class="${active ? 'sorted' : ''}">${col.name}${active ? (dir === 'DESC' ? ' ↓' : ' ↑') : ''}</a></th>`;
    };

    const body = html`
<div class="head">
  <div><a href="/admin/db" class="muted">← База данных</a><h1><code>${t.name}</code></h1><div class="muted">${TABLES[t.name] ?? ''} · ${total} ${search ? 'найдено' : 'строк'}</div></div>
  <div class="row">
    <form method="get" class="search">${sortCol ? html`<input type="hidden" name="sort" value="${sortCol}"><input type="hidden" name="dir" value="${dir.toLowerCase()}">` : ''}<input type="search" name="q" value="${search}" placeholder="Искать во всех колонках" aria-label="Поиск"><button>Найти</button></form>
    <a class="button primary" href="/admin/db/${t.name}/new">Добавить строку</a>
  </div>
</div>
${syncNote(t)}
${rows.length === 0
        ? html`<div class="empty">${search ? 'Ничего не нашли.' : 'Таблица пустая.'}</div>`
        : html`<div class="table-wrap"><table class="compact db">
  <thead><tr><th></th>${t.cols.map(th)}</tr></thead>
  <tbody>${rows.map((r) => html`<tr>
    <td><a href="${rowUrl(t, r)}">Открыть</a></td>
    ${t.cols.map((col) => html`<td>${cell(col, r[col.name])}</td>`)}
  </tr>`)}</tbody>
</table></div>`}
${pages > 1
        ? html`<div class="row pager">${pageNo > 1 ? html`<a href="${link({ p: pageNo - 1 })}">← Назад</a>` : ''}<span class="muted">Страница ${pageNo} из ${pages}</span>${pageNo < pages ? html`<a href="${link({ p: pageNo + 1 })}">Дальше →</a>` : ''}</div>`
        : ''}`;
    send(c.res, 200, page(t.name, body, a, 'db', flash(c)));
});

// ── Строка ────────────────────────────────────────────────────────

function rowForm(a: AdminView, t: Table, r: Row | null) {
    const action = r ? `/admin/db/${t.name}/row` : `/admin/db/${t.name}/new`;
    const now = Date.now();
    // Новая строка: обязательные метки времени заполняем сейчас, ключ-число оставляем базе.
    const initial = (col: Col): SQLInputValue | undefined => {
        if (r) return r[col.name];
        if (isTime(col) && col.notnull && col.dflt_value === null) return now;
        return col.notnull || col.pk ? undefined : null;
    };
    return html`
<div class="head">
  <div><a href="/admin/db/${t.name}" class="muted">← ${t.name}</a><h1>${r ? keyText(t, r) : 'Новая строка'}</h1><div class="muted">${TABLES[t.name] ?? t.name}</div></div>
  ${r && ownerOf(t, r) ? html`<a href="/admin/users/${ownerOf(t, r)}">Карточка пользователя</a>` : ''}
</div>
${syncNote(t)}
<form method="post" action="${action}" class="card stack">${csrfField(a)}
  ${r ? html`<input type="hidden" name="key" value="${keyOf(t, r)}"><input type="hidden" name="_v" value="${stamp(r)}">` : ''}
  ${!r && t.cols.some((x) => x.pk && isInt(x)) ? html`<p class="muted">Пустой числовой ключ база заполнит сама.</p>` : ''}
  ${t.cols.map((col) => field(col, initial(col), t))}
  <div><button class="primary">${r ? 'Сохранить' : 'Добавить'}</button></div>
</form>
${r
        ? html`<form method="post" action="/admin/db/${t.name}/row/delete" class="db-delete">${csrfField(a)}<input type="hidden" name="key" value="${keyOf(t, r)}">
  <button class="danger" data-confirm="Удалить строку ${keyText(t, r)} из ${t.name}? ${t.name === 'users' ? 'Вместе с ней удалятся все данные пользователя. ' : ''}Отменить нельзя.">Удалить строку</button></form>`
        : ''}`;
}

admin.on('GET', '/admin/db/:table/row', (c) => {
    const a = requireAdmin(c);
    const t = tableOr404(c.params.table);
    const r = findRow(t, c.url.searchParams.get('key'));
    send(c.res, 200, page(`${t.name} · ${keyText(t, r)}`, rowForm(a, t, r), a, 'db', flash(c)));
});

admin.on('GET', '/admin/db/:table/new', (c) => {
    const a = requireAdmin(c);
    const t = tableOr404(c.params.table);
    send(c.res, 200, page(`${t.name} · новая строка`, rowForm(a, t, null), a, 'db'));
});

admin.on('POST', '/admin/db/:table/row', (c) => {
    const a = requireAdmin(c);
    const t = tableOr404(c.params.table);
    const saved = tx(() => {
        const old = findRow(t, c.body.key);
        if (c.body._v !== stamp(old)) throw new HttpError(409, 'Строку изменили, пока форма была открыта, — откройте её заново');
        const next: Row = {};
        for (const col of t.cols) {
            const v = coerce(col, c.body, old[col.name]);
            if (v !== undefined && !same(v, old[col.name])) next[col.name] = v;
        }
        const changed = new Set(Object.keys(next));
        if (!changed.size) return null;
        syncPatch(t, old, next, changed);
        const sets = Object.keys(next);
        try {
            run(`UPDATE ${q(t.name)} SET ${sets.map((k) => `${q(k)} = ?`).join(', ')} WHERE ${where(t)}`, ...sets.map((k) => next[k]), ...t.key.map((k) => old[k]));
        } catch (e) {
            sqlError(e);
        }
        const fresh = { ...old, ...next };
        // Сменили id или владельца — для приложений это удаление старой и появление новой.
        if (['user_id', 'id', 'kind'].some((k) => changed.has(k))) forget(t, old);
        revive(t, fresh);
        audit(a.email, 'db.update', ownerOf(t, fresh), `${t.name} ${keyText(t, old)}: ${[...changed].join(', ')}`);
        return fresh;
    });
    const r = saved ?? findRow(t, c.body.key);
    redirect(c.res, rowUrl(t, r) + `&done=${saved ? 'db-saved' : 'db-same'}`);
});

admin.on('POST', '/admin/db/:table/new', (c) => {
    const a = requireAdmin(c);
    const t = tableOr404(c.params.table);
    const r = tx(() => {
        const next: Row = {};
        for (const col of t.cols) {
            // Пустое поле с умолчанием, числовой ключ или метка синхронизации — заполнит база или syncPatch.
            const empty = c.body[`v_${col.name}`] === '' && c.body[`null_${col.name}`] !== '1';
            if (empty && (col.dflt_value !== null || isInt(col) || isReal(col))) continue;
            const v = coerce(col, c.body);
            if (v !== undefined) next[col.name] = v;
        }
        syncPatch(t, null, next, new Set(Object.keys(next)));
        const cols = Object.keys(next);
        let id: number | bigint;
        try {
            id = cols.length
                ? run(`INSERT INTO ${q(t.name)} (${cols.map(q).join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`, ...cols.map((k) => next[k])).lastInsertRowid
                : run(`INSERT INTO ${q(t.name)} DEFAULT VALUES`).lastInsertRowid;
        } catch (e) {
            sqlError(e);
        }
        const row = one<Row>(`SELECT ${selectAll(t)} FROM ${q(t.name)} WHERE rowid = ?`, id)!;
        revive(t, row);
        audit(a.email, 'db.insert', ownerOf(t, row), `${t.name} ${keyText(t, row)}`);
        return row;
    });
    redirect(c.res, rowUrl(t, r) + '&done=db-added');
});

admin.on('POST', '/admin/db/:table/row/delete', (c) => {
    const a = requireAdmin(c);
    const t = tableOr404(c.params.table);
    tx(() => {
        const old = findRow(t, c.body.key);
        try {
            run(`DELETE FROM ${q(t.name)} WHERE ${where(t)}`, ...t.key.map((k) => old[k]));
        } catch (e) {
            sqlError(e);
        }
        if (t.name !== 'users') forget(t, old);
        audit(a.email, 'db.delete', t.name === 'users' ? null : ownerOf(t, old), `${t.name} ${keyText(t, old)}`);
    });
    redirect(c.res, `/admin/db/${t.name}?done=db-deleted`);
});
