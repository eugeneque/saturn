import { resolve } from 'node:path';

const env = process.env;
const port = Number(env.PORT ?? 8787);
const list = (s?: string) => (s ?? '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);

export const config = {
    port,
    host: env.HOST ?? '127.0.0.1',
    /** Адрес, по которому сервер виден снаружи: ссылки в письмах и флаг Secure у cookie. */
    publicUrl: (env.PUBLIC_URL ?? `http://localhost:${port}`).replace(/\/$/, ''),
    dataDir: resolve(env.DATA_DIR ?? 'data'),
    /** Кто может войти в админку. Остальным код не отправляется. */
    adminEmails: list(env.ADMIN_EMAILS),
    /** Без SMTP письма пишутся в консоль — для разработки. */
    smtpUrl: env.SMTP_URL ?? '',
    mailFrom: env.MAIL_FROM ?? 'Artifact <no-reply@localhost>',
    /** За Caddy/nginx адрес клиента берётся из X-Forwarded-For. */
    trustProxy: env.TRUST_PROXY === '1',
    /** Сколько дней приложение может работать без сети на одном токене подписки. */
    licenseDays: Number(env.LICENSE_DAYS ?? 14),
    /** Срок Pro, который предлагается по умолчанию при одобрении заявки. */
    betaDays: Number(env.BETA_DEFAULT_DAYS ?? 90),
    timeZone: env.DISPLAY_TZ ?? 'Europe/Moscow',
    /** Папка saturnweb для разработки: сервер сам отдаёт /app/. На боевом сервере веб-версию отдаёт Caddy. */
    /** FILES_SIGNED=1: /v1/f/{id} отдаёт файл только с Bearer-токеном, у которого есть доступ, или по подписанной ссылке с сроком. */
    signedFiles: env.FILES_SIGNED === '1',
    webDir: env.WEB_DIR ? resolve(env.WEB_DIR) : '',
    /** Ключ Brave Search API для веб-поиска Миры. Без него — DuckDuckGo, а если тот не ответил — Википедия. */
    braveSearchKey: env.BRAVE_SEARCH_KEY ?? '',
};

/** Установщик macOS — ссылка уходит в письме об одобрении. На сервере его раздаёт Caddy из /opt/saturn/downloads. */
export const downloadUrl = env.DOWNLOAD_URL ?? `${config.publicUrl}/download/Saturn.dmg`;

export const secureCookies = config.publicUrl.startsWith('https://');
export const isAdminEmail = (email: string) => config.adminEmails.includes(email);
