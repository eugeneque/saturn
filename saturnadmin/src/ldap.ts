import { readFileSync } from 'node:fs';
import { Client, InvalidCredentialsError } from 'ldapts';
import { config } from './config.ts';
import { HttpError } from './http.ts';

export interface Identity { email: string; name: string }

/** Экранирование значения в фильтре (RFC 4515): логин вводит кто угодно, и `*` или `)` не должны менять запрос. */
export const escapeFilter = (s: string) => s.replace(/[\\*()\0]/g, (c) => '\\' + c.charCodeAt(0).toString(16).padStart(2, '0'));

const first = (v: unknown): string => {
    const x = Array.isArray(v) ? v[0] : v;
    return x === undefined || x === null ? '' : String(x).trim();
};

const unavailable = (what: string, err: unknown) => {
    console.error(`LDAP: ${what}:`, err instanceof Error ? err.message : err);
    return new HttpError(503, 'Каталог пользователей (LDAP) сейчас недоступен — попробуйте позже', 'ldap_unavailable');
};

/**
 * Вход через каталог: служебной учётной записью находим человека по логину, затем подключаемся от его имени с его паролем.
 * null — нет такого человека или пароль не подошёл; HttpError 503 — каталог не ответил или неверно настроен.
 */
export async function ldapLogin(login: string, password: string): Promise<Identity | null> {
    const c = config.ldap!;
    // Пустой пароль LDAP считает анонимным подключением и отвечает «успешно».
    if (!login || !password) return null;
    const tls = c.caFile ? { ca: [readFileSync(c.caFile)] } : {};
    const client = new Client({
        url: c.url, timeout: 10_000, connectTimeout: 5_000,
        ...(c.url.startsWith('ldaps:') ? { tlsOptions: tls } : {}),
    });
    try {
        let entry;
        try {
            if (c.startTls) await client.startTLS(tls);
            if (c.bindDn) await client.bind(c.bindDn, c.bindPassword);
            const { searchEntries } = await client.search(c.baseDn, {
                scope: 'sub',
                // Замена функцией: в строке замены `$&` из логина имел бы особый смысл.
                filter: c.userFilter.replaceAll('{login}', () => escapeFilter(login)),
                attributes: [c.emailAttr, c.nameAttr, 'cn'],
            });
            if (searchEntries.length > 1) console.error('LDAP: логину соответствует несколько записей — уточните LDAP_USER_FILTER');
            if (searchEntries.length !== 1) return null;
            entry = searchEntries[0];
        } catch (err) {
            throw unavailable('поиск пользователя', err);
        }
        try {
            await client.bind(entry.dn, password);
        } catch (err) {
            if (err instanceof InvalidCredentialsError) return null;
            throw unavailable('проверка пароля', err);
        }
        // Имена атрибутов в LDAP не зависят от регистра: сервер мог вернуть их по-своему, а под запрошенным именем ldapts тогда ставит [].
        const attr = (name: string) => Object.entries(entry).filter(([k]) => k.toLowerCase() === name.toLowerCase()).map(([, v]) => first(v)).find(Boolean) ?? '';
        const email = attr(c.emailAttr).toLowerCase();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
            throw new HttpError(403, 'В каталоге у вашей учётной записи не указана почта — обратитесь к администратору', 'ldap_no_email');
        }
        return { email, name: (attr(c.nameAttr) || attr('cn')).slice(0, 100) };
    } finally {
        await client.unbind().catch(() => {});
    }
}
