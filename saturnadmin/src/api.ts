import { bearer, createLoginLink, createSession, deleteSession, findSession, issueCode, takeLoginLink, tokenHash, verifyCode } from './auth.ts';
import { run } from './db.ts';
import { config, isAdminEmail } from './config.ts';
import { email, HttpError, json, limit, Router, str, type Ctx } from './http.ts';
import { issueLicense, publicKeyRaw } from './license.ts';
import { loginMail, sendMail } from './mail.ts';
import { checkServiceAccess, findServiceToken, SERVICE_PREFIX, type ServiceToken } from './service-tokens.ts';
import { applyBeta, betaRequest, ensureUser, getUser, planStatus, setProfile, touchUser, userByEmail, userSessions, type User } from './store.ts';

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

/** Админы из ADMIN_EMAILS в бете всегда — заявка им не нужна. */
const betaStatus = (user: User) => (isAdminEmail(user.email) ? 'approved' : betaRequest(user.id)?.status ?? 'none');

/**
 * Artifact в закрытой бете: войти в приложение можно, только если заявку одобрили в админке.
 * Нативные приложения требуют допуска уже при входе; веб может создать сеанс ожидания через requireLogin.
 */
function requireAccess(user: User | undefined) {
    if (user?.blocked) throw new HttpError(403, 'Аккаунт заблокирован', 'blocked');
    const status = user && betaStatus(user);
    if (status === 'approved') return user!;
    if (status === 'waiting') throw new HttpError(403, 'Заявка ещё на проверке — напишем на почту, как только откроем доступ', 'beta_waiting');
    if (status === 'rejected') throw new HttpError(403, 'Пока не можем открыть доступ: мест в бете мало. Напишем, когда они появятся', 'beta_rejected');
    throw new HttpError(403, 'Для этой почты доступа пока нет. Оставьте заявку на сайте Artifact — мы её рассмотрим', 'beta_none');
}

/** Веб-сеанс позволяет ждать решения после подтверждения почты, но не читать данные. */
function requireLogin(user: User | undefined, clientPlatform: unknown) {
    if (platform(clientPlatform) === 'web' && user && !user.blocked &&
        ['waiting', 'rejected'].includes(betaStatus(user))) return user;
    return requireAccess(user);
}

/** Пользователь с открытым доступом — для данных рабочего пространства (веб-версия). */
export function member(c: Ctx) {
    const { user } = appUser(c);
    if (betaStatus(user) !== 'approved') throw new HttpError(403, 'Доступ к Artifact закрыт', 'beta_' + betaStatus(user));
    return user;
}

function me(user: User) {
    const beta = betaStatus(user);
    const plan = planStatus(user.id);
    return {
        user: { id: user.id, email: user.email, name: user.name, nickname: user.nickname, onboarded: user.onboarded_at !== null },
        beta,
        plan: plan ?? { plan: 'free', until: null },
        license: issueLicense({ sub: user.id, email: user.email, plan: plan?.plan ?? 'free', until: plan?.until ?? null, beta }),
    };
}

api.on('GET', '/v1/license/public-key', (c) => json(c.res, 200, { alg: 'Ed25519', key: publicKeyRaw }));

/**
 * Шаг 1 входа — участникам беты и заявителям, ожидающим доступа в вебе. В письме кнопка «Войти» и код на случай, если удобнее ввести его.
 * `poll` — секрет, с которым приложение ждёт нажатия кнопки (шаг 2а).
 */
api.on('POST', '/v1/auth/request', async (c) => {
    const e = email(c.body.email);
    limit(`code:ip:${c.ip}`, 10, 10 * 60_000);
    // У админа аккаунта может ещё не быть: заявку он не оставлял.
    requireLogin(isAdminEmail(e) ? ensureUser(e) : userByEmail(e), c.body.platform);
    const code = issueCode(e, 'app');
    const device = str(c.body.device, 100);
    const { link, poll } = createLoginLink(e, device, platform(c.body.platform));
    await sendMail(loginMail(e, code, `${config.publicUrl}/auth/${link}`, device));
    json(c.res, 200, { ok: true, poll });
});

/** Вход состоялся: сеанс на устройство. Аккаунт к этому моменту уже есть — его создала заявка. */
function signIn(c: Ctx, e: string) {
    // Доступ могли закрыть, пока человек ждал письмо.
    const user = requireLogin(userByEmail(e), c.body.platform);
    const p = platform(c.body.platform);
    touchUser(user.id, { platform: p, appVersion: str(c.body.appVersion, 40), osVersion: str(c.body.osVersion, 60) }, true);
    const token = createSession('app', user.id, str(c.body.device, 100), p);
    json(c.res, 200, { token, ...me(getUser(user.id)!) });
}

/** Шаг 2а: приложение раз в пару секунд спрашивает, нажали ли кнопку в письме. `{pending: true}` — ещё нет. */
api.on('POST', '/v1/auth/poll', (c) => {
    limit(`poll:ip:${c.ip}`, 600, 10 * 60_000);
    const e = takeLoginLink(str(c.body.poll, 100));
    if (!e) return json(c.res, 200, { pending: true });
    signIn(c, e);
});

/** Шаг 2б: код из письма → токен сессии. */
api.on('POST', '/v1/auth/verify', (c) => {
    const e = email(c.body.email);
    limit(`verify:ip:${c.ip}`, 30, 10 * 60_000);
    verifyCode(e, 'app', str(c.body.code, 10));
    signIn(c, e);
});

api.on('POST', '/v1/auth/logout', (c) => {
    deleteSession(appUser(c).token);
    json(c.res, 200, { ok: true });
});

/**
 * Приложение зовёт раз в день и при старте: статус беты, план и свежий подписанный токен.
 * Сеанс живёт, даже если доступ закрыли: приложение само закрывается по `beta` и откроется, если пустят снова.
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
    requireAccess(user);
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

const yes = (v: unknown) => v === true || v === 'on' || v === '1' || v === 'true';

/**
 * Запись на тест. С токеном — из приложения (почта уже подтверждена).
 * Без токена — анкета на сайте: { email, name, occupation?, comment?, contact?, platform?, consent }; почта подтвердится при первом входе.
 * Поле website — ловушка для ботов: люди его не видят и не заполняют.
 */
api.on('POST', '/v1/beta/apply', (c) => {
    const fields = { platform: platform(c.body.platform), comment: str(c.body.comment, 1000) };
    if (bearer(c.req.headers.authorization)) {
        const { user } = appUser(c);
        const r = applyBeta(user.id, { ...fields, source: 'app' });
        return json(c.res, 200, { status: r.status });
    }
    limit(`apply:ip:${c.ip}`, 5, 60 * 60_000);
    const e = email(c.body.email);
    const name = str(c.body.name, 100);
    if (!name) throw new HttpError(400, 'Как к вам обращаться?');
    if (!yes(c.body.consent)) throw new HttpError(400, 'Нужно согласие на обработку персональных данных');
    if (str(c.body.website, 200)) return json(c.res, 200, { ok: true });
    const user = ensureUser(e, name);
    if (!user.blocked) {
        applyBeta(user.id, { ...fields, occupation: str(c.body.occupation, 200), contact: str(c.body.contact, 100), consent: true, source: 'site' });
    }
    // Сайту не сообщаем статус чужой почты.
    json(c.res, 200, { ok: true });
});
