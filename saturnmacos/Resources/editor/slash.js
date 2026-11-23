// Меню «/» как в Notion: блоки по разделам, поиск по мере ввода после «/», подсказки Markdown-сокращений
// и карточка-превью сбоку. Его же открывает «+» слева от блока. Здесь же — сами Markdown-сокращения (# , - , [] …).
(function () {
  const { esc, icons, Bridge, Editors, Pages, Tasks, TASK_STATUS, pagePicker, taskPicker } = window.SaturnUI;
  const B = window.SaturnBlocks;
  const T = window.SaturnTools;

  const ti = (body, sw = 1.8) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
  const tt = (body) => `<svg viewBox="0 0 24 24" fill="currentColor">${body}</svg>`;
  const hIcon = (n, toggle) => tt(`${toggle ? '<path d="M1 9.5v6l4.2-3z"/>' : ''}<text x="${toggle ? 6 : 0}" y="18" font-family="-apple-system, sans-serif" font-size="${toggle ? 15 : 17}" font-weight="500">H</text><text x="${toggle ? 18 : 14}" y="21" font-family="-apple-system, sans-serif" font-size="${toggle ? 9.5 : 11}" font-weight="600">${n}</text>`);
  const old = Object.fromEntries((T.BLOCK_TYPES || []).map((t) => [t.key, t]));
  const DB = {
    table: ti('<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M3 9.5h18M3 14.8h18M9 9.5V20"/>'),
    board: ti('<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M9 4v16M15 4v11"/>'),
    gallery: ti('<rect x="3.5" y="4" width="7" height="7" rx="1.8"/><rect x="13.5" y="4" width="7" height="7" rx="1.8"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.8"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.8"/>'),
    list: ti('<path d="M9 6h11M9 12h11M9 18h11"/><rect x="3.5" y="4.5" width="3" height="3" rx=".8"/><rect x="3.5" y="10.5" width="3" height="3" rx=".8"/><rect x="3.5" y="16.5" width="3" height="3" rx=".8"/>'),
  };
  const ICON = {
    ...B.ICON,
    page: icons.page,
    link: icons.link,
    table: ti('<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M3 10h18M3 15h18M9.5 4v16M15 4v16" stroke-width="1.5"/>'),
    divider: ti('<path d="M4 12h16"/>', 2),
    bookmark: ti('<path d="M6 4h12v16l-6-4-6 4z"/>'),
    cols4: ti('<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M7.5 4v16M12 4v16M16.5 4v16" stroke-width="1.5"/>'),
    mention: ti('<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/><circle cx="12" cy="14" r="2.2"/><path d="M14.2 14v.8a1.5 1.5 0 0 0 3 0V14a5.2 5.2 0 1 0-2 4.1"/>'),
    date: ti('<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>'),
    task: ti('<rect x="3.5" y="4.5" width="17" height="15" rx="3"/><path d="m8 12 2.5 2.5L16 9"/>'),
    emoji: ti('<circle cx="12" cy="12" r="8.5"/><path d="M8.5 14.5c.9 1.2 2 1.8 3.5 1.8s2.6-.6 3.5-1.8"/><circle cx="9.3" cy="10" r=".6" fill="currentColor"/><circle cx="14.7" cy="10" r=".6" fill="currentColor"/>'),
    sqrt: ti('<path d="M3 13h3l3 7 5-16h7M14 10l5 6M19 10l-5 6"/>'),
  };

  const pv = (k) => old[k]?.preview || '';
  const dbRows = '<div class="pv-db-row"><i>📘</i>Конспект</div><div class="pv-db-row"><i>🧪</i>Лабораторная</div><div class="pv-db-row"><i>📝</i>Эссе</div>';

  /** Пункты меню. block — [тип, данные] нового блока; run(ctx) — своё действие; inline — вставка в текст. */
  const ITEMS = [
    { section: 'Базовые блоки' },
    { key: 'text', title: 'Текст', icon: old.text?.icon, kw: 'text paragraph текст абзац обычный', block: ['paragraph', {}], desc: 'Просто начните писать', preview: pv('text') },
    { key: 'h1', title: 'Заголовок 1', hint: '#', icon: hIcon(1), kw: 'h1 heading header заголовок большой', block: ['header', { level: 1 }], desc: 'Крупный заголовок раздела', preview: pv('h1') },
    { key: 'h2', title: 'Заголовок 2', hint: '##', icon: hIcon(2), kw: 'h2 heading header заголовок средний', block: ['header', { level: 2 }], desc: 'Заголовок поменьше', preview: pv('h2') },
    { key: 'h3', title: 'Заголовок 3', hint: '###', icon: hIcon(3), kw: 'h3 heading header заголовок маленький', block: ['header', { level: 3 }], desc: 'Подзаголовок', preview: pv('h3') },
    { key: 'h4', title: 'Заголовок 4', hint: '####', icon: hIcon(4), kw: 'h4 heading header заголовок', block: ['header', { level: 4 }], desc: 'Самый маленький заголовок', preview: '<h4>Заголовок</h4><p class="pv-mute">Текст под ним…</p>' },
    { key: 'ul', title: 'Маркированный список', hint: '-', icon: old.ul?.icon, kw: 'bulleted list unordered маркированный список точки', block: ['list', { style: 'unordered', items: [] }], desc: 'Простой список с точками', preview: pv('ul') },
    { key: 'ol', title: 'Нумерованный список', hint: '1.', icon: old.ol?.icon, kw: 'numbered list ordered нумерованный список номера', block: ['list', { style: 'ordered', items: [] }], desc: 'Список с номерами', preview: pv('ol') },
    { key: 'todo', title: 'Чек-лист', hint: '[]', icon: old.todo?.icon, kw: 'todo to-do checklist checkbox задачи чек-лист галочки дела', block: ['list', { style: 'checklist', items: [] }], desc: 'Задачи с галочками', preview: pv('todo') },
    { key: 'toggle', title: 'Раскрывающийся список', hint: '>', icon: ICON.toggle, kw: 'toggle list collapse раскрывающийся свернуть спойлер', block: ['toggle', { level: 0 }], desc: 'Прячет вложенные блоки под стрелкой',
      preview: '<div class="pv-tg"><b>▸</b>Детали поездки</div><div class="pv-tg"><b class="on">▸</b>Что взять с собой</div><div class="pv-tg-in">Паспорт, зарядка, наушники</div>' },
    { key: 'page', title: 'Страница', icon: ICON.page, kw: 'page subpage страница новая подстраница', run: newPage, desc: 'Новая страница со ссылкой отсюда',
      preview: '<div class="pv-page">📄 <u>Новая страница</u></div><p class="pv-mute">Откроется сразу после создания</p>' },
    { key: 'callout', title: 'Выноска', icon: old.callout?.icon, kw: 'callout note warning выноска заметка важно', block: ['warning', {}], desc: 'Заметный блок, чтобы привлечь внимание', preview: pv('callout') },
    { key: 'quote', title: 'Цитата', hint: '"', icon: old.quote?.icon, kw: 'quote blockquote цитата', block: ['quote', {}], desc: 'Выделить чужие слова', preview: pv('quote') },
    { key: 'table', title: 'Таблица', icon: ICON.table, kw: 'table simple таблица простая', block: ['table', {}], desc: 'Простая таблица из строк и колонок',
      preview: '<table class="pv-table"><tr><th>Имя</th><th>Роль</th></tr><tr><td>Аня</td><td>Дизайн</td></tr><tr><td>Олег</td><td>Код</td></tr></table>' },
    { key: 'polygon', title: 'Widget Polygon', icon: window.SaturnPolygon.ICON.polygon, kw: 'widget polygon grid dashboard виджет сетка полигон дашборд панель', block: ['polygon', {}], desc: 'Сетка во всю ширину текста для виджетов',
      preview: '<div class="pv-wp"><i class="w2"></i><i></i><i></i><i class="w3"></i><i></i><i></i><i></i><i></i></div>' },
    { key: 'xlsx', title: 'Импорт XLSX', icon: ICON.table, kw: 'excel xlsx импорт таблица', run: ctx => window.SaturnXlsx.open(ctx.editor, caretAnchor(ctx), ctx.block?.id), desc: 'Лист Excel в формате таблицы Artifact', preview: '<p>Текст, объединения и оформление ячеек</p>' },
    { key: 'divider', title: 'Разделитель', hint: '---', icon: ICON.divider, kw: 'divider delimiter hr line разделитель линия', block: ['delimiter', {}], desc: 'Делит страницу на части',
      preview: '<p>Первая часть</p><hr class="pv-hr"><p class="pv-mute">Вторая часть</p>' },
    { key: 'pageLink', title: 'Ссылка на страницу', icon: ICON.link, kw: 'link to page ссылка на страницу', block: ['pageLink', {}], desc: 'Ссылка на другую страницу Artifact',
      preview: '<div class="pv-page">↗ <u>Планы на год</u></div><div class="pv-page">↗ <u>Книги</u></div>' },

    { section: 'Медиа' },
    { key: 'image', title: 'Изображение', icon: ICON.image, kw: 'image picture photo картинка изображение фото', block: ['media', { kind: 'image' }], desc: 'Загрузить или вставить ссылкой', preview: '<div class="pv-img pv-photo"></div>' },
    { key: 'video', title: 'Видео', icon: ICON.video, kw: 'video youtube vimeo видео ролик', block: ['media', { kind: 'video' }], desc: 'Файл или YouTube, Vimeo, Rutube', preview: '<div class="pv-img pv-video"><b>▶</b><div class="pv-player"><i>▶</i><span>1:04</span><u><s></s></u><span>3:33</span></div></div>' },
    { key: 'audio', title: 'Аудио', icon: ICON.audio, kw: 'audio sound music аудио звук музыка', block: ['media', { kind: 'audio' }], desc: 'Запись или музыка с проигрывателем',
      preview: '<div class="pv-audio"><b>▶</b>' + Array.from({ length: 22 }, (_, i) => `<i style="height:${6 + Math.round(Math.abs(Math.sin(i * 1.7)) * 18)}px"></i>`).join('') + '</div>' },
    { key: 'code', title: 'Код', hint: '```', icon: old.code?.icon, kw: 'code snippet код программа', block: ['code', {}], desc: 'Код с подсветкой синтаксиса', preview: pv('code') },
    { key: 'file', title: 'Файл', icon: ICON.file, kw: 'file attachment pdf файл вложение', block: ['media', { kind: 'file' }], desc: 'Загрузить или вставить ссылкой',
      preview: '<div class="pv-file">📎 <span>отчёт.pdf</span><small>2,4 МБ</small></div>' },
    { key: 'bookmark', title: 'Закладка', icon: ICON.bookmark, kw: 'web bookmark link закладка ссылка превью', block: ['bookmark', {}], desc: 'Ссылка с превью сайта',
      preview: '<div class="pv-bm"><div><b>Artifact — заметки</b><small>Всё для учёбы в одном месте</small><small>🌐 saturn.app</small></div><i></i></div>' },

    { section: 'База данных' },
    { key: 'dbTable', title: 'Таблица', icon: DB.table, kw: 'database table view база данных таблица', block: ['database', { start: 'table' }], desc: 'База данных в виде таблицы',
      preview: '<table class="pv-table"><tr><th>Название</th><th>Статус</th></tr><tr><td>Конспект</td><td><span class="pv-tag b">В работе</span></td></tr><tr><td>Эссе</td><td><span class="pv-tag g">Готово</span></td></tr></table>' },
    { key: 'dbBoard', title: 'Доска', icon: DB.board, kw: 'database board kanban база данных доска канбан', block: ['database', { start: 'board' }], desc: 'Карточки по колонкам статуса',
      preview: '<div class="pv-board"><div><span class="pv-tag">Не начато</span><i></i><i></i></div><div><span class="pv-tag b">В работе</span><i></i></div><div><span class="pv-tag g">Готово</span><i></i><i></i></div></div>' },
    { key: 'dbGallery', title: 'Галерея', icon: DB.gallery, kw: 'database gallery cards база данных галерея карточки', block: ['database', { start: 'gallery' }], desc: 'Строки базы — крупными карточками',
      preview: '<div class="pv-gallery"><div><i></i>Рим</div><div><i class="b"></i>Токио</div><div><i class="c"></i>Лиссабон</div></div>' },
    { key: 'dbList', title: 'Список', icon: DB.list, kw: 'database list base база данных список', block: ['database', { start: 'list' }], desc: 'Компактный список строк базы', preview: dbRows },

    { section: 'Дополнительно' },
    { key: 'toc', title: 'Оглавление', icon: ICON.toc, kw: 'table of contents toc оглавление содержание', block: ['toc', {}], desc: 'Заголовки страницы со ссылками',
      preview: '<div class="pv-toc"><u>Введение</u><u class="i">Цели</u><u class="i">Метод</u><u>Итоги</u></div>' },
    { key: 'equation', title: 'Формула', icon: ICON.equation, kw: 'block equation math tex latex формула математика', block: ['equation', {}], desc: 'Формула в TeX на отдельной строке',
      preview: () => `<div class="pv-eq">${B.tex('\\int_0^1 x^2\\,dx = \\frac{1}{3}', true)}</div>` },
    { key: 'breadcrumb', title: 'Хлебные крошки', icon: ICON.crumbs, kw: 'breadcrumb path путь хлебные крошки', block: ['breadcrumb', {}], desc: 'Где находится эта страница',
      preview: '<div class="pv-crumbs">Учёба <i>/</i> Физика <i>/</i> <b>📄 Конспект</b></div>' },
    { key: 'th1', title: 'Раскрывающийся заголовок 1', hint: '# >', icon: hIcon(1, true), kw: 'toggle heading 1 раскрывающийся заголовок', block: ['toggle', { level: 1 }], desc: 'Крупный заголовок, который сворачивается',
      preview: '<div class="pv-tg pv-tgh1"><b class="on">▸</b>Глава первая</div><div class="pv-tg-in">Текст главы…</div>' },
    { key: 'th2', title: 'Раскрывающийся заголовок 2', hint: '## >', icon: hIcon(2, true), kw: 'toggle heading 2 раскрывающийся заголовок', block: ['toggle', { level: 2 }], desc: 'Заголовок поменьше, сворачивается',
      preview: '<div class="pv-tg pv-tgh2"><b class="on">▸</b>Раздел</div><div class="pv-tg-in">Текст раздела…</div>' },
    { key: 'th3', title: 'Раскрывающийся заголовок 3', hint: '### >', icon: hIcon(3, true), kw: 'toggle heading 3 раскрывающийся заголовок', block: ['toggle', { level: 3 }], desc: 'Подзаголовок, сворачивается',
      preview: '<div class="pv-tg pv-tgh3"><b class="on">▸</b>Подраздел</div><div class="pv-tg-in">Текст…</div>' },
    { key: 'section', title: 'Раздел (макет)', icon: window.SaturnColumns.layoutIcon([100]), kw: 'layout section раздел макет колонки блок', block: ['columns', { count: 1 }], desc: 'Отдельный блок страницы — его можно делить на колонки',
      preview: '<div class="pv-cols"><div class="pv-empty"></div></div>' },
    { key: 'layout21', title: 'Макет: широкая слева', icon: window.SaturnColumns.layoutIcon([66.67, 33.33]), kw: 'layout sidebar колонки макет боковая широкая', block: ['columns', { widths: [66.67, 33.33] }], desc: 'Основной текст и боковая колонка справа',
      preview: '<div class="pv-cols"><div class="pv-empty" style="flex:2"></div><div class="pv-empty"></div></div>' },
    { key: 'layout12', title: 'Макет: широкая справа', icon: window.SaturnColumns.layoutIcon([33.33, 66.67]), kw: 'layout sidebar колонки макет боковая широкая', block: ['columns', { widths: [33.33, 66.67] }], desc: 'Боковая колонка слева и основной текст',
      preview: '<div class="pv-cols"><div class="pv-empty"></div><div class="pv-empty" style="flex:2"></div></div>' },
    { key: 'layout121', title: 'Макет: три с боковыми', icon: window.SaturnColumns.layoutIcon([25, 50, 25]), kw: 'layout колонки макет три боковые', block: ['columns', { widths: [25, 50, 25] }], desc: 'Широкая середина и две узкие колонки по краям',
      preview: '<div class="pv-cols"><div class="pv-empty"></div><div class="pv-empty" style="flex:2"></div><div class="pv-empty"></div></div>' },
    { key: 'cols2', title: '2 колонки', icon: old.cols2?.icon, kw: 'columns 2 колонки две', block: ['columns', { count: 2 }], desc: 'Две колонки рядом', preview: '<div class="pv-cols"><div class="pv-empty"></div><div class="pv-empty"></div></div>' },
    { key: 'cols3', title: '3 колонки', icon: old.cols3?.icon, kw: 'columns 3 колонки три', block: ['columns', { count: 3 }], desc: 'Три колонки рядом', preview: '<div class="pv-cols"><div class="pv-empty"></div><div class="pv-empty"></div><div class="pv-empty"></div></div>' },
    { key: 'cols4', title: '4 колонки', icon: ICON.cols4, kw: 'columns 4 колонки четыре', block: ['columns', { count: 4 }], desc: 'Четыре колонки рядом', preview: '<div class="pv-cols"><div class="pv-empty"></div><div class="pv-empty"></div><div class="pv-empty"></div><div class="pv-empty"></div></div>' },

    { section: 'В строке' },
    { key: 'mention', title: 'Упомянуть страницу', icon: ICON.mention, kw: 'mention page link @ упомянуть страницу', inline: mentionPage, desc: 'Ссылка на страницу прямо в тексте',
      preview: '<p>Подробности — в <span class="pv-at">@Планы на год</span>, раздел «Лето».</p>' },
    { key: 'task', title: 'Упомянуть задачу', icon: ICON.task, kw: 'task issue key задача ключ упомянуть проект', inline: mentionTask, desc: 'Ключ задачи проекта, например SYNT-12',
      preview: '<p>Ответственный — Анна, см. <span class="pv-at">SYNT-12</span> · В работе</p>' },
    { key: 'date', title: 'Дата', icon: ICON.date, kw: 'date today tomorrow дата сегодня завтра время', inline: insertDate, desc: 'Сегодня, завтра или любая дата',
      preview: '<p>Сдать эссе <span class="pv-at">@Завтра</span></p>' },
    { key: 'emoji', title: 'Эмодзи', icon: ICON.emoji, kw: 'emoji smile эмодзи смайлик', inline: insertEmoji, desc: 'Найти и вставить эмодзи', preview: '<div class="pv-emoji">🪐 ✨ 📚 🎧</div>' },
    { key: 'math', title: 'Формула в строке', icon: ICON.sqrt, kw: 'inline equation math tex формула в строке', inline: insertMath, desc: 'TeX-формула внутри текста',
      preview: () => `<p>Энергия ${B.tex('E = mc^2', false)} — знаменитое равенство.</p>` },

    { section: 'Встраивание' },
    { key: 'embed', title: 'Встроить', icon: ICON.embed, kw: 'embed iframe youtube figma google maps spotify встроить', block: ['embed', {}], desc: 'YouTube, Figma, Google Docs, карты и другое',
      preview: '<div class="pv-img pv-embed"><b>▶</b><small>youtube.com</small></div>' },
    { key: 'html', title: 'HTML', icon: ICON.html, kw: 'html css javascript код вставка', block: ['html', {}], desc: 'Свой HTML, CSS и JavaScript',
      preview: '<pre>&lt;<b>button</b> <i>class</i>="btn"&gt;\n  Нажми меня\n&lt;/<b>button</b>&gt;</pre><div class="pv-btn">Нажми меня</div>' },
  ];

  // MARK: - Поиск

  function filter(q) {
    const s = q.trim().toLowerCase();
    if (!s) return ITEMS;
    const scored = [];
    for (const it of ITEMS) {
      if (it.section) continue;
      const t = it.title.toLowerCase();
      let score = 0;
      if (t.startsWith(s)) score = 4;
      else if (t.split(/[\s-]+/).some((w) => w.startsWith(s))) score = 3;
      else if (it.kw.split(' ').some((w) => w.startsWith(s))) score = 2;
      else if (t.includes(s) || it.kw.includes(s)) score = 1;
      if (it.hint && it.hint === s) score = 5;
      if (score) scored.push([score, it]);
    }
    return scored.sort((a, b) => b[0] - a[0]).map((x) => x[1]);
  }

  // MARK: - Где курсор

  const sel = () => document.getSelection();

  function textBefore(editable) {
    const s = sel();
    if (!s.rangeCount) return '';
    const r = document.createRange();
    r.selectNodeContents(editable);
    r.setEnd(s.getRangeAt(0).startContainer, s.getRangeAt(0).startOffset);
    return r.toString();
  }

  function caretRect() {
    const s = sel();
    if (!s.rangeCount) return null;
    const rect = s.getRangeAt(0).getClientRects()[0];
    if (rect && (rect.top || rect.left)) return rect;
    // Пустая строка: у схлопнутого выделения нет прямоугольника — берём начало поля ввода.
    const box = (st?.editable || document.activeElement).getBoundingClientRect();
    return { left: box.left, right: box.left, top: box.top, bottom: box.top + 24, height: 24 };
  }

  /** Блок, в котором editable: редактор-владелец (страница, колонка, раскрывающийся список) и индекс. */
  function blockAt(node) {
    const holder = node.closest('.ce-block');
    const owner = holder && Editors.owner(holder);
    if (!owner) return null;
    const index = [...holder.parentElement.children].filter((n) => n.classList.contains('ce-block')).indexOf(holder);
    return { editor: owner.editor, holder, index, block: owner.editor.blocks.getBlockByIndex(index) };
  }

  const SKIP = '.sc-code, .tc-table, .tc-wrap, .db, figcaption, .hb, .eq, .cdx-warning__title';

  // MARK: - Меню

  let st = null;

  const menuEl = document.createElement('div');
  menuEl.className = 'sl';
  menuEl.innerHTML = '<div class="sl-list"></div><div class="sl-foot"><button type="button" class="sl-close">Закрыть меню</button><kbd>esc</kbd></div>';
  const listEl = menuEl.querySelector('.sl-list');
  const previewEl = document.createElement('div');
  previewEl.className = 'fbar-preview sl-preview';
  previewEl.hidden = true;
  const ghost = document.createElement('span');
  ghost.className = 'sl-ghost';
  ghost.textContent = 'Введите для поиска';
  document.body.append(menuEl, previewEl, ghost);
  menuEl.addEventListener('mousedown', (e) => e.preventDefault());
  menuEl.querySelector('.sl-close').addEventListener('click', () => close());

  function open(editable) {
    const s = sel();
    if (!s.rangeCount) return;
    const r = s.getRangeAt(0);
    if (r.startContainer.nodeType !== 3 || r.startContainer.data[r.startOffset - 1] !== '/') return;
    const at = blockAt(editable);
    if (!at) return;
    st = { editable, node: r.startContainer, start: r.startOffset - 1, q: null, items: [], cursor: 0, misses: 0, ...at };
    menuEl.classList.remove('up');
    menuEl.classList.add('open');
    update();
  }

  function close() {
    if (!st) return;
    st = null;
    menuEl.classList.remove('open');
    previewEl.hidden = true;
    ghost.classList.remove('on');
  }

  /** Текст после «/»; null — курсор ушёл, меню пора закрыть. */
  function query() {
    const s = sel();
    if (!st || !s.rangeCount || !s.isCollapsed) return null;
    const r = s.getRangeAt(0);
    if (r.startContainer !== st.node || r.startOffset <= st.start || st.node.data[st.start] !== '/' || !st.node.isConnected) return null;
    const q = st.node.data.slice(st.start + 1, r.startOffset);
    return q.length > 40 || q.startsWith(' ') ? null : q;
  }

  function update() {
    const q = query();
    if (q === null) return close();
    if (q === st.q) return;
    const items = filter(q);
    const found = items.some((i) => !i.section);
    // Как в Notion: если ничего не нашлось, а пользователь продолжает печатать — меню пропадает.
    st.misses = found ? 0 : st.misses + 1;
    if (!found && (q.endsWith(' ') || st.misses > 3)) return close();
    st.q = q;
    st.items = items;
    render();
  }

  function render() {
    const q = st.q;
    let n = 0;
    listEl.innerHTML = st.items.length && st.items.some((i) => !i.section) ? st.items.map((it) => {
      if (it.section) return `<div class="sl-head">${esc(it.section)}</div>`;
      const i = n++;
      return `<button type="button" class="sl-item" data-i="${i}"><span class="sl-ic">${it.icon || ''}</span><span class="sl-title">${esc(it.title)}</span>${it.hint ? `<span class="sl-hint">${esc(it.hint)}</span>` : ''}</button>`;
    }).join('') : '<div class="sl-empty">Ничего не найдено</div>';
    st.visible = st.items.filter((i) => !i.section);
    listEl.querySelectorAll('.sl-item').forEach((b) => {
      b.addEventListener('mousemove', () => { if (+b.dataset.i !== st.cursor) focus(+b.dataset.i, false); });
      b.addEventListener('click', () => pick(st.visible[+b.dataset.i]));
    });
    // Подсказка «Введите для поиска» — пока после «/» ничего нет.
    ghost.classList.toggle('on', !q);
    place();
    focus(0, true);
    // Во время ввода раскладка ещё не обновилась — уточняем место на следующем кадре.
    requestAnimationFrame(() => { if (st) { place(); focus(st.cursor, false); } });
  }

  function place() {
    const r = caretRect();
    if (!r) return;
    if (!st.q) { ghost.style.left = r.right + 2 + 'px'; ghost.style.top = r.top + 'px'; ghost.style.height = r.height + 'px'; ghost.style.lineHeight = r.height + 'px'; }
    const h = menuEl.offsetHeight, w = menuEl.offsetWidth;
    let y = r.bottom + 8;
    const up = y + h > window.innerHeight - 10 && r.top - 8 - h > 10;
    if (up) y = r.top - 8 - h;
    menuEl.classList.toggle('up', up);
    menuEl.style.left = Math.max(10, Math.min(r.left - 12, window.innerWidth - w - 10)) + 'px';
    menuEl.style.top = Math.max(10, y) + 'px';
  }

  function focus(i, scroll) {
    if (!st?.visible?.length) { previewEl.hidden = true; return; }
    st.cursor = (i + st.visible.length) % st.visible.length;
    const items = listEl.querySelectorAll('.sl-item');
    items.forEach((b, j) => b.classList.toggle('focus', j === st.cursor));
    const b = items[st.cursor];
    if (scroll) {
      // У первого пункта раздела видно и название раздела.
      const head = b.previousElementSibling?.classList.contains('sl-head') ? b.previousElementSibling : b;
      if (head.offsetTop < listEl.scrollTop) listEl.scrollTop = head.offsetTop - 6;
      else if (b.offsetTop + b.offsetHeight > listEl.scrollTop + listEl.clientHeight) listEl.scrollTop = b.offsetTop + b.offsetHeight - listEl.clientHeight + 6;
    }
    showPreview(st.visible[st.cursor], b);
  }

  function showPreview(it, b) {
    if (!it || !it.preview) { previewEl.hidden = true; return; }
    const html = typeof it.preview === 'function' ? it.preview() : it.preview;
    previewEl.innerHTML = `<div class="pv-sheet">${html}</div><div class="pv-desc">${esc(it.desc)}</div>`;
    previewEl.hidden = false;
    const mr = menuEl.getBoundingClientRect(), ir = b.getBoundingClientRect();
    const w = previewEl.offsetWidth, h = previewEl.offsetHeight;
    let x = mr.right + 8;
    if (x + w > window.innerWidth - 8) x = mr.left - w - 8;
    const y = Math.max(8, Math.min(ir.top - 8, window.innerHeight - h - 8));
    previewEl.style.left = x + 'px';
    previewEl.style.top = y + 'px';
  }

  // MARK: - Выбор

  async function pick(it) {
    if (!st || !it) return;
    const ctx = { ...st };
    close();
    // Убираем «/запрос» из текста — через выделение, чтобы работала отмена.
    const s = sel();
    const r = document.createRange();
    r.setStart(ctx.node, ctx.start);
    r.setEnd(ctx.node, Math.min(ctx.node.data.length, ctx.start + 1 + (ctx.q || '').length));
    s.removeAllRanges();
    s.addRange(r);
    document.execCommand('delete');
    ctx.range = s.rangeCount ? s.getRangeAt(0).cloneRange() : null;
    ctx.empty = ctx.block?.name === 'paragraph' && !ctx.editable.textContent.replace(/​/g, '').trim();
    try {
      if (it.inline) it.inline(ctx);
      else if (it.run) await it.run(ctx);
      else placeBlock(ctx, it.block[0], JSON.parse(JSON.stringify(it.block[1])));
    } catch (err) { console.warn('slash', it.key, err); }
  }

  const TEXTY = new Set(['paragraph', 'header', 'list', 'quote', 'warning', 'toggle', 'code']);

  /** Пустой абзац заменяется новым блоком, иначе блок встаёт следующим. */
  function placeBlock(ctx, type, data) {
    const { editor } = ctx;
    const at = ctx.empty ? ctx.index : ctx.index + 1;
    editor.blocks.insert(type, data, {}, at, true, ctx.empty);
    if (TEXTY.has(type)) requestAnimationFrame(() => { try { editor.caret.setToBlock(at, 'start'); } catch (e) {} });
    else if (type === 'delimiter' || type === 'toc' || type === 'breadcrumb') {
      // После неинтерактивного блока — пустой абзац, чтобы сразу писать дальше.
      if (at + 1 >= editor.blocks.getBlocksCount() || editor.blocks.getBlockByIndex(at + 1)?.name !== 'paragraph') editor.blocks.insert('paragraph', {}, {}, at + 1, true);
      requestAnimationFrame(() => { try { editor.caret.setToBlock(at + 1, 'start'); } catch (e) {} });
    }
    return at;
  }

  async function newPage(ctx) {
    const p = await Bridge.request({ type: 'createPage', title: '' });
    if (!p) return;
    placeBlock(ctx, 'pageLink', { id: p.id, title: p.title || '', icon: p.icon || '' });
    // Ссылка должна успеть сохраниться до перехода на новую страницу.
    await Bridge.saveNow?.();
    Bridge.openPage(p.id);
  }

  /** Вставка HTML в текст там, где был «/». */
  function insertAt(ctx, html) {
    ctx.editable.focus();
    const s = sel();
    if (ctx.range) { s.removeAllRanges(); s.addRange(ctx.range); }
    document.execCommand('insertHTML', false, html);
  }

  const caretAnchor = (ctx) => {
    const r = ctx.range?.getClientRects()[0] || ctx.editable.getBoundingClientRect();
    return { left: r.left, right: r.left, top: r.top, bottom: r.bottom, width: 0, height: r.height };
  };

  function mentionPage(ctx) {
    pagePicker(caretAnchor(ctx), {
      title: 'Упомянуть страницу',
      onPick: (p) => insertAt(ctx, `<a href="#page:${esc(p.id)}" class="sc-page">@${esc(Pages.title(p))}</a>&nbsp;`),
      onCreate: async (title) => {
        const p = await Bridge.request({ type: 'createPage', title });
        if (p) insertAt(ctx, `<a href="#page:${esc(p.id)}" class="sc-page">@${esc(Pages.title(p))}</a>&nbsp;`);
      },
    });
  }

  const taskHTML = (t) => `<a href="#task:${esc(t.key)}" class="sc-task">${esc(t.key)}</a>&nbsp;`;
  function mentionTask(ctx) {
    taskPicker(caretAnchor(ctx), { onPick: (t) => insertAt(ctx, taskHTML(t)) });
  }

  /**
   * Упоминание задачи: в тексте хранится только ключ (SYNT-12) — его видят поиск и Markdown.
   * Название, статус и исполнитель подставляются при показе и в сохранение не попадают.
   */
  function decorateTasks(root) {
    root.querySelectorAll('a.sc-task').forEach((a) => {
      if (a.contentEditable !== 'false') a.contentEditable = 'false';
      const key = (a.getAttribute('href') || '').replace('#task:', '');
      if (a.textContent !== key) a.textContent = key;
      const t = Tasks.get(key);
      const state = t ? t.status : Tasks.list.length ? 'missing' : 'unknown';
      if (a.dataset.state !== state) a.dataset.state = state;
      const label = t ? t.title : '';
      if (a.dataset.title !== label) a.dataset.title = label;
      const tip = t ? [t.key, t.title, TASK_STATUS[t.status], t.assignee && `Ответственный: ${t.assignee}`, t.project].filter(Boolean).join(' · ') : 'Задача не найдена';
      if (a.title !== tip) a.title = tip;
    });
  }
  const taskRoot = document.getElementById('editor');
  if (taskRoot) {
    new MutationObserver(() => decorateTasks(taskRoot)).observe(taskRoot, { childList: true, subtree: true, characterData: true });
    Tasks.onChange(() => decorateTasks(taskRoot));
  }
  document.addEventListener('click', (e) => {
    const a = e.target.closest?.('a.sc-task');
    if (!a) return;
    e.preventDefault(); e.stopPropagation();
    Bridge.post({ type: 'openTask', key: (a.getAttribute('href') || '').replace('#task:', '') });
  }, true);

  function insertDate(ctx) {
    B.datePicker(caretAnchor(ctx), (iso) => insertAt(ctx, `<time class="sc-date" datetime="${iso}">@${iso}</time>&nbsp;`));
  }

  function insertEmoji(ctx) {
    const pop = window.SaturnIconPicker.open(caretAnchor(ctx), {
      current: '',
      onPick: (c) => { if (!c) return; pop?.close(); insertAt(ctx, esc(c)); },
    });
  }

  function insertMath(ctx) {
    B.texEditor(caretAnchor(ctx), {
      value: '', display: false,
      onDone: (v) => { if (v) insertAt(ctx, `<span class="sc-math">${esc(v)}</span>&nbsp;`); else { ctx.editable.focus(); } },
    });
  }

  // MARK: - Клавиши и ввод

  window.addEventListener('keydown', (e) => {
    if (st) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || (e.key === 'Tab' && st.visible?.length)) {
        e.preventDefault(); e.stopPropagation();
        focus(st.cursor + (e.key === 'ArrowUp' || (e.key === 'Tab' && e.shiftKey) ? -1 : 1), true);
      } else if (e.key === 'Enter' && st.visible?.length) {
        e.preventDefault(); e.stopPropagation();
        pick(st.visible[st.cursor]);
      } else if (e.key === 'Escape') {
        e.preventDefault(); e.stopPropagation();
        close();
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        setTimeout(update, 0);
      }
    }
    // Editor.js открыл бы на «/» своё меню блоков — у нас своё (открывается по вводу символа, см. ниже).
    if (e.key === '/' && !e.metaKey && !e.ctrlKey && e.target.closest?.('#editor')) e.stopPropagation();
  }, true);

  /** «/» в начале строки или после пробела открывает меню. */
  function slashTyped(target) {
    const editable = target?.closest?.('#editor [contenteditable="true"]');
    if (!editable || target.closest(SKIP) || document.body.classList.contains('read-only')) return;
    const before = textBefore(editable).replace(/​/g, '');
    if (!before.endsWith('/') || (before.length > 1 && !/\s/.test(before[before.length - 2]))) return;
    open(editable);
  }

  window.addEventListener('input', (e) => {
    if (st) { update(); return; }
    if (e.inputType === 'insertText' && e.data === '/') { slashTyped(e.target); return; }
    shortcut(e.target);
  }, true);
  document.addEventListener('selectionchange', () => { if (st) requestAnimationFrame(() => st && query() === null && close()); });
  window.addEventListener('mousedown', (e) => { if (st && !menuEl.contains(e.target)) close(); }, true);
  window.addEventListener('scroll', () => { if (st) place(); }, { passive: true });
  window.addEventListener('blur', close);

  // «+» слева от блока открывает то же меню: в пустом абзаце — прямо в нём, иначе в новом под блоком.
  const plus = (e) => e.target.closest?.('#editor .ce-toolbar__plus');
  window.addEventListener('mousedown', (e) => { if (plus(e)) { e.preventDefault(); e.stopPropagation(); } }, true);
  window.addEventListener('click', (e) => {
    const btn = plus(e);
    if (!btn) return;
    e.preventDefault(); e.stopPropagation();
    const ed = btn.closest('.codex-editor');
    const y = btn.getBoundingClientRect().top + btn.offsetHeight / 2;
    const blocks = [...ed.querySelectorAll(':scope > .codex-editor__redactor > .ce-block')];
    const holder = blocks.find((b) => { const r = b.getBoundingClientRect(); return y >= r.top - 4 && y <= r.bottom + 4; }) || blocks[blocks.length - 1];
    const at = holder && blockAt(holder);
    if (!at) return;
    try { at.editor.toolbar.close(); } catch (err) {}
    let index = at.index;
    const empty = at.block?.name === 'paragraph' && !holder.textContent.trim();
    if (!empty) { at.editor.blocks.insert('paragraph', {}, {}, index + 1, true); index += 1; }
    requestAnimationFrame(() => {
      at.editor.caret.setToBlock(index, 'start');
      document.execCommand('insertText', false, '/');
      const editable = at.editor.blocks.getBlockByIndex(index)?.holder.querySelector('[contenteditable="true"]');
      if (editable && !st) open(editable);
    });
  }, true);

  // MARK: - Markdown-сокращения

  /** Что напечатано в начале абзаца → какой блок. '---' и '```' срабатывают сразу, остальное — после пробела. */
  function shortcutFor(t) {
    if (t === '---') return ['delimiter', {}];
    if (t === '```') return ['code', {}];
    if (!/\s$/.test(t)) return null;
    const s = t.slice(0, -1);
    let m;
    if ((m = s.match(/^(#{1,4})$/))) return ['header', { level: m[1].length }];
    if (s === '-' || s === '*' || s === '+') return ['list', { style: 'unordered', items: [] }];
    if (/^1[.)]$/.test(s)) return ['list', { style: 'ordered', items: [] }];
    if (s === '[]' || s === '[ ]') return ['list', { style: 'checklist', items: [] }];
    if (s === '>') return ['toggle', { level: 0 }];
    if (s === '"' || s === '«') return ['quote', {}];
    return null;
  }

  function shortcut(target) {
    const editable = target?.closest?.('#editor .ce-paragraph[contenteditable="true"], #editor .ce-header[contenteditable="true"]');
    if (!editable || document.body.classList.contains('read-only')) return;
    const before = textBefore(editable).replace(/ /g, ' ');
    if (before.length > 6) return;
    const at = blockAt(editable);
    if (!at) return;
    // В заголовке «> » делает его раскрывающимся (# → > в подсказках меню).
    const heading = at.block?.name === 'header';
    const to = heading ? (before === '> ' ? ['toggle', { level: Math.min(3, +editable.tagName.slice(1)) }] : null) : shortcutFor(before);
    if (!to || (!heading && at.block?.name !== 'paragraph')) return;
    // Сокращение стираем, остальной текст абзаца переезжает в новый блок.
    const r = document.createRange();
    r.selectNodeContents(editable);
    r.setEnd(sel().getRangeAt(0).startContainer, sel().getRangeAt(0).startOffset);
    r.deleteContents();
    const rest = editable.innerHTML.replace(/^(<br>)+$/, '');
    const [type, data] = to;
    if (type === 'header' || type === 'quote' || type === 'toggle') data.text = rest;
    else if (type === 'list') data.items = [{ content: rest, meta: data.style === 'checklist' ? { checked: false } : {}, items: [] }];
    else if (type === 'code') data.code = rest ? new DOMParser().parseFromString(rest, 'text/html').body.textContent : '';
    setTimeout(() => placeBlock({ ...at, empty: true }, type, data), 0);
  }

  window.SaturnSlash = { ITEMS, open, close };
})();
