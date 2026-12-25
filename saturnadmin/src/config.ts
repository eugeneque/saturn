import { resolve } from 'node:path';

const env = process.env;
const port = Number(env.PORT ?? 8787);

/** Вход через каталог включается адресом LDAP_URL. Недописанная настройка — ошибка запуска, а не тихий откат на локальные пароли. */
function ldapConfig() {
    const url = (env.LDAP_URL ?? '').trim();
    if (!url) return null;
    if (!/^ldaps?:\/\//.test(url)) throw new Error('LDAP_URL должен начинаться с ldap:// или ldaps://');
    if (!env.LDAP_BASE_DN) throw new Error('Задан LDAP_URL, но не задан LDAP_BASE_DN');
    const userFilter = env.LDAP_USER_FILTER || '(|(uid={login})(sAMAccountName={login})(userPrincipalName={login})(mail={login}))';
    if (!userFilter.includes('{login}')) throw new Error('В LDAP_USER_FILTER нет подстановки {login}');
    return {
        url, userFilter,
        baseDn: env.LDAP_BASE_DN,
        bindDn: env.LDAP_BIND_DN ?? '',
        bindPassword: env.LDAP_BIND_PASSWORD ?? '',
        emailAttr: env.LDAP_EMAIL_ATTR || 'mail',
        nameAttr: env.LDAP_NAME_ATTR || 'displayName',
        startTls: env.LDAP_STARTTLS === '1',
        caFile: env.LDAP_CA_FILE ?? '',
    };
}

if (env.ADMIN_PASSWORD && env.ADMIN_PASSWORD.length < 8) throw new Error('ADMIN_PASSWORD — не короче 8 символов');

const list = (s?: string) => (s ?? '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);

export const config = {
    port,
    host: env.HOST ?? '127.0.0.1',
    /** Адрес, по которому сервер виден снаружи: от него зависит флаг Secure у cookie. */
    publicUrl: (env.PUBLIC_URL ?? `http://localhost:${port}`).replace(/\/$/, ''),
    dataDir: resolve(env.DATA_DIR ?? 'data'),
    /** Кто может войти в админку. */
    adminEmails: list(env.ADMIN_EMAILS),
    /** Пароль администраторов из ADMIN_EMAILS: первый вход на новом сервере и запасной, если каталог недоступен. */
    adminPassword: env.ADMIN_PASSWORD ?? '',
    /** null — LDAP не настроен: пользователей и пароли заводят в админке. */
    ldap: ldapConfig(),
    /** За Caddy/nginx адрес клиента берётся из X-Forwarded-For. */
    trustProxy: env.TRUST_PROXY === '1',
    /** Сколько дней приложение может работать без сети на одном токене подписки. */
    licenseDays: Number(env.LICENSE_DAYS ?? 14),
    timeZone: env.DISPLAY_TZ ?? 'Europe/Moscow',
    /** Папка saturnweb для разработки: сервер сам отдаёт /app/. На боевом сервере веб-версию отдаёт nginx или Caddy. */
    /** FILES_SIGNED=1: /v1/f/{id} отдаёт файл только с Bearer-токеном, у которого есть доступ, или по подписанной ссылке с сроком. */
    signedFiles: env.FILES_SIGNED === '1',
    webDir: env.WEB_DIR ? resolve(env.WEB_DIR) : '',
    /** Состояние обновлений с GitHub (update.sh). Задаёт install.sh; пусто — страницы «Обновление» в админке нет. */
    updateStateDir: env.UPDATE_STATE_DIR ?? '',
    /** Ключ Brave Search API для веб-поиска Миры. Без него — DuckDuckGo, а если тот не ответил — Википедия. */
    braveSearchKey: env.BRAVE_SEARCH_KEY ?? '',
};

export const secureCookies = config.publicUrl.startsWith('https://');
export const isAdminEmail = (email: string) => config.adminEmails.includes(email);
