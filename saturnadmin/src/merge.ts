import { HttpError } from './http.ts';

const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const conflict = (): never => { throw new HttpError(409, 'Одновременные правки одного фрагмента: локальная версия сохранена, требуется разрешить конфликт', 'edit_conflict'); };

// Непересекающиеся изменения строки можно перенести друг относительно друга.
function edit(base: string, value: string) {
    let from = 0;
    while (from < base.length && from < value.length && base[from] === value[from]) from++;
    let end = base.length, endValue = value.length;
    while (end > from && endValue > from && base[end - 1] === value[endValue - 1]) { end--; endValue--; }
    return { from, end, insert: value.slice(from, endValue) };
}
function arrayEdit(base: any[], value: any[]) {
    let from = 0;
    while (from < base.length && from < value.length && equal(base[from], value[from])) from++;
    let end = base.length, endValue = value.length;
    while (end > from && endValue > from && equal(base[end - 1], value[endValue - 1])) { end--; endValue--; }
    return { from, end, insert: value.slice(from, endValue) };
}

/** Строки базы данных и другие списки со стабильными id объединяются так же, как блоки страницы. */
function mergeKeyed(base: any[], local: any[], remote: any[]) {
    const docs = [base, local, remote];
    if (!docs.every(doc => doc.length && doc.every(item => item && typeof item === 'object' && typeof item.id === 'string' && item.id))) return null;
    const maps = docs.map(doc => new Map<string, any>(doc.map(item => [item.id, item])));
    if (maps.some((map, i) => map.size !== docs[i].length)) return conflict();
    const baseIds = base.map(item => item.id);
    const surviving = baseIds.filter(id => maps[1].has(id) && maps[2].has(id));
    const commonOrder = (doc: any[]) => doc.map(item => item.id).filter(id => maps[0].has(id) && surviving.includes(id));
    for (const doc of [local, remote]) if (!equal(commonOrder(doc), surviving)) return conflict();
    const result = new Map<string, any>();
    for (const id of new Set([...maps[0].keys(), ...maps[1].keys(), ...maps[2].keys()])) {
        const value = mergeValue(maps[0].get(id), maps[1].get(id), maps[2].get(id));
        if (value !== undefined) result.set(id, value);
    }
    const order: string[] = [];
    for (const doc of [remote, local]) {
        let last = -1;
        for (const item of doc) {
            const id = item.id;
            if (!result.has(id)) continue;
            const at = order.indexOf(id);
            if (at >= 0) last = at;
            else { order.splice(last + 1, 0, id); last++; }
        }
    }
    return order.map(id => result.get(id));
}

function mergeArray(base: any[], local: any[], remote: any[]): any[] {
    const keyed = mergeKeyed(base, local, remote);
    if (keyed) return keyed;
    // Пока длина не менялась, адреса элементов однозначны: чек-листы и ячейки таблиц можно объединять рекурсивно.
    if (base.length === local.length && base.length === remote.length) return base.map((_, i) => mergeValue(base[i], local[i], remote[i]));
    // Одна вставка/удаление/замена на каждой стороне. Непересекающиеся интервалы и две вставки в одной точке сохраняют обе правки.
    const a = arrayEdit(base, local), b = arrayEdit(base, remote);
    if (a.from === b.from && a.from === a.end && b.from === b.end) return [...base.slice(0, a.from), ...b.insert, ...a.insert, ...base.slice(a.from)];
    if (!(a.end <= b.from || b.end <= a.from)) return conflict();
    const [first, second] = [a, b].sort((x, y) => x.from - y.from);
    return [...base.slice(0, first.from), ...first.insert, ...base.slice(first.end, second.from), ...second.insert, ...base.slice(second.end)];
}

/**
 * Текст правят вживую сразу несколько человек, поэтому одновременная правка одного места не останавливает
 * сохранение конфликтом: обе вставки в одну точку сохраняются (сначала уже сохранённая), а пересекающиеся
 * правки дают более полный вариант фрагмента или оба варианта подряд — набранный текст не теряется.
 */
function mergeText(base: string, local: string, remote: string) {
    const a = edit(base, local), b = edit(base, remote);
    if (a.end <= b.from || b.end <= a.from) {
        // Непересекающиеся правки; две вставки в одну точку — тоже сюда: вставка соавтора первой.
        if (a.from === b.from && a.from === a.end && b.from === b.end) return base.slice(0, a.from) + b.insert + a.insert + base.slice(a.from);
        if (!(a.from === b.from && (a.from === a.end || b.from === b.end))) {
            const [first, second] = [a, b].sort((x, y) => x.from - y.from);
            return base.slice(0, first.from) + first.insert + base.slice(first.end, second.from) + second.insert + base.slice(second.end);
        }
    }
    const from = Math.min(a.from, b.from), end = Math.max(a.end, b.end);
    const part = (e: { from: number; end: number; insert: string }) => base.slice(from, e.from) + e.insert + base.slice(e.end, end);
    const mine = part(a), theirs = part(b);
    const middle = mine.includes(theirs) ? mine : theirs.includes(mine) ? theirs : theirs + mine;
    return base.slice(0, from) + middle + base.slice(end);
}

function mergeValue(base: any, local: any, remote: any): any {
    if (equal(local, base)) return remote;
    if (equal(remote, base) || equal(local, remote)) return local;
    if (typeof base === 'string' && typeof local === 'string' && typeof remote === 'string') return mergeText(base, local, remote);
    if (Array.isArray(base) && Array.isArray(local) && Array.isArray(remote)) return mergeArray(base, local, remote);
    if (base && local && remote && typeof base === 'object' && typeof local === 'object' && typeof remote === 'object' && !Array.isArray(base) && !Array.isArray(local) && !Array.isArray(remote)) {
        const out: Record<string, unknown> = {};
        for (const key of new Set([...Object.keys(base), ...Object.keys(local), ...Object.keys(remote)])) {
            const value = mergeValue(base[key], local[key], remote[key]);
            if (value !== undefined) out[key] = value;
        }
        return out;
    }
    return conflict();
}

export function mergeContent(baseText: string, localText: string, remoteText: string): string {
    if (localText === baseText) return remoteText;
    if (remoteText === baseText || localText === remoteText) return localText;
    let base: any, local: any, remote: any;
    try { base = JSON.parse(baseText || '{"blocks":[]}'); local = JSON.parse(localText || '{"blocks":[]}'); remote = JSON.parse(remoteText || '{"blocks":[]}'); } catch { return conflict(); }
    if (![base, local, remote].every(d => Array.isArray(d?.blocks) && d.blocks.every((b: any) => typeof b?.id === 'string' && b.id))) return conflict();
    const maps = [base, local, remote].map(d => new Map<string, any>(d.blocks.map((b: any) => [b.id, b])));
    if (maps.some((m, i) => m.size !== [base, local, remote][i].blocks.length)) return conflict();
    const baseIds: string[] = base.blocks.map((b: any) => b.id);
    const commonOrder = (doc: any) => doc.blocks.map((b: any) => b.id).filter((id: string) => maps[0].has(id));
    // Параллельные перемещения нельзя безопасно угадать.
    const baseSurviving = baseIds.filter(id => maps[1].has(id) && maps[2].has(id));
    for (const doc of [local, remote]) if (!equal(commonOrder(doc).filter((id: string) => baseSurviving.includes(id)), baseSurviving)) return conflict();
    const result = new Map<string, any>();
    for (const id of new Set([...maps[0].keys(), ...maps[1].keys(), ...maps[2].keys()])) {
        const v = mergeValue(maps[0].get(id), maps[1].get(id), maps[2].get(id));
        if (v !== undefined) result.set(id, v);
    }
    // Новые блоки сохраняются рядом с ближайшим предыдущим общим блоком.
    const order: string[] = [];
    for (const doc of [remote, local]) {
        let last = -1;
        for (const block of doc.blocks) {
            const id = block.id;
            if (!result.has(id)) continue;
            const at = order.indexOf(id);
            if (at >= 0) last = at;
            else { order.splice(last + 1, 0, id); last++; }
        }
    }
    // Обсуждения к тексту (editor/comments.js) объединяются по id, как блоки; ответы — внутри.
    const comments = mergeValue(base.comments ?? [], local.comments ?? [], remote.comments ?? []);
    const out: any = { ...remote, blocks: order.map(id => result.get(id)) };
    if (Array.isArray(comments) && comments.length) out.comments = comments; else delete out.comments;
    return JSON.stringify(out);
}

export function mergePage(base: Record<string, unknown>, patch: Record<string, unknown>, current: Record<string, unknown>) {
    const merged: Record<string, unknown> = {};
    for (const [key, local] of Object.entries(patch)) {
        if (!(key in base) || !(key in current)) { merged[key] = local; continue; }
        if (['spaceId', 'folderId', 'icon', 'cover', 'sort'].includes(key)) {
            if (!equal(local, base[key]) && !equal(current[key], base[key]) && !equal(local, current[key])) conflict();
            merged[key] = equal(local, base[key]) ? current[key] : local;
            continue;
        }
        // Заголовок короткий: при одновременной правке остаётся последний вариант, а не склейка двух.
        if (key === 'title') { merged[key] = equal(local, base[key]) ? current[key] : local; continue; }
        merged[key] = key === 'content' && typeof base[key] === 'string' && typeof local === 'string' && typeof current[key] === 'string'
            ? mergeContent(base[key] as string, local, current[key] as string)
            : mergeValue(base[key], local, current[key]);
    }
    return merged;
}
