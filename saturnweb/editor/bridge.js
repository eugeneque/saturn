// Мост между редактором и Saturn: Swift зовёт window.saturn.load(...), редактор шлёт изменения в webkit.messageHandlers.saturn.
(function () {
  const post = (msg) => window.webkit?.messageHandlers?.saturn?.postMessage(msg);
  // Ошибки редактора — в системный журнал Saturn (Console.app, «Saturn: editor»).
  window.addEventListener('error', (e) => post({ type: 'jsError', text: `${e.message} @ ${e.filename?.split('/').pop()}:${e.lineno}` }));
  window.addEventListener('unhandledrejection', (e) => post({ type: 'jsError', text: String(e.reason?.stack || e.reason) }));
  const $ = (id) => document.getElementById(id);
  let editor = null;
  let saveTimer = null;
  let releaseEditor = null;

  const i18n = {
    messages: {
      ui: {
        blockTunes: { toggler: { 'Click to tune': 'Настроить', 'or drag to move': 'или перетащите' } },
        inlineToolbar: { converter: { 'Convert to': 'Превратить в' } },
        toolbar: { toolbox: { Add: 'Добавить блок' } },
        popover: { Filter: 'Поиск', 'Nothing found': 'Ничего не найдено', 'Convert to': 'Превратить в' },
      },
      toolNames: {
        Text: 'Текст', Heading: 'Заголовок', List: 'Список', 'Unordered List': 'Маркированный список',
        'Ordered List': 'Нумерованный список', Checklist: 'Чек-лист', Quote: 'Цитата', Code: 'Код',
        Delimiter: 'Разделитель', Table: 'Таблица', Warning: 'Выноска', Marker: 'Маркер',
        InlineCode: 'Моноширинный', Underline: 'Подчёркнутый', Strike: 'Зачёркнутый', Bold: 'Жирный', Italic: 'Курсив', Link: 'Ссылка',
        Bookmark: 'Закладка', 'Ссылка на страницу': 'Ссылка на страницу', 'База данных': 'База данных',
        'Heading 4': 'Заголовок 4',
      },
      tools: {
        header: { 'Heading 1': 'Заголовок 1', 'Heading 2': 'Заголовок 2', 'Heading 3': 'Заголовок 3', 'Heading 4': 'Заголовок 4' },
        list: { Unordered: 'Маркированный', Ordered: 'Нумерованный', Checklist: 'Чек-лист',
                'Start with': 'Начать с', 'Counter type': 'Тип счётчика' },
        warning: { Title: 'Заголовок', Message: 'Текст выноски' },
        link: { 'Add a link': 'Вставьте ссылку' },
        stub: { 'The block can not be displayed correctly.': 'Блок нельзя показать' },
        table: {
          'Add column to left': 'Колонка слева', 'Add column to right': 'Колонка справа',
          'Delete column': 'Удалить колонку', 'Add row above': 'Строка выше', 'Add row below': 'Строка ниже',
          'Delete row': 'Удалить строку', 'With headings': 'С заголовками', 'Without headings': 'Без заголовков',
          Heading: 'Заголовок',
        },
        quote: { 'Align Left': 'По левому краю', 'Align Center': 'По центру' },
        code: { 'Enter a code': 'Код' },
      },
      blockTunes: {
        delete: { Delete: 'Удалить', 'Click to delete': 'Нажмите ещё раз' },
        moveUp: { 'Move up': 'Выше' },
        moveDown: { 'Move down': 'Ниже' },
      },
    },
  };

  const T = window.SaturnTools;
  const L = window.SaturnLinks;
  const UI = window.SaturnUI;
  const P = window.SaturnPages;
  L.connect(post);
  UI.Bridge.connect(post);
  // linkStyle — последним: его правила для <a> (класс и значок упоминания) заменяют правила встроенной «Ссылки».
  const inlineTools = ['bold', 'italic', 'link', 'underline', 'strike', 'inlineCode', 'textColor', 'highlight', 'date', 'linkStyle'];
  const B = window.SaturnBlocks;
  const tools = {
    header: { class: Header, inlineToolbar: inlineTools, config: { levels: [1, 2, 3, 4], defaultLevel: 2, placeholder: 'Заголовок' } },
    list: { class: EditorjsList, inlineToolbar: inlineTools, config: { defaultStyle: 'unordered' } },
    table: { class: Table, inlineToolbar: inlineTools, config: { rows: 2, cols: 3, withHeadings: true } },
    quote: { class: Quote, inlineToolbar: inlineTools, config: { quotePlaceholder: 'Цитата', captionPlaceholder: 'Автор' } },
    warning: { class: Warning, inlineToolbar: inlineTools, config: { titlePlaceholder: 'Заголовок', messagePlaceholder: 'Текст выноски' } },
    code: { class: T.SaturnCode },
    delimiter: Delimiter,
    underline: T.Underline,
    strike: T.Strike,
    inlineCode: T.Code,
    textColor: T.TextColor,
    highlight: T.Highlight,
    bookmark: L.Bookmark,
    linkStyle: L.LinkStyle,
    pageLink: P.PageLink,
    database: window.SaturnDatabase.Database,
    media: B.Media,
    embed: B.Embed,
    html: B.Html,
    toc: B.Toc,
    breadcrumb: B.Breadcrumb,
    equation: B.Equation,
    date: B.DateTool,
  };
  // Внутри колонок и раскрывающихся списков — те же блоки, кроме самих колонок.
  const nestedTools = { ...tools };
  nestedTools.toggle = tools.toggle = { class: B.Toggle, inlineToolbar: inlineTools, config: { tools: () => nestedTools, i18n, inlineToolbar: inlineTools } };
  tools.columns = { class: window.SaturnColumns.Columns, config: { tools: () => nestedTools, i18n, inlineToolbar: inlineTools } };

  const formatBar = new T.FormatBar(() => editor, post);
  new L.LinkMenu(() => editor);

  // Сочетания для инструментов, которых нет во встроенной панели Editor.js.
  document.addEventListener('keydown', (e) => {
    if (!e.metaKey || !formatBar.selectionInEditor()) return;
    const k = e.key.toLowerCase();
    if (k === 'x' && e.shiftKey) { e.preventDefault(); document.execCommand('strikeThrough'); }
    else if (k === 'u' && !e.shiftKey) { e.preventDefault(); document.execCommand('underline'); }
    else if (k === 'e') { e.preventDefault(); formatBar.range = document.getSelection().getRangeAt(0).cloneRange(); formatBar.wrap('code', 'inline-code'); }
    else if (k === 'k') { e.preventDefault(); formatBar.range = document.getSelection().getRangeAt(0).cloneRange(); formatBar.show(); formatBar.openPop('link', formatBar.el.querySelector('[data-pop="link"]')); }
  }, true);

  function scheduleSave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveNow, 350);
    window.SaturnDates.schedule();
  }

  async function saveNow() {
    clearTimeout(saveTimer);
    if (!editor) return;
    const data = await editor.save();
    post({ type: 'change', data: JSON.stringify(data) });
  }
  // Перед переходом на другую страницу (новая страница из «/») изменения уходят сразу.
  UI.Bridge.saveNow = saveNow;

  async function load(doc) {
    $('crumbs').textContent = doc.crumbs || '';
    $('meta').textContent = doc.meta || '';
    $('title').textContent = doc.title || '';
    $('icon').textContent = doc.icon || '';
    if (doc.accent) document.documentElement.style.setProperty('--accent', doc.accent);
    UI.Pages.set(doc.pages || [], doc.id || '');
    cover.load(doc.cover, !!doc.readOnly);
    document.body.classList.toggle('has-icon', !!doc.icon);
    document.body.classList.toggle('read-only', !!doc.readOnly);

    let data = { blocks: [] };
    try { if (doc.data) data = JSON.parse(doc.data); } catch (e) {}

    if (editor) { await editor.isReady; editor.destroy(); editor = null; }
    editor = new EditorJS({
      holder: 'editor',
      tools,
      i18n,
      inlineToolbar: inlineTools,
      data,
      readOnly: !!doc.readOnly,
      placeholder: 'Пишите или нажмите «/» для команд',
      onChange: scheduleSave,
    });
    await editor.isReady;
    releaseEditor?.();
    releaseEditor = UI.Editors.add(editor, $('editor'));
    window.SaturnDates.configure(doc.dates);
    if (!doc.title) $('title').focus();
  }

  // Заголовок: Enter переводит в первый блок, без переносов строк.
  $('title').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      editor?.caret.setToFirstBlock('start');
    }
  });
  $('title').addEventListener('input', () => post({ type: 'title', text: $('title').textContent.trim() }));
  $('title').addEventListener('paste', (e) => {
    e.preventDefault();
    document.execCommand('insertText', false, (e.clipboardData.getData('text/plain') || '').replace(/\s+/g, ' '));
  });

  // Значок — одна эмодзи из своего окна выбора. «Добавить значок» ставит случайную, как в Notion.
  function setIcon(icon) {
    $('icon').textContent = icon;
    document.body.classList.toggle('has-icon', !!icon);
    post({ type: 'icon', text: icon });
  }
  let iconPop = null;
  function pickIcon() {
    if (document.body.classList.contains('read-only')) return;
    if (iconPop) { iconPop.close(); return; }
    if (!$('icon').textContent) setIcon(window.SaturnIconPicker.random());
    $('icon').classList.add('picking');
    iconPop = window.SaturnIconPicker.open($('icon'), { current: $('icon').textContent, onPick: setIcon });
    iconPop.opts.onClose = () => { iconPop = null; $('icon').classList.remove('picking'); };
  }
  $('icon').addEventListener('click', pickIcon);
  $('addIcon').addEventListener('click', () => setIcon(window.SaturnIconPicker.random()));

  // Обложка: «Добавить обложку» ставит случайный градиент, дальше — галерея, своя картинка или ссылка.
  const cover = new P.Cover({ el: $('cover'), onChange: (data) => post({ type: 'cover', data }) });
  $('addCover').addEventListener('click', () => cover.addRandom());

  window.saturn = {
    load,
    pickIcon,
    aiResult(id, text, error) { formatBar.aiResult(id, text, error); },
    unfurlResult(id, meta) { L.unfurlResult(id, meta); },
    setIcon(icon) { $('icon').textContent = icon || ''; document.body.classList.toggle('has-icon', !!icon); },
    setPages(list) { UI.Pages.set(list); },
    reply(id, value) { UI.Bridge.reply(id, value); },
    setMeta(text) { $('meta').textContent = text || ''; },
    focusTitle() { $('title').focus(); },
    refreshDates() { window.SaturnDates.refresh(); },
    insertTodos(blockId, items) { window.SaturnDates.insertTodos(editor, blockId, items); },
  };
  post({ type: 'ready' });
})();
