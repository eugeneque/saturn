// Мост между редактором и Artifact: Swift зовёт window.saturn.load(...), редактор шлёт изменения в webkit.messageHandlers.saturn.
(function () {
  let editSeq = 0, dirty = false, composing = false, loading = false, generation = 0;
  const unacked = new Set();
  const post = (msg) => {
    if (['change', 'title', 'icon', 'cover'].includes(msg.type)) { msg.editSeq = ++editSeq; unacked.add(editSeq); }
    window.webkit?.messageHandlers?.saturn?.postMessage(msg);
  };
  document.addEventListener('compositionstart', () => { composing = true; });
  document.addEventListener('compositionend', () => { composing = false; scheduleSave(); });
  document.addEventListener('input', e => { if (e.target.closest('#editor')) scheduleSave(); }, true);
  // Любой ввод пользователя (символ, вставка, удаление): чужая правка не применяется поверх него.
  let inputSeq = 0;
  document.addEventListener('beforeinput', () => { inputSeq++; }, true);
  document.addEventListener('keydown', () => { inputSeq++; }, true);
  let selectionBookmark = null, saving = false, remoteLocked = false, remoteCaret = null;
  function prepareRemote() {
    if (remoteLocked || dirty || saving || composing || loading || unacked.size || formatBar.visible || C.busy || UI.Bridge.history?.restoring) return false;
    // Курсор целиком (поле и выделение): inert ниже снимает фокус, а обновление без перезагрузки вернёт его на место.
    remoteCaret = saveCaret();
    const sel = document.getSelection(), node = sel?.anchorNode;
    const el = node?.nodeType === 1 ? node : node?.parentElement;
    const block = el?.closest('.ce-block');
    selectionBookmark = { block: block?.dataset.id, title: !!el?.closest('#title'), offset: sel?.anchorOffset || 0, scroll: scrollY };
    remoteLocked = true; document.body.inert = true;
    return true;
  }
  function cancelRemote() { remoteLocked = false; document.body.inert = false; }
  async function loadRemote(doc) {
    const bookmark = selectionBookmark, caret = remoteCaret;
    remoteCaret = null;
    // Та же страница в том же режиме: меняем только чужие блоки, без пересоздания редактора (macOS, Sync.swift).
    if (editor && lastDoc && doc.id === lastDoc.id && !!doc.readOnly === locked && (doc.editing === undefined || (!!doc.editing && !locked) === editing)) {
      try {
        const meta = {};
        if ((doc.title || '') !== $('title').textContent) meta.title = doc.title || '';
        if ((doc.icon || '') !== $('icon').textContent) meta.icon = doc.icon || '';
        if (JSON.stringify(doc.cover || null) !== JSON.stringify(lastDoc.cover || null)) meta.cover = doc.cover;
        document.body.inert = false;
        const result = await applyRemote({ base: lastDoc.data, data: doc.data, meta, caret, locked: true });
        if (result) {
          refreshChrome(doc);
          lastDoc = { ...doc, data: lastDoc.data, title: $('title').textContent, icon: $('icon').textContent };
          cancelRemote();
          restoreCaret(caret);
          return;
        }
      } catch (e) { console.warn('loadRemote', e); }
    }
    try {
      await load(doc);
      cancelRemote();
      const target = bookmark?.title ? $('title') : [...document.querySelectorAll('.ce-block')].find(el => el.dataset.id === bookmark?.block)?.querySelector('[contenteditable=true]');
      if (target) {
        target.focus(); const walk = document.createTreeWalker(target, NodeFilter.SHOW_TEXT); const text = walk.nextNode();
        if (text) document.getSelection().setPosition(text, Math.min(bookmark.offset, text.length));
      }
      if (bookmark) scrollTo(0, bookmark.scroll);
    } finally { cancelRemote(); }
  }
  // Ошибки редактора — в системный журнал Artifact (Console.app, «Artifact: editor»).
  window.addEventListener('error', (e) => post({ type: 'jsError', text: `${e.message} @ ${e.filename?.split('/').pop()}:${e.lineno}` }));
  window.addEventListener('unhandledrejection', (e) => post({ type: 'jsError', text: String(e.reason?.stack || e.reason) }));
  const $ = (id) => document.getElementById(id);
  let editor = null;
  let saveTimer = null, dirtySince = 0;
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
          Heading: 'Заголовок', Stretch: 'Расширенный', Collapse: 'Стандартный',
        },
        quote: { 'Align Left': 'По левому краю', 'Align Center': 'По центру' },
        code: { 'Enter a code': 'Код' },
      },
      blockTunes: {
        delete: { Delete: 'Удалить', 'Click to delete': 'Нажмите ещё раз' },
        duplicate: { Duplicate: 'Дублировать' },
        moveUp: { 'Move up': 'Выше' },
        moveDown: { 'Move down': 'Ниже' },
      },
    },
  };

  const T = window.SaturnTools;
  const L = window.SaturnLinks;
  const UI = window.SaturnUI;
  const P = window.SaturnPages;
  const C = window.SaturnComments;
  L.connect(post);
  UI.Bridge.connect(post);
  // linkStyle — последним: его правила для <a> (класс и значок упоминания) заменяют правила встроенной «Ссылки».
  const inlineTools = ['bold', 'italic', 'link', 'underline', 'strike', 'inlineCode', 'textColor', 'highlight', 'date', 'comment', 'linkStyle'];
  const B = window.SaturnBlocks;
  const tools = {
    header: { class: Header, inlineToolbar: inlineTools, config: { levels: [1, 2, 3, 4], defaultLevel: 2, placeholder: 'Заголовок' } },
    list: { class: EditorjsList, inlineToolbar: inlineTools, config: { defaultStyle: 'unordered' } },
    table: { class: window.SaturnTable, inlineToolbar: inlineTools, config: { rows: 2, cols: 3, withHeadings: true } },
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
    comment: C.Tool,
    // «Дублировать» в меню блока «⋮⋮» (рядом с «Выше / Удалить / Ниже»).
    duplicate: window.SaturnInteract.DuplicateTune,
  };
  // Внутри колонок и раскрывающихся списков — те же блоки, кроме самих колонок.
  const nestedTools = { ...tools };
  const tunes = ['duplicate'];
  nestedTools.toggle = tools.toggle = { class: B.Toggle, inlineToolbar: inlineTools, config: { tools: () => nestedTools, i18n, inlineToolbar: inlineTools, tunes } };
  // Сетка виджетов — только на самой странице, не внутри колонок и списков.
  tools.polygon = { class: window.SaturnPolygon.Polygon };
  tools.columns = { class: window.SaturnColumns.Columns, config: { tools: () => nestedTools, i18n, inlineToolbar: inlineTools, tunes } };

  // Форматирование — панелью вверху страницы, а не над выделением. Справа на ней — соавторы и «Сохранить».
  const formatBar = new T.FormatBar(() => editor, post, { docked: true, onFinish: () => finishEditing() });

  /**
   * Просмотр и правка. Страница открывается «запечённой» — только чтение, без панели, сеток и рамок колонок.
   * «Редактировать» (у Artifact) включает правку: панель форматирования, границы колонок, инструменты.
   * Изменения сохраняются сразу (соавторы видят их вживую); «Сохранить» завершает правку и сообщает остальным.
   */
  let lastDoc = null, editing = false, locked = false, editedSinceEnter = false, editedSincePing = false;
  function markEdited() {
    if (loading || !editing) return;
    editedSincePing = true;
    if (!editedSinceEnter) { editedSinceEnter = true; updateEditUI(); }
  }
  function updateEditUI() {
    const b = formatBar.el.querySelector('.tb-save');
    if (b) { b.textContent = editedSinceEnter ? 'Сохранить' : 'Готово'; b.classList.toggle('primary', editedSinceEnter); }
  }
  async function setEditing(on) {
    if (locked || !editor || !lastDoc || on === editing) return;
    // Комментарии из просмотра должны попасть в новый редактор даже до срабатывания автосохранения.
    await saveNow();
    const data = lastDoc.data;
    editing = on;
    if (on) editedSinceEnter = false;
    await load({ ...lastDoc, data, title: $('title').textContent, icon: $('icon').textContent, editing: on });
    updateEditUI();
    post({ type: 'editing', on });
    if (on && !$('title').textContent.trim()) $('title').focus();
  }
  async function finishEditing() {
    const edited = editedSinceEnter;
    await setEditing(false);
    post({ type: 'saved', edited });
  }

  /** Анимированное уведомление сверху: «Анна сохранила страницу». */
  function notify(text) {
    let el = document.querySelector('.sat-toast');
    if (!el) { el = document.createElement('div'); el.className = 'sat-toast'; document.body.appendChild(el); }
    el.innerHTML = `<i></i><span>${UI.esc(text)}</span>`;
    el.classList.remove('show'); void el.offsetWidth; el.classList.add('show');
    clearTimeout(el.timer);
    el.timer = setTimeout(() => el.classList.remove('show'), 4200);
  }
  const linkMenu = new L.LinkMenu(() => editor);

  // Сочетания для инструментов, которых нет во встроенной панели Editor.js. На Mac — ⌘, в Windows и Linux — Ctrl
  // (раньше проверялся только ⌘, и в Windows-приложении ⌃K, ⌃E и зачёркивание молча не работали).
  const MAC = /Mac|iPhone|iPad/.test(navigator.platform);
  document.addEventListener('keydown', (e) => {
    if (!(MAC ? e.metaKey : e.ctrlKey) || e.isComposing) return;
    if (e.code === 'KeyM' && e.altKey) {
      const sel = document.getSelection();
      if (sel?.rangeCount && C.canComment(sel.getRangeAt(0))) {
        e.preventDefault(); formatBar.hide(); C.start(sel.getRangeAt(0).cloneRange());
      }
      return;
    }
    if (e.altKey) return;
    const k = e.code;
    // Ссылка: с выделением — на выделенный текст, без него — вставка ссылки в позицию курсора.
    if (k === 'KeyK' && !e.shiftKey) {
      const range = formatBar.caretRange();
      if (!range) return;
      e.preventDefault(); e.stopImmediatePropagation();
      formatBar.range = range; formatBar.refresh();
      formatBar.openPop('link', formatBar.el.querySelector('[data-pop="link"]'));
      return;
    }
    if (!formatBar.selectionInEditor()) return;
    const sel = () => document.getSelection().getRangeAt(0).cloneRange();
    if ((k === 'KeyX' || k === 'KeyS') && e.shiftKey) { e.preventDefault(); e.stopImmediatePropagation(); document.execCommand('strikeThrough'); }
    else if (k === 'KeyU' && !e.shiftKey) { e.preventDefault(); e.stopImmediatePropagation(); document.execCommand('underline'); }
    else if (k === 'KeyE' && !e.shiftKey) { e.preventDefault(); e.stopImmediatePropagation(); formatBar.range = sel(); formatBar.wrap('code', 'inline-code'); }
    else if (k === 'KeyH' && e.shiftKey) { e.preventDefault(); e.stopImmediatePropagation(); formatBar.range = sel(); formatBar.wrap('mark', 'sc-bg-yellow'); }
    else return;
    formatBar.range = document.getSelection().rangeCount ? sel() : formatBar.range;
    formatBar.refresh();
  }, true);

  function scheduleSave() {
    if (loading) return;
    markEdited();
    UI.Bridge.history?.schedule();
    dirty = true;
    post({ type: 'dirty' });
    clearTimeout(saveTimer);
    // Непрерывный ввод сохраняется не реже раза в секунду — соавторы видят текст по ходу набора, а не после паузы.
    dirtySince ||= Date.now();
    saveTimer = setTimeout(saveNow, Math.max(0, Math.min(350, 1000 - (Date.now() - dirtySince))));
    window.SaturnDates.schedule();
  }

  async function saveNow() {
    clearTimeout(saveTimer);
    if (!editor || loading || composing || locked || UI.Bridge.history?.restoring || (!editing && !dirty)) return;
    if (saving) { await saving; return saveNow(); }
    const current = editor, epoch = generation, remoteAt = remoteEpoch;
    dirty = false; dirtySince = 0;
    saving = UI.Editors.save(current);
    let data;
    try { data = await saving; } catch (e) { dirty = true; throw e; } finally { saving = false; }
    if (epoch !== generation || current !== editor) return;
    // Пока сохраняли, в редактор пришла чужая правка: снимок устарел — сохраним заново, уже с ней.
    if (remoteEpoch !== remoteAt) { dirty = true; clearTimeout(saveTimer); saveTimer = setTimeout(saveNow, 50); return; }
    // В просмотре сохраняем также исходные метаданные документа.
    let previous = {};
    try { previous = JSON.parse(lastDoc.data || '{}'); } catch (e) {}
    data = { ...previous, ...data };
    const comments = C.list();
    if (comments) data.comments = comments; else delete data.comments;
    lastDoc = { ...lastDoc, data: JSON.stringify(data) };
    post({ type: 'change', data: lastDoc.data });
    if (dirty) { post({ type: 'dirty' }); clearTimeout(saveTimer); saveTimer = setTimeout(saveNow, 350); }
  }
  // Перед переходом на другую страницу (новая страница из «/») изменения уходят сразу.
  UI.Bridge.saveNow = saveNow;

  async function load(doc) {
    loading = true; generation++; clearTimeout(saveTimer);
    formatBar.hide(); UI.Pop.closeAll();
    const history = UI.Bridge.history;
    history?.destroy(); await history?.queue; UI.Bridge.history = null;
    try {
    lastDoc = doc;
    window.SaturnDigestUser = doc.user || null;
    locked = !!doc.readOnly;
    if (doc.editing !== undefined) editing = !!doc.editing && !locked;
    // Только чтение — и закрытая страница, и «запечённая» (не в режиме правки).
    doc = { ...doc, readOnly: locked || !editing };
    // Панель правки показываем, только когда новый редактор готов принимать ввод (класс ставится в конце).
    document.body.classList.remove('editing');
    $('crumbs').textContent = doc.crumbs || '';
    $('meta').textContent = doc.meta || '';
    $('title').textContent = doc.title || '';
    $('icon').textContent = doc.icon || '';
    document.documentElement.style.removeProperty('--accent');
    UI.Pages.set(doc.pages || [], doc.id || '');
    UI.Tasks.set(doc.tasks || []);
    window.SaturnPolygon.Folders.set(doc.folders || []);
    cover.load(doc.cover, !!doc.readOnly);
    document.body.classList.toggle('has-icon', !!doc.icon);
    document.body.classList.toggle('read-only', !!doc.readOnly);
    $('title').contentEditable = doc.readOnly ? 'false' : 'true';
    document.body.classList.toggle('page-wide', !!doc.wide);
    document.body.classList.toggle('page-small-text', !!doc.smallText);

    let data = { blocks: [] };
    try { if (doc.data) data = JSON.parse(doc.data); } catch (e) {}

    if (editor) { await editor.isReady; editor.destroy(); editor = null; }
    editor = new EditorJS({
      holder: 'editor',
      tools,
      i18n,
      inlineToolbar: inlineTools,
      tunes,
      data,
      readOnly: !!doc.readOnly,
      placeholder: 'Пишите или нажмите «/» для команд',
      onChange: editorChanged,
    });
    await editor.isReady;
    // Записи встреч по умолчанию без комментариев: они включаются, когда запись упомянули или перенесли.
    C.configure({ list: data.comments, user: doc.noComments ? null : doc.user, readOnly: locked, onChange: scheduleSave });
    releaseEditor?.();
    releaseEditor = UI.Editors.add(editor, $('editor'));
    if (!doc.readOnly) {
      UI.Bridge.history = new window.SaturnHistory(editor, scheduleSave);
      await UI.Bridge.history.capture();
    }
    window.SaturnDates.configure(doc.dates);
    if (!doc.title) $('title').focus();
    rememberPristine(editor, data.blocks || [], true);
    } finally { loading = false; document.body.classList.toggle('editing', editing && !locked); }
  }

  // MARK: - Чужие правки без перезагрузки

  const R = window.SaturnRemote;
  let remoteEpoch = 0, applying = false, remoteMute = null, lastPresence = [];
  /**
   * Как редактор сохраняет блок, который он сам отрисовал из данных src: так «не меняли здесь» не путается
   * с нормализацией HTML. Запись верна, только пока src совпадает с базой, — свой несохранённый текст сюда не попадёт.
   */
  let pristine = new Map();
  async function rememberPristine(current, sources, reset = false) {
    const seq = inputSeq, src = new Map(sources.map(b => [b.id, R.blockKey(b)]));
    if (reset) pristine = new Map();
    try {
      const data = await UI.Editors.save(current);
      if (current !== editor || seq !== inputSeq) return;
      for (const b of data.blocks || []) if (src.has(b.id)) pristine.set(b.id, { src: src.get(b.id), norm: R.blockKey(b) });
    } catch (e) { /* блок без сохранения — сравним с базой напрямую */ }
  }
  /** Изменения блоков, которые вызвали мы сами, не считаются правкой пользователя (иначе «изменена @я»). */
  function editorChanged() {
    if (remoteMute && remoteMute.seq === inputSeq && Date.now() < remoteMute.until) {
      dirty = true; clearTimeout(saveTimer); saveTimer = setTimeout(saveNow, 350);
      return;
    }
    scheduleSave();
  }
  const parseDoc = (text) => { try { const d = text ? JSON.parse(text) : {}; return d && typeof d === 'object' ? d : {}; } catch (e) { return {}; } };

  /** Курсор и выделение — как смещения в тексте поля, чтобы вернуть их после замены его содержимого. */
  function textOffset(el, node, offset) {
    const r = document.createRange(); r.selectNodeContents(el);
    try { r.setEnd(node, offset); } catch (e) { return 0; }
    return r.toString().length;
  }
  function placeAt(el, offset) {
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let left = offset, node;
    while ((node = walk.nextNode())) {
      if (left <= node.length) return [node, left];
      left -= node.length;
    }
    return [el, el.childNodes.length];
  }
  function saveCaret() {
    const sel = document.getSelection();
    if (!sel?.rangeCount) return null;
    const range = sel.getRangeAt(0), start = range.startContainer;
    const el = (start.nodeType === 1 ? start : start.parentElement)?.closest('[contenteditable=true]');
    if (!el || !el.closest('#editor, #title')) return null;
    const holder = el.closest('.ce-block');
    return {
      el, title: el.id === 'title', id: holder?.dataset.id, text: el.textContent,
      // Фокус возвращаем, только если он был здесь: не отбираем его у поиска или другой части приложения.
      focused: document.hasFocus() && el.contains(document.activeElement),
      index: holder ? [...holder.querySelectorAll('[contenteditable=true]')].indexOf(el) : 0,
      start: textOffset(el, range.startContainer, range.startOffset), end: textOffset(el, range.endContainer, range.endOffset),
    };
  }
  function restoreCaret(c) {
    if (!c) return;
    let el = c.title ? $('title') : c.el;
    if (!el.isConnected) {
      const holder = [...document.querySelectorAll('#editor .ce-block')].find(b => b.dataset.id === c.id);
      el = holder?.querySelectorAll('[contenteditable=true]')[c.index];
    }
    if (!el) return;
    const text = el.textContent, sel = document.getSelection();
    // Поле не тронули — выделение осталось на месте.
    if (el === c.el && text === c.text && sel.rangeCount && el.contains(sel.anchorNode) && el.contains(document.activeElement)) return;
    const [a, ao] = placeAt(el, Math.min(R.shift(c.text, text, c.start), text.length));
    const [b, bo] = placeAt(el, Math.min(R.shift(c.text, text, c.end), text.length));
    if (c.focused && document.activeElement !== el) el.focus({ preventScroll: true });
    const range = document.createRange(); range.setStart(a, ao); range.setEnd(b, bo);
    sel.removeAllRanges(); sel.addRange(range);
  }
  /** Верх блока, который сейчас на экране: вставки выше него не должны сдвигать текст перед глазами. */
  function scrollAnchor(caret) {
    const blocks = [...document.querySelectorAll('#editor > .codex-editor > .codex-editor__redactor > .ce-block')];
    const focus = caret?.id && blocks.find(b => b.dataset.id === caret.id);
    const inView = (b) => { const r = b.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight; };
    const el = (focus && inView(focus) && focus) || blocks.find(b => b.getBoundingClientRect().bottom > 0);
    return el ? { id: el.dataset.id, top: el.getBoundingClientRect().top } : null;
  }
  function keepAnchor(anchor) {
    if (!anchor) return;
    const el = [...document.querySelectorAll('#editor .ce-block')].find(b => b.dataset.id === anchor.id);
    if (!el) return;
    const delta = el.getBoundingClientRect().top - anchor.top;
    if (Math.abs(delta) > 0.5) scrollBy(0, delta);
  }

  /** Блок с теми же ключами данных: абзац и заголовок того же уровня меняем только текстом — поле остаётся на месте. */
  async function updateBlock(ed, from, to, index) {
    const sameShape = Object.keys(from.data || {}).every(k => k in (to.data || {}));
    if (from.type === to.type && JSON.stringify(from.tunes || null) === JSON.stringify(to.tunes || null) && sameShape) {
      const holder = ed.blocks.getById(to.id)?.holder;
      const onlyText = Object.keys(to.data || {}).every(k => k === 'text' || JSON.stringify(to.data[k]) === JSON.stringify(from.data[k]));
      const field = holder && onlyText && (to.type === 'paragraph' ? holder.querySelector('.ce-paragraph') : to.type === 'header' ? holder.querySelector('.ce-header') : null);
      if (field) { field.innerHTML = to.data.text || ''; return; }
      await ed.blocks.update(to.id, to.data, to.tunes);
      return;
    }
    ed.blocks.delete(index);
    insertBlock(ed, to, index);
  }
  function insertBlock(ed, block, index) {
    ed.blocks.insert(block.type, block.data, undefined, index, false, false, block.id);
    if (block.tunes) ed.blocks.update(block.id, block.data, block.tunes);
  }
  /** Привести редактор от local к target минимальными операциями: вставить, переставить, обновить, удалить. */
  async function patchBlocks(ed, local, target) {
    const before = new Map(local.map(b => [b.id, b]));
    for (let i = 0; i < target.length; i++) {
      const block = target[i];
      const at = ed.blocks.getBlockIndex(block.id);
      if (at === undefined || at < 0) { insertBlock(ed, block, i); continue; }
      if (at !== i) ed.blocks.move(i, at);
      const was = before.get(block.id);
      if (was && R.blockKey(was) !== R.blockKey(block)) await updateBlock(ed, was, block, i);
    }
    for (let i = ed.blocks.getBlocksCount() - 1; i >= target.length && i > 0; i--) ed.blocks.delete(i);
  }

  /**
   * Показать новую версию сервера, не перезагружая страницу: меняются только блоки, которые правил соавтор,
   * курсор, выделение, прокрутка и история отмены остаются. Свои несохранённые правки не трогаются.
   * Возвращает объединённый документ (его страница отправит как свою версию) или null — повторить позже.
   */
  /** Подписи и справочники страницы, которые приходят вместе с документом. */
  function refreshChrome(doc) {
    if (doc.crumbs !== undefined) $('crumbs').textContent = doc.crumbs || '';
    if (doc.meta !== undefined) $('meta').textContent = doc.meta || '';
    document.documentElement.style.removeProperty('--accent');
    if (doc.pages) UI.Pages.set(doc.pages, doc.id || '');
    if (doc.tasks) UI.Tasks.set(doc.tasks);
    if (doc.folders) window.SaturnPolygon.Folders.set(doc.folders);
    if (doc.wide !== undefined) document.body.classList.toggle('page-wide', !!doc.wide);
    if (doc.smallText !== undefined) document.body.classList.toggle('page-small-text', !!doc.smallText);
  }

  async function applyRemote({ base, data, meta = {}, caret: knownCaret = null, locked: underLock = false }) {
    if (!editor || !lastDoc || loading || composing || saving || applying || (remoteLocked && !underLock) || UI.Bridge.history?.restoring || C.busy) return null;
    applying = true;
    const current = editor, epoch = generation, seq = inputSeq;
    try {
      const baseDoc = parseDoc(base), remoteDoc = parseDoc(data);
      const saved = await UI.Editors.save(current);
      if (current !== editor || epoch !== generation || seq !== inputSeq || composing || saving) return null;
      const local = saved.blocks || [], baseBlocks = baseDoc.blocks || [], remoteBlocks = remoteDoc.blocks || [];
      const baseKeys = new Map(baseBlocks.map(b => [b.id, R.blockKey(b)]));
      const untouched = (id, block) => { const p = pristine.get(id); return !!p && p.norm === R.blockKey(block) && p.src === baseKeys.get(id); };
      const merged = R.mergeBlocks(baseBlocks, local, remoteBlocks, untouched);
      const changedBlocks = JSON.stringify(merged) !== JSON.stringify(local);
      // Обсуждения: если здесь их не меняли — список соавтора.
      const localComments = C.list() || [], baseComments = baseDoc.comments || [], remoteComments = remoteDoc.comments || [];
      const takeComments = JSON.stringify(localComments) === JSON.stringify(baseComments) && JSON.stringify(remoteComments) !== JSON.stringify(baseComments);
      const caret = knownCaret || saveCaret(), anchor = scrollAnchor(caret);
      remoteEpoch++;
      if (changedBlocks) {
        remoteMute = { seq, until: Date.now() + 1500 };
        try { await patchBlocks(current, local, merged); }
        catch (e) {
          // Не получилось точечно — перерисовываем тот же редактор целиком (без пересоздания и блокировки ввода).
          console.warn('applyRemote', e);
          await current.render({ blocks: merged });
        }
        remoteMute = { seq: inputSeq, until: Date.now() + 1500 };
      }
      if (takeComments) C.setList(remoteComments);
      if ('title' in meta && $('title').textContent !== (meta.title || '')) $('title').textContent = meta.title || '';
      if ('icon' in meta) { $('icon').textContent = meta.icon || ''; document.body.classList.toggle('has-icon', !!meta.icon); }
      if ('cover' in meta) cover.load(meta.cover, document.body.classList.contains('read-only'));
      restoreCaret(caret);
      keepAnchor(anchor);
      // Версия редактора: документ сервера с нашими блоками и обсуждениями.
      const out = { ...remoteDoc, ...(saved.time ? { time: saved.time } : {}), ...(saved.version ? { version: saved.version } : {}), blocks: merged };
      const comments = takeComments ? remoteComments : localComments;
      if (comments.length) out.comments = comments; else delete out.comments;
      lastDoc = { ...lastDoc, data: JSON.stringify(out), title: $('title').textContent, icon: $('icon').textContent };
      // База для следующей отправки: версия сервера, но там, где здесь осталась своя правка, — прежняя база блока.
      // Иначе сервер принял бы свою версию блока за «отмену» правки соавтора и стёр её.
      const oldBase = new Map(baseBlocks.map(b => [b.id, b])), kept = new Map(merged.map(b => [b.id, b]));
      const hybrid = [];
      for (const b of remoteBlocks) {
        const mine = kept.get(b.id), was = oldBase.get(b.id);
        if (mine && R.blockKey(mine) !== R.blockKey(b)) { if (was) hybrid.push(was); }
        else hybrid.push(b);
      }
      const baseOut = { ...remoteDoc, blocks: hybrid };
      const nextBaseComments = takeComments || JSON.stringify(localComments) === JSON.stringify(baseComments) ? remoteComments : baseComments;
      if (nextBaseComments.length) baseOut.comments = nextBaseComments; else delete baseOut.comments;
      if (changedBlocks) {
        // История отмены: чужие блоки появляются и в прошлых состояниях — Ctrl+Z отменяет только своё.
        const history = UI.Bridge.history;
        if (history) { history.rebase(state => JSON.stringify({ blocks: R.mergeBlocks(baseBlocks, JSON.parse(state).blocks || [], remoteBlocks) })); history.capture(); }
        C.refresh(); window.SaturnDates.refresh();
        presenceSignature = ''; setPresence(lastPresence);
        // Запоминаем только блоки, пришедшие с сервера: свои несохранённые правки «нетронутыми» не станут.
        const fromRemote = new Map(remoteBlocks.map(b => [b.id, R.blockKey(b)]));
        rememberPristine(current, merged.filter(b => fromRemote.get(b.id) === R.blockKey(b)));
      }
      return { data: lastDoc.data, base: JSON.stringify(baseOut) };
    } finally { applying = false; }
  }

  function importXlsx() {
    if (!editor || loading || document.body.classList.contains('read-only')) return;
    const right = window.innerWidth - 24;
    window.SaturnXlsx.open(editor, { left: right, right, top: 16, bottom: 16, width: 0, height: 0 });
  }

  // Заголовок: Enter переводит в первый блок, без переносов строк.
  $('title').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      editor?.caret.setToFirstBlock('start');
    }
  });
  $('title').addEventListener('input', () => { markEdited(); post({ type: 'title', text: $('title').textContent.trim() }); });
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
  $('addIcon').addEventListener('click', () => { if (!document.body.classList.contains('read-only')) setIcon(window.SaturnIconPicker.random()); });

  // Обложка: «Добавить обложку» ставит случайный градиент, дальше — галерея, своя картинка или ссылка.
  const cover = new P.Cover({ el: $('cover'), onChange: (data) => post({ type: 'cover', data }) });
  $('addCover').addEventListener('click', () => cover.addRandom());

  // Сообщаем только положение в документе; сам текст и выделение не передаются.
  let presenceTimer;
  document.addEventListener('selectionchange', () => {
    clearTimeout(presenceTimer);
    presenceTimer = setTimeout(() => {
      const node = document.getSelection()?.anchorNode;
      const element = node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement;
      if (!element?.closest('#editor') || !editor) { post({ type: 'presence', block: '' }); return; }
      const index = editor.blocks.getCurrentBlockIndex();
      const block = index >= 0 ? editor.blocks.getBlockByIndex(index) : null;
      post({ type: 'presence', block: element.closest('.ce-block')?.dataset.id || block?.id || '' });
    }, 150);
  });
  let presenceSignature = '', presenceBlocks = [];
  /** Цвета соавторов: номер выдаёт сервер — у двоих на одной странице цвета не совпадают. */
  const PRESENCE_COLORS = ['#7564DC', '#E5484D', '#12A594', '#F76B15', '#3E63DD', '#D6409F', '#46A758', '#AD7F58', '#0090FF', '#8E4EC6'];
  const colorOf = (p) => PRESENCE_COLORS[(Number(p.color) || 0) % PRESENCE_COLORS.length];
  const initials = (name) => String(name || '?').split(/\s+/).slice(0, 2).map(w => w[0] || '').join('').toUpperCase();
  function setPresence(participants) {
    const list = participants || [];
    lastPresence = list;
    // Аватары тех, кто сейчас редактирует, — справа на панели.
    const box = formatBar.el.querySelector('.tb-editors');
    const editors = list.filter(p => p.editing);
    if (box) box.innerHTML = editors.length ? `<span class="tb-avatars">${editors.slice(0, 4).map(p => `<i style="background:${colorOf(p)}" title="${UI.esc(p.name)} редактирует">${UI.esc(initials(p.name))}</i>`).join('')}</span><span>Редактирует</span>` : '';
    const signature = JSON.stringify(list.map(p => [p.block, p.name, p.editing, p.color]));
    if (signature === presenceSignature && presenceBlocks.every(el => el.isConnected)) return;
    presenceSignature = signature; presenceBlocks = [];
    document.querySelectorAll('.saturn-presence-label').forEach(el => el.remove());
    document.querySelectorAll('.saturn-presence-block').forEach(el => { el.classList.remove('saturn-presence-block'); el.style.removeProperty('--presence'); });
    // Флажок — у блока, где курсор соавтора в режиме правки.
    for (const person of editors) {
      if (!person.block) continue;
      const block = [...document.querySelectorAll('.ce-block')].find(el => el.dataset.id === person.block);
      if (!block) continue;
      presenceBlocks.push(block);
      block.classList.add('saturn-presence-block');
      block.style.setProperty('--presence', colorOf(person));
      const label = document.createElement('span'); label.className = 'saturn-presence-label'; label.textContent = person.name;
      block.appendChild(label);
    }
  }
  window.saturn = {
    setPresence,
    setEditing, notify,
    /** Клик вне страницы (в оболочке приложения): закрыть все меню и всплывающие окна редактора. */
    dismiss() {
      window.SaturnSlash?.close();
      UI.Pop.closeAll();
      formatBar.closePop();
      if (!formatBar.docked) formatBar.hide();
      linkMenu.hide?.();
      UI.Editors.closeOthers(null);
      window.SaturnInteract?.unpick();
    },
    isEditing: () => editing,
    /** Были ли правки с прошлого опроса присутствия (для «изменена @user»). */
    takeEdited() { const v = editedSincePing; editedSincePing = false; return v; },
    prepareRemote, cancelRemote, loadRemote, applyRemote, saveNow,
    async flushLocal() {
      await saveNow();
      for (let i = 0; i < 100; i++) {
        if (!dirty && !saving && !unacked.size) return;
        await new Promise(resolve => setTimeout(resolve, 30));
      }
      throw new Error('Дождитесь сохранения ввода');
    },
    ackLocal(seq) { unacked.delete(seq); },
    load,
    pickIcon, importXlsx,
    aiResult(id, text, error) { formatBar.aiResult(id, text, error); },
    unfurlResult(id, meta) { L.unfurlResult(id, meta); },
    setIcon(icon) { $('icon').textContent = icon || ''; document.body.classList.toggle('has-icon', !!icon); },
    setPages(list) { UI.Pages.set(list); },
    setTasks(list) { UI.Tasks.set(list); },
    setFolders(list) { window.SaturnPolygon.Folders.set(list); },
    reply(id, value) { UI.Bridge.reply(id, value); },
    setMeta(text) { $('meta').textContent = text || ''; },
    focusTitle() { $('title').focus(); },
    refreshDates() { window.SaturnDates.refresh(); },
    insertTodos(blockId, items) { window.SaturnDates.insertTodos(editor, blockId, items); },
  };
  post({ type: 'ready' });
})();
