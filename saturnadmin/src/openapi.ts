import type { Route, Router } from './http.ts';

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

/** Ручные описания: `'METHOD /path'` → краткое описание. */
const DOCS: Record<string, string> = {
    'GET /v1/w/invites': 'Ожидающие приглашения текущего пользователя',
    'POST /v1/w/invites': 'Пригласить участника в пространство',
    'POST /v1/w/invites/:id/respond': 'Принять или отклонить приглашение',
    'POST /v1/w/pages/:id/merge': 'Сохранить страницу трёхсторонним слиянием; 409 edit_conflict при конфликте',
    'GET /v1/w/pages/:id/comments': 'Комментарии страницы',
    'POST /v1/w/pages/:id/comments': 'Добавить комментарий или ответ',
};

const tagOf = (path: string) => TAGS.find(([p]) => path.startsWith(p))?.[1] ?? (path.startsWith('/v1/w/') ? 'Рабочее пространство' : 'API');
const names = (src: string, re: RegExp) => [...new Set([...src.matchAll(re)].map((m) => m[1]))];

function operation(r: Route) {
    const src = r.handler.toString();
    const body = names(src, /\bbody\.(\w+)/g);
    const query = names(src, /searchParams\.get\(\s*['"](\w+)['"]/g);
    const op: Record<string, unknown> = {
        tags: [tagOf(r.path)],
        summary: DOCS[`${r.method} ${r.path}`] ?? `${r.method} ${r.path}`,
        operationId: `${r.method.toLowerCase()}_${r.path.replace(/^\/v1\//, '').replace(/[/:]+/g, '_').replace(/_$/, '')}`,
        parameters: [
            ...r.keys.map((name) => ({ name, in: 'path', required: true, schema: { type: 'string' } })),
            ...query.map((name) => ({ name, in: 'query', required: false, schema: { type: 'string' } })),
        ],
        responses: {
            200: { description: 'Успех', content: { 'application/json': { schema: { type: 'object' } } } },
            400: { $ref: '#/components/responses/Error' }, 401: { $ref: '#/components/responses/Error' },
            403: { $ref: '#/components/responses/Error' }, 404: { $ref: '#/components/responses/Error' },
        },
    };
    if (r.method !== 'GET') {
        op.requestBody = { required: false, content: { 'application/json': { schema: { type: 'object', properties: Object.fromEntries(body.map((k) => [k, {}])) } } } };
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
            securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer' } },
            responses: { Error: { description: 'Ошибка', content: { 'application/json': { schema: { type: 'object', properties: { error: { type: 'string' }, code: { type: 'string' } }, required: ['error'] } } } } },
        },
    };
}
