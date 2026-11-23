// Виды виджетов дашборда — как Data/Widgets.swift. span: 1 — компактный (1 колонка), 2 — стандартный (2), 3 — широкий (4).
export const SIZES = { 1: { title: 'Компактный', cols: 1 }, 2: { title: 'Стандартный', cols: 2 }, 3: { title: 'Широкий', cols: 4 } };

export const CATEGORIES = { world: 'Мир', knowledge: 'Знания', productivity: 'Продуктивность', communication: 'Почта', saturn: 'Artifact' };

// [название, подзаголовок, значок, категория, акцент, размер по умолчанию]
export const KINDS = {
  greeting: ['Приветствие', 'Настроение Artifact и контекст дня', 'sunrise', 'saturn', '#FF9F0A', 2],
  recent: ['Недавние страницы', 'Продолжайте работу без лишнего поиска', 'history', 'knowledge', '#0A84FF', 2],
  quickNote: ['Быстрая запись', 'Сохраняйте мысль сразу в нужное пространство', 'square-pen', 'knowledge', '#BF5AF2', 2],
  mail: ['Почта', 'Новые письма из всех подключённых ящиков', 'mail', 'communication', '#64D2FF', 3],
  spaces: ['Пространства', 'Быстрый доступ к разделам базы знаний', 'layout-grid', 'knowledge', '#7D7AFF', 1],
  calendar: ['Календарь', 'Месяц, сегодняшняя дата и встречи дня', 'calendar', 'knowledge', '#FF453A', 1],
  saturn: ['Artifact', 'Состояние агента и текущий этап работы', 'sparkles', 'saturn', '#30D5C8', 1],
  stats: ['Статистика', 'Объём страниц, папок, слов и писем', 'chart-column', 'knowledge', '#30D158', 1],
  tasks: ['Задачи', 'Отдельные задачи с дедлайнами и чек-листы со всех страниц', 'list-checks', 'productivity', '#63E6BE', 2],
  search: ['Поиск по базе', 'Полнотекстовый поиск по вашей базе', 'search', 'knowledge', '#8E9BFF', 2],
  dailyNote: ['Ежедневная заметка', 'План и дневник на сегодня в один клик', 'book-open', 'knowledge', '#FFD60A', 1],
  focus: ['Фокус-таймер', 'Таймер на 15, 25 или 50 минут', 'timer', 'productivity', '#FF375F', 1],
  quickActions: ['Быстрые действия', 'Новая страница и основные разделы', 'zap', 'productivity', '#FF9F0A', 1],
  discovery: ['Случайная страница', 'Возвращайтесь к полезным забытым заметкам', 'shuffle', 'knowledge', '#DA70FF', 2],
  music: ['Сейчас играет', 'Плеер для фоновой музыки, пока вы работаете', 'music', 'saturn', '#FF375F', 2],
  weather: ['Погода', 'Сейчас, по часам и на пять дней вперёд', 'cloud-sun', 'world', '#5AC8FA', 2],
  rates: ['Курсы валют', 'Доллар, евро, юань по ЦБ и биткоин', 'russian-ruble', 'world', '#30D158', 2],
  worldClock: ['Мировое время', 'Москва, Нью-Йорк, Лондон и другие города', 'globe', 'world', '#FFD60A', 1],
  system: ['Система', 'Батарея, память, хранилище и нагрузка устройства', 'cpu', 'productivity', '#64D2FF', 2],
  metric: ['Своя метрика', 'Счётчики, таблицы и графики по данным проекта — конструктор или SQL', 'wand-sparkles', 'saturn', '#0A84FF', 2],
};

/** Конфиг виджета: у старых — строка ('color' | 'monochrome'), у «Своей метрики» — объект настроек. */
export const widgetConfig = (w) => (w && typeof w.config === 'object' && w.config ? w.config : { style: typeof w?.config === 'string' ? w.config : 'color' });

export const kindInfo = (k) => {
  const [title, subtitle, icon, category, accent, size] = KINDS[k] || KINDS.recent;
  return { title, subtitle, icon, category, accent, size };
};
export const defaultSize = (k) => kindInfo(k).size;
export const clampSpan = (s) => Math.min(Math.max(+s || 2, 1), 3);
export const isMono = (w) => ['monochrome', 'midnight'].includes(widgetConfig(w).style);
