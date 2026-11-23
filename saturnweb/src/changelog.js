// Журнал изменений для «Что нового?» — как Data/Changelog.swift (осознанная копия: у каждой платформы свой текст).
// Свежая версия — первой: её показывает презентация, остальные — лентой ниже. Веб всегда последней версии,
// поэтому про обновление приложения здесь не пишем.
//
// highlight: { icon (Lucide), title, detail?, stat?, tint, size: small|wide|tall|large, style: light|gradient|dark, about? }
// about — абзац для ленты: есть — у нововведения свой подраздел с иллюстрацией, нет — строка «→».

export const RELEASES = [
  {
    version: '0.3',
    date: '2026-10-29',
    title: 'Artifact, который подстраивается под вас',
    lead: [
      'Сайдбар теперь ваш: спрячьте разделы, которыми не пользуетесь, сверните группы и оставьте под рукой только нужное. Выбор хранится в аккаунте — он одинаковый на любом компьютере.',
      'А здесь, в «Что нового?», всегда видно, что изменилось и зачем.',
    ],
    cover: ['panel-left', 'sparkles', 'eye-off', 'globe'],
    palette: ['#1E5F52', '#E8445A', '#3FA88E', '#F2A33A', '#F6E7D8'],
    highlights: [
      { icon: 'panel-left', title: 'Сайдбар под себя', detail: 'Прячьте разделы и группы', tint: '#6366F1', size: 'large',
        about: 'Нажмите правой кнопкой на раздел — «Скрыть», или откройте «Настроить сайдбар» рядом с настройками: там переключатели для каждого раздела и группы. Группы «Инструменты» и «Пространства» сворачиваются кликом по заголовку, а поиск открывается из любого места по ⌘K.' },
      { icon: 'refresh-cw', title: 'Всегда свежая версия', detail: 'Ничего не нужно обновлять', tint: '#10B981', size: 'wide', style: 'gradient',
        about: 'Artifact в браузере обновляется сам: новая версия приходит, как только вы открываете или перезагружаете вкладку. Ничего скачивать и ставить не нужно.' },
      { icon: 'gift', title: 'Что нового?', detail: 'Презентация каждой версии', tint: '#F97316',
        about: 'Каждая версия начинается с короткой презентации, а ниже — журнал всех выпусков. Точка у «Что нового?» в сайдбаре подскажет, что вышло что-то свежее.' },
      { icon: 'globe', title: 'Artifact в браузере', detail: 'Все данные — на сервере', tint: '#0EA5E9', size: 'tall', style: 'dark' },
      { icon: 'layout-grid', title: 'Виджеты в строку', detail: 'Новая раскладка', tint: '#A855F7' },
      { icon: 'chevron-down', title: 'Группы сворачиваются', tint: '#64748B' },
      { icon: 'eye-off', title: 'Скрыть в один клик', detail: 'Правый клик по разделу', tint: '#EC4899', size: 'wide' },
      { icon: 'search', title: 'Поиск', detail: 'Из любого места', stat: '⌘K', tint: '#EAB308' },
    ],
    link: { title: 'Настроить сайдбар', target: 'customize-sidebar' },
  },
  {
    version: '0.2.1',
    date: '2026-10-28',
    title: 'Вход одной кнопкой',
    lead: [
      'Чтобы войти, больше не нужно копировать код: нажмите кнопку в письме, и Artifact откроется уже с аккаунтом. Код остался запасным путём.',
    ],
    cover: ['mail-open', 'badge-check', 'refresh-cw'],
    palette: ['#23395B', '#5BC0EB', '#F4D35E', '#EE964B', '#F95738'],
    highlights: [
      { icon: 'mail-open', title: 'Вход кнопкой в письме', tint: '#3B82F6' },
      { icon: 'badge-check', title: 'Код — запасной путь', tint: '#8B5CF6' },
    ],
  },
  {
    version: '0.2',
    date: '2026-10-28',
    title: 'Закрытая бета',
    lead: [
      'Artifact открылся первым тестерам. Заявка — на сайте, вход — только для одобренных аккаунтов.',
      'При первом запуске короткий онбординг поможет выбрать имя, аватар и цвета Artifact.',
    ],
    cover: ['user-round-check', 'hand', 'lock-keyhole'],
    palette: ['#2B2D42', '#8D99AE', '#EF233C', '#EDF2F4', '#D90429'],
    highlights: [
      { icon: 'user-round-check', title: 'Аккаунты Artifact', tint: '#EF4444' },
      { icon: 'hand', title: 'Онбординг', tint: '#F59E0B' },
      { icon: 'lock-keyhole', title: 'Вход для одобренных', tint: '#0EA5E9' },
    ],
  },
  {
    version: '0.1',
    date: '2026-10-28',
    title: 'Привет, Artifact',
    lead: [
      'Первая версия: пространства, страницы и базы данных, почта, календарь, новости и дашборд с виджетами — в одном окне.',
      'Записи встреч с расшифровкой и саммари, а Artifact MCP пускает к вашим страницам любых агентов.',
    ],
    cover: ['layers', 'mail', 'calendar', 'audio-waveform'],
    palette: ['#0B0C10', '#4CA8FF', '#8F80FF', '#1F8A8A', '#F2F2F2'],
    highlights: [
      { icon: 'layers', title: 'Пространства и страницы', tint: '#6366F1' },
      { icon: 'audio-waveform', title: 'Записи встреч', tint: '#EC4899' },
      { icon: 'waypoints', title: 'Artifact MCP', tint: '#1F8A8A' },
    ],
    link: { title: 'Открыть дашборд', target: 'dashboard' },
  },
];

export const latest = RELEASES[0];

/** Последняя версия, чью презентацию видел пользователь (настройка аккаунта): пока старее — у пункта горит точка. */
export const SEEN_KEY = 'whatsNew.seen';

export const dateTitle = (r) =>
  new Date(r.date + 'T12:00:00').toLocaleDateString('ru', { day: 'numeric', month: 'long', year: 'numeric' }).replace(' г.', '');
