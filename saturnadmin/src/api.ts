import { bearer, createSession, deleteSession, findSession, requestCode, verifyCode } from './auth.ts';
import { email, HttpError, json, limit, Router, str, type Ctx } from './http.ts';
import { issueLicense, publicKeyRaw } from './license.ts';
import { applyBeta, betaRequest, ensureUser, getUser, planStatus, touchUser, userByEmail, type User } from './store.ts';

/**
 * API для приложений (macOS, iOS, Android, Windows) и сайта. Авторизация — `Authorization: Bearer <token>`,
 * cookie не используются, поэтому CORS открыт.
 */
export const api = new Router();

const PLATFORMS = new Set(['macos', 'ios', 'android', 'windows', 'web']);
const platform = (v: unknown) => {
    const p = str(v, 20).toLowerCase();
    return PLATFORMS.has(p) ? p : '';
};

function appUser(c: Ctx): { user: User; token: string } {
    const token = bearer(c.req.headers.authorization);
    const s = findSession(token, 'app');
    const user = s && getUser(s.subject);
    if (!user) throw new HttpError(401, 'Нужно войти заново');
    if (user.blocked) throw new HttpError(403, 'Аккаунт заблокирован');
    return { user, token: token! };
}

function me(user: User) {
    const beta = betaRequest(user.id)?.status ?? 'none';
    const plan = planStatus(user.id);
    return {
        user: { id: user.id, email: user.email, name: user.name },
        beta,
        plan: plan ?? { plan: 'free', until: null },
        license: issueLicense({ sub: user.id, email: user.email, plan: plan?.plan ?? 'free', until: plan?.until ?? null, beta }),
    };
}

api.on('GET', '/v1/license/public-key', (c) => json(c.res, 200, { alg: 'Ed25519', key: publicKeyRaw }));

/** Шаг 1 входа: код на почту. Ответ одинаковый для новых и известных адресов. */
api.on('POST', '/v1/auth/request', async (c) => {
    const e = email(c.body.email);
    limit(`code:ip:${c.ip}`, 10, 10 * 60_000);
    if (userByEmail(e)?.blocked) throw new HttpError(403, 'Аккаунт заблокирован');
    await requestCode(e, 'app');
    json(c.res, 200, { ok: true });
});

/** Шаг 2: код → токен сессии. Аккаунт создаётся здесь же, при первом входе. */
api.on('POST', '/v1/auth/verify', (c) => {
    const e = email(c.body.email);
    limit(`verify:ip:${c.ip}`, 30, 10 * 60_000);
    verifyCode(e, 'app', str(c.body.code, 10));
    const user = ensureUser(e, str(c.body.name, 100));
    if (user.blocked) throw new HttpError(403, 'Аккаунт заблокирован');
    const p = platform(c.body.platform);
    touchUser(user.id, { platform: p, appVersion: str(c.body.appVersion, 40), osVersion: str(c.body.osVersion, 60) }, true);
    const token = createSession('app', user.id, str(c.body.device, 100), p);
    json(c.res, 200, { token, ...me(getUser(user.id)!) });
});

api.on('POST', '/v1/auth/logout', (c) => {
    deleteSession(appUser(c).token);
    json(c.res, 200, { ok: true });
});

/** Приложение зовёт раз в день и при старте: статус беты, план и свежий подписанный токен. */
api.on('GET', '/v1/me', (c) => {
    const { user } = appUser(c);
    const h = c.req.headers;
    touchUser(user.id, { platform: platform(h['x-saturn-platform']), appVersion: str(h['x-saturn-version'], 40), osVersion: str(h['x-saturn-os'], 60) });
    json(c.res, 200, me(user));
});

/**
 * Запись на тест. С токеном — из приложения (почта уже подтверждена).
 * Без токена — форма на сайте: { email, name, comment, platform }; почта подтвердится при первом входе.
 */
api.on('POST', '/v1/beta/apply', (c) => {
    const fields = { platform: platform(c.body.platform), comment: str(c.body.comment, 1000) };
    if (bearer(c.req.headers.authorization)) {
        const { user } = appUser(c);
        const r = applyBeta(user.id, { ...fields, source: 'app' });
        return json(c.res, 200, { status: r.status });
    }
    limit(`apply:ip:${c.ip}`, 5, 60 * 60_000);
    const user = ensureUser(email(c.body.email), str(c.body.name, 100));
    if (!user.blocked) applyBeta(user.id, { ...fields, source: 'site' });
    // Сайту не сообщаем статус чужой почты.
    json(c.res, 200, { ok: true });
});
