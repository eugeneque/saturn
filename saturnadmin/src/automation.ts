import { all } from './db.ts';
import { putRecord, records } from './workspace.ts';
import { PRIORITIES, categoryOf, knownStatus, workflowOf, type FlowRule, type Project, type RuleCondition } from './workitems.ts';

/**
 * Условия таскфлоу («Если задача висит в статусе больше недели — поднять приоритет и перевести в другой статус»).
 * Правило привязано к статусу схемы и срабатывает один раз за пребывание задачи в этом статусе: повторно — только
 * если задача ушла из статуса и вернулась. Действия ведёт сервер: история задачи получает запись «автоматизация».
 */
const DAY = 86_400_000;

const statusOf = (t: Record<string, any>, p: Project) => (knownStatus(t.status, p) ? String(t.status) : t.done ? 'done' : 'todo');

/** Когда задача вошла в текущий статус: последняя смена статуса в истории, иначе создание, иначе правка записи. */
export function enteredAt(t: Record<string, any>): number {
    const h: any[] = Array.isArray(t.history) ? t.history : [];
    for (let i = h.length - 1; i >= 0; i--) if (h[i]?.type === 'status' || h[i]?.type === 'created') return Number(h[i].at) || 0;
    return Number(t.updated) || 0;
}

const today = (now: number) => new Date(now).toISOString().slice(0, 10);

function holds(c: RuleCondition, t: Record<string, any>, since: number, now: number): boolean {
    switch (c.kind) {
        case 'stale': return now - since >= c.days * DAY;
        case 'priority': return (t.priority || 'none') === c.value;
        case 'overdue': return !!t.due && String(t.due).slice(0, 10) < today(now);
        case 'unassigned': return !t.assignee;
    }
}

/** Новое значение приоритета: «выше» и «ниже» двигают по шкале «нет — низкий — средний — высокий». */
export function nextPriority(cur: unknown, mode: 'up' | 'down' | 'set', value?: string): string {
    if (mode === 'set') return PRIORITIES.includes(String(value)) ? String(value) : 'none';
    const i = Math.max(0, PRIORITIES.indexOf(String(cur || 'none')));
    return PRIORITIES[Math.max(0, Math.min(PRIORITIES.length - 1, i + (mode === 'up' ? 1 : -1)))];
}

/** Применяет правило к задаче; возвращает новую запись или null, если менять нечего. */
export function applyRule(rule: FlowRule, t: Record<string, any>, wfStatuses: string[], p: Project): Record<string, any> | null {
    const next = { ...t };
    for (const a of rule.actions) {
        if (a.kind === 'priority') next.priority = nextPriority(next.priority, a.mode, a.value);
        else if (a.kind === 'status' && wfStatuses.includes(a.to) && knownStatus(a.to, p)) next.status = a.to;
    }
    const same = (next.priority || 'none') === (t.priority || 'none') && next.status === t.status;
    return same ? null : next;
}

/** Один проход: проверяет все задачи проектов, у которых в таскфлоу есть условия. Возвращает число сработавших правил. */
export function runAutomations(now = Date.now()): number {
    let fired = 0;
    const rows = all<{ user_id: string; id: string; data: string }>(`SELECT user_id, id, data FROM w_records WHERE kind = 'folder' AND data LIKE '%"conditions"%'`);
    for (const row of rows) {
        const p = { id: row.id, ...JSON.parse(row.data) } as Project & { type?: string };
        if (p.type !== 'project' || !p.workflows?.some((w) => w.rules?.length)) continue;
        for (const t of records(row.user_id, 'task').filter((x) => x.projectId === p.id)) {
            const wf = workflowOf(p, String(t.type || 'task')) as any;
            const status = statusOf(t, p);
            if (!wf.rules?.length || categoryOf(status, p) === 'done') continue;
            const since = enteredAt(t);
            const history: any[] = Array.isArray(t.history) ? t.history : [];
            for (const rule of wf.rules as FlowRule[]) {
                if (rule.status !== status) continue;
                if (history.some((e) => e.type === 'automation' && e.rule === rule.id && Number(e.at) >= since)) continue;
                if (!rule.conditions.every((c) => holds(c, t, since, now))) continue;
                // Условия считаются по запомненной записи; после первого сработавшего правила остальные ждут следующего прохода.
                const next = applyRule(rule, t, wf.statuses, p);
                if (!next) continue;
                const { id: _i, sort: _s, updated: _u, ...data } = next;
                putRecord(row.user_id, 'task', t.id, data, undefined, row.user_id, { id: rule.id, name: rule.name });
                fired++;
                break;
            }
        }
    }
    return fired;
}
