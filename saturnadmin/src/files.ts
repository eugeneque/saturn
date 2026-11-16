import { randomBytes } from 'node:crypto';
import { createReadStream, mkdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { member } from './api.ts';
import { config } from './config.ts';
import { all, db, one, run } from './db.ts';
import { HttpError, json, readRaw, type Ctx } from './http.ts';

/**
 * Файлы веб-версии: обложки, картинки и вложения блоков, аватары. В macOS они лежат в папке профиля
 * (covers/, media/) — здесь в DATA_DIR/files. Ссылка на файл — длинный случайный id: её можно вставить в <img>
 * без заголовка авторизации, а угадать нельзя.
 */
db.exec(`
CREATE TABLE IF NOT EXISTS w_files (
    id         TEXT PRIMARY KEY,
    user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name       TEXT NOT NULL DEFAULT '',
    mime       TEXT NOT NULL DEFAULT 'application/octet-stream',
    size       INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS w_files_user ON w_files(user_id);
`);

const dir = join(config.dataDir, 'files');
mkdirSync(dir, { recursive: true });

export const MAX_FILE = 50 * 1024 * 1024;
/** На пользователя — 2 ГБ: бета, место на сервере не бесконечное. */
const QUOTA = 2 * 1024 * 1024 * 1024;

/** Картинки, видео и звук показываются на странице, остальное только скачивается. */
const INLINE = /^(image\/(png|jpe?g|gif|webp|avif)|video\/(mp4|webm|quicktime)|audio\/[\w.+-]+|application\/pdf)$/;

export function storeFile(userId: string, name: string, mime: string, body: Buffer, requestedId?: string) {
    // base64url может начаться с «-» или «_», а идентификатор должен начинаться с буквы или цифры.
    const id = requestedId || randomBytes(18).toString('base64url').replace(/^[-_]/, 'f');
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,199}(?:\.[A-Za-z0-9]{1,12})?$/.test(id)) throw new HttpError(400, 'Неверный идентификатор файла');
    const existing = one<{ user_id: string; name: string; mime: string; size: number }>('SELECT user_id, name, mime, size FROM w_files WHERE id=?', id);
    if (existing) {
        // Повтор после потерянного ответа безопасен только для тех же байтов того же пользователя.
        if (existing.user_id !== userId || existing.size !== body.length || !readFileSync(join(dir, id)).equals(body)) throw new HttpError(409, 'Идентификатор файла уже занят');
        return { id, url: `/v1/f/${id}`, name: existing.name, size: existing.size, mime: existing.mime };
    }
    const used = one<{ n: number }>('SELECT COALESCE(SUM(size), 0) AS n FROM w_files WHERE user_id = ?', userId)!.n;
    if (used + body.length > QUOTA) throw new HttpError(413, 'Место для файлов закончилось (2 ГБ)');
    writeFileSync(join(dir, id), body);
    run('INSERT INTO w_files (id, user_id, name, mime, size, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        id, userId, name.slice(0, 300), mime.slice(0, 120) || 'application/octet-stream', body.length, Date.now());
    return { id, url: `/v1/f/${id}`, name, size: body.length, mime: mime || 'application/octet-stream' };
}

export async function upload(c: Ctx) {
    const user = member(c);
    const body = await readRaw(c.req, MAX_FILE);
    if (!body.length) throw new HttpError(400, 'Пустой файл');
    const requested = c.url.searchParams.get('id') || undefined;
    const name = (c.url.searchParams.get('name') ?? requested ?? 'file').replace(/[\/\\]/g, '_');
    json(c.res, 200, storeFile(user.id, name, c.req.headers['content-type'] ?? '', body, requested));
}

export function removeFiles(userId: string, ids: string[]) {
    for (const id of ids) {
        if (!one('SELECT 1 FROM w_files WHERE id = ? AND user_id = ?', id, userId)) continue;
        run('DELETE FROM w_files WHERE id = ?', id);
        try { unlinkSync(join(dir, id)); } catch { /* уже нет */ }
    }
}

export const fileList = (userId: string) => all('SELECT id, name, mime, size, created_at FROM w_files WHERE user_id = ? ORDER BY created_at DESC', userId);

/** Отдаёт файл с поддержкой Range — видео и звук браузер читает кусками. */
export function download(c: Ctx) {
    const f = one<{ id: string; name: string; mime: string }>('SELECT id, name, mime FROM w_files WHERE id = ?', c.params.id);
    if (!f) throw new HttpError(404, 'Файл не найден');
    const path = join(dir, f.id);
    const size = statSync(path).size;
    const inline = INLINE.test(f.mime);
    const headers: Record<string, string | number> = {
        'content-type': inline ? f.mime : 'application/octet-stream',
        'accept-ranges': 'bytes',
        'cache-control': 'private, max-age=31536000, immutable',
        'content-disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(f.name)}`,
        'x-content-type-options': 'nosniff',
        'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
    };
    const m = /^bytes=(\d*)-(\d*)$/.exec(c.req.headers.range ?? '');
    if (m && size > 0) {
        let lo = m[1] ? Number(m[1]) : size - Number(m[2]);
        let hi = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
        lo = Math.max(0, lo);
        if (lo > hi) { c.res.writeHead(416, { 'content-range': `bytes */${size}` }); return void c.res.end(); }
        c.res.writeHead(206, { ...headers, 'content-range': `bytes ${lo}-${hi}/${size}`, 'content-length': hi - lo + 1 });
        return void createReadStream(path, { start: lo, end: hi }).pipe(c.res);
    }
    c.res.writeHead(200, { ...headers, 'content-length': size });
    createReadStream(path).pipe(c.res);
}
