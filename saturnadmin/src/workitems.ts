import { createHmac } from 'node:crypto';
import { HttpError } from './http.ts';

/**
 * Модель рабочих элементов проекта (как в OpenProject): типы со своим жизненным циклом, собственные поля,
 * иерархия «родитель — потомок», типизированные связи, версии и вехи, категории, обязательные поля
 * и правила переходов по ролям. Настройки лежат в записи проекта (folder с type = project), значения — в задаче.
 * Модуль без доступа к базе: всё нужное передаёт workspace.ts, поэтому правила легко проверить в тестах.
 */

/** Категория статуса: очередь, в работе, готово, закрыто без результата. По ней строятся доска, фильтры и флаг done. */
export type StatusCategory = 'queue' | 'active' | 'done' | 'closed';
export const STATUSES: Record<string, StatusCategory> = {
    todo: 'queue', progress: 'active', done: 'done', error: 'active', failed: 'closed', rejected: 'closed',
    draft: 'queue', review: 'active', approved: 'active', implemented: 'active', verified: 'done',
    open: 'queue', answered: 'active', closed: 'done',
    new: 'queue', fixed: 'active',
    planned: 'queue', running: 'active', passed: 'done',
    released: 'done',
};

interface Workflow { initial: string; transitions: Record<string, string[]> }

/** Жизненный цикл каждого типа: из какого статуса в какие можно перейти. */
export const WORKFLOWS: Record<string, Workflow> = {
    task: { initial: 'todo', transitions: {
        todo: ['progress'], progress: ['done', 'error', 'failed', 'rejected', 'todo'], error: ['progress'],
        done: ['todo'], failed: ['todo'], rejected: ['todo'],
    } },
    requirement: { initial: 'draft', transitions: {
        draft: ['review', 'rejected'], review: ['approved', 'draft', 'rejected'], approved: ['implemented', 'draft'],
        implemented: ['verified', 'approved'], verified: ['approved'], rejected: ['draft'],
    } },
    clarification: { initial: 'open', transitions: {
        open: ['answered', 'rejected'], answered: ['closed', 'open'], closed: ['open'], rejected: ['open'],
    } },
    defect: { initial: 'new', transitions: {
        new: ['progress', 'rejected'], progress: ['fixed', 'new'], fixed: ['verified', 'progress'],
        verified: ['closed', 'progress'], closed: ['progress'], rejected: ['new'],
    } },
    testrun: { initial: 'planned', transitions: {
        planned: ['running'], running: ['passed', 'error', 'planned'], passed: ['planned'], error: ['running'],
    } },
    release: { initial: 'planned', transitions: {
        planned: ['progress'], progress: ['released', 'planned'], released: ['progress'],
    } },
};
export const TYPES = Object.keys(WORKFLOWS);
export const statusesOf = (type: string) => {
    const w = WORKFLOWS[type] || WORKFLOWS.task;
    return [...new Set([w.initial, ...Object.keys(w.transitions), ...Object.values(w.transitions).flat()])];
};
export const categoryOf = (status: string): StatusCategory => STATUSES[status] || 'queue';

export const RELATIONS = ['relates', 'blocks', 'follows', 'duplicates'];
export const FIELD_KINDS = ['text', 'number', 'date', 'list', 'multi', 'user'];
/** Встроенные поля, которые можно сделать обязательными для типа. */
export const BUILTIN_REQUIRED = ['notes', 'assignee', 'due', 'start', 'priority', 'versionId', 'categoryId', 'parentId'];
/** Ключи настроек проекта, которые меняют только Архитектор и Модераторы. */
export const CONFIG_KEYS = ['types', 'fields', 'typeConfig', 'rules', 'webhooks', 'versions', 'categories', 'attributes', 'template'];

export interface FieldDef { id: string; name: string; kind: string; options?: string[]; types?: string[]; required?: boolean }
export interface Project {
    id: string; spaceId?: string; types?: string[]; fields?: FieldDef[];
    typeConfig?: Record<string, { required?: string[] }>;
    rules?: { statusOwnerOnly?: boolean; approveModerators?: boolean; restrictedTypes?: string[] };
    versions?: { id: string; name: string; date?: number | null; status?: string }[];
    categories?: { id: string; name: string }[];
    webhooks?: { id: string; url: string; secret?: string; events?: string[]; active?: boolean }[];
}

export interface Ctx {
    id: string;
    actor: string;
    /** Архитектор или Модератор пространства. */
    manager: boolean;
    project: Project | null;
    /** Задачи владельца пространства: для проверки родителя и связей. */
    task: (id: string) => Record<string, any> | undefined;
    /** Участник пространства (для полей «пользователь»). */
    isMember: (id: string) => boolean;
}

const empty = (v: unknown) => v == null || v === '' || (Array.isArray(v) && !v.length);
const s = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

export const enabledTypes = (p: Project | null) => {
    const list = Array.isArray(p?.types) ? p!.types.filter((t) => WORKFLOWS[t]) : [];
    return list.length ? list : TYPES;
};

/** Проверка и нормализация настроек проекта перед сохранением. */
export function cleanProjectConfig(data: Record<string, any>) {
    if (data.types !== undefined) data.types = Array.isArray(data.types) ? [...new Set(data.types.map(String).filter((t: string) => WORKFLOWS[t]))] : [];
    if (data.fields !== undefined) {
        if (!Array.isArray(data.fields)) throw new HttpError(400, 'Поля проекта — список');
        const ids = new Set<string>();
        data.fields = data.fields.slice(0, 60).map((f: any) => {
            const id = s(f?.id, 40), name = s(f?.name, 80), kind = String(f?.kind);
            if (!id || !name || ids.has(id)) throw new HttpError(400, 'У каждого поля нужны уникальный id и название');
            if (!FIELD_KINDS.includes(kind)) throw new HttpError(400, `Неизвестный вид поля «${name}»`);
            ids.add(id);
            const options = kind === 'list' || kind === 'multi' ? [...new Set((Array.isArray(f.options) ? f.options : []).map((o: unknown) => s(o, 120)).filter(Boolean))].slice(0, 100) : undefined;
            if (options && !options.length) throw new HttpError(400, `Добавьте значения списка для поля «${name}»`);
            const types = Array.isArray(f.types) ? f.types.map(String).filter((t: string) => WORKFLOWS[t]) : [];
            return { id, name, kind, ...(options ? { options } : {}), types, required: !!f.required };
        });
    }
    if (data.typeConfig !== undefined) {
        const out: Record<string, { required: string[] }> = {};
        for (const [type, cfg] of Object.entries(data.typeConfig && typeof data.typeConfig === 'object' ? data.typeConfig : {})) {
            if (!WORKFLOWS[type]) continue;
            out[type] = { required: (Array.isArray((cfg as any)?.required) ? (cfg as any).required : []).map(String).filter((f: string) => BUILTIN_REQUIRED.includes(f)) };
        }
        data.typeConfig = out;
    }
    if (data.rules !== undefined) {
        const r = data.rules || {};
        data.rules = { statusOwnerOnly: !!r.statusOwnerOnly, approveModerators: !!r.approveModerators,
            restrictedTypes: (Array.isArray(r.restrictedTypes) ? r.restrictedTypes : []).map(String).filter((t: string) => WORKFLOWS[t]) };
    }
    for (const key of ['versions', 'categories'] as const) {
        if (data[key] === undefined) continue;
        if (!Array.isArray(data[key])) throw new HttpError(400, key === 'versions' ? 'Версии — список' : 'Категории — список');
        const ids = new Set<string>();
        data[key] = data[key].slice(0, 200).map((v: any) => {
            const id = s(v?.id, 40), name = s(v?.name, 120);
            if (!id || !name || ids.has(id)) throw new HttpError(400, key === 'versions' ? 'У версии нужны id и название' : 'У категории нужны id и название');
            ids.add(id);
            return key === 'versions'
                ? { id, name, date: Number.isFinite(Number(v.date)) && v.date ? Number(v.date) : null, start: Number.isFinite(Number(v.start)) && v.start ? Number(v.start) : null,
                    status: ['open', 'locked', 'closed'].includes(v.status) ? v.status : 'open', description: s(v.description, 1000) }
                : { id, name };
        });
    }
    if (data.attributes !== undefined) {
        const a = data.attributes && typeof data.attributes === 'object' ? data.attributes : {};
        data.attributes = { customer: s(a.customer, 200), variant: s(a.variant, 200), description: s(a.description, 2000),
            standards: [...new Set((Array.isArray(a.standards) ? a.standards : []).map((x: unknown) => s(x, 120)).filter(Boolean))].slice(0, 100) };
    }
    if (data.webhooks !== undefined) {
        if (!Array.isArray(data.webhooks)) throw new HttpError(400, 'Вебхуки — список');
        data.webhooks = data.webhooks.slice(0, 20).map((w: any) => {
            const url = s(w?.url, 500);
            let u: URL;
            try { u = new URL(url); } catch { throw new HttpError(400, 'Адрес вебхука должен быть ссылкой http(s)'); }
            if (!['http:', 'https:'].includes(u.protocol)) throw new HttpError(400, 'Адрес вебхука должен быть ссылкой http(s)');
            return { id: s(w.id, 40) || Math.random().toString(36).slice(2, 10), url, secret: s(w.secret, 200), active: w.active !== false,
                events: (Array.isArray(w.events) ? w.events : []).map(String).filter((e: string) => WEBHOOK_EVENTS.includes(e)) };
        });
    }
    if (data.template !== undefined) data.template = !!data.template;
}

/** Изменились ли настройки проекта, доступные только Архитектору и Модераторам. */
export const configChanged = (old: Record<string, any> | undefined, next: Record<string, any>) =>
    CONFIG_KEYS.some((k) => next[k] !== undefined && JSON.stringify(next[k] ?? null) !== JSON.stringify(old?.[k] ?? null));

/**
 * Проверка рабочего элемента перед сохранением: тип, статус по жизненному циклу, права на переход,
 * обязательные поля, значения собственных полей, родитель, связи, версия и категория.
 * old — прежняя запись (undefined для новой), next — присланные данные (меняются на месте).
 */
export function checkWorkItem(old: Record<string, any> | undefined, next: Record<string, any>, ctx: Ctx) {
    const p = ctx.project;
    const types = enabledTypes(p);
    const type = next.type === undefined ? old?.type || 'task' : String(next.type);
    if (!WORKFLOWS[type]) throw new HttpError(400, 'Неизвестный тип элемента');
    if (!types.includes(type) && type !== old?.type) throw new HttpError(400, 'Этот тип не используется в проекте');
    next.type = type;
    if (!old && p?.rules?.restrictedTypes?.includes(type) && !ctx.manager) throw new HttpError(403, 'Элементы этого типа создают Архитектор и Модераторы');

    // Статус: в рамках жизненного цикла типа.
    const wf = WORKFLOWS[type];
    const allowed = statusesOf(type);
    const was = old ? (STATUSES[old.status] ? old.status : old.done ? 'done' : 'todo') : null;
    // Клиенты, знающие только флаг done (приложения, чек-листы), меняют его без статуса.
    if (old && (next.status === undefined || next.status === old.status) && typeof next.done === 'boolean' && next.done !== (categoryOf(was!) === 'done')) {
        next.status = next.done ? (allowed.find((x) => categoryOf(x) === 'done') || 'done') : wf.initial;
    }
    let status = next.status === undefined || next.status === null || next.status === '' ? (old ? was! : wf.initial) : String(next.status);
    if (!STATUSES[status]) throw new HttpError(400, 'Неизвестный статус задачи');
    if (!allowed.includes(status)) {
        // Смена типа: статус переводится в начальный нового цикла.
        if (old && old.type !== type) status = wf.initial;
        else if (!old) status = wf.initial;
        else throw new HttpError(400, 'Такого статуса нет у этого типа');
    }
    if (old && status !== was && old.type === type) {
        // У обычных задач путь мягкий (чек-листы в приложениях ставят «готово» сразу); у остальных — строго по циклу.
        if (type !== 'task' && !wf.transitions[was!]?.includes(status) && !ctx.manager) throw new HttpError(403, 'Такой переход статуса не разрешён');
        if (p?.rules?.statusOwnerOnly && !ctx.manager) {
            const holder = old.assignee || old.creator || null;
            if (holder && holder !== ctx.actor) throw new HttpError(403, 'Статус меняет только исполнитель элемента, Архитектор или Модератор');
        }
        if (p?.rules?.approveModerators && !ctx.manager && ['done', 'closed'].includes(categoryOf(status)) && type !== 'task')
            throw new HttpError(403, 'Подтверждают и закрывают элементы Архитектор и Модераторы');
    }
    next.status = status;
    next.done = categoryOf(status) === 'done';

    // Собственные поля проекта.
    const defs = (p?.fields || []).filter((f) => !f.types?.length || f.types.includes(type));
    const raw = next.fields && typeof next.fields === 'object' ? next.fields : old?.fields || {};
    const fields: Record<string, unknown> = {};
    for (const f of defs) {
        const v = raw[f.id];
        if (empty(v)) continue;
        if (f.kind === 'text') fields[f.id] = String(v).slice(0, 5000);
        else if (f.kind === 'number') { const n = Number(v); if (!Number.isFinite(n)) throw new HttpError(400, `«${f.name}» — число`); fields[f.id] = n; }
        else if (f.kind === 'date') { const n = Number(v); if (!Number.isFinite(n) || n <= 0) throw new HttpError(400, `«${f.name}» — дата`); fields[f.id] = n; }
        else if (f.kind === 'list') { if (!f.options?.includes(String(v))) throw new HttpError(400, `Значение «${v}» не входит в список «${f.name}»`); fields[f.id] = String(v); }
        else if (f.kind === 'multi') {
            const list = [...new Set((Array.isArray(v) ? v : [v]).map(String))];
            const bad = list.find((x) => !f.options?.includes(x));
            if (bad) throw new HttpError(400, `Значение «${bad}» не входит в список «${f.name}»`);
            fields[f.id] = list;
        } else if (f.kind === 'user') { if (!ctx.isMember(String(v))) throw new HttpError(400, `«${f.name}»: выберите участника пространства`); fields[f.id] = String(v); }
    }
    next.fields = fields;

    // Иерархия: родитель в том же пространстве, без циклов.
    const parentId = next.parentId === undefined ? old?.parentId ?? null : next.parentId || null;
    if (parentId) {
        const id = ctx.id;
        const parent = ctx.task(String(parentId));
        if (!parent || parent.spaceId !== (next.spaceId ?? old?.spaceId)) throw new HttpError(400, 'Родительский элемент не найден');
        let cur: Record<string, any> | undefined = parent;
        for (let i = 0; cur && i < 100; i++) {
            if (cur.id === id) throw new HttpError(400, 'Элемент нельзя вложить в собственного потомка');
            cur = cur.parentId ? ctx.task(String(cur.parentId)) : undefined;
        }
    }
    next.parentId = parentId;

    // Связи: относится к, блокирует, следует за, дублирует. Между проектами пространства — можно.
    const rels = next.relations === undefined ? old?.relations || [] : next.relations;
    if (!Array.isArray(rels)) throw new HttpError(400, 'Связи — список');
    const seen = new Set<string>();
    next.relations = rels.slice(0, 200).flatMap((r: any) => {
        const kind = String(r?.type), to = String(r?.to || '');
        if (!RELATIONS.includes(kind)) throw new HttpError(400, 'Неизвестный тип связи');
        const key = kind + ':' + to;
        if (!to || seen.has(key)) return [];
        if (to === ctx.id) throw new HttpError(400, 'Элемент нельзя связать с самим собой');
        const target = ctx.task(to);
        if (!target || target.spaceId !== (next.spaceId ?? old?.spaceId)) throw new HttpError(400, 'Связанный элемент не найден');
        seen.add(key);
        return [{ type: kind, to }];
    });

    // Версия и категория — из настроек проекта задачи.
    for (const [key, list, label] of [['versionId', p?.versions, 'Версия'], ['categoryId', p?.categories, 'Категория']] as const) {
        const v = next[key] === undefined ? old?.[key] ?? null : next[key] || null;
        if (v && !(list || []).some((x: any) => x.id === v)) throw new HttpError(400, `${label} не найдена в проекте`);
        next[key] = v;
    }
    const version = next.versionId && p?.versions?.find((v) => v.id === next.versionId);
    if (version && version.status === 'closed' && old?.versionId !== next.versionId) throw new HttpError(400, `Версия «${version.name}» закрыта — новые элементы в неё не добавляются`);

    // Начало работ — для диаграммы Ганта.
    const start = next.start === undefined ? old?.start ?? null : next.start ? Number(next.start) : null;
    if (start != null && !Number.isFinite(start)) throw new HttpError(400, 'Неверная дата начала');
    next.start = start;
    const due = next.due === undefined ? old?.due : next.due;
    if (start && due && Number(due) < start - 86400000) throw new HttpError(400, 'Срок не может быть раньше даты начала');

    // Обязательные поля: проверяются при создании, смене типа и при попытке очистить значение.
    const required = [...(p?.typeConfig?.[type]?.required || []).map((k) => ({ key: k, label: BUILTIN_LABELS[k] || k, get: (x: any) => x?.[k] })),
        ...defs.filter((f) => f.required).map((f) => ({ key: 'fields.' + f.id, label: f.name, get: (x: any) => x?.fields?.[f.id] }))];
    const missing = required.filter((r) => {
        const now = r.key.startsWith('fields.') ? r.get(next) : next[r.key] === undefined ? r.get(old) : next[r.key];
        if (!empty(now) && !(r.key === 'priority' && now === 'none')) return false;
        if (!old || old.type !== type) return true;
        const before = r.get(old);
        return !empty(before) && !(r.key === 'priority' && before === 'none');
    });
    if (missing.length) throw new HttpError(400, `Заполните обязательные поля: ${missing.map((m) => m.label).join(', ')}`);
}

export const BUILTIN_LABELS: Record<string, string> = {
    notes: 'Описание', assignee: 'Исполнитель', due: 'Срок', start: 'Начало', priority: 'Приоритет',
    versionId: 'Версия', categoryId: 'Категория', parentId: 'Родитель', title: 'Название', type: 'Тип', tags: 'Теги', relations: 'Связи',
};

/** Поля, изменения которых пишутся в историю как «поле: было → стало». */
export const TRACKED = ['title', 'notes', 'type', 'priority', 'tags', 'start', 'parentId', 'versionId', 'categoryId', 'relations'];

/** События истории по каждому полю (кроме тех, что история уже пишет отдельно: статус, исполнитель, проект, срок). */
export function fieldChanges(old: Record<string, any>, next: Record<string, any>) {
    const out: { field: string; from: unknown; to: unknown }[] = [];
    const norm = (v: unknown) => (empty(v) || v === 'none' ? null : v);
    for (const k of TRACKED) {
        const a = norm(old[k]), b = norm(next[k]);
        if (JSON.stringify(a) !== JSON.stringify(b)) out.push({ field: k, from: clip(a), to: clip(b) });
    }
    const keys = new Set([...Object.keys(old.fields || {}), ...Object.keys(next.fields || {})]);
    for (const k of keys) {
        const a = norm(old.fields?.[k]), b = norm(next.fields?.[k]);
        if (JSON.stringify(a) !== JSON.stringify(b)) out.push({ field: 'fields.' + k, from: clip(a), to: clip(b) });
    }
    return out;
}
const clip = (v: unknown) => (typeof v === 'string' && v.length > 600 ? v.slice(0, 600) + '…' : v);

// MARK: - Вебхуки

export const WEBHOOK_EVENTS = ['task.created', 'task.updated', 'task.status', 'task.deleted', 'task.comment'];

/** Тело запроса подписывается HMAC-SHA256 секретом вебхука: заголовок X-Saturn-Signature: sha256=<hex>. */
export function signBody(secret: string, body: string) {
    return 'sha256=' + createHmac('sha256', secret).update(body).digest('hex');
}

const deliveries = new Map<string, { at: number; event: string; status: number | string }[]>();
export const webhookLog = (projectId: string) => deliveries.get(projectId) || [];

/** Отправка события во внешние системы. Не блокирует сохранение: ошибки только попадают в журнал доставок. */
export function deliver(project: Project | null, event: string, payload: Record<string, unknown>, only?: string) {
    const hooks = (project?.webhooks || []).filter((w) => (only ? w.id === only : w.active !== false && (!w.events?.length || w.events.includes(event))));
    return Promise.all(hooks.map(async (w) => {
        const body = JSON.stringify({ event, at: Date.now(), project: { id: project!.id }, ...payload });
        let status: number | string;
        try {
            const r = await fetch(w.url, {
                method: 'POST', body, signal: AbortSignal.timeout(5000),
                headers: { 'content-type': 'application/json', 'user-agent': 'Saturn-Webhook', 'x-saturn-event': event, ...(w.secret ? { 'x-saturn-signature': signBody(w.secret, body) } : {}) },
            });
            status = r.status;
        } catch (e: any) { status = e?.name === 'TimeoutError' ? 'timeout' : 'error'; }
        const log = deliveries.get(project!.id) || [];
        log.unshift({ at: Date.now(), event, status });
        deliveries.set(project!.id, log.slice(0, 20));
        return status;
    }));
}
