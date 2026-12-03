// Рабочие элементы проекта (по образцу OpenProject): типы со своим жизненным циклом, собственные поля,
// иерархия и типизированные связи, версии, категории, сохранённые фильтры с группировкой, таблица с экспортом
// (CSV, Excel, PDF). Диаграмма Ганта и прогноз — в src/planning.js. Правила проверяет сервер (saturnadmin/src/workitems.ts) — здесь их зеркало для интерфейса.
import { useEffect, useState } from '../vendor/preact-htm.js';
import { api } from './api.js';
import * as S from './store.js';
import { confirmBox, html, Icon, menu, popover, promptBox, toast, Toggle } from './ui.js';
import * as WF from './workflows.js';
import * as D from './settingsdraft.js';
import * as U from './settingsui.js';

// MARK: - Справочники

export const TYPES = {
  epic: { title: 'Сборник', plural: 'Сборники', icon: 'zap', color: 'var(--indigo)' },
  story: { title: 'История', plural: 'Истории', icon: 'bookmark', color: 'var(--green)' },
  task: { title: 'Задача', plural: 'Задачи', icon: 'square-check', color: 'var(--teal)' },
  defect: { title: 'Ошибка', plural: 'Ошибки', icon: 'bug', color: 'var(--red)' },
  subtask: { title: 'Подзадача', plural: 'Подзадачи', icon: 'blocks', color: 'var(--cyan)' },
  requirement: { title: 'Требование', plural: 'Требования', icon: 'scroll', color: 'var(--blue)' },
  clarification: { title: 'Запрос уточнения', plural: 'Запросы уточнения', icon: 'message-circle-question', color: 'var(--indigo)' },
  testrun: { title: 'Тест-прогон', plural: 'Тест-прогоны', icon: 'badge-check', color: 'var(--green)' },
  release: { title: 'Релиз', plural: 'Релизы', icon: 'package-open', color: 'var(--orange)' },
};
export const TYPE_IDS = Object.keys(TYPES);

/** Все статусы: категория (очередь, в работе, готово, закрыто) задаёт колонку доски и флаг done. */
export const STATUS = {
  todo: { title: 'К выполнению', color: 'var(--muted)', cat: 'queue' },
  progress: { title: 'В работе', color: 'var(--orange)', cat: 'active' },
  done: { title: 'Выполнено', color: 'var(--green)', cat: 'done' },
  error: { title: 'Ошибки', color: 'var(--red)', cat: 'active' },
  failed: { title: 'Не выполнено', color: 'var(--gray)', cat: 'closed' },
  rejected: { title: 'Отклонено', color: 'var(--gray)', cat: 'closed' },
  draft: { title: 'Черновик', color: 'var(--muted)', cat: 'queue' },
  review: { title: 'На согласовании', color: 'var(--indigo)', cat: 'active' },
  approved: { title: 'Утверждено', color: 'var(--cyan)', cat: 'active' },
  implemented: { title: 'Реализовано', color: 'var(--orange)', cat: 'active' },
  verified: { title: 'Проверено', color: 'var(--green)', cat: 'done' },
  open: { title: 'Открыт', color: 'var(--muted)', cat: 'queue' },
  answered: { title: 'Ответ дан', color: 'var(--cyan)', cat: 'active' },
  closed: { title: 'Закрыт', color: 'var(--green)', cat: 'done' },
  new: { title: 'Новый', color: 'var(--muted)', cat: 'queue' },
  fixed: { title: 'Исправлен', color: 'var(--cyan)', cat: 'active' },
  planned: { title: 'Запланирован', color: 'var(--muted)', cat: 'queue' },
  running: { title: 'Выполняется', color: 'var(--orange)', cat: 'active' },
  passed: { title: 'Пройден', color: 'var(--green)', cat: 'done' },
  released: { title: 'Выпущен', color: 'var(--green)', cat: 'done' },
};
/** У тест-прогона «Ошибки» читается как «Провален». */
const STATUS_BY_TYPE = { testrun: { error: 'Провален' } };
export const CATEGORIES = { queue: 'Очередь', active: 'В работе', done: 'Готово', closed: 'Закрыто без результата' };
const CAT_ICON = { queue: 'rotate-cw', active: 'play', done: 'circle-check', closed: 'x' };
/** Значки собственных типов (тот же набор проверяет сервер). */
export const TYPE_ICONS = ['square-check', 'bug', 'blocks', 'circle-check', 'flag', 'star', 'zap', 'bookmark', 'code', 'cpu', 'database', 'shield', 'puzzle', 'sparkles', 'triangle-alert', 'scroll', 'package-open', 'user', 'timer', 'layers', 'palette', 'list-checks', 'wand-sparkles'];
export const COLORS = ['var(--teal)', 'var(--blue)', 'var(--indigo)', 'var(--red)', 'var(--green)', 'var(--orange)', 'var(--orange)', 'var(--cyan)', '#D6409F', 'var(--gray)'];

/** Проект задачи и поиск собственных типов и статусов: сначала в проекте, затем во всех проектах (id уникальны). */
const projOf = (t) => (t?.projectId ? S.folder(t.projectId) : null);
const projects = () => S.db.folders.filter((f) => f.type === 'project');
const findIn = (key, id, p) => (p?.[key] || []).find((x) => x.id === id) || projects().flatMap((f) => f[key] || []).find((x) => x.id === id);
export const customType = (p, id) => (TYPES[id] || !id ? null : findIn('customTypes', id, p));
const customStatus = (s, p) => (STATUS[s] || !s ? null : findIn('statuses', s, p));

/** Описание типа: встроенный, собственный проекта или удалённый. */
export function typeMeta(id, p) {
  if (TYPES[id]) return TYPES[id];
  const c = customType(p, id);
  return c ? { title: c.name, plural: c.name, icon: c.icon, color: c.color, custom: true } : { title: 'Тип удалён', plural: 'Тип удалён', icon: 'circle', color: 'var(--gray)' };
}
/** Описание статуса: название, цвет и категория. */
export function statusMeta(s, p) {
  if (STATUS[s]) return STATUS[s];
  const c = customStatus(s, p);
  return c ? { title: c.name, color: c.color, cat: c.cat, custom: true } : { title: s || '—', color: 'var(--muted)', cat: 'queue' };
}
export const statusColor = (s, p) => statusMeta(s, p).color;
export const statusTitle = (s, type, p) => STATUS_BY_TYPE[type]?.[s] || statusMeta(s, p).title;
export const allTypes = (p) => [...TYPE_IDS, ...(p?.customTypes || []).map((x) => x.id)];
export const typeOf = (t) => (TYPES[t?.type] || customType(projOf(t), t?.type) ? t.type : 'task');
export const statusOf = (t) => (STATUS[t?.status] || customStatus(t?.status, projOf(t)) ? t.status : t?.done ? 'done' : 'todo');
export const categoryOf = (t) => statusMeta(statusOf(t), projOf(t)).cat || 'queue';
export const isOpen = (t) => ['queue', 'active'].includes(categoryOf(t));

/** Ярус типа в иерархии элементов: сборник → истории → обычные типы → подзадачи. */
export const tierOf = (type) => (type === 'epic' ? 'epic' : type === 'story' ? 'story' : type === 'subtask' ? 'sub' : 'standard');
/**
 * Правило вложенности (зеркало серверного): сборник — сборник задач, содержащий истории; история включает
 * задачи и ошибки, в том числе собственные типы проекта; подзадача — лист и входит в обычный тип.
 * Возвращает текст ошибки или null, если вложение разрешено.
 */
export const hierarchyError = (parentType, childType) => {
  const pt = tierOf(parentType || 'task');
  const ct = tierOf(childType);
  if (ct === 'epic') return 'Сборник не входит в другие элементы';
  if (ct === 'story') return pt === 'epic' ? null : 'История входит в сборник';
  if (ct === 'sub') return pt === 'standard' ? null : 'Подзадача входит в задачу или ошибку';
  if (pt === 'epic') return 'Сборник включает истории';
  if (pt === 'sub') return 'Подзадача не включает другие элементы';
  return null;
};

const T = (to, label, icon, primary) => ({ to, label, icon, primary });
/** Жизненный цикл: разрешённые переходы из каждого статуса. Первый — основной. */
export const WORKFLOWS = {
  epic: { initial: 'planned', transitions: {
    planned: [T('progress', 'Взять в работу', 'play', true)],
    progress: [T('done', 'Выполнен', 'circle-check', true), T('planned', 'Вернуть в план', 'rotate-cw')],
    done: [T('progress', 'Вернуть в работу', 'rotate-cw')],
  } },
  story: { initial: 'todo', transitions: {
    todo: [T('progress', 'Взять в работу', 'play', true)],
    progress: [T('done', 'Выполнена', 'circle-check', true), T('todo', 'Вернуть в очередь', 'rotate-cw')],
    done: [T('progress', 'Переоткрыть', 'rotate-cw')],
  } },
  task: { initial: 'todo', transitions: {
    todo: [T('progress', 'Взять в работу', 'play', true)],
    progress: [T('done', 'Выполнено', 'circle-check', true), T('error', 'Ошибки', 'triangle-alert'), T('failed', 'Не выполнено', 'x'),
      T('rejected', 'Отклонено', 'hand'), T('todo', 'Вернуть в очередь', 'rotate-cw')],
    error: [T('progress', 'Взять в работу', 'play', true)],
    done: [T('todo', 'Переоткрыть', 'rotate-cw')], failed: [T('todo', 'Переоткрыть', 'rotate-cw')], rejected: [T('todo', 'Переоткрыть', 'rotate-cw')],
  } },
  subtask: { initial: 'todo', transitions: {
    todo: [T('progress', 'Взять в работу', 'play', true)],
    progress: [T('done', 'Выполнено', 'circle-check', true), T('error', 'Ошибки', 'triangle-alert'), T('failed', 'Не выполнено', 'x'),
      T('rejected', 'Отклонено', 'hand'), T('todo', 'Вернуть в очередь', 'rotate-cw')],
    error: [T('progress', 'Взять в работу', 'play', true)],
    done: [T('todo', 'Переоткрыть', 'rotate-cw')], failed: [T('todo', 'Переоткрыть', 'rotate-cw')], rejected: [T('todo', 'Переоткрыть', 'rotate-cw')],
  } },
  requirement: { initial: 'draft', transitions: {
    draft: [T('review', 'На согласование', 'send', true), T('rejected', 'Отклонить', 'hand')],
    review: [T('approved', 'Утвердить', 'badge-check', true), T('draft', 'Вернуть на доработку', 'rotate-cw'), T('rejected', 'Отклонить', 'hand')],
    approved: [T('implemented', 'Реализовано', 'circle-check', true), T('draft', 'Вернуть в черновик', 'rotate-cw')],
    implemented: [T('verified', 'Подтвердить проверку', 'badge-check', true), T('approved', 'Вернуть в утверждённые', 'rotate-cw')],
    verified: [T('approved', 'Переоткрыть', 'rotate-cw')], rejected: [T('draft', 'Вернуть в черновик', 'rotate-cw')],
  } },
  clarification: { initial: 'open', transitions: {
    open: [T('answered', 'Ответ дан', 'reply', true), T('rejected', 'Отклонить', 'hand')],
    answered: [T('closed', 'Закрыть', 'circle-check', true), T('open', 'Переоткрыть', 'rotate-cw')],
    closed: [T('open', 'Переоткрыть', 'rotate-cw')], rejected: [T('open', 'Переоткрыть', 'rotate-cw')],
  } },
  defect: { initial: 'new', transitions: {
    new: [T('progress', 'Взять в работу', 'play', true), T('rejected', 'Отклонить', 'hand')],
    progress: [T('fixed', 'Исправлено', 'circle-check', true), T('new', 'Вернуть в новые', 'rotate-cw')],
    fixed: [T('verified', 'Проверено', 'badge-check', true), T('progress', 'Не исправлено', 'triangle-alert')],
    verified: [T('closed', 'Закрыть', 'circle-check', true), T('progress', 'Вернуть в работу', 'rotate-cw')],
    closed: [T('progress', 'Переоткрыть', 'rotate-cw')], rejected: [T('new', 'Вернуть в новые', 'rotate-cw')],
  } },
  testrun: { initial: 'planned', transitions: {
    planned: [T('running', 'Запустить', 'play', true)],
    running: [T('passed', 'Пройден', 'circle-check', true), T('error', 'Провален', 'triangle-alert'), T('planned', 'Вернуть в план', 'rotate-cw')],
    passed: [T('planned', 'Повторить', 'rotate-cw')], error: [T('running', 'Перезапустить', 'play', true)],
  } },
  release: { initial: 'planned', transitions: {
    planned: [T('progress', 'Начать подготовку', 'play', true)],
    progress: [T('released', 'Выпустить', 'package-open', true), T('planned', 'Вернуть в план', 'rotate-cw')],
    released: [T('progress', 'Вернуть в подготовку', 'rotate-cw')],
  } },
};
/** Путь статусов типа в проекте: шаблон пути, назначенный типу, иначе встроенный цикл. */
export function workflowOf(type, p) {
  const ref = p?.typeConfig?.[type]?.workflow || customType(p, type)?.workflow;
  const w = ref && (p?.workflows || []).find((x) => x.id === ref);
  if (!w) return WORKFLOWS[type] || WORKFLOWS.task;
  return { custom: true, id: w.id, name: w.name, initial: w.initial, statuses: w.statuses, stageRoles: w.stageRoles || {}, transitionRoles: w.transitionRoles || {},
    transitions: Object.fromEntries(w.statuses.map((from) => [from, (w.transitions?.[from] || []).map((to, i) => T(to, statusTitle(to, type, p), CAT_ICON[statusMeta(to, p).cat], i === 0))])) };
}
export const initialOf = (type, p) => workflowOf(type, p).initial;
export function transitionsOf(t) {
  const p = projOf(t), type = typeOf(t), w = workflowOf(type, p), s = statusOf(t);
  // Статус вне пути (путь поменяли) — можно перейти в любой статус пути.
  if (w.custom && !w.statuses.includes(s)) return w.statuses.map((to, i) => T(to, statusTitle(to, type, p), CAT_ICON[statusMeta(to, p).cat], i === 0));
  return w.transitions[s] || [];
}
export const canMove = (t, to) => transitionsOf(t).some((x) => x.to === to);

// MARK: - Роли проекта

/** Роли проекта (Тестировщики, Аналитики…) с участниками; удалённые роли в таскфлоу пропускаются. */
export const rolesOf = (p) => p?.roles || [];
export const rolesBy = (p, ids) => rolesOf(p).filter((r) => (ids || []).includes(r.id));
export const inRoles = (roles, id) => !!id && roles.some((r) => (r.members || []).includes(id));
export const roleNames = (roles) => roles.map((r) => `«${r.name}»`).join(', ');
/** Роли, которые работают на этапе: берут задачу в работу и бывают её исполнителями. */
export const stageRolesFor = (p, type, status) => rolesBy(p, workflowOf(type, p).stageRoles?.[status]);
export const stageRoles = (t) => stageRolesFor(projOf(t), typeOf(t), statusOf(t));
/** Мои роли в проекте. */
export const myRoles = (p) => rolesOf(p).filter((r) => (r.members || []).includes(S.me()?.id));
/** Роли, которым разрешён переход задачи в статус to (как проверяет сервер: стрелка или мягкий путь задач). */
export function transitionRoles(t, to) {
  const p = projOf(t), w = workflowOf(typeOf(t), p), s = statusOf(t);
  if (!w.custom || !w.statuses.includes(s)) return [];
  if ((w.transitions[s] || []).some((x) => x.to === to)) return rolesBy(p, w.transitionRoles?.[s]?.[to]);
  return rolesBy(p, [...new Set(Object.values(w.transitionRoles || {}).flatMap((m) => m[to] || []))]);
}
/** Почему мне нельзя перевести задачу в статус to (пустая строка — можно). Архитектор и Модераторы не ограничены. */
export function moveBlock(t, to) {
  const roles = transitionRoles(t, to);
  if (!roles.length || inRoles(roles, S.me()?.id) || isManager(S.space(t.spaceId))) return '';
  return `Этот переход выполняют роли: ${roleNames(roles)}`;
}
/** Перевод задачи: на этапе с ролями исполнитель не из роли снимается — задача попадает в очередь роли. */
export function moveTask(t, to) {
  const why = moveBlock(t, to);
  if (why) return toast(why, true);
  const roles = stageRolesFor(projOf(t), typeOf(t), to);
  S.updateTask(t.id, { status: to, ...(roles.length && t.assignee && !inRoles(roles, t.assignee) ? { assignee: null } : {}) });
}
/** Могу ли я взять задачу в работу на текущем этапе: я в роли этапа и ещё не исполнитель. */
export const canTake = (t) => { const roles = stageRoles(t); return roles.length > 0 && inRoles(roles, S.me()?.id) && t.assignee !== S.me()?.id; };
/** Задача ждёт мою роль: открыта, этап с моей ролью и исполнителя нет (или это я). */
export const forMyRoles = (t) => isOpen(t) && inRoles(stageRoles(t), S.me()?.id) && (!t.assignee || t.assignee === S.me()?.id);
export const statusesOfType = (type, p) => {
  const w = workflowOf(type, p);
  return w.custom ? w.statuses : [...new Set([w.initial, ...Object.keys(w.transitions)])];
};

/** Связи и их обратные подписи (как видит связь второй элемент). */
export const RELATIONS = {
  relates: { title: 'Относится к', back: 'Относится к', icon: 'link' },
  blocks: { title: 'Блокирует', back: 'Заблокирован', icon: 'lock-keyhole' },
  follows: { title: 'Следует за', back: 'Предшествует', icon: 'arrow-up-right' },
  duplicates: { title: 'Дублирует', back: 'Дублируется', icon: 'copy' },
};

export const FIELD_KINDS = { text: 'Текст', number: 'Число', date: 'Дата', list: 'Список', multi: 'Множественный выбор', user: 'Пользователь' };
export const BUILTIN = { notes: 'Описание', assignee: 'Исполнитель', due: 'Срок', start: 'Начало', priority: 'Приоритет', versionId: 'Версия', categoryId: 'Категория', parentId: 'Родитель' };

// MARK: - Проект и права

export const enabledTypes = (p) => {
  const known = allTypes(p);
  const list = (p?.types || []).filter((x) => known.includes(x));
  return list.length ? list : known;
};
/** Поля элемента: общие, поля его типа и поля его шаблона. */
export const fieldsFor = (p, type, template) => (p?.fields || []).filter((f) => (!f.types?.length || f.types.includes(type)) && (!f.templates?.length || f.templates.includes(template)));
export const requiredFor = (p, type, template) => [...(p?.typeConfig?.[type]?.required || []), ...fieldsFor(p, type, template).filter((f) => f.required).map((f) => 'fields.' + f.id)];
export const templateOf = (p, id) => (p?.templates || []).find((x) => x.id === id);
export const version = (p, id) => (p?.versions || []).find((v) => v.id === id);
export const category = (p, id) => (p?.categories || []).find((c) => c.id === id);

/** Архитектор (создатель) или Модератор пространства — им доступны настройки проекта. */
export function isManager(space) {
  if (!space) return false;
  if (S.isSpaceOwner(space)) return true;
  const me = S.me()?.id;
  return ['architect', 'moderator'].includes((S.db.members[space.id] || []).find((m) => m.id === me)?.role);
}

const uidShort = () => Math.random().toString(36).slice(2, 10);
const fmtDate = (ms) => (ms ? new Date(ms).toLocaleDateString('ru', { day: 'numeric', month: 'short', year: new Date(ms).getFullYear() === new Date().getFullYear() ? undefined : 'numeric' }) : '');
const isoDate = (ms) => { if (!ms) return ''; const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const fromIso = (s) => { if (!s) return null; const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d, 12).getTime(); };
export const memberName = (space, id) => { const m = (S.db.members[space?.id] || []).find((x) => x.id === id); return m ? m.name || m.email : ''; };

/** Значение поля в читаемом виде — для таблицы, экспорта и истории. */
export function fieldText(f, v, space) {
  if (v == null || v === '' || (Array.isArray(v) && !v.length)) return '';
  if (f.kind === 'date') return fmtDate(Number(v));
  if (f.kind === 'multi') return [].concat(v).join(', ');
  if (f.kind === 'user') return memberName(space, v) || 'Участник';
  return String(v);
}

// MARK: - Значки

export const TypeBadge = ({ t, type, p, label = false, size = 12 }) => {
  const m = typeMeta(type || typeOf(t), p || projOf(t));
  return html`<span class=${'wi-type' + (label ? ' with-label' : '')} style=${{ '--tc': m.color }} title=${m.title}><${Icon} name=${m.icon} size=${size} />${label ? html`<span>${m.title}</span>` : null}</span>`;
};
export const StatusDot = ({ t }) => html`<span class="wi-status"><span class="board-dot" style=${{ background: statusColor(statusOf(t), projOf(t)) }}></span>${statusTitle(statusOf(t), typeOf(t), projOf(t))}</span>`;

// MARK: - Свойства элемента в карточке

const Row = ({ icon, label, children, req }) => html`
  <div class="tp-row">
    <span class="tp-ico"><${Icon} name=${icon} size=${15} /></span>
    <span class="tp-name">${label}${req ? html`<b class="wi-req" title="Обязательное поле">*</b>` : null}</span>
    <div class="tp-val">${children}</div>
  </div>`;
const Btn = ({ onClick, children }) => html`<button class="tp-btn" onClick=${onClick}>${children}<span class="grow"></span><${Icon} name="chevron-down" size=${13} /></button>`;
const Faint = ({ children }) => html`<span class="faint">${children}</span>`;

/** Выбор элемента пространства: поиск по ключу и названию, с фильтром допустимых. */
export function pickItem(anchor, { spaceId, exclude = [], title = 'Найти элемент', accept, onPick }) {
  popover(anchor, (close) => html`<${ItemPicker} spaceId=${spaceId} exclude=${exclude} title=${title} accept=${accept} onPick=${(t) => { close(); onPick(t); }} />`, { width: 340 });
}
function ItemPicker({ spaceId, exclude, title, accept, onPick }) {
  const [q, setQ] = useState('');
  const words = q.toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);
  const list = S.db.tasks.filter((t) => t.spaceId === spaceId && !exclude.includes(t.id)
    && (!accept || accept(t))
    && words.every((w) => `${S.taskKey(t)} ${t.title}`.toLocaleLowerCase().includes(w))).slice(0, 30);
  return html`<div class="col wi-picker">
    <input class="input" autofocus placeholder=${title + ': ключ или название'} aria-label=${title} value=${q} onInput=${(e) => setQ(e.target.value)}
      onKeyDown=${(e) => { if (e.key === 'Enter' && list[0]) onPick(list[0]); }} />
    <div class="wi-picker-list">${list.map((t) => html`<button key=${t.id} class="mi" onClick=${() => onPick(t)}>
      <${TypeBadge} t=${t} /><span class="task-key">${S.taskKey(t)}</span><span class="ellipsis grow">${t.title}</span>
      <span class="muted small">${S.folder(t.projectId)?.code || ''}</span></button>`)}
      ${!list.length ? html`<p class="muted small" style="margin:6px">Ничего не найдено</p>` : null}</div>
  </div>`;
}

/** Тип, родитель, версия, категория, начало и собственные поля проекта — строками свойств в карточке. */
export function WorkProps({ t, space, project, readOnly, patch, afterType = null }) {
  const type = typeOf(t);
  const req = new Set(requiredFor(project, type));
  const parent = t.parentId ? S.taskById(t.parentId) : null;
  const ver = version(project, t.versionId);
  const cat = category(project, t.categoryId);
  const types = enabledTypes(project);
  const children = S.db.tasks.filter((x) => x.parentId === t.id);
  const typeBlockReason = (id) => (parent && hierarchyError(typeOf(parent), id)) || children.map((k) => hierarchyError(id, typeOf(k))).find(Boolean) || '';
  const changeType = (e) => menu(e.currentTarget, types.map((id) => ({ label: typeMeta(id, project).title, icon: typeMeta(id, project).icon, disabled: id === type || !!typeBlockReason(id),
    title: typeBlockReason(id) || undefined,
    action: async () => {
    if (id === type) return;
    const init = initialOf(id, project);
    if (await confirmBox('Сменить тип?', `Статус станет начальным для типа «${typeMeta(id, project).title}»: «${statusTitle(init, id, project)}».`, { ok: 'Сменить', danger: false }))
      patch({ type: id, status: init });
  } })));
  const tpl = templateOf(project, t.templateId);
  return html`
    <${Row} icon=${typeMeta(type, project).icon} label="Тип">
      ${readOnly ? html`<${TypeBadge} t=${t} label />` : html`<${Btn} onClick=${changeType}><${TypeBadge} t=${t} label /></${Btn}>`}
    <//>
    ${afterType}
    <${Row} icon="layers" label="Родитель" req=${req.has('parentId')}>
      ${readOnly ? (parent ? html`<span class="ellipsis">${S.taskKey(parent)} ${parent.title}</span>` : html`<${Faint}>Нет</${Faint}>`)
        : html`<${Btn} onClick=${(e) => {
          const descendants = (id) => S.db.tasks.filter((x) => x.parentId === id).flatMap((x) => [x.id, ...descendants(x.id)]);
          const items = [{ label: 'Выбрать родителя…', icon: 'search', action: () => pickItem(e.target.closest('.tp-btn') || e.target, { spaceId: t.spaceId, exclude: [t.id, ...descendants(t.id)], title: 'Родитель', accept: (x) => !hierarchyError(typeOf(x), type), onPick: (x) => patch({ parentId: x.id }) }) }];
          if (parent) items.push({ label: 'Убрать родителя', icon: 'x', action: () => patch({ parentId: null }) });
          menu(e.currentTarget, items);
        }}>${parent ? html`<span class="ellipsis"><span class="task-key">${S.taskKey(parent)}</span> ${parent.title}</span>` : html`<${Faint}>Нет</${Faint}>`}</${Btn}>`}
    <//>
    ${project?.versions?.length || t.versionId ? html`<${Row} icon="bookmark" label="Версия" req=${req.has('versionId')}>
      ${readOnly ? (ver ? ver.name : html`<${Faint}>Не указана</${Faint}>`) : html`<${Btn} onClick=${(e) => menu(e.currentTarget, [
        ...(project?.versions || []).filter((v) => v.status !== 'closed' || v.id === t.versionId).map((v) => ({ label: v.name + (v.date ? ' · ' + fmtDate(v.date) : '') + (v.status === 'locked' ? ' · заблокирована' : ''), icon: 'bookmark', action: () => patch({ versionId: v.id }) })),
        t.versionId ? '-' : null, t.versionId ? { label: 'Без версии', icon: 'x', action: () => patch({ versionId: null }) } : null,
      ].filter(Boolean))}>${ver ? ver.name : html`<${Faint}>Не указана</${Faint}>`}</${Btn}>`}
    <//>` : null}
    ${project?.categories?.length || t.categoryId ? html`<${Row} icon="folder" label="Категория" req=${req.has('categoryId')}>
      ${readOnly ? (cat ? cat.name : html`<${Faint}>Нет</${Faint}>`) : html`<${Btn} onClick=${(e) => menu(e.currentTarget, [
        ...(project?.categories || []).map((c) => ({ label: c.name, icon: 'folder', action: () => patch({ categoryId: c.id }) })),
        t.categoryId ? '-' : null, t.categoryId ? { label: 'Без категории', icon: 'x', action: () => patch({ categoryId: null }) } : null,
      ].filter(Boolean))}>${cat ? cat.name : html`<${Faint}>Нет</${Faint}>`}</${Btn}>`}
    <//>` : null}
    <${Row} icon="calendar-plus" label="Начало" req=${req.has('start')}>
      ${readOnly ? (t.start ? fmtDate(t.start) : html`<${Faint}>Не задано</${Faint}>`)
        : html`<input type="date" class="input wi-date" aria-label="Дата начала" value=${isoDate(t.start)} onChange=${(e) => patch({ start: fromIso(e.target.value) })} />`}
    <//>
    ${tpl ? html`<${Row} icon="file-plus" label="Шаблон"><span class="ellipsis tp-text">${tpl.name}</span><//>` : null}
    ${fieldsFor(project, type, t.templateId).map((f) => html`<${Row} key=${f.id} icon="sliders-horizontal" label=${f.name} req=${f.required}>
      <${FieldInput} f=${f} value=${t.fields?.[f.id]} space=${space} readOnly=${readOnly} onChange=${(v) => patch({ fields: { ...(t.fields || {}), [f.id]: v } })} />
    <//>`)}`;
}

/** Редактор значения собственного поля. Пустое значение — null. */
export function FieldInput({ f, value, space, readOnly, onChange }) {
  if (readOnly) return fieldText(f, value, space) || html`<${Faint}>—</${Faint}>`;
  const label = `Поле «${f.name}»`;
  if (f.kind === 'list') return html`<select class="input wi-field" aria-label=${label} value=${value || ''} onChange=${(e) => onChange(e.target.value || null)}>
    <option value="">—</option>${f.options.map((o) => html`<option value=${o}>${o}</option>`)}</select>`;
  if (f.kind === 'multi') {
    const list = [].concat(value || []);
    return html`<${Btn} onClick=${(e) => menu(e.currentTarget, f.options.map((o) => ({ label: (list.includes(o) ? '✓ ' : '') + o, action: () => onChange(list.includes(o) ? list.filter((x) => x !== o) : [...list, o]) })))}>
      ${list.length ? html`<span class="wi-chips">${list.map((o) => html`<span class="tag-chip">${o}</span>`)}</span>` : html`<${Faint}>—</${Faint}>`}</${Btn}>`;
  }
  if (f.kind === 'user') return html`<select class="input wi-field" aria-label=${label} value=${value || ''} onChange=${(e) => onChange(e.target.value || null)}>
    <option value="">—</option>${(S.db.members[space?.id] || []).map((m) => html`<option value=${m.id}>${m.name || m.email}</option>`)}</select>`;
  if (f.kind === 'date') return html`<input type="date" class="input wi-field" aria-label=${label} value=${isoDate(value)} onChange=${(e) => onChange(fromIso(e.target.value))} />`;
  return html`<input class="input wi-field" aria-label=${label} type=${f.kind === 'number' ? 'number' : 'text'} defaultValue=${value ?? ''} key=${String(value ?? '')}
    onBlur=${(e) => { const raw = e.target.value.trim(); const v = raw === '' ? null : f.kind === 'number' ? Number(raw) : raw; if (v !== (value ?? null)) onChange(v); }}
    onKeyDown=${(e) => { if (e.key === 'Enter') e.target.blur(); }} />`;
}

// MARK: - Связи и структура

/** Входящие связи: элементы, которые ссылаются на этот. */
export const incoming = (t) => S.db.tasks.flatMap((x) => (x.relations || []).filter((r) => r.to === t.id).map((r) => ({ type: r.type, from: x })));

export function RelationsPanel({ t, readOnly, patch, onOpen }) {
  // Элемент вне доступных проектов не раскрывается: видно только, что связь есть.
  const out = (t.relations || []).map((r) => ({ ...r, item: S.taskById(r.to), label: RELATIONS[r.type]?.title }));
  const back = [...incoming(t).map((r) => ({ type: r.type, item: r.from, label: RELATIONS[r.type]?.back, back: true })),
    ...(S.db.closedLinks[t.id] || []).map((r) => ({ type: r.type, item: null, label: RELATIONS[r.type]?.back, back: true }))];
  const children = S.db.tasks.filter((x) => x.parentId === t.id);
  const add = (anchor) => menu(anchor, Object.entries(RELATIONS).map(([type, m]) => ({ label: m.title + '…', icon: m.icon, action: () =>
    pickItem(anchor, { spaceId: t.spaceId, exclude: [t.id], title: m.title, onPick: (x) => patch({ relations: [...(t.relations || []), { type, to: x.id }] }) }) })));
  const addChild = (anchor) => pickItem(anchor, { spaceId: t.spaceId, exclude: [t.id, t.parentId].filter(Boolean), title: 'Дочерний элемент',
    accept: (x) => !hierarchyError(typeOf(t), typeOf(x)),
    onPick: (x) => S.updateTask(x.id, { parentId: t.id }) });
  const item = (x, extra) => html`<div class="wi-rel">
    <${TypeBadge} t=${x} />
    <button class="wi-rel-link" onClick=${() => onOpen?.(x)}><span class="task-key">${S.taskKey(x)}</span><span class="ellipsis">${x.title}</span></button>
    <${StatusDot} t=${x} />
    ${x.projectId !== t.projectId ? html`<span class="muted small" title="Связь с другим проектом">${S.folder(x.projectId)?.name || ''}</span>` : null}
    ${extra}
  </div>`;
  return html`<div class="wi-relations">
    <div class="row"><b class="grow small">Дочерние элементы · ${children.length}</b>${readOnly ? null : html`<button class="btn small" onClick=${(e) => addChild(e.currentTarget)}><${Icon} name="plus" size=${12} /> Добавить</button>`}</div>
    ${children.map((x) => item(x, readOnly ? null : html`<button class="icon-btn" title="Отвязать" onClick=${() => S.updateTask(x.id, { parentId: null })}><${Icon} name="x" size=${11} /></button>`))}
    ${!children.length ? html`<p class="muted small" style="margin:0">Нет — разбейте элемент на части или детализируйте требование.</p>` : null}
    <div class="row" style="margin-top:10px"><b class="grow small">Связи · ${out.length + back.length}</b>${readOnly ? null : html`<button class="btn small" onClick=${(e) => add(e.currentTarget)}><${Icon} name="link" size=${12} /> Связать</button>`}</div>
    ${[...out, ...back].map((r, i) => r.item ? html`<div key=${i} class="wi-rel-group"><span class="wi-rel-kind">${r.label}</span>
      ${item(r.item, readOnly || r.back ? null : html`<button class="icon-btn" title="Удалить связь" onClick=${() => patch({ relations: (t.relations || []).filter((x) => !(x.type === r.type && x.to === r.to)) })}><${Icon} name="x" size=${11} /></button>`)}</div>`
      : html`<div key=${i} class="wi-rel-group"><span class="wi-rel-kind">${r.label}</span>
        <div class="wi-rel" title="Элемент в проекте, к которому у вас нет доступа"><${Icon} name="lock-keyhole" size=${14} /><span class="muted grow">Недоступный элемент</span>
          ${readOnly || r.back ? null : html`<button class="icon-btn" title="Удалить связь" onClick=${() => patch({ relations: (t.relations || []).filter((x) => !(x.type === r.type && x.to === r.to)) })}><${Icon} name="x" size=${11} /></button>`}</div></div>`)}
    ${!out.length && !back.length ? html`<p class="muted small" style="margin:0">Связей нет. Например: требование → тест-прогон, который его проверяет; дефект → исправляющая задача.</p>` : null}
  </div>`;
}

/** Выбор страницы пространства по названию. */
function pickPage(anchor, { spaceId, exclude = [], onPick }) {
  popover(anchor, (close) => html`<${PagePicker} spaceId=${spaceId} exclude=${exclude} onPick=${(p) => { close(); onPick(p); }} />`, { width: 340 });
}
function PagePicker({ spaceId, exclude, onPick }) {
  const [q, setQ] = useState('');
  const words = q.toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);
  const list = S.db.pages.filter((p) => p.spaceId === spaceId && !exclude.includes(p.id) && words.every((w) => (p.title || 'Без названия').toLocaleLowerCase().includes(w))).slice(0, 30);
  return html`<div class="col wi-picker">
    <input class="input" autofocus placeholder="Страница: название" aria-label="Найти страницу" value=${q} onInput=${(e) => setQ(e.target.value)}
      onKeyDown=${(e) => { if (e.key === 'Enter' && list[0]) onPick(list[0]); }} />
    <div class="wi-picker-list">${list.map((p) => html`<button key=${p.id} class="mi" onClick=${() => onPick(p)}>
      <${Icon} name="file-text" size=${14} /><span class="ellipsis grow">${p.title || 'Без названия'}</span></button>`)}
      ${!list.length ? html`<p class="muted small" style="margin:6px">Ничего не найдено</p>` : null}</div>
  </div>`;
}

/**
 * Документация задачи: страницы, на которые задача ссылается (поле pageLinks), и страницы, где её ключ упомянут как #task:КЛЮЧ.
 * Список собирает сервер — так видны упоминания и на страницах, которые не открыты на этом устройстве.
 */
export function DocsPanel({ t, readOnly, patch, onOpenPage }) {
  const links = t.pageLinks || [];
  const [pages, setPages] = useState(null);
  useEffect(() => {
    let alive = true;
    S.taskPages(t.id).then((r) => alive && setPages(r.pages)).catch(() => alive && setPages([]));
    return () => { alive = false; };
  }, [t.id, links.join(','), S.db.pages.length]);
  const add = (anchor) => pickPage(anchor, { spaceId: t.spaceId, exclude: links, onPick: (p) => patch({ pageLinks: [...links, p.id] }) });
  return html`<div class="wi-relations" role="tabpanel">
    <div class="row"><b class="grow small">Документация · ${pages ? pages.length : links.length}</b>${readOnly ? null : html`<button class="btn small" onClick=${(e) => add(e.currentTarget)}><${Icon} name="plus" size=${12} /> Добавить страницу</button>`}</div>
    ${(pages || []).map((p) => html`<div key=${p.id} class="wi-rel">
      <${Icon} name="file-text" size=${14} />
      <button class="wi-rel-link" onClick=${() => onOpenPage?.(p)}><span class="ellipsis">${p.title || 'Без названия'}</span></button>
      <span class="muted small" title=${p.via === 'mention' ? 'Ключ задачи упомянут в тексте страницы' : p.via === 'both' ? 'Ссылка из задачи и упоминание на странице' : 'Ссылка из задачи'}>${p.via === 'mention' ? 'упоминание' : p.via === 'both' ? 'ссылка и упоминание' : 'ссылка'}</span>
      ${readOnly || p.via === 'mention' ? null : html`<button class="icon-btn" title="Убрать ссылку" onClick=${() => patch({ pageLinks: links.filter((x) => x !== p.id) })}><${Icon} name="x" size=${11} /></button>`}
    </div>`)}
    ${pages && !pages.length ? html`<p class="muted small" style="margin:0">Документации нет. Добавьте страницу — или вставьте ключ ${S.taskKey(t) || 'задачи'} на странице, и она появится здесь.</p>` : null}
  </div>`;
}

/** Подпись события истории «поле: было → стало». */
export function fieldEventText(e, project, space) {
  const key = e.field || '';
  if (key.startsWith('fields.')) {
    const f = (project?.fields || []).find((x) => x.id === key.slice(7));
    return { name: f?.name || 'Поле', from: f ? fieldText(f, e.from, space) : String(e.from ?? ''), to: f ? fieldText(f, e.to, space) : String(e.to ?? '') };
  }
  const show = (v) => {
    if (v == null) return '';
    if (key === 'type') return typeMeta(v, project).title;
    if (key === 'templateId') return templateOf(project, v)?.name || 'шаблон удалён';
    if (key === 'priority') return { high: 'Высокий', medium: 'Средний', low: 'Низкий' }[v] || v;
    if (key === 'start') return fmtDate(v);
    if (key === 'versionId') return version(project, v)?.name || 'версия удалена';
    if (key === 'categoryId') return category(project, v)?.name || 'категория удалена';
    if (key === 'parentId') { const p = S.taskById(v); return p ? `${S.taskKey(p)} ${p.title}`.trim() : 'элемент'; }
    if (key === 'tags') return [].concat(v).join(', ');
    if (key === 'pageLinks') return [].concat(v).map((id) => S.page(id)?.title || 'страница').join(', ');
    if (key === 'relations') return [].concat(v).map((r) => `${RELATIONS[r.type]?.title || r.type} ${S.taskKey(S.taskById(r.to)) || '…'}`).join(', ');
    return String(v);
  };
  return { name: { title: 'Название', notes: 'Описание', type: 'Тип', templateId: 'Шаблон', priority: 'Приоритет', tags: 'Теги', start: 'Начало', parentId: 'Родитель', versionId: 'Версия', categoryId: 'Категория', relations: 'Связи', pageLinks: 'Документация' }[key] || key,
    from: show(e.from), to: show(e.to) };
}

// MARK: - Сохранённые фильтры и группировка

export const GROUPS = { none: 'Без группировки', type: 'Тип', status: 'Статус', versionId: 'Версия', categoryId: 'Категория', assignee: 'Исполнитель', parentId: 'Родитель' };
const BUILTIN_VIEWS = [
  { id: 'all', name: 'Все элементы', filters: {}, groupBy: 'none' },
  { id: 'req-untested', name: 'Требования без проверок', filters: { type: 'requirement', untested: true }, groupBy: 'none' },
  { id: 'open-defects', name: 'Открытые ошибки по версиям', filters: { type: 'defect', state: 'open' }, groupBy: 'versionId' },
  { id: 'by-type', name: 'Открытое по типам', filters: { state: 'open' }, groupBy: 'type' },
];
export const viewsOf = (p) => [...BUILTIN_VIEWS, ...(p?.views || [])];

/** Проверяется ли требование: есть связь с тест-прогоном (в любую сторону). */
const tested = (t) => [...(t.relations || []).map((r) => S.taskById(r.to)), ...incoming(t).map((r) => r.from)].some((x) => x && typeOf(x) === 'testrun');

export function applyFilters(tasks, f) {
  return tasks.filter((t) => (!f.type || typeOf(t) === f.type)
    && (!f.state || (f.state === 'open' ? isOpen(t) : !isOpen(t)))
    && (!f.status || statusOf(t) === f.status)
    && (!f.versionId || (f.versionId === 'none' ? !t.versionId : t.versionId === f.versionId))
    && (!f.categoryId || (f.categoryId === 'none' ? !t.categoryId : t.categoryId === f.categoryId))
    && (!f.untested || !tested(t)));
}

function groupKey(t, by) {
  if (by === 'type') return typeOf(t);
  if (by === 'status') return statusOf(t);
  return t[by] || '';
}
function groupLabel(key, by, project, space) {
  if (!key) return { versionId: 'Без версии', categoryId: 'Без категории', assignee: 'Без исполнителя', parentId: 'Без родителя' }[by] || '—';
  if (by === 'type') return typeMeta(key, project).title;
  if (by === 'status') return statusMeta(key, project).title;
  if (by === 'versionId') { const v = version(project, key); return v ? v.name + (v.date ? ` · ${fmtDate(v.date)}` : '') : 'Версия удалена'; }
  if (by === 'categoryId') return category(project, key)?.name || 'Категория удалена';
  if (by === 'assignee') return memberName(space, key) || 'Участник';
  if (by === 'parentId') { const p = S.taskById(key); return p ? `${S.taskKey(p)} ${p.title}` : 'Элемент'; }
  return key;
}

/** Порядок «дерево»: родитель, под ним потомки (с уровнем вложенности). */
export function treeOrder(tasks) {
  const ids = new Set(tasks.map((t) => t.id));
  const kids = new Map();
  for (const t of tasks) { const p = ids.has(t.parentId) ? t.parentId : ''; kids.set(p, [...(kids.get(p) || []), t]); }
  const out = [];
  const walk = (p, depth) => { for (const t of kids.get(p) || []) { out.push({ t, depth }); if (depth < 12) walk(t.id, depth + 1); } };
  walk('', 0);
  return out;
}

// MARK: - Колонки таблицы и экспорт

export function columnsFor(project, space) {
  return [
    { id: 'key', title: 'Ключ', get: (t) => S.taskKey(t) },
    { id: 'type', title: 'Тип', get: (t) => typeMeta(typeOf(t), project).title },
    { id: 'title', title: 'Название', get: (t) => t.title },
    { id: 'status', title: 'Статус', get: (t) => statusTitle(statusOf(t), typeOf(t), project) },
    { id: 'assignee', title: 'Исполнитель', get: (t) => memberName(space, t.assignee) },
    { id: 'version', title: 'Версия', get: (t) => version(project, t.versionId)?.name || '' },
    { id: 'category', title: 'Категория', get: (t) => category(project, t.categoryId)?.name || '' },
    { id: 'priority', title: 'Приоритет', get: (t) => ({ high: 'Высокий', medium: 'Средний', low: 'Низкий' }[t.priority] || '') },
    { id: 'parent', title: 'Родитель', get: (t) => S.taskKey(S.taskById(t.parentId)) || '' },
    { id: 'start', title: 'Начало', get: (t) => (t.start ? new Date(t.start).toLocaleDateString('ru') : '') },
    { id: 'due', title: 'Срок', get: (t) => (t.due ? new Date(t.due).toLocaleDateString('ru') : '') },
    ...(project?.fields || []).map((f) => ({ id: 'f.' + f.id, title: f.name, get: (t) => fieldText(f, t.fields?.[f.id], space) })),
    { id: 'relations', title: 'Связи', get: (t) => (t.relations || []).map((r) => `${RELATIONS[r.type]?.title} ${S.taskKey(S.taskById(r.to))}`).join('; ') },
  ];
}

const download = (name, type, data) => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([data], { type }));
  a.download = name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};
const fileBase = (project, view) => `${project.code || project.name}-${view?.name || 'элементы'}-${isoDate(Date.now())}`.replace(/[\\/:*?"<>|]+/g, '_');
const escXml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** CSV для Excel: разделитель «;», BOM, кавычки по RFC 4180. */
export function toCsv(cols, rows) {
  const cell = (v) => { const s = String(v ?? ''); return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return '﻿' + [cols.map((c) => cell(c.title)).join(';'), ...rows.map((t) => cols.map((c) => cell(c.get(t))).join(';'))].join('\r\n');
}
/** Книга Excel (SpreadsheetML 2003): открывается Excel и LibreOffice как .xls, без сторонних библиотек. */
export function toXls(cols, rows, sheet) {
  const row = (cells, style) => `<Row>${cells.map((v) => `<Cell${style ? ` ss:StyleID="${style}"` : ''}><Data ss:Type="String">${escXml(v ?? '')}</Data></Cell>`).join('')}</Row>`;
  return `<?xml version="1.0" encoding="UTF-8"?>\n<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
<Styles><Style ss:ID="h"><Font ss:Bold="1"/><Interior ss:Color="#EEF1F5" ss:Pattern="Solid"/></Style></Styles>
<Worksheet ss:Name="${escXml(String(sheet).slice(0, 31).replace(/[\\/?*[\]:]/g, ' '))}"><Table>
${row(cols.map((c) => c.title), 'h')}
${rows.map((t) => row(cols.map((c) => c.get(t)))).join('\n')}
</Table></Worksheet></Workbook>`;
}
/** PDF — через печать браузера: отдельное окно с таблицей и заголовком отчёта. */
function printPdf(cols, rows, title) {
  const w = window.open('', '_blank');
  if (!w) return toast('Разрешите всплывающие окна, чтобы сохранить PDF', true);
  w.document.write(`<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>${escXml(title)}</title><style>
    body{font:11px -apple-system,Segoe UI,Roboto,sans-serif;margin:24px;color:#111}h1{font-size:16px;margin:0 0 4px}p{color:#666;margin:0 0 14px}
    table{border-collapse:collapse;width:100%}th,td{border:1px solid #ccd;padding:4px 6px;text-align:left;vertical-align:top}th{background:#eef1f5}
    @page{size:A4 landscape;margin:12mm}</style></head><body><h1>${escXml(title)}</h1><p>Сформировано ${new Date().toLocaleString('ru')} · элементов: ${rows.length}</p>
    <table><thead><tr>${cols.map((c) => `<th>${escXml(c.title)}</th>`).join('')}</tr></thead><tbody>
    ${rows.map((t) => `<tr>${cols.map((c) => `<td>${escXml(c.get(t))}</td>`).join('')}</tr>`).join('')}</tbody></table>
    <script>onload=()=>{print()}<\/script></body></html>`);
  w.document.close();
}
export function exportItems(kind, project, space, rows, view) {
  const cols = columnsFor(project, space);
  const base = fileBase(project, view);
  if (kind === 'csv') download(base + '.csv', 'text/csv;charset=utf-8', toCsv(cols, rows));
  if (kind === 'xls') download(base + '.xls', 'application/vnd.ms-excel', toXls(cols, rows, project.name));
  if (kind === 'pdf') printPdf(cols, rows, `${project.name} — ${view?.name || 'Элементы'}`);
}

// MARK: - Таблица

export function TableView({ tasks, project, space, onOpen, readOnly }) {
  const views = viewsOf(project);
  const [viewId, setViewId] = useState(() => { try { return localStorage.getItem('saturn.wi.view.' + project.id) || 'all'; } catch { return 'all'; } });
  const view = views.find((v) => v.id === viewId) || views[0];
  const [filters, setFilters] = useState(view.filters);
  const [groupBy, setGroupBy] = useState(view.groupBy || 'none');
  const pickView = (v) => { setViewId(v.id); setFilters(v.filters || {}); setGroupBy(v.groupBy || 'none'); try { localStorage.setItem('saturn.wi.view.' + project.id, v.id); } catch {} };
  const dirty = JSON.stringify(filters) !== JSON.stringify(view.filters || {}) || groupBy !== (view.groupBy || 'none');
  const rows = applyFilters(tasks, filters);
  const cols = columnsFor(project, space).filter((c) => !['relations'].includes(c.id));
  const set = (p) => setFilters((f) => { const n = { ...f, ...p }; for (const k of Object.keys(n)) if (n[k] === '' || n[k] == null || n[k] === false) delete n[k]; return n; });

  const save = async () => {
    const name = await promptBox('Сохранить фильтр', dirty && !view.builtin && project.views?.some((v) => v.id === view.id) ? view.name : '', { placeholder: 'Например, «Дефекты версии 2.1»' });
    if (!name?.trim()) return;
    const v = { id: uidShort(), name: name.trim(), filters, groupBy };
    S.updateFolder(project.id, { views: [...(project.views || []), v] });
    pickView(v);
    toast('Фильтр сохранён — он виден всем участникам проекта');
  };
  const remove = async (v) => {
    if (!(await confirmBox('Удалить фильтр?', `«${v.name}» исчезнет у всех участников проекта.`))) return;
    S.updateFolder(project.id, { views: (project.views || []).filter((x) => x.id !== v.id) });
    pickView(views[0]);
  };
  const types = enabledTypes(project);
  const groups = groupBy === 'none' ? [{ key: '', rows: treeOrder(rows) }]
    : [...new Set(rows.map((t) => groupKey(t, groupBy)))].sort((a, b) => groupLabel(a, groupBy, project, space).localeCompare(groupLabel(b, groupBy, project, space), 'ru'))
      .map((key) => ({ key, rows: rows.filter((t) => groupKey(t, groupBy) === key).map((t) => ({ t, depth: 0 })) }));

  return html`<div class="wi-table-view">
    <div class="wi-filterbar">
      <button class="btn wi-view-btn" aria-label="Сохранённые фильтры" onClick=${(e) => menu(e.currentTarget, [
        ...views.map((v) => ({ label: (v.id === view.id ? '✓ ' : '') + v.name, icon: BUILTIN_VIEWS.includes(v) ? 'list-filter' : 'bookmark', action: () => pickView(v) })),
        project.views?.length && !readOnly ? '-' : null,
        ...(readOnly ? [] : (project.views || []).map((v) => ({ label: 'Удалить «' + v.name + '»', icon: 'trash-2', action: () => remove(v) }))),
      ].filter(Boolean))}><${Icon} name="list-filter" size=${14} /> ${view.name}${dirty ? ' *' : ''}<${Icon} name="chevron-down" size=${13} /></button>
      <select class="input wi-select" aria-label="Тип" value=${filters.type || ''} onChange=${(e) => set({ type: e.target.value })}>
        <option value="">Все типы</option>${types.map((id) => html`<option value=${id}>${typeMeta(id, project).plural}</option>`)}</select>
      <select class="input wi-select" aria-label="Состояние" value=${filters.state || ''} onChange=${(e) => set({ state: e.target.value })}>
        <option value="">Открытые и закрытые</option><option value="open">Открытые</option><option value="closed">Завершённые</option></select>
      ${project.versions?.length ? html`<select class="input wi-select" aria-label="Версия" value=${filters.versionId || ''} onChange=${(e) => set({ versionId: e.target.value })}>
        <option value="">Все версии</option><option value="none">Без версии</option>${project.versions.map((v) => html`<option value=${v.id}>${v.name}</option>`)}</select>` : null}
      ${project.categories?.length ? html`<select class="input wi-select" aria-label="Категория" value=${filters.categoryId || ''} onChange=${(e) => set({ categoryId: e.target.value })}>
        <option value="">Все категории</option><option value="none">Без категории</option>${project.categories.map((c) => html`<option value=${c.id}>${c.name}</option>`)}</select>` : null}
      <label class="wi-check"><input type="checkbox" checked=${!!filters.untested} onChange=${(e) => set({ untested: e.target.checked })} /> Без связанных тест-прогонов</label>
      <span class="grow"></span>
      <label class="wi-group"><span class="muted small">Группировать</span>
        <select class="input wi-select" aria-label="Группировка" value=${groupBy} onChange=${(e) => setGroupBy(e.target.value)}>
          ${Object.entries(GROUPS).map(([k, v]) => html`<option value=${k}>${v}</option>`)}</select></label>
      ${readOnly ? null : html`<button class="btn" onClick=${save} title="Сохранить текущие условия и группировку как общий фильтр проекта"><${Icon} name="bookmark" size=${14} /> Сохранить</button>`}
      <button class="btn" onClick=${(e) => menu(e.currentTarget, [
        { label: 'Excel (.xls)', icon: 'table', action: () => exportItems('xls', project, space, rows, view) },
        { label: 'CSV', icon: 'file-text', action: () => exportItems('csv', project, space, rows, view) },
        { label: 'PDF (печать)', icon: 'file', action: () => exportItems('pdf', project, space, rows, view) },
      ])}><${Icon} name="download" size=${14} /> Экспорт</button>
    </div>
    <div class="wi-table-wrap"><table class="wi-table">
      <thead><tr>${cols.map((c) => html`<th key=${c.id}>${c.title}</th>`)}</tr></thead>
      ${groups.map((g) => html`<tbody key=${'g' + g.key}>
        ${groupBy !== 'none' ? html`<tr class="wi-group-row"><td colspan=${cols.length}>${groupBy === 'type' ? html`<${TypeBadge} type=${g.key} p=${project} /> ` : null}${groupLabel(g.key, groupBy, project, space)} <span class="muted">· ${g.rows.length}</span></td></tr>` : null}
        ${g.rows.map(({ t, depth }) => html`<tr key=${t.id} class=${isOpen(t) ? '' : 'is-done'} tabindex="0" onClick=${() => onOpen(t)} onKeyDown=${(e) => { if (e.key === 'Enter') onOpen(t); }}>
          ${cols.map((c) => html`<td key=${c.id} class=${'c-' + c.id}>${
            c.id === 'type' ? html`<${TypeBadge} t=${t} label />`
            : c.id === 'status' ? html`<${StatusDot} t=${t} />`
            : c.id === 'title' ? html`<span class="wi-title" style=${{ paddingLeft: depth * 16 + 'px' }}>${depth ? html`<span class="wi-branch">└</span>` : null}${t.title}</span>`
            : c.get(t)}</td>`)}
        </tr>`)}
      </tbody>`)}
    </table>
    ${!rows.length ? html`<div class="empty-state">Нет элементов по выбранным условиям</div>` : null}</div>
  </div>`;
}

// MARK: - Настройки проекта
// Разделы собраны из групп и строк (settingsui.js): список объектов, а их правка — в боковой панели справа.

const list = (v) => (Array.isArray(v) ? v : []);
const plural = (n, a, b, c) => { const m = n % 10, h = n % 100; return m === 1 && h !== 11 ? a : m >= 2 && m <= 4 && (h < 10 || h >= 20) ? b : c; };
const FIELD_ICONS = { text: 'type', number: 'hash', date: 'calendar', list: 'list', multi: 'list-checks', user: 'user' };
const VERSION_STATUS = { open: ['Открыта', 'ok'], locked: ['Заблокирована', 'warn'], closed: ['Закрыта', ''] };
/** Кнопка «+ Что-то» в заголовке группы. */
const AddBtn = ({ onClick, children }) => html`<button class="btn small" onClick=${onClick}><${Icon} name="plus" size=${13} />${children}</button>`;
/** Флажок-«таблетка» для наборов значений в боковой панели. */
const Check = ({ on, label, disabled, onChange, aria }) => html`<label class=${'sf-check' + (on ? ' on' : '')}>
  <input type="checkbox" checked=${on} disabled=${disabled} aria-label=${aria || label} onChange=${(e) => onChange(e.target.checked)} />${label}</label>`;

/** Цепочка статусов таскфлоу типа — одной строкой. */
const FlowLine = ({ type, p }) => html`<span class="wi-flow">${statusesOfType(type, p).map((st, i) => html`${i ? html`<span class="faint">→</span>` : null}<span class="wi-status"><span class="board-dot" style=${{ background: statusColor(st, p) }}></span>${statusTitle(st, type, p)}</span>`)}</span>`;

/** Атрибуты проекта: заказчик, вариант исполнения, применимые стандарты. */
export function Attributes({ p, can }) {
  const a = p.attributes || {};
  const save = (patch) => D.updateFolder(p.id, { attributes: { customer: '', variant: '', description: '', standards: [], ...a, ...patch } });
  const [std, setStd] = useState('');
  const addStd = () => { const v = std.trim(); if (v && !list(a.standards).includes(v)) save({ standards: [...list(a.standards), v] }); setStd(''); };
  const text = (key, label, detail, ph) => html`<${U.Row} title=${label} detail=${detail}>
    <input class="input wi-attr-input" disabled=${!can} defaultValue=${a[key] || ''} key=${a[key] || ''} placeholder=${ph} aria-label=${label}
      onBlur=${(e) => { const v = e.target.value.trim(); if (v !== (a[key] || '')) save({ [key]: v }); }} onKeyDown=${(e) => { if (e.key === 'Enter') e.target.blur(); }} /><//>`;
  return html`<${U.Group} label="Паспорт изделия">
      ${text('customer', 'Заказчик', 'Для кого делается изделие', 'Например, «Россети»')}
      ${text('variant', 'Вариант исполнения', 'Модификация или комплектация', 'Например, «трёхфазный, RS-485»')}
    <//>
    <${U.Group} label="Применимые стандарты" hint="Нажмите на стандарт, чтобы убрать его" flush>
      <div class="sg-chips">${list(a.standards).map((s) => html`<span key=${s} class=${'tag-chip' + (can ? ' as-btn' : '')} onClick=${can ? () => save({ standards: list(a.standards).filter((x) => x !== s) }) : null} title=${can ? 'Убрать' : s}>${s}${can ? html`<${Icon} name="x" size=${9} />` : null}</span>`)}
        ${can ? html`<input class="drawer-tag-input" value=${std} placeholder="ГОСТ, IEC… Enter — добавить" aria-label="Новый стандарт" onInput=${(e) => setStd(e.target.value)} onKeyDown=${(e) => { if (e.key === 'Enter') { e.preventDefault(); addStd(); } }} />` : null}
        ${!can && !list(a.standards).length ? html`<span class="faint">Не заданы</span>` : null}</div>
    <//>`;
}

// MARK: Типы и правила

/** Боковая панель типа: включён ли он, таскфлоу, обязательные поля и кто создаёт; у своего типа — название, значок, цвет. */
function TypeSheet({ pid, type, can, close }) {
  D.useDraft(); S.useData();
  const p = D.folder(pid);
  if (!p) return null;
  const m = typeMeta(type, p);
  const custom = customType(p, type);
  const types = enabledTypes(p), cfg = p.typeConfig || {}, rules = p.rules || {};
  const cur = list(cfg[type]?.required);
  const restricted = list(rules.restrictedTypes);
  const toggleType = (on) => {
    const next = on ? [...types, type] : types.filter((x) => x !== type);
    if (!next.length) return toast('Нужен хотя бы один тип', true);
    D.updateFolder(pid, { types: allTypes(p).filter((x) => next.includes(x)) });
  };
  const toggleReq = (key, on) => D.updateFolder(pid, { typeConfig: { ...cfg, [type]: { ...cfg[type], required: on ? [...cur, key] : cur.filter((x) => x !== key) } } });
  const setRestricted = (on) => D.updateFolder(pid, { rules: { statusOwnerOnly: false, approveModerators: false, editCreatorOnly: false, ...rules, restrictedTypes: on ? [...restricted, type] : restricted.filter((x) => x !== type) } });
  const patch = (d) => D.updateFolder(pid, { customTypes: list(p.customTypes).map((x) => (x.id === type ? { ...x, ...d } : x)) });
  return html`
    ${custom ? html`<${U.Field} label="Название"><div class="row" style="gap:8px">
        <button class="wf-type-icon" style=${{ '--tc': custom.color }} disabled=${!can} title="Сменить значок" aria-label="Сменить значок типа" onClick=${(e) => WF.pickIcon(e.currentTarget, custom.icon, (icon) => patch({ icon }))}><${Icon} name=${custom.icon} size=${15} /></button>
        <input class="input grow" disabled=${!can} defaultValue=${custom.name} key=${custom.name} aria-label="Название типа" maxlength="60" onBlur=${(e) => { const v = e.target.value.trim(); if (v && v !== custom.name) patch({ name: v }); }} onKeyDown=${(e) => { if (e.key === 'Enter') e.target.blur(); }} /></div><//>
      <${U.Field} label="Цвет"><div class="wf-swatches">${COLORS.map((c) => html`<button key=${c} disabled=${!can} class=${'wf-swatch' + (custom.color === c ? ' on' : '')} style=${{ background: c }} aria-label=${'Цвет ' + c} onClick=${() => patch({ color: c })}></button>`)}</div><//>` : null}
    <${U.SwitchRow} title="Тип включён" detail=${m.custom ? 'Свой тип проекта' : 'Системный тип — одинаков во всех проектах'}>
      <${Toggle} on=${types.includes(type)} disabled=${!can} label=${'Тип ' + m.title} onChange=${toggleType} /><//>
    <${U.Field} label="Таскфлоу" hint="Статусы и переходы, по которым идут элементы этого типа."><${WF.WorkflowPick} p=${p} type=${type} can=${can} bare /><${FlowLine} type=${type} p=${p} /><//>
    <${U.Field} label="Обязательные поля" hint="Проверяются при создании элемента и при попытке очистить поле.">
      <div class="sf-checks">${Object.entries(BUILTIN).map(([k, label]) => html`<${Check} key=${k} on=${cur.includes(k)} label=${label} aria=${'Обязательное поле: ' + label} disabled=${!can} onChange=${(on) => toggleReq(k, on)} />`)}</div><//>
    <${U.SwitchRow} title="Создают только Архитектор и Модераторы" detail="Остальные участники не смогут создавать элементы этого типа">
      <${Toggle} on=${restricted.includes(type)} disabled=${!can} label="Создают только Архитектор и Модераторы" onChange=${setRestricted} /><//>
    ${custom && can ? html`<div class="sf-danger"><button class="btn danger-ghost" onClick=${async () => {
      const n = S.db.tasks.filter((x) => x.projectId === pid && x.type === type).length;
      if (n) return toast(`Тип используют элементы (${n}) — сначала смените им тип`, true);
      if (!(await confirmBox('Удалить тип?', `Тип «${custom.name}» исчезнет из проекта.`))) return;
      D.updateFolder(pid, { customTypes: list(p.customTypes).filter((x) => x.id !== type), types: list(p.types).filter((x) => x !== type), templates: list(p.templates).filter((x) => x.type !== type) });
      close();
    }}><${Icon} name="trash-2" size=${14} />Удалить тип</button></div>` : null}`;
}
const openType = (p, type, can) => U.sheet(typeMeta(type, p).title, (close) => html`<${TypeSheet} pid=${p.id} type=${type} can=${can} close=${close} />`);

export function TypesAndRules({ p, can }) {
  const types = enabledTypes(p);
  const cfg = p.typeConfig || {};
  const rules = p.rules || {};
  const toggleType = (id) => {
    const next = types.includes(id) ? types.filter((x) => x !== id) : [...types, id];
    if (!next.length) return toast('Нужен хотя бы один тип', true);
    D.updateFolder(p.id, { types: allTypes(p).filter((x) => next.includes(x)) });
  };
  const rule = (key, value) => D.updateFolder(p.id, { rules: { statusOwnerOnly: false, approveModerators: false, editCreatorOnly: false, restrictedTypes: [], ...rules, [key]: value } });
  const detail = (id) => {
    const w = list(p.workflows).find((x) => x.id === (customType(p, id)?.workflow || cfg[id]?.workflow));
    const req = list(cfg[id]?.required).length;
    return [w ? `Таскфлоу «${w.name}»` : 'Встроенный цикл', `${statusesOfType(id, p).length} ${plural(statusesOfType(id, p).length, 'статус', 'статуса', 'статусов')}`, req ? `обязательных полей: ${req}` : ''].filter(Boolean).join(' · ');
  };
  const typeRow = (id) => { const m = typeMeta(id, p); return html`<${U.Row} key=${id} icon=${m.icon} tone=${m.color} title=${m.title} label=${'Настроить тип ' + m.title}
      detail=${(m.custom ? 'Свой тип · ' : '') + detail(id)} onClick=${() => openType(p, id, can)}>
      <${Toggle} on=${types.includes(id)} disabled=${!can} label=${'Тип ' + m.title} onChange=${() => toggleType(id)} /><//>`; };
  const ruleRow = (key, title, detailText) => html`<${U.Row} title=${title} detail=${detailText}><${Toggle} on=${!!rules[key]} label=${title} disabled=${!can} onChange=${(v) => rule(key, v)} /><//>`;
  return html`<${U.Group} label="Типы элементов" hint="Сборник → История → Задача / Ошибка → Подзадача"
      action=${can ? html`<${AddBtn} onClick=${(e) => WF.addCustomType(p, e.currentTarget)}>Свой тип<//>` : null}>
      ${TYPE_IDS.map(typeRow)}${list(p.customTypes).map((t) => typeRow(t.id))}
    <//>
    <${U.Group} label="Правила проекта">
      ${ruleRow('statusOwnerOnly', 'Статус меняет только владелец элемента', 'Исполнитель (а без него — автор), Архитектор или Модератор')}
      ${ruleRow('approveModerators', 'Подтверждают и закрывают только Архитектор и Модераторы', 'Не распространяется на обычные задачи')}
      ${ruleRow('editCreatorOnly', 'Редактирует только автор элемента', 'Остальные видят элемент, но не меняют; кроме Архитектора и Модераторов')}
    <//>`;
}

// MARK: Поля

function FieldSheet({ pid, id, can, close }) {
  D.useDraft();
  const p = D.folder(pid);
  const fields = list(p?.fields);
  const f = fields.find((x) => x.id === id);
  if (!f) return html`<p class="muted">Поле удалено.</p>`;
  const patch = (d) => D.updateFolder(pid, { fields: fields.map((x) => (x.id === id ? { ...x, ...d } : x)) });
  const toggleTypeOf = (t, on) => patch({ types: on ? [...list(f.types), t] : list(f.types).filter((x) => x !== t) });
  return html`
    <${U.Field} label="Название"><input class="input" disabled=${!can} defaultValue=${f.name} key=${f.name} aria-label="Название поля" onBlur=${(e) => { const v = e.target.value.trim(); if (v && v !== f.name) patch({ name: v }); }} onKeyDown=${(e) => { if (e.key === 'Enter') e.target.blur(); }} /><//>
    <${U.Field} label="Вид"><select class="select" disabled=${!can} value=${f.kind} aria-label="Вид поля" onChange=${(e) => patch({ kind: e.target.value, options: ['list', 'multi'].includes(e.target.value) ? (f.options?.length ? f.options : ['Вариант 1']) : undefined })}>
      ${Object.entries(FIELD_KINDS).map(([k, v]) => html`<option value=${k}>${v}</option>`)}</select><//>
    ${['list', 'multi'].includes(f.kind) ? html`<${U.Field} label="Значения" hint="Через запятую"><input class="input" disabled=${!can} defaultValue=${(f.options || []).join(', ')} key=${(f.options || []).join('|')} aria-label="Значения через запятую"
      onBlur=${(e) => { const o = e.target.value.split(',').map((x) => x.trim()).filter(Boolean); if (o.length && o.join('|') !== (f.options || []).join('|')) patch({ options: o }); }} /><//>` : null}
    <${U.Field} label="Типы" hint="Ни один не выбран — поле есть у всех типов.">
      <div class="sf-checks">${allTypes(p).map((t) => html`<${Check} key=${t} on=${list(f.types).includes(t)} label=${typeMeta(t, p).title} disabled=${!can} onChange=${(on) => toggleTypeOf(t, on)} />`)}</div><//>
    <${U.SwitchRow} title="Обязательное" detail="Без значения элемент не создать"><${Toggle} on=${!!f.required} disabled=${!can} label="Обязательное поле" onChange=${(v) => patch({ required: v })} /><//>
    ${can ? html`<div class="sf-danger"><button class="btn danger-ghost" onClick=${async () => { if (await confirmBox('Удалить поле?', `Значения поля «${f.name}» у элементов перестанут показываться.`)) { D.updateFolder(pid, { fields: fields.filter((x) => x.id !== id) }); close(); } }}>
      <${Icon} name="trash-2" size=${14} />Удалить поле</button></div>` : null}`;
}
const openField = (p, f, can) => U.sheet('Поле «' + f.name + '»', (close) => html`<${FieldSheet} pid=${p.id} id=${f.id} can=${can} close=${close} />`);

export function Fields({ p, can }) {
  const fields = list(p.fields);
  const add = async () => {
    const name = await promptBox('Новое поле', '', { ok: 'Добавить', placeholder: 'Например, «Внешний идентификатор»' });
    if (!name?.trim()) return;
    const f = { id: uidShort(), name: name.trim(), kind: 'text', types: [], required: false };
    D.updateFolder(p.id, { fields: [...fields, f] });
    openField(D.folder(p.id), f, can);
  };
  const scope = (f) => [FIELD_KINDS[f.kind], f.types?.length ? f.types.map((id) => typeMeta(id, p).title).join(', ') : 'все типы',
    f.templates?.length ? 'шаблон: ' + f.templates.map((x) => templateOf(p, x)?.name || '…').join(', ') : '', f.required ? 'обязательное' : ''].filter(Boolean).join(' · ');
  return html`<${U.Group} label="Свои поля" hint="Текст, число, дата, список или участник" action=${can ? html`<${AddBtn} onClick=${add}>Поле<//>` : null}>
    ${fields.length ? fields.map((f) => html`<${U.Row} key=${f.id} icon=${FIELD_ICONS[f.kind] || 'type'} title=${f.name} detail=${scope(f)} onClick=${() => openField(p, f, can)} />`)
    : html`<${U.Empty} icon="sliders-horizontal" title="Полей пока нет" text="Добавьте поле, если встроенных свойств элемента не хватает." action=${can ? html`<button class="btn" onClick=${add}><${Icon} name="plus" size=${14} />Добавить поле</button>` : null} />`}
  <//>`;
}

// MARK: Версии и категории

function VersionSheet({ pid, id, can, close }) {
  D.useDraft();
  const p = D.folder(pid);
  const versions = list(p?.versions);
  const v = versions.find((x) => x.id === id);
  if (!v) return html`<p class="muted">Версия удалена.</p>`;
  const patch = (d) => D.updateFolder(pid, { versions: versions.map((x) => (x.id === id ? { ...x, ...d } : x)) });
  const used = S.db.tasks.filter((t) => t.projectId === pid && t.versionId === id).length;
  return html`
    <${U.Field} label="Название"><input class="input" disabled=${!can} defaultValue=${v.name} key=${v.name} aria-label="Название версии" onBlur=${(e) => { const x = e.target.value.trim(); if (x && x !== v.name) patch({ name: x }); }} onKeyDown=${(e) => { if (e.key === 'Enter') e.target.blur(); }} /><//>
    <${U.Field} label="Дата" hint="Веха на диаграмме Ганта"><input class="input" type="date" disabled=${!can} value=${isoDate(v.date)} aria-label="Дата версии" onChange=${(e) => patch({ date: fromIso(e.target.value) })} /><//>
    <${U.Field} label="Состояние" hint="В закрытую версию новые элементы не добавляются.">
      <div class="seg" role="radiogroup" aria-label="Состояние версии">${Object.entries(VERSION_STATUS).map(([k, [title]]) => html`<button key=${k} role="radio" aria-checked=${(v.status || 'open') === k} class=${(v.status || 'open') === k ? 'on' : ''} disabled=${!can} onClick=${() => patch({ status: k })}>${title}</button>`)}</div><//>
    <p class="muted small" style="margin:0">Элементов в версии: ${used}</p>
    ${can ? html`<div class="sf-danger"><button class="btn danger-ghost" onClick=${() => { if (used) return toast('Версия используется — сначала перенесите элементы или закройте её', true); D.updateFolder(pid, { versions: versions.filter((x) => x.id !== id) }); close(); }}>
      <${Icon} name="trash-2" size=${14} />Удалить версию</button></div>` : null}`;
}
const openVersion = (p, v, can) => U.sheet('Версия «' + v.name + '»', (close) => html`<${VersionSheet} pid=${p.id} id=${v.id} can=${can} close=${close} />`);

export function Versions({ p, can }) {
  const versions = list(p.versions);
  const add = async () => {
    const name = await promptBox('Новая версия', '', { ok: 'Добавить', placeholder: 'Например, «ПО 2.1» или «Испытания»' });
    if (!name?.trim()) return;
    const v = { id: uidShort(), name: name.trim(), date: null, status: 'open' };
    D.updateFolder(p.id, { versions: [...versions, v] });
    openVersion(D.folder(p.id), v, can);
  };
  const used = (id) => S.db.tasks.filter((t) => t.projectId === p.id && t.versionId === id).length;
  return html`<${U.Group} label="Версии и вехи" hint="Требования и дефекты привязываются к версии ПО" action=${can ? html`<${AddBtn} onClick=${add}>Версия<//>` : null}>
    ${versions.length ? versions.map((v) => { const [title, tone] = VERSION_STATUS[v.status || 'open'] || VERSION_STATUS.open; return html`<${U.Row} key=${v.id} icon="milestone" title=${v.name}
        detail=${[v.date ? new Date(v.date).toLocaleDateString('ru', { day: 'numeric', month: 'long', year: 'numeric' }) : 'Без даты', `${used(v.id)} эл.`].join(' · ')} onClick=${() => openVersion(p, v, can)}>
        <span class=${'sr-pill ' + tone}><i></i>${title}</span><//>`; })
    : html`<${U.Empty} icon="milestone" title="Версий пока нет" text="Версия с датой становится вехой на диаграмме Ганта." action=${can ? html`<button class="btn" onClick=${add}><${Icon} name="plus" size=${14} />Добавить версию</button>` : null} />`}
  <//>`;
}

export function Categories({ p, can }) {
  const cats = list(p.categories);
  const save = (next) => D.updateFolder(p.id, { categories: next });
  const add = async () => {
    const name = await promptBox('Новая категория', '', { ok: 'Добавить', placeholder: 'Функциональная область, например «Метрология»' });
    if (name?.trim()) save([...cats, { id: uidShort(), name: name.trim() }]);
  };
  return html`<${U.Group} label="Категории" hint="Функциональные области; нажмите на категорию, чтобы удалить" action=${can ? html`<${AddBtn} onClick=${add}>Категория<//>` : null} flush>
    <div class="sg-chips">${cats.map((c) => html`<span key=${c.id} class=${'tag-chip' + (can ? ' as-btn' : '')} title=${can ? 'Удалить категорию' : c.name}
      onClick=${can ? async () => { if (await confirmBox('Удалить категорию?', `У элементов категории «${c.name}» она будет снята.`)) save(cats.filter((x) => x.id !== c.id)); } : null}>${c.name}${can ? html`<${Icon} name="x" size=${9} />` : null}</span>`)}
      ${!cats.length ? html`<span class="faint small">Категорий нет</span>` : null}</div>
  <//>`;
}

// MARK: Вебхуки

const EVENTS = { 'task.created': 'Создание', 'task.updated': 'Изменение', 'task.status': 'Смена статуса', 'task.comment': 'Комментарий', 'task.deleted': 'Удаление' };

function HookSheet({ pid, id, close, test }) {
  D.useDraft();
  const p = D.folder(pid);
  const hooks = list(p?.webhooks);
  const h = hooks.find((x) => x.id === id);
  if (!h) return html`<p class="muted">Вебхук удалён.</p>`;
  const patch = (d) => D.updateFolder(pid, { webhooks: hooks.map((x) => (x.id === id ? { ...x, ...d } : x)) });
  const all = h.events?.length ? h.events : Object.keys(EVENTS);
  const setEvent = (k, on) => {
    const next = on ? [...new Set([...all, k])] : all.filter((x) => x !== k);
    patch({ events: next.length === Object.keys(EVENTS).length ? [] : next.length ? next : [k === 'task.status' ? 'task.created' : 'task.status'] });
  };
  return html`
    <${U.SwitchRow} title="Вебхук включён" detail="Выключенный вебхук не получает событий"><${Toggle} on=${h.active !== false} label="Вебхук включён" onChange=${(v) => patch({ active: v })} /><//>
    <${U.Field} label="Адрес"><input class="input" defaultValue=${h.url} key=${h.url} aria-label="Адрес вебхука" onBlur=${(e) => { const v = e.target.value.trim(); if (v && v !== h.url) patch({ url: v }); }} /><//>
    <${U.Field} label="Секрет подписи" hint="Тело подписывается заголовком X-Saturn-Signature: sha256=HMAC."><input class="input" type="password" defaultValue=${h.secret || ''} placeholder="Необязательно" aria-label="Секрет подписи" onBlur=${(e) => { if (e.target.value !== (h.secret || '')) patch({ secret: e.target.value }); }} /><//>
    <${U.Field} label="События"><div class="sf-checks">${Object.entries(EVENTS).map(([k, v]) => html`<${Check} key=${k} on=${all.includes(k)} label=${v} onChange=${(on) => setEvent(k, on)} />`)}</div><//>
    <div class="row" style="gap:8px"><button class="btn" onClick=${() => test(h)}><${Icon} name="send" size=${14} />Проверить доставку</button></div>
    <div class="sf-danger"><button class="btn danger-ghost" onClick=${() => { D.updateFolder(pid, { webhooks: hooks.filter((x) => x.id !== id) }); close(); }}><${Icon} name="trash-2" size=${14} />Удалить вебхук</button></div>`;
}

export function Webhooks({ p, can }) {
  const hooks = list(p.webhooks);
  const [log, setLog] = useState(null);
  const showLog = () => api(`/v1/w/projects/${encodeURIComponent(p.id)}/webhooks/log`).then((r) => setLog(r.log)).catch((e) => toast(e.message, true));
  const test = async (h) => {
    try { const r = await api(`/v1/w/projects/${encodeURIComponent(p.id)}/webhooks/test`, { hookId: h.id }); toast(typeof r.status === 'number' && r.status < 300 ? `Доставлено: ответ ${r.status}` : `Не доставлено: ${r.status}`, !(typeof r.status === 'number' && r.status < 300)); }
    catch (e) { toast(e.message, true); }
    showLog();
  };
  const open = (h) => U.sheet('Вебхук', (close) => html`<${HookSheet} pid=${p.id} id=${h.id} close=${close} test=${test} />`, { width: 480 });
  const add = async () => {
    const url = await promptBox('Адрес вебхука', 'https://', { ok: 'Добавить', placeholder: 'https://ci.example.ru/hooks/saturn' });
    if (!url?.trim() || url.trim() === 'https://') return;
    const h = { id: uidShort(), url: url.trim(), secret: '', events: [], active: true };
    D.updateFolder(p.id, { webhooks: [...hooks, h] });
    open(h);
  };
  if (!can) return null;
  const events = (h) => (h.events?.length ? h.events.map((k) => EVENTS[k]).join(', ') : 'Все события') + (h.secret ? ' · с подписью' : '');
  return html`<${U.Group} label="Адреса" hint="POST с JSON о событии задачи" action=${html`${hooks.length ? html`<button class="btn small" onClick=${showLog}><${Icon} name="history" size=${13} />Журнал</button>` : null}<${AddBtn} onClick=${add}>Вебхук<//>`}>
      ${hooks.length ? hooks.map((h) => html`<${U.Row} key=${h.id} icon="send" tone=${h.active !== false ? 'var(--green)' : null} title=${h.url} detail=${events(h)} onClick=${() => open(h)}>
          <span class=${'sr-pill' + (h.active !== false ? ' ok' : '')}><i></i>${h.active !== false ? 'Включён' : 'Выключен'}</span><//>`)
      : html`<${U.Empty} icon="send" title="Вебхуков нет" text="Сообщайте серверу сборки или системе тестирования о событиях задач." action=${html`<button class="btn" onClick=${add}><${Icon} name="plus" size=${14} />Добавить вебхук</button>`} />`}
    <//>
    ${log ? html`<${U.Group} label="Журнал доставок" hint="Хранится до перезапуска сервера">
      ${log.length ? log.map((l, i) => html`<${U.Row} key=${i} icon=${typeof l.status === 'number' && l.status < 300 ? 'check' : 'x'} tone=${typeof l.status === 'number' && l.status < 300 ? 'var(--green)' : 'var(--red)'}
          title=${l.event} detail=${new Date(l.at).toLocaleString('ru')}><span class="sr-meta">${l.status}</span><//>`)
      : html`<${U.Empty} icon="history" title="Доставок ещё не было" />`}<//>` : null}`;
}

/** Что копируется в новый проект из шаблона. Версии — без дат и открытыми; вебхуки не копируются. */
export function configFrom(src) {
  if (!src) return {};
  const fresh = (xs) => list(xs).map((x) => ({ ...x, id: x.id }));
  return {
    roles: list(src.roles).map((r) => ({ ...r, members: [...list(r.members)] })), statuses: fresh(src.statuses), workflows: fresh(src.workflows), customTypes: fresh(src.customTypes), templates: fresh(src.templates),
    types: list(src.types), fields: fresh(src.fields), typeConfig: src.typeConfig || {}, rules: src.rules || {},
    categories: fresh(src.categories), attributes: src.attributes ? { ...src.attributes } : undefined, views: fresh(src.views),
    versions: list(src.versions).map((v) => ({ id: v.id, name: v.name, date: null, status: 'open' })),
  };
}
