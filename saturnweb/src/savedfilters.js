// Сохранённые фильтры задач: хранятся в проекте (folder.listViews), видны всем участникам.
// Фильтр: { id, name, description, isDefault, sort, query, filters: { types, statuses, priorities, tag, assignee, from, until } }.
// Применяются в блоке задач (в том числе автоматически при открытии) и в виджете «Своя метрика».
import { useState } from '../vendor/preact-htm.js';
import * as S from './store.js';
import { html, modal } from './ui.js';

export const viewsOf = (project) => project?.listViews || [];

/** Все фильтры всех проектов: [{ project, view }]. */
export const allSavedFilters = () => S.db.folders.filter((f) => f.type === 'project')
  .flatMap((project) => viewsOf(project).map((view) => ({ project, view })));

export const findSavedFilter = (id) => allSavedFilters().find((x) => x.view.id === id) || null;

const q = (v) => `'${String(v ?? '').replace(/'/g, "''")}'`;

const hasValue = (v) => v != null && v !== '' && !(typeof v === 'object' && !v.from && !v.until);
const range = (expr, r) => {
  const c = [];
  if (r.from) c.push(`${expr} >= ${new Date(r.from + 'T00:00:00').getTime()}`);
  if (r.until) { const d = new Date(r.until + 'T00:00:00'); d.setDate(d.getDate() + 1); c.push(`${expr} < ${d.getTime()}`); }
  return c;
};
const like = (expr, v) => `lower(COALESCE(${expr}, '')) LIKE ${q('%' + String(v).toLocaleLowerCase().trim().replace(/[%_]/g, '') + '%')}`;
const same = (expr, v) => (v === 'none' ? `(${expr} IS NULL OR ${expr} = '')` : `${expr} = ${q(v)}`);
const KEY = (a) => `(SELECT f.code FROM folders f WHERE f.id = ${a}.project_id) || '-' || ${a}.number`;

/** Условия поля из «Больше» (автор, даты, текст, версия, свои поля) в SQL по представлению tasks. */
function extraConditions(key, v) {
  if (!hasValue(v)) return [];
  const data = (path) => `json_extract(t.data, '$.${path}')`;
  switch (key) {
    case 'creator': return [same('t.creator', v)];
    case 'due': return range('t.due', v);
    case 'start': return range('t.start', v);
    case 'updated': return range('t.updated', v);
    case 'title': return [like('t.title', v)];
    case 'notes': return [like(data('notes'), v)];
    case 'parent': return [`t.parent_id IN (SELECT p.id FROM tasks p WHERE lower(${KEY('p')} || ' ' || COALESCE(p.title, '')) LIKE ${q('%' + String(v).toLocaleLowerCase().trim().replace(/[%_]/g, '') + '%')})`];
    case 'done': return [v === 'closed' ? 't.done = 1' : 't.done = 0'];
    case 'version': return [same(data('versionId'), v)];
    case 'category': return [same(data('categoryId'), v)];
    default:
      if (!key.startsWith('fields.')) return [];
      return typeof v === 'object' ? range(data('fields.' + key.slice(7).replace(/[^\w-]/g, '')), v) : [like(data('fields.' + key.slice(7).replace(/[^\w-]/g, '')), v)];
  }
}

/**
 * Условия SQL (по представлению tasks, алиас t) для сохранённого фильтра.
 * Фильтр «ждут мою роль» в SQL недоступен и пропускается.
 */
export function filterConditions(id) {
  const found = findSavedFilter(id);
  if (!found) return [];
  const { project, view } = found;
  const f = view.filters || {};
  const c = [`t.project_id = ${q(project.id)}`];
  const list = (expr, values) => c.push(`${expr} IN (${values.map(q).join(',')})`);
  if (f.types?.length) list(`COALESCE(t.type, 'task')`, f.types);
  if (f.statuses?.length) list(`COALESCE(t.status, CASE WHEN t.done = 1 THEN 'done' ELSE 'todo' END)`, f.statuses);
  if (f.priorities?.length) list(`COALESCE(NULLIF(t.priority, ''), 'none')`, f.priorities);
  if (f.tag) c.push(`(t.tags LIKE ${q('%"' + f.tag + '"%')} OR t.tags LIKE ${q('%"#' + f.tag + '"%')})`);
  if (f.assignee === 'none') c.push(`(t.assignee IS NULL OR t.assignee = '')`);
  else if (f.assignee === 'me') c.push(`t.assignee = ${q(S.me()?.id || '')}`);
  else if (f.assignee && f.assignee !== 'roles') c.push(`t.assignee = ${q(f.assignee)}`);
  if (f.from) c.push(`t.created >= ${new Date(f.from + 'T00:00:00').getTime()}`);
  if (f.until) { const d = new Date(f.until + 'T00:00:00'); d.setDate(d.getDate() + 1); c.push(`t.created < ${d.getTime()}`); }
  for (const [key, v] of Object.entries(f.extra || {})) c.push(...extraConditions(key, v));
  const words = (view.query || '').toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);
  for (const w of words) c.push(`lower(t.title) LIKE ${q('%' + w.replace(/[%_]/g, '') + '%')}`);
  return c;
}

/** Краткое описание условий — подсказка в списке фильтров. */
export function filterSummary(view) {
  const f = view.filters || {};
  const n = (f.types?.length || 0) + (f.statuses?.length || 0) + (f.priorities?.length || 0) + (f.tag ? 1 : 0)
    + (f.assignee ? 1 : 0) + (f.from || f.until ? 1 : 0) + (view.query ? 1 : 0)
    + Object.values(f.extra || {}).filter(hasValue).length;
  return n ? `Условий: ${n}` : 'Без условий';
}

/** Окно сохранения/правки фильтра. Возвращает Promise<{ name, description, isDefault } | null>. */
export function saveFilterDialog({ view = null, title = 'Сохранить фильтр' } = {}) {
  return new Promise((resolve) => {
    let done = false;
    modal((close) => {
      const Form = () => {
        const [name, setName] = useState(view?.name || '');
        const [description, setDescription] = useState(view?.description || '');
        const [isDefault, setDefault] = useState(!!view?.isDefault);
        const finish = (v) => { done = true; close(); resolve(v); };
        const submit = (e) => { e.preventDefault(); if (name.trim()) finish({ name: name.trim(), description: description.trim(), isDefault }); };
        return html`<form onSubmit=${submit}>
          <div class="modal-head"><div style="font-weight:600;font-size:15px">${title}</div></div>
          <div class="modal-body col" style="gap:10px">
            <input class="input" placeholder="Название, например «Мои открытые ошибки»" value=${name} onInput=${(e) => setName(e.target.value)} autofocus />
            <textarea class="input" rows="3" placeholder="Описание (необязательно)" value=${description} onInput=${(e) => setDescription(e.target.value)}></textarea>
            <label class="row" style="gap:8px;align-items:center"><input type="checkbox" checked=${isDefault} onChange=${(e) => setDefault(e.target.checked)} />
              <span>Применять при открытии блока задач</span></label>
            <div class="muted small">Фильтр виден всем участникам проекта и доступен в настройках виджета «Своя метрика».</div>
          </div>
          <div class="modal-foot"><button type="button" class="btn" onClick=${() => finish(null)}>Отмена</button>
            <button class="btn primary" disabled=${!name.trim()}>Сохранить</button></div>
        </form>`;
      };
      return html`<${Form} />`;
    }, { onClose: () => { if (!done) resolve(null); } });
  });
}
