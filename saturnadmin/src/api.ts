import { authenticate, bearer, createSession, deleteSession, findSession, tokenHash } from './auth.ts';
import { run } from './db.ts';
import { HttpError, json, Router, str, type Ctx } from './http.ts';
import { issueLicense, publicKeyRaw } from './license.ts';
import { checkServiceAccess, findServiceToken, SERVICE_PREFIX, type ServiceToken } from './service-tokens.ts';
import { ensureUser, getUser, planStatus, setProfile, touchUser, userSessions, type User } from './store.ts';

/**
 * API для приложений (macOS, iOS, Android, Windows) и веб-версии. Авторизация — `Authorization: Bearer <token>`,
 * cookie не используются, поэтому CORS открыт.
 */
export const api = new Router();

const PLATFORMS = new Set(['macos', 'ios', 'android', 'windows', 'web']);
const platform = (v: unknown) => {
    const p = str(v, 20).toLowerCase();
    return PLATFORMS.has(p) ? p : '';
};

export function appUser(c: Ctx): { user: User; token: string; service?: ServiceToken } {
    const token = bearer(c.req.headers.authorization);
    // Сервисный токен интеграции: от имени выпустившего, но только на разрешённые методы и с ограничением по праву.
    if (token?.startsWith(SERVICE_PREFIX)) {
        const t = findServiceToken(token);
        const user = t && getUser(t.user_id);
        if (!t || !user) throw new HttpError(401, 'Токен недействителен или отозван');
        if (user.blocked) throw new HttpError(403, 'Аккаунт заблокирован');
        checkServiceAccess(t, c.req.method ?? 'GET', c.url.pathname);
        return { user, token, service: t };
    }
    const s = findSession(token, 'app');
    const user = s && getUser(s.subject);
    if (!user) throw new HttpError(401, 'Нужно войти заново');
    if (user.blocked) throw new HttpError(403, 'Аккаунт заблокирован');
    return { user, token: token! };
}

/** Вошедший пользователь — для данных рабочего пространства (веб-версия). */
export const member = (c: Ctx) => appUser(c).user;

function me(user: User) {
    // Приложения ждут это поле в ответе и в подписанном токене; закрытой беты больше нет, доступ есть у каждого, кто вошёл.
    const beta = 'approved';
    const plan = planStatus(user.id);
    return {
        user: { id: user.id, email: user.email, name: user.name, nickname: user.nickname, onboarded: user.onboarded_at !== null },
        beta,
        plan: plan ?? { plan: 'free', until: null },
        license: issueLicense({ sub: user.id, email: user.email, plan: plan?.plan ?? 'free', until: plan?.until ?? null, beta }),
    };
}

api.on('GET', '/v1/license/public-key', (c) => json(c.res, 200, { alg: 'Ed25519', key: publicKeyRaw }));

/** Вход: LDAP, а если он не настроен — пароль, заданный в админке. Аккаунт из каталога создаётся при первом входе. */
api.on('POST', '/v1/auth/login', async (c) => {
    const who = await authenticate(c.body.login, c.body.password, c.ip);
    const user = ensureUser(who.email, who.name);
    if (user.blocked) throw new HttpError(403, 'Аккаунт заблокирован', 'blocked');
    const p = platform(c.body.platform);
    touchUser(user.id, { platform: p, appVersion: str(c.body.appVersion, 40), osVersion: str(c.body.osVersion, 60) }, true);
    const token = createSession('app', user.id, str(c.body.device, 100), p);
    json(c.res, 200, { token, ...me(getUser(user.id)!) });
});

api.on('POST', '/v1/auth/logout', (c) => {
    deleteSession(appUser(c).token);
    json(c.res, 200, { ok: true });
});

/**
 * Приложение зовёт раз в день и при старте: план и свежий подписанный токен.
 */
api.on('GET', '/v1/me', (c) => {
    const { user } = appUser(c);
    const h = c.req.headers;
    touchUser(user.id, { platform: platform(h['x-saturn-platform']), appVersion: str(h['x-saturn-version'], 40), osVersion: str(h['x-saturn-os'], 60) });
    json(c.res, 200, me(user));
});

/** Первый вход: имя и никнейм из онбординга приложения. Аватар и пространства остаются на устройстве. */
api.on('POST', '/v1/me/profile', (c) => {
    const { user } = appUser(c);
    json(c.res, 200, me(setProfile(user.id, { name: str(c.body.name, 100), nickname: str(c.body.nickname, 40) })));
});

/** Сеансы аккаунта — «Устройства» в настройках. id — начало хэша токена: сам токен сервер не хранит. */
const sessionId = (hash: string) => hash.slice(0, 16);
api.on('GET', '/v1/me/sessions', (c) => {
    const { user, token, service } = appUser(c);
    if (service) throw new HttpError(403, 'Сервисному токену сеансы недоступны');
    const mine = tokenHash(token);
    json(c.res, 200, {
        sessions: userSessions(user.id).map((s) => ({
            id: sessionId(s.token_hash), device: s.device, platform: s.platform,
            createdAt: s.created_at, lastUsedAt: s.last_used_at, current: s.token_hash === mine,
        })),
    });
});

/** Завершить сеанс на другом устройстве: `{id}` из списка или `{others: true}` — все, кроме текущего. */
api.on('POST', '/v1/me/sessions/revoke', (c) => {
    const { user, token, service } = appUser(c);
    if (service) throw new HttpError(403, 'Сервисному токену сеансы недоступны');
    const mine = tokenHash(token);
    const targets = userSessions(user.id).filter((s) => s.token_hash !== mine &&
        (c.body.others === true || sessionId(s.token_hash) === str(c.body.id, 32)));
    if (!targets.length && c.body.others !== true) throw new HttpError(404, 'Сеанс уже завершён');
    for (const s of targets) run("DELETE FROM sessions WHERE token_hash = ? AND kind = 'app' AND subject = ?", s.token_hash, user.id);
    json(c.res, 200, { ok: true, revoked: targets.length });
});
