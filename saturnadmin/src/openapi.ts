import type { Route, Router } from './http.ts';
import { DOCS, SCHEMAS } from './openapi-docs.ts';

/**
 * OpenAPI 3.1 из реестра маршрутов. Пути, методы и параметры пути берутся из регистрации `router.on(...)`;
 * поля тела (`c.body.x`) и параметры запроса (`searchParams.get('x')`) — из исходного текста обработчика.
 * Типы полей в коде не объявлены, поэтому схемы свободные: описания и типы дописываются в `DOCS`.
 */
const TAGS: [string, string][] = [
    ['/v1/w/files', 'Файлы'], ['/v1/f/', 'Файлы'], ['/v1/w/pages', 'Страницы'], ['/v1/w/spaces', 'Пространства'],
    ['/v1/w/projects', 'Проекты'], ['/v1/w/tasks', 'Задачи'], ['/v1/w/items', 'Задачи'], ['/v1/w/workitems', 'Задачи'],
    ['/v1/w/comments', 'Комментарии'], ['/v1/w/notifications', 'Уведомления'], ['/v1/w/invites', 'Приглашения'],
    ['/v1/mcp', 'MCP'],
];

const tagOf = (path: string) => TAGS.find(([p]) => path.startsWith(p))?.[1] ?? (path.startsWith('/v1/w/') ? 'Рабочее пространство' : 'API');
const names = (src: string, re: RegExp) => [...new Set([...src.matchAll(re)].map((m) => m[1]))];

const errorResponse = (description: string) => ({ description, content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } });
const ERRORS: Record<number, string> = { 400: 'Неверный запрос', 401: 'Нет входа или токен недействителен', 403: 'Нет прав', 404: 'Не найдено' };

function operation(r: Route) {
    const src = r.handler.toString();
    const doc = DOCS[`${r.method} ${r.path}`];
    const body = names(src, /\bbody\.(\w+)/g);
    const query = doc?.query ?? names(src, /searchParams\.get\(\s*['"](\w+)['"]/g).map((name) => ({ name, description: '', required: false }));
    const errors = { ...ERRORS, ...(doc?.errors ?? {}) };
    if (doc?.public) delete errors[401];
    const status = doc?.status ?? 200;
    const op: Record<string, unknown> = {
        tags: [doc?.tag ?? tagOf(r.path)],
        summary: doc?.summary ?? `${r.method} ${r.path}`,
        ...(doc?.description ? { description: doc.description } : {}),
        operationId: `${r.method.toLowerCase()}_${r.path.replace(/^\/v1\//, '').replace(/[/:]+/g, '_').replace(/_$/, '')}`,
        parameters: [
            ...r.keys.map((name) => ({ name, in: 'path', required: true, schema: { type: 'string' } })),
            ...query.map((q) => ({ name: q.name, in: 'query', required: !!q.required, ...(q.description ? { description: q.description } : {}), schema: (q as { schema?: object }).schema ?? { type: 'string' } })),
        ],
        responses: {
            [status]: { description: 'Успех', content: { 'application/json': { schema: doc?.response ?? { type: 'object' } } } },
            ...Object.fromEntries(Object.entries(errors).map(([code, text]) => [code, errorResponse(text)])),
        },
        ...(doc?.public ? { security: [] } : {}),
        ...(doc ? {} : { 'x-undocumented': true }),
    };
    if (r.method !== 'GET' && (doc?.body || body.length)) {
        op.requestBody = { required: !!doc?.body, content: { 'application/json': { schema: doc?.body ?? { type: 'object', properties: Object.fromEntries(body.map((k) => [k, {}])) } } } };
    }
    return op;
}

export function openApiSpec(routers: Router[]) {
    const paths: Record<string, Record<string, unknown>> = {};
    for (const router of routers) {
        for (const r of router.routes) {
            const key = r.path.replace(/:(\w+)/g, '{$1}');
            (paths[key] ??= {})[r.method.toLowerCase()] = operation(r);
        }
    }
    return {
        openapi: '3.1.0',
        info: { title: 'Saturn API', version: '1.0.0', description: 'Схема собирается автоматически из зарегистрированных маршрутов сервера.' },
        servers: [{ url: '/' }],
        security: [{ bearerAuth: [] }],
        paths: Object.fromEntries(Object.entries(paths).sort(([a], [b]) => a.localeCompare(b))),
        components: {
            securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', description: 'Токен сеанса приложения или сервисный токен sat_… из POST /v1/w/service-tokens' } },
            schemas: SCHEMAS,
        },
    };
}
