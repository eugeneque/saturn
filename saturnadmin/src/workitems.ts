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

interface Workflow {
    initial: string; transitions: Record<string, string[]>; statuses?: string[];
    stageRoles?: Record<string, string[]>; transitionRoles?: Record<string, Record<string, string[]>>;
    rules?: FlowRule[];
}

/**
 * Условие таскфлоу («Если…»): привязано к статусу. Когда задача в этом статусе и выполнены все условия,
 * срабатывают действия — меняют приоритет и/или статус.
 */
export type RuleCondition = { kind: 'stale'; days: number } | { kind: 'priority'; value: string } | { kind: 'overdue' } | { kind: 'unassigned' };
export type RuleAction = { kind: 'priority'; mode: 'up' | 'down' | 'set'; value?: string } | { kind: 'status'; to: string };
export interface FlowRule { id: string; name: string; status: string; conditions: RuleCondition[]; actions: RuleAction[]; pos?: { x: number; y: number } }
export const PRIORITIES = ['none', 'low', 'medium', 'high'];

/** Жизненный цикл каждого типа: из какого статуса в какие можно перейти. */
export const WORKFLOWS: Record<string, Workflow> = {
    epic: { initial: 'planned', transitions: {
        planned: ['progress'], progress: ['done', 'planned'], done: ['progress'],
    } },
    story: { initial: 'todo', transitions: {
        todo: ['progress'], progress: ['done', 'todo'], done: ['progress'],
    } },
    task: { initial: 'todo', transitions: {
        todo: ['progress'], progress: ['done', 'error', 'failed', 'rejected', 'todo'], error: ['progress'],
        done: ['todo'], failed: ['todo'], rejected: ['todo'],
    } },
    defect: { initial: 'new', transitions: {
        new: ['progress', 'rejected'], progress: ['fixed', 'new'], fixed: ['verified', 'progress'],
        verified: ['closed', 'progress'], closed: ['progress'], rejected: ['new'],
    } },
    subtask: { initial: 'todo', transitions: {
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
    testrun: { initial: 'planned', transitions: {
        planned: ['running'], running: ['passed', 'error', 'planned'], passed: ['planned'], error: ['running'],
    } },
    release: { initial: 'planned', transitions: {
        planned: ['progress'], progress: ['released', 'planned'], released: ['progress'],
    } },
};
export const TYPES = Object.keys(WORKFLOWS);
/** Ярус типа в иерархии элементов: сборник → истории → обычные типы → подзадачи. */
export type Tier = 'epic' | 'story' | 'standard' | 'sub';
export const tierOf = (type: string): Tier =>
    type === 'epic' ? 'epic' : type === 'story' ? 'story' : type === 'subtask' ? 'sub' : 'standard';
/**
 * Правило вложенности «сборник — это сборник задач, содержащий истории»: сборник включает истории,
 * история включает задачи и ошибки (в том числе собственные типы проекта), подзадача — лист, входит в обычный тип.
 * Возвращает текст ошибки или null, если вложение разрешено.
 */
export function hierarchyError(parentType: unknown, childType: string): string | null {
    const pt = tierOf(String(parentType || 'task'));
    const ct = tierOf(childType);
    if (ct === 'epic') return 'Сборник не входит в другие элементы';
    if (ct === 'story') return pt === 'epic' ? null : 'История входит в сборник';
    if (ct === 'sub') return pt === 'standard' ? null : 'Подзадача входит в задачу или ошибку';
    if (pt === 'epic') return 'Сборник включает истории';
    if (pt === 'sub') return 'Подзадача не включает другие элементы';
    return null;
}
const statusesIn = (w: Workflow) => [...new Set([w.initial, ...(w.statuses || []), ...Object.keys(w.transitions), ...Object.values(w.transitions).flat()])];
export const statusesOf = (type: string, p: Project | null = null) => statusesIn(workflowOf(p, type));
export const categoryOf = (status: string, p: Project | null = null): StatusCategory =>
    STATUSES[status] || p?.statuses?.find((x) => x.id === status)?.cat || 'queue';
export const knownStatus = (status: string, p: Project | null = null) => !!STATUSES[status] || !!p?.statuses?.some((x) => x.id === status);

/** Типы проекта: встроенные и собственные (со своим значком и путём статусов). */
export const allTypes = (p: Project | null) => [...TYPES, ...(p?.customTypes || []).map((t) => t.id)];
/** Путь статусов типа: назначенный в проекте шаблон пути, иначе встроенный. */
export function workflowOf(p: Project | null, type: string): Workflow {
    const ref = p?.typeConfig?.[type]?.workflow || p?.customTypes?.find((t) => t.id === type)?.workflow;
    const custom = ref ? p?.workflows?.find((w) => w.id === ref) : undefined;
    return custom || WORKFLOWS[type] || WORKFLOWS.task;
}

/** Роли проекта по списку id (удалённые роли пропускаются — ограничение с ними снимается). */
export const rolesById = (p: Project | null, ids: string[] | undefined) => (p?.roles || []).filter((r) => ids?.includes(r.id));
/** Роли, которые работают на этапе (статусе) пути. */
export const stageRolesOf = (p: Project | null, wf: Workflow, status: string) => rolesById(p, wf.stageRoles?.[status]);
/** Роли, которым разрешён переход. */
export const transitionRolesOf = (p: Project | null, wf: Workflow, from: string, to: string) => rolesById(p, wf.transitionRoles?.[from]?.[to]);
export const inRoles = (roles: RoleDef[], user: string | null | undefined) => !!user && roles.some((r) => r.members.includes(user));
const roleNames = (roles: RoleDef[]) => roles.map((r) => `«${r.name}»`).join(', ');

export const RELATIONS = ['relates', 'blocks', 'follows', 'duplicates'];
export const FIELD_KINDS = ['text', 'number', 'date', 'list', 'multi', 'user'];
/** Встроенные поля, которые можно сделать обязательными для типа. */
export const BUILTIN_REQUIRED = ['notes', 'assignee', 'due', 'start', 'priority', 'versionId', 'categoryId', 'parentId'];
/** Ключи настроек проекта, которые меняют только Архитектор и Модераторы. */
export const CONFIG_KEYS = ['roles', 'types', 'fields', 'typeConfig', 'rules', 'webhooks', 'versions', 'categories', 'attributes', 'template', 'statuses', 'workflows', 'customTypes', 'templates'];
/** Значки собственных типов. */
export const TYPE_ICONS = ['square-check', 'bug', 'circle-check', 'flag', 'star', 'zap', 'bookmark', 'code', 'cpu', 'database', 'shield', 'puzzle', 'sparkles', 'triangle-alert', 'scroll', 'package-open', 'user', 'timer', 'layers', 'palette', 'list-checks', 'wand-sparkles', 'blocks'];
const CATEGORIES = ['queue', 'active', 'done', 'closed'];
const ID = /^[a-z][a-z0-9_-]{0,39}$/;
const COLOR = /^#[0-9a-fA-F]{6}$/;

export interface FieldDef { id: string; name: string; kind: string; options?: string[]; types?: string[]; templates?: string[]; required?: boolean }
export interface StatusDef { id: string; name: string; color: string; cat: StatusCategory }
/**
 * Таскфлоу проекта. stageRoles — роли, которые работают на этапе (берут задачу в работу и становятся исполнителями);
 * transitionRoles — роли, которым разрешён переход «из → в». Пустой список — без ограничения.
 */
export interface WorkflowDef extends Workflow {
    id: string; name: string; statuses: string[]; layout?: Record<string, { x: number; y: number }>;
    stageRoles?: Record<string, string[]>; transitionRoles?: Record<string, Record<string, string[]>>;
}
/** Роль проекта (Тестировщик, Аналитик…): участники пространства, которых проект включает в таскфлоу. */
export interface RoleDef { id: string; name: string; color: string; members: string[] }
export interface TypeDef { id: string; name: string; icon: string; color: string; workflow: string }
export interface TemplateDef { id: string; name: string; type: string; title: string; notes: string; priority: string; tags: string[]; values: Record<string, unknown> }
export interface Project {
    id: string; spaceId?: string; types?: string[]; fields?: FieldDef[]; roles?: RoleDef[];
    typeConfig?: Record<string, { required?: string[]; workflow?: string }>;
    statuses?: StatusDef[]; workflows?: WorkflowDef[]; customTypes?: TypeDef[]; templates?: TemplateDef[];
    rules?: { statusOwnerOnly?: boolean; approveModerators?: boolean; restrictedTypes?: string[]; editCreatorOnly?: boolean };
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
    /** Может ли автор правки читать элемент: новая связь возможна только с доступным ему проектом. */
    canRead?: (t: Record<string, any>) => boolean;
    /** Потомки элемента: для проверки иерархии при смене типа. */
    children?: (id: string) => Record<string, any>[];
    /** Участник пространства (для полей «пользователь»). */
    isMember: (id: string) => boolean;
    /** Страница, доступная пользователю: для связи «задача ↔ документация». */
    page?: (id: string) => { spaceId: string } | undefined;
}

const empty = (v: unknown) => v == null || v === '' || (Array.isArray(v) && !v.length);
const s = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

export const enabledTypes = (p: Project | null) => {
    const known = allTypes(p);
    const list = Array.isArray(p?.types) ? p!.types.filter((t) => known.includes(t)) : [];
    return list.length ? list : known;
};
export const fieldsFor = (p: Project | null, type: string, template?: string | null) =>
    (p?.fields || []).filter((f) => (!f.types?.length || f.types.includes(type)) && (!f.templates?.length || (!!template && f.templates.includes(template))));

/** Проверка и нормализация настроек проекта перед сохранением. old — сохранённая запись проекта (для ссылок между настройками). */
export function cleanProjectConfig(data: Record<string, any>, old?: Record<string, any>) {
    const pick = (k: string) => (data[k] !== undefined ? data[k] : old?.[k]);
    const uniq = (label: string) => { const ids = new Set<string>(); return (id: string) => {
        if (!ID.test(id) || ids.has(id)) throw new HttpError(400, `${label}: нужен уникальный латинский идентификатор`);
        ids.add(id);
    }; };
    // Роли проекта: название, цвет и участники. Участники пространства проверяются в workspace.ts.
    if (data.roles !== undefined) {
        if (!Array.isArray(data.roles)) throw new HttpError(400, 'Роли — список');
        const check = uniq('Роль');
        data.roles = data.roles.slice(0, 40).map((r: any) => {
            const id = s(r?.id, 40), name = s(r?.name, 60);
            if (!name) throw new HttpError(400, 'У роли нужно название');
            check(id);
            const members = [...new Set<string>((Array.isArray(r.members) ? r.members : []).map((x: unknown) => s(x, 80)).filter(Boolean))].slice(0, 500);
            return { id, name, color: COLOR.test(r.color) ? r.color : '#4D7CDB', members };
        });
    }
    const roleIds = new Set((pick('roles') || []).map((r: RoleDef) => r.id));
    const roleList = (v: unknown) => [...new Set<string>((Array.isArray(v) ? v : []).map(String))].filter((x) => roleIds.has(x));
    // Собственные статусы — блоки путей со своим названием, цветом и категорией.
    if (data.statuses !== undefined) {
        if (!Array.isArray(data.statuses)) throw new HttpError(400, 'Статусы — список');
        const check = uniq('Статус');
        data.statuses = data.statuses.slice(0, 100).map((x: any) => {
            const id = s(x?.id, 40), name = s(x?.name, 60);
            if (!name) throw new HttpError(400, 'У статуса нужно название');
            if (STATUSES[id]) throw new HttpError(400, `Статус «${name}» совпадает со встроенным`);
            check(id);
            return { id, name, color: COLOR.test(x.color) ? x.color : '#8E8E93', cat: CATEGORIES.includes(x.cat) ? x.cat : 'queue' };
        });
    }
    const statusIds = new Set([...Object.keys(STATUSES), ...(pick('statuses') || []).map((x: StatusDef) => x.id)]);
    // Шаблоны статусов: набор блоков, начальный статус и разрешённые переходы (стрелки на схеме).
    if (data.workflows !== undefined) {
        if (!Array.isArray(data.workflows)) throw new HttpError(400, 'Пути статусов — список');
        const check = uniq('Путь статусов');
        data.workflows = data.workflows.slice(0, 50).map((w: any) => {
            const id = s(w?.id, 40), name = s(w?.name, 80);
            if (!name) throw new HttpError(400, 'У пути статусов нужно название');
            check(id);
            const statuses: string[] = [...new Set<string>((Array.isArray(w.statuses) ? w.statuses : []).map(String))].filter((x) => statusIds.has(x)).slice(0, 40);
            if (!statuses.length) throw new HttpError(400, `В пути «${name}» нет ни одного статуса`);
            const initial = statuses.includes(String(w.initial)) ? String(w.initial) : statuses[0];
            const transitions: Record<string, string[]> = {};
            for (const from of statuses) {
                const to = [...new Set<string>((Array.isArray(w.transitions?.[from]) ? w.transitions[from] : []).map(String))].filter((x) => x !== from && statuses.includes(x));
                if (to.length) transitions[from] = to;
            }
            const layout: Record<string, { x: number; y: number }> = {};
            for (const st of statuses) {
                const pos = w.layout?.[st];
                if (pos && Number.isFinite(Number(pos.x)) && Number.isFinite(Number(pos.y)))
                    layout[st] = { x: Math.max(0, Math.min(4000, Math.round(Number(pos.x)))), y: Math.max(0, Math.min(4000, Math.round(Number(pos.y)))) };
            }
            // Роли этапов и переходов — только существующие роли проекта и только для блоков и стрелок схемы.
            const stageRoles: Record<string, string[]> = {};
            for (const st of statuses) { const r = roleList(w.stageRoles?.[st]); if (r.length) stageRoles[st] = r; }
            const transitionRoles: Record<string, Record<string, string[]>> = {};
            for (const [from, tos] of Object.entries(transitions)) for (const to of tos) {
                const r = roleList(w.transitionRoles?.[from]?.[to]);
                if (r.length) (transitionRoles[from] ||= {})[to] = r;
            }
            return { id, name, initial, statuses, transitions, layout, stageRoles, transitionRoles, rules: cleanRules(w.rules, statuses) };
        });
    }
    const workflowIds = new Set((pick('workflows') || []).map((w: WorkflowDef) => w.id));
    // Собственные типы: название, значок из набора, цвет и путь статусов.
    if (data.customTypes !== undefined) {
        if (!Array.isArray(data.customTypes)) throw new HttpError(400, 'Типы — список');
        const check = uniq('Тип');
        data.customTypes = data.customTypes.slice(0, 30).map((t: any) => {
            const id = s(t?.id, 40), name = s(t?.name, 60);
            if (!name) throw new HttpError(400, 'У типа нужно название');
            if (WORKFLOWS[id]) throw new HttpError(400, `Тип «${name}» совпадает со встроенным`);
            check(id);
            if (!workflowIds.has(String(t.workflow))) throw new HttpError(400, `Выберите путь статусов для типа «${name}»`);
            return { id, name, icon: TYPE_ICONS.includes(t.icon) ? t.icon : TYPE_ICONS[0], color: COLOR.test(t.color) ? t.color : '#1F8A8A', workflow: String(t.workflow) };
        });
    }
    const typeIds = [...TYPES, ...(pick('customTypes') || []).map((t: TypeDef) => t.id)];
    const isType = (t: string) => typeIds.includes(t);
    if (data.types !== undefined) data.types = Array.isArray(data.types) ? [...new Set(data.types.map(String).filter(isType))] : [];
    if (data.templates !== undefined) {
        if (!Array.isArray(data.templates)) throw new HttpError(400, 'Шаблоны — список');
        const check = uniq('Шаблон');
        data.templates = data.templates.slice(0, 60).map((t: any) => {
            const id = s(t?.id, 40), name = s(t?.name, 80);
            if (!name) throw new HttpError(400, 'У шаблона нужно название');
            check(id);
            const type = isType(String(t.type)) ? String(t.type) : 'task';
            const values: Record<string, unknown> = {};
            for (const [k, v] of Object.entries(t.values && typeof t.values === 'object' ? t.values : {}).slice(0, 60)) if (!empty(v)) values[s(k, 40)] = v;
            return { id, name, type, title: s(t.title, 500), notes: s(t.notes, 20000), priority: ['high', 'medium', 'low'].includes(t.priority) ? t.priority : 'none',
                tags: [...new Set((Array.isArray(t.tags) ? t.tags : []).map((x: unknown) => s(x, 60)).filter(Boolean))].slice(0, 20), values };
        });
    }
    const templateIds = new Set((pick('templates') || []).map((t: TemplateDef) => t.id));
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
            const types = Array.isArray(f.types) ? f.types.map(String).filter(isType) : [];
            const templates = Array.isArray(f.templates) ? f.templates.map(String).filter((x: string) => templateIds.has(x)) : [];
            return { id, name, kind, ...(options ? { options } : {}), types, ...(templates.length ? { templates } : {}), required: !!f.required };
        });
    }
    if (data.typeConfig !== undefined) {
        const out: Record<string, { required: string[]; workflow?: string }> = {};
        for (const [type, cfg] of Object.entries(data.typeConfig && typeof data.typeConfig === 'object' ? data.typeConfig : {})) {
            if (!isType(type)) continue;
            const wf = String((cfg as any)?.workflow || '');
            out[type] = { required: (Array.isArray((cfg as any)?.required) ? (cfg as any).required : []).map(String).filter((f: string) => BUILTIN_REQUIRED.includes(f)),
                ...(wf && workflowIds.has(wf) && WORKFLOWS[type] ? { workflow: wf } : {}) };
        }
        data.typeConfig = out;
    }
    if (data.rules !== undefined) {
        const r = data.rules || {};
        data.rules = { statusOwnerOnly: !!r.statusOwnerOnly, approveModerators: !!r.approveModerators,
            editCreatorOnly: !!r.editCreatorOnly,
            restrictedTypes: (Array.isArray(r.restrictedTypes) ? r.restrictedTypes : []).map(String).filter(isType) };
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
/** Проверка условий таскфлоу: только существующие статусы схемы, разумные сроки, не больше 30 условий на путь. */
export function cleanRules(raw: unknown, statuses: string[]): FlowRule[] {
    const seen = new Set<string>();
    const out: FlowRule[] = [];
    for (const r of (Array.isArray(raw) ? raw : []).slice(0, 30)) {
        const id = String(r?.id || '').slice(0, 40);
        if (!ID.test(id) || seen.has(id) || !statuses.includes(String(r?.status))) continue;
        seen.add(id);
        const conditions: RuleCondition[] = [];
        for (const c of (Array.isArray(r.conditions) ? r.conditions : []).slice(0, 6)) {
            if (c?.kind === 'stale') conditions.push({ kind: 'stale', days: Math.max(1, Math.min(3650, Math.round(Number(c.days)) || 7)) });
            else if (c?.kind === 'priority' && PRIORITIES.includes(String(c.value))) conditions.push({ kind: 'priority', value: String(c.value) });
            else if (c?.kind === 'overdue' || c?.kind === 'unassigned') conditions.push({ kind: c.kind });
        }
        const actions: RuleAction[] = [];
        for (const a of (Array.isArray(r.actions) ? r.actions : []).slice(0, 6)) {
            if (a?.kind === 'priority' && ['up', 'down'].includes(a.mode)) actions.push({ kind: 'priority', mode: a.mode });
            else if (a?.kind === 'priority' && a.mode === 'set' && PRIORITIES.includes(String(a.value))) actions.push({ kind: 'priority', mode: 'set', value: String(a.value) });
            else if (a?.kind === 'status' && statuses.includes(String(a.to))) actions.push({ kind: 'status', to: String(a.to) });
        }
        if (!conditions.length || !actions.length) continue;
        const pos = r.pos && Number.isFinite(Number(r.pos.x)) && Number.isFinite(Number(r.pos.y))
            ? { x: Math.max(0, Math.min(4000, Math.round(Number(r.pos.x)))), y: Math.max(0, Math.min(4000, Math.round(Number(r.pos.y)))) } : undefined;
        out.push({ id, name: String(r.name || '').trim().slice(0, 80), status: String(r.status), conditions, actions, ...(pos ? { pos } : {}) });
    }
    return out;
}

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
    if (!allTypes(p).includes(type) && !(old && type === old.type)) throw new HttpError(400, 'Неизвестный тип элемента');
    if (!types.includes(type) && type !== old?.type) throw new HttpError(400, 'Этот тип не используется в проекте');
    next.type = type;
    if (!old && p?.rules?.restrictedTypes?.includes(type) && !ctx.manager) throw new HttpError(403, 'Элементы этого типа создают Архитектор и Модераторы');

    // Смена типа: существующие потомки должны укладываться в иерархию нового типа.
    if (old && old.type !== type && ctx.children) {
        const err = ctx.children(ctx.id).map((k) => hierarchyError(type, String(k.type || 'task'))).find(Boolean);
        if (err) throw new HttpError(400, err);
    }

    // Редактирование только автором: чужой элемент участник не меняет (Архитектор и Модераторы — могут).
    if (old && p?.rules?.editCreatorOnly && !ctx.manager) {
        const creator = old.creator || (Array.isArray(old.history) ? old.history.find((e: any) => e.type === 'created')?.by?.id : undefined);
        // Исполнитель и участники ролей текущего этапа работают с элементом, даже если автор — другой.
        const worker = old.assignee === ctx.actor || inRoles(stageRolesOf(p, workflowOf(p, String(old.type || 'task')), String(old.status)), ctx.actor);
        if (creator && creator !== ctx.actor && !worker) throw new HttpError(403, 'Редактирует только автор элемента, Архитектор или Модератор');
    }

    // Шаблон задачи: подставляет набор полей; удалённый шаблон у старых элементов не мешает.
    const templateId = next.templateId === undefined ? old?.templateId ?? null : next.templateId || null;
    if (templateId && templateId !== old?.templateId && !p?.templates?.some((t) => t.id === templateId)) throw new HttpError(400, 'Шаблон не найден в проекте');
    next.templateId = templateId;

    // Статус: в рамках пути статусов типа (встроенного или собранного в проекте).
    const wf = workflowOf(p, type);
    const allowed = statusesIn(wf);
    const cat = (x: string) => categoryOf(x, p);
    const was = old ? (knownStatus(old.status, p) ? old.status : old.done ? 'done' : 'todo') : null;
    // Клиенты, знающие только флаг done (приложения, чек-листы), меняют его без статуса.
    if (old && (next.status === undefined || next.status === old.status) && typeof next.done === 'boolean' && next.done !== (cat(was!) === 'done')) {
        next.status = next.done ? (allowed.find((x) => cat(x) === 'done') || was) : wf.initial;
    }
    let status = next.status === undefined || next.status === null || next.status === '' ? (old ? was! : wf.initial) : String(next.status);
    if (!knownStatus(status, p)) throw new HttpError(400, 'Неизвестный статус задачи');
    // Статус вне пути (путь типа изменили) остаётся, пока элемент не переведут дальше.
    const stale = old && status === was && old.type === type && !allowed.includes(status);
    if (!allowed.includes(status) && !stale) {
        // Смена типа: статус переводится в начальный нового цикла.
        if (old && old.type !== type) status = wf.initial;
        else if (!old) status = wf.initial;
        else throw new HttpError(400, 'Такого статуса нет у этого типа');
    }
    if (old && status !== was && old.type === type) {
        // У обычных задач и подзадач путь мягкий (чек-листы в приложениях ставят «готово» сразу); у остальных — строго по стрелкам схемы.
        const fromStale = !allowed.includes(was!);
        if (!['task', 'subtask'].includes(type) && !fromStale && !wf.transitions[was!]?.includes(status) && !ctx.manager) throw new HttpError(403, 'Такой переход статуса не разрешён');
        if (p?.rules?.statusOwnerOnly && !ctx.manager) {
            const holder = old.assignee || old.creator || null;
            if (holder && holder !== ctx.actor) throw new HttpError(403, 'Статус меняет только исполнитель элемента, Архитектор или Модератор');
        }
        if (p?.rules?.approveModerators && !ctx.manager && ['done', 'closed'].includes(cat(status)) && !['task', 'subtask'].includes(type))
            throw new HttpError(403, 'Подтверждают и закрывают элементы Архитектор и Модераторы');
        // Переход по ролям: стрелку схемы выполняют только участники назначенных ей ролей.
        // Мягкий путь задач и подзадач (переход без стрелки) в этап, куда ведут только стрелки с ролями, тоже требует роль.
        const arrow = !!wf.transitions[was!]?.includes(status);
        const movers = fromStale ? [] : arrow ? transitionRolesOf(p, wf, was!, status)
            : rolesById(p, [...new Set(Object.values(wf.transitionRoles || {}).flatMap((m) => m[status] || []))]);
        if (movers.length && !ctx.manager && !inRoles(movers, ctx.actor))
            throw new HttpError(403, `Переход «${statusName(was!, p)} → ${statusName(status, p)}» выполняют роли: ${roleNames(movers)}`);
    }
    // Этап с ролями: исполнителем становится участник роли этапа. Задача, попавшая на такой этап, уходит
    // в очередь роли (исполнитель снимается), если прежний исполнитель в роль не входит; взять её может любой участник роли.
    const workers = stageRolesOf(p, wf, status);
    if (workers.length) {
        const moved = !old || status !== was;
        const assigneeSent = next.assignee !== undefined;
        const assignee = assigneeSent ? next.assignee || null : old?.assignee || null;
        if (assignee && !inRoles(workers, assignee)) {
            if (assigneeSent && assignee !== (old?.assignee || null) && !ctx.manager)
                throw new HttpError(403, `На этапе «${statusName(status, p)}» исполнителя выбирают из ролей: ${roleNames(workers)}`);
            if (moved && (!assigneeSent || assignee === (old?.assignee || null))) next.assignee = null;
        }
    }
    next.status = status;
    next.done = cat(status) === 'done';

    // Собственные поля проекта (общие, по типу и поля шаблона).
    const defs = fieldsFor(p, type, templateId);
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
        const mis = hierarchyError(parent.type, type);
        if (mis) throw new HttpError(400, mis);
    }
    next.parentId = parentId;

    // Связи: относится к, блокирует, следует за, дублирует. Между проектами пространства — можно.
    const rels = next.relations === undefined ? old?.relations || [] : next.relations;
    if (!Array.isArray(rels)) throw new HttpError(400, 'Связи — список');
    const seen = new Set<string>();
    // Прежние связи остаются, даже если проект цели стал недоступен; новые — только с доступными автору проектами.
    const hadRel = new Set<string>((old?.relations || []).map((r: any) => `${r?.type}:${r?.to}`));
    next.relations = rels.slice(0, 200).flatMap((r: any) => {
        const kind = String(r?.type), to = String(r?.to || '');
        if (!RELATIONS.includes(kind)) throw new HttpError(400, 'Неизвестный тип связи');
        const key = kind + ':' + to;
        if (!to || seen.has(key)) return [];
        if (to === ctx.id) throw new HttpError(400, 'Элемент нельзя связать с самим собой');
        const target = ctx.task(to);
        // Удалённый элемент: старая связь молча снимается, новая невозможна.
        if (!target && hadRel.has(key)) return [];
        if (!target || target.spaceId !== (next.spaceId ?? old?.spaceId) || (!hadRel.has(key) && ctx.canRead && !ctx.canRead(target))) throw new HttpError(400, 'Связанный элемент не найден');
        seen.add(key);
        return [{ type: kind, to }];
    });

    // Документация: страницы того же пространства, на которые ссылается элемент. Новые ссылки проверяются, прежние остаются.
    const pageLinks = next.pageLinks === undefined ? old?.pageLinks || [] : next.pageLinks;
    if (!Array.isArray(pageLinks)) throw new HttpError(400, 'Ссылки на страницы — список');
    const had = new Set<string>(Array.isArray(old?.pageLinks) ? old!.pageLinks : []);
    next.pageLinks = [...new Set<string>(pageLinks.map(String).filter(Boolean))].slice(0, 100).filter((id) => {
        if (had.has(id)) return true;
        const page = ctx.page?.(id);
        if (!page || page.spaceId !== (next.spaceId ?? old?.spaceId)) throw new HttpError(400, 'Страница не найдена в пространстве элемента');
        return true;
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

const STATUS_NAMES: Record<string, string> = {
    todo: 'К выполнению', progress: 'В работе', done: 'Выполнено', error: 'Ошибки', failed: 'Не выполнено', rejected: 'Отклонено',
    draft: 'Черновик', review: 'На согласовании', approved: 'Утверждено', implemented: 'Реализовано', verified: 'Проверено',
    open: 'Открыт', answered: 'Ответ дан', closed: 'Закрыт', new: 'Новый', fixed: 'Исправлен', planned: 'Запланирован',
    running: 'Выполняется', passed: 'Пройден', released: 'Выпущен',
};
const statusName = (id: string, p: Project | null) => p?.statuses?.find((x) => x.id === id)?.name || STATUS_NAMES[id] || id;

export const BUILTIN_LABELS: Record<string, string> = {
    notes: 'Описание', assignee: 'Исполнитель', due: 'Срок', start: 'Начало', priority: 'Приоритет',
    versionId: 'Версия', categoryId: 'Категория', parentId: 'Родитель', templateId: 'Шаблон', title: 'Название', type: 'Тип', tags: 'Теги', relations: 'Связи', pageLinks: 'Страницы',
};

/** Поля, изменения которых пишутся в историю как «поле: было → стало». */
export const TRACKED = ['title', 'notes', 'type', 'templateId', 'priority', 'tags', 'start', 'parentId', 'versionId', 'categoryId', 'relations', 'pageLinks'];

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
                headers: { 'content-type': 'application/json', 'user-agent': 'Artifact-Webhook', 'x-saturn-event': event, ...(w.secret ? { 'x-saturn-signature': signBody(w.secret, body) } : {}) },
            });
            status = r.status;
        } catch (e: any) { status = e?.name === 'TimeoutError' ? 'timeout' : 'error'; }
        const log = deliveries.get(project!.id) || [];
        log.unshift({ at: Date.now(), event, status });
        deliveries.set(project!.id, log.slice(0, 20));
        return status;
    }));
}
