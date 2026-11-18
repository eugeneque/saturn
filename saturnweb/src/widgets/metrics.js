// Источники данных виджета «Своя метрика»: конструктор собирает SQL из выбранного источника и параметров,
// продвинутый режим пишет SQL сам. Выполнение — на сервере (saturnadmin/src/query.ts) поверх представлений
// tasks, pages, spaces, folders, projects, members, events, meetings, widgets, settings, page_edits.
import * as S from '../store.js';
import { filterConditions } from '../savedfilters.js';

export const quote = (v) => `'${String(v ?? '').replace(/'/g, "''")}'`;

export const TASK_TYPES = [['', 'Все типы'], ['epic', 'Сборник'], ['story', 'История'], ['task', 'Задача'], ['defect', 'Ошибка'], ['subtask', 'Подзадача'], ['requirement', 'Требование'], ['clarification', 'Уточнение'], ['testrun', 'Тестовый прогон'], ['release', 'Релиз']];
export const TASK_STATUSES = [['', 'Любой статус'], ['todo', 'К выполнению'], ['progress', 'В работе'], ['done', 'Готово'], ['error', 'Проблема'], ['failed', 'Не удалось'], ['rejected', 'Отклонено'], ['new', 'Новая'], ['fixed', 'Исправлена'], ['verified', 'Проверена'], ['closed', 'Закрыта'], ['planned', 'Запланировано'], ['running', 'Идёт'], ['passed', 'Пройдено'], ['draft', 'Черновик'], ['review', 'На проверке'], ['approved', 'Согласовано'], ['implemented', 'Реализовано'], ['open', 'Открыт'], ['answered', 'Отвечен'], ['released', 'Выпущен']];
export const TYPE_LABELS = Object.fromEntries(TASK_TYPES.filter(([k]) => k));
export const STATUS_LABELS = Object.fromEntries(TASK_STATUSES.filter(([k]) => k));
export const PRIORITY_LABELS = { high: 'Высокий', medium: 'Средний', low: 'Низкий', none: '—' };

/** Подписи колонок таблиц: своих названий + типичных полей свободного SQL. */
export const COLUMN_LABELS = {
  key: 'Код задачи', title: 'Название', type: 'Тип задачи', status: 'Статус', priority: 'Приоритет',
  due: 'Дедлайн', project: 'Проект', space: 'Пространство', updated: 'Обновлено', created: 'Создано',
  assignee_name: 'Исполнитель', creator_name: 'Автор',
  name: 'Имя', nickname: 'Ник', email: 'Почта', last_seen: 'Был(а)', joined: 'В команде с',
  label: 'Период', day: 'День', value: 'Значение', n: 'Количество', chars: 'Символов',
  start: 'Начало', end: 'Конец', all_day: 'Весь день', notes: 'Заметки', icon: 'Значок',
};

const TASK_PARAMS = [
  { key: 'type', title: 'Тип', kind: 'select', options: TASK_TYPES },
  { key: 'status', title: 'Статус', kind: 'select', options: TASK_STATUSES },
  { key: 'assignee', title: 'Исполнитель', kind: 'member' },
  { key: 'projectId', title: 'Проект', kind: 'project' },
  { key: 'spaceId', title: 'Пространство', kind: 'space' },
  { key: 'savedFilter', title: 'Сохранённый фильтр', kind: 'filter' },
];

const taskWhere = (p = {}, onlyOpen = false) => {
  const f = [];
  if (p.type) f.push(`t.type = ${quote(p.type)}`);
  if (p.status) f.push(`t.status = ${quote(p.status)}`);
  else if (onlyOpen) f.push('t.done = 0');
  if (p.assignee === 'me') f.push(`t.assignee = ${quote(S.me()?.id || '')}`);
  else if (p.assignee) f.push(`t.assignee = ${quote(p.assignee)}`);
  if (p.projectId) f.push(`t.project_id = ${quote(p.projectId)}`);
  if (p.spaceId) f.push(`t.space_id = ${quote(p.spaceId)}`);
  if (p.savedFilter) f.push(...filterConditions(p.savedFilter));
  return f.length ? 'WHERE ' + f.join(' AND ') : '';
};

const TASK_SELECT = `SELECT (SELECT f.code FROM folders f WHERE f.id = t.project_id) || '-' || t.number AS key, t.title,
  (SELECT f.name FROM folders f WHERE f.id = t.project_id) AS project,
  COALESCE((SELECT m.name FROM members m WHERE m.id = t.assignee), '') AS assignee_name,
  COALESCE((SELECT m.name FROM members m WHERE m.id = t.creator), '') AS creator_name,
  t.type, t.status, t.priority, t.due, t.start, t.created, t.updated, t.id AS task_id FROM tasks t`;

/** Колонки таблицы задач: доступные для выбора и набор по умолчанию (код, тип, исполнитель, приоритет, автор, создана). */
export const TASK_COLUMNS = ['key', 'title', 'type', 'status', 'assignee_name', 'priority', 'creator_name', 'created', 'due', 'start', 'updated', 'project'];
export const DEFAULT_TASK_COLUMNS = ['key', 'type', 'assignee_name', 'priority', 'creator_name', 'created'];
export const ROW_LIMITS = [3, 5, 7, 10, 15, 20, 50, 100];

/** Фильтры задач без статуса/типа — для метрик со своим условием по дедлайну. */
const extraTaskFilters = (p = {}) => {
  const f = [];
  if (p.type) f.push(`t.type = ${quote(p.type)}`);
  if (p.assignee === 'me') f.push(`t.assignee = ${quote(S.me()?.id || '')}`);
  else if (p.assignee) f.push(`t.assignee = ${quote(p.assignee)}`);
  if (p.projectId) f.push(`t.project_id = ${quote(p.projectId)}`);
  if (p.spaceId) f.push(`t.space_id = ${quote(p.spaceId)}`);
  if (p.savedFilter) f.push(...filterConditions(p.savedFilter));
  return f;
};

const DAYS = (count, since = "-13 days") => `WITH RECURSIVE days(d) AS (
  SELECT date('now','localtime','${since}') UNION ALL SELECT date(d,'+1 day') FROM days WHERE d < date('now','localtime'))
  SELECT d AS day, ${count} AS value FROM days`;

/**
 * Метрики конструктора. sql(params) возвращает запрос: counter — одна ячейка, progress — value+target,
 * bars — label+value, list/table — набор строк (колонки — columns).
 */
export const METRICS = [
  { key: 'tasks.open', title: 'Открытые задачи', cat: 'productivity', display: 'counter', params: TASK_PARAMS,
    rows: (p) => `${TASK_SELECT} ${taskWhere(p, !p.status)} ORDER BY t.created DESC`,
    sql: (p) => `SELECT count(*) AS n FROM tasks t ${taskWhere(p, !p.status)}` },
  { key: 'tasks.progress', title: 'Доля выполненных задач', cat: 'productivity', display: 'progress',
    params: TASK_PARAMS.filter((x) => ['assignee', 'projectId', 'spaceId', 'savedFilter'].includes(x.key)),
    rows: (p) => `${TASK_SELECT} ${taskWhere(p)} ORDER BY t.created DESC`,
    sql: (p) => `SELECT COALESCE(sum(t.done), 0) AS value, count(*) AS target FROM tasks t ${taskWhere(p)}` },
  { key: 'tasks.byStatus', title: 'Задачи по статусам', cat: 'productivity', display: 'bars',
    params: TASK_PARAMS.filter((x) => ['assignee', 'projectId', 'spaceId', 'savedFilter'].includes(x.key)),
    rows: (p) => `${TASK_SELECT} ${taskWhere(p, !p.status)} ORDER BY t.created DESC`,
    sql: (p) => `SELECT t.status AS label, count(*) AS value FROM tasks t ${taskWhere(p, !p.status)} GROUP BY t.status ORDER BY value DESC` },
  { key: 'tasks.byType', title: 'Открытые по типам', cat: 'productivity', display: 'bars',
    params: TASK_PARAMS.filter((x) => ['assignee', 'projectId', 'spaceId', 'savedFilter'].includes(x.key)),
    rows: (p) => `${TASK_SELECT} ${taskWhere(p, true)} ORDER BY t.created DESC`,
    sql: (p) => `SELECT COALESCE(t.type, 'task') AS label, count(*) AS value FROM tasks t ${taskWhere(p, true)} GROUP BY t.type ORDER BY value DESC` },
  { key: 'tasks.byAssignee', title: 'Открытые по исполнителям', cat: 'productivity', display: 'bars',
    params: TASK_PARAMS.filter((x) => ['projectId', 'spaceId', 'savedFilter'].includes(x.key)),
    rows: (p) => `${TASK_SELECT} ${taskWhere(p, true)} ORDER BY t.created DESC`,
    sql: (p) => `SELECT COALESCE(m.name, 'Без исполнителя') AS label, count(*) AS value FROM tasks t
      LEFT JOIN members m ON m.id = t.assignee ${taskWhere(p, true)} GROUP BY t.assignee ORDER BY value DESC` },
  { key: 'tasks.overdue', title: 'Просроченные задачи', cat: 'productivity', display: 'table',
    params: TASK_PARAMS.filter((x) => ['assignee', 'projectId', 'spaceId', 'savedFilter'].includes(x.key)),
    columns: ['key', 'title', 'assignee_name', 'due'],
    sql: (p) => `${TASK_SELECT} WHERE ${['t.done = 0', `t.due IS NOT NULL`, `t.due < ${Date.now()}`, ...extraTaskFilters(p)].join(' AND ')} ORDER BY t.due` },
  { key: 'tasks.dueWeek', title: 'Дедлайн на неделе', cat: 'productivity', display: 'table',
    params: TASK_PARAMS.filter((x) => ['assignee', 'projectId', 'spaceId', 'savedFilter'].includes(x.key)),
    columns: ['key', 'title', 'assignee_name', 'due'],
    sql: (p) => `${TASK_SELECT} WHERE ${['t.done = 0', `t.due IS NOT NULL`, `t.due < ${Date.now() + 7 * 86400000}`, ...extraTaskFilters(p)].join(' AND ')} ORDER BY t.due` },
  { key: 'tasks.list', title: 'Задачи (таблица)', cat: 'productivity', display: 'table', params: TASK_PARAMS,
    columns: DEFAULT_TASK_COLUMNS,
    sql: (p) => `${TASK_SELECT} ${taskWhere(p, !p.status)} ORDER BY t.created DESC` },
  { key: 'tasks.createdPerDay', title: 'Новые задачи за 14 дней', cat: 'productivity', display: 'bars', params: [],
    sql: () => `${DAYS('count(t.id)')} LEFT JOIN tasks t ON date(t.created/1000,'unixepoch','localtime') = days.d
      GROUP BY days.d ORDER BY days.d` },
  { key: 'pages.count', title: 'Страниц в базе', cat: 'knowledge', display: 'counter',
    params: [{ key: 'spaceId', title: 'Пространство', kind: 'space' }],
    sql: (p) => `SELECT count(*) AS n FROM pages p ${p.spaceId ? `WHERE p.space_id = ${quote(p.spaceId)}` : ''}` },
  { key: 'pages.recent', title: 'Недавние страницы', cat: 'knowledge', display: 'table',
    params: [{ key: 'spaceId', title: 'Пространство', kind: 'space' }],
    columns: ['title', 'space', 'updated'],
    sql: (p) => `SELECT p.title, COALESCE((SELECT s.name FROM spaces s WHERE s.id = p.space_id), '') AS space, p.updated
      FROM pages p ${p.spaceId ? `WHERE p.space_id = ${quote(p.spaceId)}` : ''} ORDER BY p.updated DESC` },
  { key: 'pages.editsPerDay', title: 'Правки страниц за 14 дней', cat: 'knowledge', display: 'bars', params: [],
    sql: () => `${DAYS('count(e.page_id)')} LEFT JOIN page_edits e ON date(e.at/1000,'unixepoch','localtime') = days.d
      GROUP BY days.d ORDER BY days.d` },
  { key: 'spaces.count', title: 'Пространств', cat: 'knowledge', display: 'counter', params: [],
    sql: () => 'SELECT count(*) AS n FROM spaces' },
  { key: 'members.list', title: 'Участники команды', cat: 'team', display: 'table', params: [],
    columns: ['name', 'email', 'last_seen'],
    sql: () => 'SELECT name, email, last_seen FROM members ORDER BY name' },
  { key: 'events.today', title: 'События сегодня', cat: 'productivity', display: 'list', params: [],
    columns: ['title', 'start'],
    sql: () => `SELECT title, datetime(start/1000,'unixepoch','localtime') AS start FROM events
      WHERE date(start/1000,'unixepoch','localtime') = date('now','localtime') ORDER BY start` },
];

export const metricOf = (key) => METRICS.find((m) => m.key === key);

/** Какие форматы умеет метрика: счётчики и диаграммы по задачам заодно показываются таблицей задач. */
export function formatsOf(m) {
  if (!m) return ['counter', 'progress', 'bars', 'list', 'table'];
  if (m.display === 'table' || m.display === 'list') return ['table', 'list'];
  return [m.display, ...(m.rows ? ['table'] : [])];
}

/** Колонки таблицы: что можно выбрать и что показывается по умолчанию; null — выбирать нечего. */
export function tableColumns(cfg) {
  const m = cfg && cfg.mode !== 'sql' ? metricOf(cfg.metric) : null;
  if (!m) return null;
  if (m.rows || m.key === 'tasks.list') return { available: TASK_COLUMNS, defaults: DEFAULT_TASK_COLUMNS };
  if (m.key === 'tasks.overdue' || m.key === 'tasks.dueWeek') return { available: TASK_COLUMNS, defaults: m.columns };
  return m.columns ? { available: m.columns, defaults: m.columns } : null;
}

/** SQL для конфигурации виджета: конструктор собирает из метрики, продвинутый режим отдаёт как есть. */
export function buildSql(cfg) {
  if (!cfg) return '';
  if (cfg.mode === 'sql') return (cfg.sql || '').trim();
  const m = metricOf(cfg.metric);
  if (!m) return '';
  const table = cfg.display === 'table' && m.rows;
  return (table ? m.rows(cfg.params || {}) : m.sql(cfg.params || {})).trim();
}
