import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { config } from './config.ts';

/**
 * Секреты веб-версии (пароли почты и календарей, ключи моделей) — в базе только зашифрованными AES-256-GCM.
 * Ключ — отдельный файл `vault-key` в DATA_DIR: утечка одной базы паролей не раскрывает. Потеряете ключ — секреты
 * придётся ввести заново, данные пользователей не пострадают.
 */
const keyPath = join(config.dataDir, 'vault-key');
if (!existsSync(keyPath)) writeFileSync(keyPath, randomBytes(32).toString('base64'), { mode: 0o600 });
const key = Buffer.from(readFileSync(keyPath, 'utf8').trim(), 'base64');

export function seal(plain: string) {
    const iv = randomBytes(12);
    const c = createCipheriv('aes-256-gcm', key, iv);
    const body = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
    return Buffer.concat([iv, c.getAuthTag(), body]).toString('base64');
}

export function open(sealed: string) {
    try {
        const raw = Buffer.from(sealed, 'base64');
        const d = createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12));
        d.setAuthTag(raw.subarray(12, 28));
        return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8');
    } catch {
        return '';
    }
}
