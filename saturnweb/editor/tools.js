// Собственные инструменты редактора Artifact: блок кода с языком и подсветкой, «невидимые» inline-инструменты
// (нужны Editor.js только для того, чтобы санитайзер сохранял разметку) и плавающая панель форматирования.
(function () {
  const LANGUAGES = [
    ['auto', 'Авто'], ['plaintext', 'Текст'], ['bash', 'Bash'], ['c', 'C'], ['cpp', 'C++'], ['csharp', 'C#'],
    ['css', 'CSS'], ['go', 'Go'], ['graphql', 'GraphQL'], ['xml', 'HTML / XML'], ['java', 'Java'],
    ['javascript', 'JavaScript'], ['json', 'JSON'], ['kotlin', 'Kotlin'], ['lua', 'Lua'], ['markdown', 'Markdown'],
    ['objectivec', 'Objective-C'], ['php', 'PHP'], ['python', 'Python'], ['r', 'R'], ['ruby', 'Ruby'],
    ['rust', 'Rust'], ['scss', 'SCSS'], ['sql', 'SQL'], ['swift', 'Swift'], ['typescript', 'TypeScript'],
    ['yaml', 'YAML'], ['diff', 'Diff'], ['ini', 'INI / TOML'], ['makefile', 'Makefile'],
  ];
  const LANG_NAME = Object.fromEntries(LANGUAGES);
  const DETECTABLE = LANGUAGES.map(([k]) => k).filter((k) => k !== 'auto' && k !== 'plaintext');

  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const stripHTML = (s) => { const d = document.createElement('div'); d.innerHTML = (s || '').replace(/<br\s*\/?>/gi, '\n'); return d.textContent; };

  /** Язык кода: highlight.js ищет лучшее совпадение среди знакомых языков. */
  function detect(code) {
    if (!code.trim()) return null;
    const r = hljs.highlightAuto(code, DETECTABLE);
    return r.relevance >= 5 ? r.language : null;
  }

  /** Похож ли выделенный текст на код: эвристики + уверенность highlight.js. */
  function looksLikeCode(text) {
    const t = text.trim();
    if (t.length < 6) return null;
    let score = 0;
    if (/[{};]\s*$/m.test(t)) score++;
    if (/\b(func|function|def|class|import|return|const|let|var|public|private|fn|struct|interface)\b/.test(t)) score++;
    if (/(=>|->|::|\+=|===|!=|&&|\|\||<\/\w+>)/.test(t)) score++;
    if (/^\s{2,}\S/m.test(t) && t.includes('\n')) score++;
    if (/\b(SELECT|INSERT|UPDATE|DELETE)\b[\s\S]+\b(FROM|INTO|SET|WHERE)\b/i.test(t)) score += 2;
    if (/^\s*[$#]\s?\w+/m.test(t) || /\b(sudo|npm|git|brew|cd|ls)\s/.test(t)) score++;
    if (/[а-яё]{4,}\s+[а-яё]{4,}\s+[а-яё]{4,}/i.test(t) && score < 3) return null;
    const lang = detect(t);
    if (score >= 2 || (lang && hljs.highlightAuto(t, DETECTABLE).relevance >= 12)) return lang || 'plaintext';
    return null;
  }

  // MARK: - Блок кода

  class SaturnCode {
    static get toolbox() {
      return { title: 'Код', icon: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m8 7-5 5 5 5M16 7l5 5-5 5"/></svg>' };
    }
    static get enableLineBreaks() { return true; }
    static get isReadOnlySupported() { return true; }
    static get pasteConfig() { return { tags: ['PRE'] }; }
    static get sanitize() { return { code: true, language: false, detected: false }; }
    static get conversionConfig() {
      return { export: 'code', import: (s) => ({ code: stripHTML(s), language: 'auto' }) };
    }

    constructor({ data, readOnly }) {
      this.data = { code: data.code || '', language: data.language || 'auto' };
      this.readOnly = readOnly;
      this.detected = null;
    }

    render() {
      const w = document.createElement('div');
      w.className = 'sc-code';
      w.innerHTML = `
        <div class="sc-code-head">
          <label class="sc-code-lang"><span></span><select></select></label>
          <button type="button" class="sc-code-copy">Копировать</button>
        </div>
        <div class="sc-code-body"><pre class="sc-code-hl"><code class="hljs"></code></pre><textarea spellcheck="false"></textarea></div>`;
      this.label = w.querySelector('.sc-code-lang span');
      this.select = w.querySelector('select');
      this.hl = w.querySelector('code');
      this.input = w.querySelector('textarea');
      for (const [k, name] of LANGUAGES) this.select.add(new Option(name, k));
      this.select.value = LANG_NAME[this.data.language] ? this.data.language : 'auto';
      this.select.addEventListener('change', () => { this.data.language = this.select.value; this.paint(); this.input.dispatchEvent(new Event('change')); });

      this.input.value = this.data.code;
      this.input.readOnly = this.readOnly;
      this.input.placeholder = 'Код';
      this.input.addEventListener('input', () => { this.data.code = this.input.value; this.paint(); });
      this.input.addEventListener('keydown', (e) => {
        // Tab — отступ, а не переход между блоками; Enter — перенос строки внутри кода.
        if (e.key === 'Tab') { e.preventDefault(); document.execCommand('insertText', false, '  '); }
        if (e.key === 'Enter' || e.key === 'Tab' || e.key === 'Backspace' || e.key.startsWith('Arrow')) e.stopPropagation();
      });
      w.querySelector('.sc-code-copy').addEventListener('click', (e) => {
        navigator.clipboard?.writeText(this.data.code);
        e.target.textContent = 'Скопировано';
        setTimeout(() => { e.target.textContent = 'Копировать'; }, 1400);
      });
      this.paint();
      return w;
    }

    paint() {
      const code = this.data.code;
      let lang = this.data.language;
      if (lang === 'auto') {
        this.detected = detect(code);
        lang = this.detected || 'plaintext';
        this.label.textContent = this.detected ? `${LANG_NAME[this.detected]} · авто` : 'Авто';
      } else {
        this.label.textContent = LANG_NAME[lang] || lang;
      }
      const html = lang === 'plaintext' ? esc(code) : hljs.highlight(code, { language: lang, ignoreIllegals: true }).value;
      // Завершающий перевод строки — чтобы подсветка росла вместе с textarea.
      this.hl.innerHTML = html + '\n';
    }

    onPaste(event) {
      this.data.code = event.detail.data.textContent;
      if (this.input) { this.input.value = this.data.code; this.paint(); }
    }

    save() {
      return { code: this.data.code, language: this.data.language, detected: this.detected || '' };
    }

    validate(data) { return true; }
  }

  // MARK: - Inline-инструменты (только для санитайзера; интерфейс — плавающая панель)

  const inline = (name, sanitize) => class {
    static get isInline() { return true; }
    static get title() { return name; }
    static get sanitize() { return sanitize; }
    render() { const b = document.createElement('button'); b.type = 'button'; b.hidden = true; return b; }
    surround() {}
    checkState() { return false; }
  };

  const Underline = inline('Подчёркнутый', { u: {} });
  const Strike = inline('Зачёркнутый', { s: {}, strike: {} });
  const TextColor = inline('Цвет', { span: { class: true } });
  const Highlight = inline('Фон', { mark: { class: true } });
  const Code = inline('Моноширинный', { code: { class: 'inline-code' } });

  // MARK: - Плавающая панель форматирования

  /** Через сколько после выделения показывать панель. */
  const FORMAT_DELAY = 900;

  /** Шрифты фрагмента текста — классы sc-f-*; размеры — sc-s-* (15 — обычный текст). */
  const FONTS = [['arial', 'Arial'], ['helvetica', 'Helvetica'], ['georgia', 'Georgia'], ['times', 'Times New Roman'], ['verdana', 'Verdana'], ['mono', 'Моноширинный']];
  const SIZES = [10, 11, 12, 13, 14, 15, 16, 18, 20, 24, 28, 32, 40, 48];
  const COLORS = [
    ['gray', 'Серый'], ['brown', 'Коричневый'], ['orange', 'Оранжевый'], ['yellow', 'Жёлтый'], ['green', 'Зелёный'],
    ['blue', 'Синий'], ['purple', 'Фиолетовый'], ['pink', 'Розовый'], ['red', 'Красный'],
  ];

  const ti = (body, sw = 1.8) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
  const tt = (body) => `<svg viewBox="0 0 24 24" fill="currentColor">${body}</svg>`;
  const hIcon = (n) => tt(`<text x="0" y="18" font-family="-apple-system, sans-serif" font-size="17" font-weight="500">H</text><text x="14" y="21" font-family="-apple-system, sans-serif" font-size="11" font-weight="600">${n}</text>`);

  /** Во что можно превратить блок: тип Editor.js, данные, иконка, описание и мини-превью для карточки сбоку. */
  const BLOCK_TYPES = [
    { key: 'text', type: 'paragraph', title: 'Текст', icon: ti('<path d="M5 5h14M12 5v14"/>'),
      desc: 'Обычный абзац текста', preview: '<p>Просто начните писать — это обычный текст абзаца.</p>' },
    { key: 'h1', type: 'header', data: { level: 1 }, title: 'Заголовок 1', icon: hIcon(1),
      desc: 'Крупный заголовок раздела', preview: '<h1>Заголовок</h1><p class="pv-mute">Текст под ним…</p>' },
    { key: 'h2', type: 'header', data: { level: 2 }, title: 'Заголовок 2', icon: hIcon(2),
      desc: 'Заголовок поменьше', preview: '<h2>Заголовок</h2><p class="pv-mute">Текст под ним…</p>' },
    { key: 'h3', type: 'header', data: { level: 3 }, title: 'Заголовок 3', icon: hIcon(3),
      desc: 'Подзаголовок', preview: '<h3>Заголовок</h3><p class="pv-mute">Текст под ним…</p>' },
    { key: 'h4', type: 'header', data: { level: 4 }, title: 'Заголовок 4', icon: hIcon(4),
      desc: 'Самый маленький заголовок', preview: '<h4>Заголовок</h4><p class="pv-mute">Текст под ним…</p>' },
    { key: 'ul', type: 'list', data: { style: 'unordered' }, title: 'Маркированный список',
      icon: ti('<path d="M10 6h10M10 12h10M10 18h10"/><circle cx="4.5" cy="6" r="1.2" fill="currentColor"/><circle cx="4.5" cy="12" r="1.2" fill="currentColor"/><circle cx="4.5" cy="18" r="1.2" fill="currentColor"/>'),
      desc: 'Простой список с точками', preview: '<ul><li>Колосс Родосский</li><li>Пирамида Хеопса</li><li>Висячие сады</li></ul>' },
    { key: 'ol', type: 'list', data: { style: 'ordered' }, title: 'Нумерованный список',
      icon: ti('<path d="M10 6h10M10 12h10M10 18h10"/><path d="M3.5 4.5 5 4v4M3.5 15.5c.3-.6.9-1 1.5-1 .8 0 1.3.5 1.3 1.1 0 .9-1.3 1.6-2.8 2.9h2.8" stroke-width="1.4"/>'),
      desc: 'Список с номерами', preview: '<ol><li>Проснуться</li><li>Сварить кофе</li><li>Сделать главное</li></ol>' },
    { key: 'todo', type: 'list', data: { style: 'checklist' }, title: 'Чек-лист',
      icon: ti('<rect x="3" y="4" width="6" height="6" rx="1.5"/><path d="m4.5 16.5 1.5 1.5 3-3.5M12 7h8M12 17h8"/>'),
      desc: 'Задачи с галочками', preview: '<div class="pv-todo on"><i></i><s>Купить билеты</s></div><div class="pv-todo"><i></i>Собрать вещи</div><div class="pv-todo"><i></i>Позвонить маме</div>' },
    { key: 'quote', type: 'quote', title: 'Цитата', icon: tt('<path d="M4 18v-5.5C4 8.5 6 6 9.5 5.5v2.6C7.7 8.7 7 10 7 11.5h3V18H4Zm10 0v-5.5c0-4 2-6.5 5.5-7v2.6C17.7 8.7 17 10 17 11.5h3V18h-6Z"/>'),
      desc: 'Выделить чужие слова', preview: '<blockquote>Лучший способ предсказать будущее — создать его.</blockquote>' },
    { key: 'callout', type: 'warning', title: 'Выноска', icon: ti('<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M8 9h8M8 13h5"/>'),
      desc: 'Заметный блок, чтобы привлечь внимание', preview: '<div class="pv-callout"><span>💡</span><div>Не забудьте сохранить копию перед правками.</div></div>' },
    { key: 'code', type: 'code', title: 'Код', icon: ti('<path d="m8 7-5 5 5 5M16 7l5 5-5 5"/>', 2),
      desc: 'Код с подсветкой синтаксиса', preview: '<pre><b>const</b> hello = () =&gt;\n  console.log(<i>"Artifact"</i>);</pre>' },
    { key: 'cols2', type: 'columns', data: { count: 2 }, title: '2 колонки', icon: ti('<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M12 4v16"/>'),
      desc: 'Блок встанет в левую колонку, справа — пустая', preview: '<div class="pv-cols"><div><p>Текст блока</p></div><div class="pv-empty"></div></div>' },
    { key: 'cols3', type: 'columns', data: { count: 3 }, title: '3 колонки', icon: ti('<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M9 4v16M15 4v16"/>'),
      desc: 'Блок встанет в первую из трёх колонок', preview: '<div class="pv-cols"><div><p>Текст блока</p></div><div class="pv-empty"></div><div class="pv-empty"></div></div>' },
  ];

  /** Ключ типа текущего блока для галочки и подписи на кнопке. */
  const blockKey = (block) => {
    const h = block.holder;
    switch (block.name) {
      case 'header': return h.querySelector('h1') ? 'h1' : h.querySelector('h3') ? 'h3' : h.querySelector('h4') ? 'h4' : 'h2';
      case 'list': return h.querySelector('.cdx-list__checkbox, [class*="checklist"]') ? 'todo' : h.querySelector('ol') ? 'ol' : 'ul';
      case 'quote': return 'quote';
      case 'warning': return 'callout';
      case 'code': return 'code';
      default: return 'text';
    }
  };

  /** Текст блока с разметкой — чтобы перенести его в блок другого типа. */
  const blockHTML = (d) => {
    if (typeof d.text === 'string') return d.text;
    if (typeof d.message === 'string') return d.title ? `${d.title}<br>${d.message}` : d.message;
    if (typeof d.code === 'string') return esc(d.code).replace(/\n/g, '<br>');
    if (Array.isArray(d.items)) {
      const out = [];
      const walk = (items) => items.forEach((it) => { out.push(typeof it === 'string' ? it : it.content || ''); if (it.items) walk(it.items); });
      walk(d.items);
      return out.join('<br>');
    }
    return '';
  };

  /** Данные нового блока нужного типа с перенесённым текстом. */
  const dataFor = (t, html) => {
    switch (t.type) {
      case 'header': return { text: html, level: t.data.level };
      case 'list': {
        const lines = html.split(/<br\s*\/?>/i).filter((s) => s.trim());
        const meta = t.data.style === 'checklist' ? { checked: false } : {};
        return { style: t.data.style, meta: {}, items: (lines.length ? lines : ['']).map((content) => ({ content, meta: { ...meta }, items: [] })) };
      }
      case 'quote': return { text: html, caption: '', alignment: 'left' };
      case 'warning': return { title: '', message: html };
      case 'code': return { code: stripHTML(html), language: 'auto' };
      default: return { text: html };
    }
  };

  /** Блоки, которые можно превратить в другой текстовый тип. */
  const CONVERTIBLE = ['paragraph', 'header', 'list', 'quote', 'warning', 'code'];

  /**
   * Превращает блок в другой тип (key из BLOCK_TYPES) с сохранением текста. Общая точка для панели,
   * меню блока и сочетаний ⌘⌥0–8. Возвращает индекс нового блока или -1.
   */
  async function convertBlock(editor, block, key) {
    const t = BLOCK_TYPES.find((x) => x.key === key);
    if (!t || !block || !editor?.blocks || !CONVERTIBLE.includes(block.name) || blockKey(block) === key) return -1;
    try {
      await window.SaturnUI.Bridge.history?.capture();
      const index = editor.blocks.getBlockIndex(block.id);
      if (index < 0 || !block.holder.isConnected) return -1;
      const saved = await block.save();
      if (t.type === 'columns') {
        // Блок переезжает в первую колонку как есть.
        const n = t.data.count;
        const columns = Array.from({ length: n }, (_, i) => ({ width: 100 / n, blocks: i ? [] : [{ type: saved.tool, data: saved.data }] }));
        editor.blocks.insert('columns', { columns }, {}, index, true, true);
      } else if (block.name === t.type && t.data) {
        // Тот же инструмент, другой вариант (уровень заголовка, вид списка) — пункты списка сохраняются.
        const data = { ...t.data };
        if (t.type === 'list') data.items = saved.data.items.map(function fix(it) {
          return { ...it, meta: t.data.style === 'checklist' ? { checked: !!it.meta?.checked } : {}, items: (it.items || []).map(fix) };
        });
        await editor.blocks.update(block.id, data);
      } else {
        editor.blocks.insert(t.type, dataFor(t, blockHTML(saved.data || {})), {}, index, true, true);
      }
      return index;
    } catch (err) {
      console.warn('convert', err);
      return -1;
    }
  }

  const AI_ACTIONS = [
    ['improve', 'Улучшить текст'], ['shorter', 'Сделать короче'], ['fix', 'Исправить ошибки'], ['translate', 'Перевести RU ⇄ EN'],
  ];

  const icon = {
    sparkles: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M10 3.5 11.6 8a3 3 0 0 0 1.9 1.9L18 11.5l-4.5 1.6a3 3 0 0 0-1.9 1.9L10 19.5l-1.6-4.5a3 3 0 0 0-1.9-1.9L2 11.5l4.5-1.6A3 3 0 0 0 8.4 8L10 3.5Zm8 9 .8 2.2c.15.4.45.7.85.85l2.2.8-2.2.8c-.4.15-.7.45-.85.85L18 21.2l-.8-2.2a1.4 1.4 0 0 0-.85-.85l-2.2-.8 2.2-.8c.4-.15.7-.45.85-.85l.8-2.2Zm1-10 .5 1.4c.1.25.3.45.55.55L21.4 5l-1.4.5a.9.9 0 0 0-.55.55L19 7.5l-.5-1.4a.9.9 0 0 0-.55-.55L16.6 5l1.4-.5a.9.9 0 0 0 .55-.55L19 2.5Z"/></svg>',
    chevron: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M7 10l5 5 5-5z"/></svg>',
    bold: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 5h6a3.5 3.5 0 0 1 0 7H7zM7 12h7a3.5 3.5 0 0 1 0 7H7z"/></svg>',
    italic: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M14 5h5M5 19h5M15 5 9 19"/></svg>',
    underline: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M7 4v6a5 5 0 0 0 10 0V4M5 20h14"/></svg>',
    strike: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 12h16M16.5 7.5C16 5.8 14.3 5 12 5c-2.8 0-4.5 1.3-4.5 3.2M7.5 16.5C8 18.2 9.7 19 12 19c2.8 0 4.5-1.3 4.5-3.2"/></svg>',
    code: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m8 7-5 5 5 5M16 7l5 5-5 5"/></svg>',
    link: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/></svg>',
    block: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M5 7h14M5 12h14M5 17h9"/></svg>',
  };

  /**
   * Панель форматирования. docked — закреплена вверху страницы (как в Confluence и Google Docs) и действует
   * на текст под курсором или выделение; иначе всплывает над выделением.
   */
  class FormatBar {
    constructor(getEditor, post, opts = {}) {
      this.getEditor = getEditor;
      this.post = post;
      this.docked = !!opts.docked;
      this.onFinish = opts.onFinish;
      this.timer = null;
      this.range = null;
      this.pending = {};
      this.build();
      document.addEventListener('selectionchange', () => this.onSelection());
      window.addEventListener('scroll', () => this.visible && this.place(), { passive: true });
      window.addEventListener('resize', () => this.visible && this.place());
      document.addEventListener('keydown', (e) => { if (e.key === 'Escape') this.hide(); });
      // Выпадающий список панели (шрифт, цвет, масштаб, ссылка, ИИ) закрывается кликом в любом месте вне панели.
      window.addEventListener('mousedown', (e) => { if (this.pop && !this.pop.hidden && !this.el.contains(e.target)) this.closePop(); }, true);
    }

    /** Для закреплённой панели «занята» — только пока открыто её меню. */
    get visible() { return this.docked ? !this.pop.hidden : this.el.classList.contains('visible'); }

    build() {
      const el = document.createElement('div');
      el.className = 'fbar' + (this.docked ? ' docked visible idle' : '');
      el.innerHTML = this.docked ? this.dockedHTML() : `
        <div class="fbar-ai" data-pop="ai" data-tip="Artifact AI — выделите текст">${icon.sparkles}</div>
        <div class="fbar-group">
          <button data-pop="block" class="fbar-select" data-tip="Тип блока">${icon.block}<span class="fbar-block-name">Текст</span>${icon.chevron}</button>
          <i class="fbar-sep"></i>
          <button data-pop="color" class="fbar-color" data-tip="Цвет и фон"><span class="fbar-dot">A</span></button>
        </div>
        <div class="fbar-group">
          <button data-cmd="bold" data-tip="Жирный" data-key="⌘B">${icon.bold}</button>
          <button data-cmd="underline" data-tip="Подчёркнутый" data-key="⌘U">${icon.underline}</button>
          <button data-cmd="italic" data-tip="Курсив" data-key="⌘I">${icon.italic}</button>
          <button data-cmd="strikeThrough" data-tip="Зачёркнутый" data-key="⌘⇧X">${icon.strike}</button>
        </div>
        <div class="fbar-group">
          <button data-act="inlineCode" data-tip="Моноширинный" data-key="⌘E">${icon.code}</button>
          <button data-pop="link" data-tip="Ссылка" data-key="⌘K">${icon.link}</button>
        </div>
        <div class="fbar-group fbar-comment">
          <button data-act="comment" data-tip="Комментировать" data-key="⌘⌥M">${window.SaturnComments.icon}<span>Комментарий</span></button>
        </div>
        <div class="fbar-group fbar-codehint" hidden>
          <button data-act="toCode" data-tip="Сделать блоком кода"><span class="fbar-lang"></span><span class="fbar-arrow">→ блок кода</span></button>
        </div>
        <div class="fbar-pop" hidden></div>
        <div class="fbar-preview" hidden></div>
        <div class="fbar-tip" hidden></div>`;
      (this.docked && document.getElementById('toolbar') || document.body).appendChild(el);
      this.el = el;
      if (this.docked) {
        let z = 100;
        try { z = +localStorage.getItem('saturn.editor.zoom') || 100; } catch (e) {}
        this.setZoom(z);
      }
      this.pop = el.querySelector('.fbar-pop');
      this.tip = el.querySelector('.fbar-tip');
      this.preview = el.querySelector('.fbar-preview');

      // Клик по панели не должен снимать выделение в тексте.
      el.addEventListener('mousedown', (e) => { if (!e.target.closest('input')) e.preventDefault(); });
      el.addEventListener('click', (e) => this.onClick(e));
      el.addEventListener('mouseover', (e) => {
        this.showTip(e.target.closest('[data-tip]'));
        const item = e.target.closest('.fbar-type');
        if (item || !e.target.closest('.fbar-pop-types')) this.showPreview(item);
      });
      el.addEventListener('mouseleave', () => { this.showTip(null); this.showPreview(null); });
    }

    /**
     * Закреплённая панель — одна плоская полоса, как в Google Docs: отмена и повтор, печать и перенос формата,
     * масштаб, стиль абзаца, шрифт и размер, начертание, цвет и выделение, ссылка и картинка, списки.
     */
    dockedHTML() {
      const li = (body, sw = 1.8) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
      const caret = li('<path d="m7 10 5 5 5-5"/>', 2);
      const sep = '<i class="tb-sep"></i>';
      return `<div class="tb-main">
        <button data-act="undo" data-tip="Отменить" data-key="⌘Z">${li('<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>')}</button>
        <button data-act="redo" data-tip="Повторить" data-key="⌘⇧Z">${li('<path d="m15 14 5-5-5-5"/><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13"/>')}</button>
        <button data-act="print" data-tip="Печать" data-key="⌘P">${li('<path d="M7 9V4h10v5"/><rect x="3.5" y="9" width="17" height="8" rx="2"/><path d="M7 14h10v6H7z"/>')}</button>
        <button data-act="painter" class="tb-painter" data-tip="Перенести формат — затем выделите текст">${li('<rect x="4" y="3.5" width="13" height="6" rx="1.5"/><path d="M17 6.5h2.5v5H11v3"/><rect x="9.5" y="14.5" width="3" height="6" rx="1"/>')}</button>
        <button data-pop="zoom" class="tb-drop tb-zoom" data-tip="Масштаб"><span class="tb-zoom-val">100%</span>${caret}</button>
        ${sep}
        <button data-pop="block" class="tb-drop tb-block fbar-select" data-tip="Стиль текста"><span class="fbar-block-name">Обычный текст</span>${caret}</button>
        <i class="tb-gap"></i>
        <button data-pop="font" class="tb-drop tb-font" data-tip="Шрифт"><span class="tb-font-name">Системный</span>${caret}</button>
        <div class="tb-size" data-tip="Размер шрифта">
          <button data-act="size-dec" data-tip="Меньше">${li('<path d="M6 12h12"/>', 2)}</button>
          <span class="tb-size-val">15</span>
          <button data-act="size-inc" data-tip="Больше">${li('<path d="M12 6v12M6 12h12"/>', 2)}</button>
        </div>
        ${sep}
        <button data-cmd="bold" data-tip="Жирный" data-key="⌘B">${li('<path d="M7 5h6a3.5 3.5 0 0 1 0 7H7zM7 12h7a3.5 3.5 0 0 1 0 7H7z"/>', 2.1)}</button>
        <button data-cmd="italic" data-tip="Курсив" data-key="⌘I">${li('<path d="M14 5h-4M14 19h-4M14.5 5l-5 14"/>', 2)}</button>
        <button data-cmd="underline" data-tip="Подчёркнутый" data-key="⌘U">${li('<path d="M7 4v7a5 5 0 0 0 10 0V4M5 20h14"/>', 2)}</button>
        <button data-cmd="strikeThrough" data-tip="Зачёркнутый" data-key="⌘⇧X">${li('<path d="M16.5 7.5C16 5.6 14.3 4.5 12 4.5c-2.6 0-4.5 1.4-4.5 3.5 0 1.3.7 2.2 2 2.9M4 12h16M15.6 14.5c.6.6.9 1.3.9 2.1 0 2.1-2 3.4-4.6 3.4-2.4 0-4.2-1.1-4.8-3"/>', 2)}</button>
        <button data-pop="textcolor" class="tb-color" data-tip="Цвет текста"><i class="tb-swatch"></i>${caret}</button>
        <button data-pop="bgcolor" class="tb-hl" data-tip="Цвет выделения">${li('<path d="m6.5 16 5.5-12 5.5 12M8.5 11.5h7"/>', 2)}<i class="tb-hl-bar"></i></button>
        ${sep}
        <button data-pop="link" data-tip="Ссылка" data-key="⌘K">${li('<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>')}</button>
        <button data-act="image" data-tip="Картинка">${li('<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><circle cx="9" cy="10" r="1.6"/><path d="m20.5 15-5-5-8.5 9.5"/>')}</button>
        ${sep}
        <button data-type="ul" data-tip="Маркированный список">${li('<path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.5" cy="6" r="1.1" fill="currentColor"/><circle cx="4.5" cy="12" r="1.1" fill="currentColor"/><circle cx="4.5" cy="18" r="1.1" fill="currentColor"/>')}</button>
        <button data-type="ol" data-tip="Нумерованный список">${li('<path d="M10 6h10M10 12h10M10 18h10"/><path d="M3.5 4.5 5 4v4M3.5 15.5c.3-.6.9-1 1.5-1 .8 0 1.3.5 1.3 1.1 0 .9-1.3 1.6-2.8 2.9h2.8" stroke-width="1.4"/>')}</button>
        <button data-type="todo" data-tip="Чек-лист">${li('<path d="m3.5 6.5 1.5 1.5 3-3M3.5 16.5l1.5 1.5 3-3M11 7h9M11 17h9"/>')}</button>
        ${sep}
        <button data-act="layout" class="tb-text" data-tip="Разделить страницу на колонки">${li('<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M12 4v16"/>')}<span>Макет</span></button>
        <button data-act="comment" class="fbar-comment" data-tip="Комментировать выделенное" data-key="⌘⌥M">${window.SaturnComments.icon}</button>
        <button data-pop="ai" class="tb-ai" data-tip="Artifact AI — выделите текст">${icon.sparkles}</button>
        </div>
        <div class="tb-right">
          <div class="tb-editors"></div>
          <button data-act="finish" class="tb-save" data-tip="Закончить правку — страница снова только для чтения">Готово</button>
        </div>
        <div class="fbar-group fbar-codehint" hidden><button data-act="toCode"><span class="fbar-lang"></span></button></div>
        <div class="fbar-pop" hidden></div>
        <div class="fbar-preview" hidden></div>
        <div class="fbar-tip" hidden></div>`;
    }

    /** Элемент под курсором — по нему показываем текущий шрифт, размер и цвета. */
    caretElement() {
      const n = this.range?.startContainer;
      return n ? (n.nodeType === 1 ? n : n.parentElement) : null;
    }

    /** Состояние панели по тексту под курсором: стиль, шрифт, размер, цвета. */
    refreshDocked() {
      const el = this.caretElement();
      if (!el) return;
      const font = el.closest('span[class^="sc-f-"]');
      const f = FONTS.find((x) => font?.classList.contains('sc-f-' + x[0]));
      this.el.querySelector('.tb-font-name').textContent = f ? f[1] : 'Системный';
      this.el.querySelector('.tb-size-val').textContent = Math.round(parseFloat(getComputedStyle(el).fontSize));
      const color = el.closest('span[class^="sc-c-"]');
      this.el.querySelector('.tb-swatch').style.background = color ? getComputedStyle(color).color : 'var(--ink)';
      const mark = el.closest('mark[class^="sc-bg-"]');
      this.el.querySelector('.tb-hl-bar').style.background = mark ? getComputedStyle(mark).backgroundColor : 'transparent';
      if (this.blockKey === 'text') this.el.querySelector('.fbar-block-name').textContent = 'Обычный текст';
    }

    /** Шрифт или размер ко всему выделению; без выделения — ко всему тексту блока под курсором. */
    applyClass(tag, cls, kind) {
      if (this.range?.collapsed) {
        const editable = this.caretElement()?.closest('[contenteditable="true"]');
        if (!editable) return;
        const r = document.createRange();
        r.selectNodeContents(editable);
        this.range = r;
      }
      this.wrap(tag, cls, kind);
    }

    /** Размер шрифта: следующий по шкале от текущего; 15 — обычный, разметку снимаем. */
    stepSize(dir) {
      const now = parseFloat(this.el.querySelector('.tb-size-val').textContent) || 15;
      const next = dir > 0 ? SIZES.find((x) => x > now) : [...SIZES].reverse().find((x) => x < now);
      if (!next) return;
      this.applyClass('span', next === 15 ? null : `sc-s-${next}`, 'span[class^="sc-s-"]');
      this.refresh();
    }

    /** Перенос формата: запоминаем начертание и цвета под курсором и применяем к следующему выделению. */
    pickFormat(btn) {
      if (this.painter) { this.painter = null; btn.classList.remove('on'); return; }
      const el = this.caretElement();
      if (!el) return;
      this.restore();
      const cls = (sel) => [...(el.closest(sel)?.classList || [])].find((c) => /^sc-/.test(c)) || null;
      this.painter = {
        cmds: Object.fromEntries(['bold', 'italic', 'underline', 'strikeThrough'].map((c) => [c, document.queryCommandState(c)])),
        color: cls('span[class^="sc-c-"]'), bg: cls('mark[class^="sc-bg-"]'), font: cls('span[class^="sc-f-"]'), size: cls('span[class^="sc-s-"]'),
      };
      btn.classList.add('on');
      const apply = () => {
        document.removeEventListener('mouseup', apply, true);
        setTimeout(() => {
          const p = this.painter;
          this.painter = null;
          btn.classList.remove('on');
          const sel = document.getSelection();
          if (!p || !sel.rangeCount || sel.isCollapsed) return;
          this.range = sel.getRangeAt(0).cloneRange();
          if (!this.safeRange()) return;
          for (const [c, on] of Object.entries(p.cmds)) { this.restore(); if (document.queryCommandState(c) !== on) document.execCommand(c); this.range = document.getSelection().getRangeAt(0).cloneRange(); }
          this.wrap('span', p.color, 'span[class^="sc-c-"]');
          this.wrap('mark', p.bg, 'mark');
          this.wrap('span', p.font, 'span[class^="sc-f-"]');
          this.wrap('span', p.size, 'span[class^="sc-s-"]');
          this.refresh();
        }, 0);
      };
      document.addEventListener('mouseup', apply, true);
    }

    setZoom(z) {
      document.documentElement.style.setProperty('--page-zoom', z / 100);
      this.el.querySelector('.tb-zoom-val').textContent = z + '%';
      try { localStorage.setItem('saturn.editor.zoom', String(z)); } catch (e) {}
    }

    // MARK: Показ

    selectionInEditor() {
      const sel = document.getSelection();
      if (!sel || sel.rangeCount === 0 || sel.isCollapsed || !sel.toString().trim()) return null;
      const node = sel.anchorNode && (sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement);
      if (!node || !node.closest('#editor [contenteditable="true"]') || node.closest('.sc-code')) return null;
      if (!this.safeRange(sel.getRangeAt(0))) return null;
      return sel;
    }

    // Форматирование не должно извлекать DOM нескольких ячеек или блоков.
    safeRange(range = this.range) {
      if (!range?.startContainer.isConnected || !range.endContainer.isConnected) return false;
      const editable = n => (n.nodeType === 1 ? n : n.parentElement)?.closest('[contenteditable="true"]');
      const start = editable(range.startContainer), end = editable(range.endContainer);
      return !!start && start === end && !!start.closest('#editor');
    }

    canConvert() {
      return this.safeRange() && CONVERTIBLE.includes(this.currentBlock()?.name);
    }

    /** Курсор или выделение внутри текста страницы (не в полях виджетов и не в коде). */
    caretRange() {
      const sel = document.getSelection();
      if (!sel || !sel.rangeCount) return null;
      const node = sel.anchorNode && (sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement);
      if (!node || !node.closest('#editor [contenteditable="true"]') || node.closest('.sc-code, .wp')) return null;
      const range = sel.getRangeAt(0);
      return this.safeRange(range) ? range.cloneRange() : null;
    }

    onSelection() {
      clearTimeout(this.timer);
      if (this.docked) {
        if (this.el.contains(document.activeElement)) return;
        const r = this.caretRange();
        if (r) { this.range = r; this.refresh(); }
        else if (!document.activeElement?.closest?.('#editor')) return;
        else { this.range = null; this.refresh(); }
        return;
      }
      if (this.el.contains(document.activeElement) && document.activeElement.tagName === 'INPUT') return;
      const sel = this.selectionInEditor();
      if (!sel) { if (!this.pending.ai) this.hide(); return; }
      this.range = sel.getRangeAt(0).cloneRange();
      if (this.visible) { this.place(); this.refresh(); return; }
      this.timer = setTimeout(() => { if (this.selectionInEditor()) this.show(); }, FORMAT_DELAY);
    }

    show() {
      if (this.docked) { this.refresh(); return; }
      this.closePop();
      this.refresh();
      this.place();
      this.el.classList.add('visible');
    }

    hide() {
      clearTimeout(this.timer);
      if (!this.docked) this.el.classList.remove('visible');
      this.closePop();
      this.showTip(null);
    }

    place() {
      if (this.docked || !this.range) return;
      const r = this.range.getBoundingClientRect();
      const w = this.el.offsetWidth || 560, h = this.el.offsetHeight || 46;
      let x = r.left + r.width / 2 - w / 2;
      x = Math.max(12, Math.min(x, window.innerWidth - w - 12));
      let y = r.top - h - 12;
      this.el.classList.toggle('below', y < 8);
      if (y < 8) y = r.bottom + 12;
      this.el.style.left = `${x}px`;
      this.el.style.top = `${y}px`;
    }

    refresh() {
      this.el.classList.toggle('idle', !this.safeRange());
      if (this.docked && !this.safeRange()) return;
      for (const b of this.el.querySelectorAll('button[data-type]:not(.fbar-item)')) b.classList.toggle('on', b.dataset.type === (this.currentBlock() ? blockKey(this.currentBlock()) : ''));
      this.el.querySelector('.fbar-comment').hidden = !window.SaturnComments.canComment(this.range);
      for (const b of this.el.querySelectorAll('[data-cmd]')) {
        b.classList.toggle('on', document.queryCommandState(b.dataset.cmd));
      }
      const block = this.currentBlock();
      this.blockKey = block ? blockKey(block) : 'text';
      const type = BLOCK_TYPES.find((t) => t.key === this.blockKey);
      const convert = this.el.querySelector('[data-pop="block"]');
      convert.hidden = !this.canConvert();
      convert.nextElementSibling.hidden = convert.hidden;
      if (convert.hidden && this.pop.dataset.kind === 'block') this.closePop();
      this.el.querySelector('.fbar-block-name').textContent = type.title;
      if (this.docked) this.refreshDocked();
      else this.el.querySelector('.fbar-select').firstElementChild.outerHTML = type.icon;

      const lang = looksLikeCode(this.range ? this.range.toString() : '');
      const hint = this.el.querySelector('.fbar-codehint');
      hint.hidden = !lang || !this.canConvert();
      this.codeLang = lang;
      if (lang) this.el.querySelector('.fbar-lang').textContent = lang === 'plaintext' ? 'Похоже на код' : `Похоже на ${LANG_NAME[lang] || lang}`;
    }

    /** Редактор, которому принадлежит выделение: основной или вложенный в колонку. */
    currentEditor() {
      const node = this.range && this.range.startContainer;
      return (node && window.SaturnUI?.Editors.owner(node)?.editor) || this.getEditor();
    }

    currentBlock() {
      const editor = this.currentEditor();
      // Пока редактор пересоздаётся, у него ещё нет API блоков.
      if (!editor?.blocks || !this.range) return null;
      const node = this.range.startContainer.nodeType === 1 ? this.range.startContainer : this.range.startContainer.parentElement;
      const holder = node && node.closest('.ce-block');
      if (!holder) return null;
      const index = [...holder.parentElement.children].indexOf(holder);
      return editor.blocks.getBlockByIndex(index);
    }

    restore() {
      if (!this.range) return;
      const sel = document.getSelection();
      sel.removeAllRanges();
      sel.addRange(this.range);
    }

    // MARK: Подсказки

    showTip(target) {
      clearTimeout(this.tipTimer);
      if (!target || !this.pop.hidden) { this.tip.hidden = true; return; }
      this.tipTimer = setTimeout(() => {
        const key = target.dataset.key ? `<kbd>${target.dataset.key}</kbd>` : '';
        this.tip.innerHTML = `${target.dataset.tip}${key}`;
        this.tip.hidden = false;
        const br = target.getBoundingClientRect(), pr = this.el.getBoundingClientRect();
        this.tip.style.left = `${br.left - pr.left + br.width / 2}px`;
      }, 350);
    }

    // MARK: Действия

    onClick(e) {
      const btn = e.target.closest('button, [data-pop], [data-color], [data-type], [data-ai], [data-lang]');
      if (btn?.dataset.act === 'undo' || btn?.dataset.act === 'redo') {
        window.SaturnUI.Bridge.history?.move(btn.dataset.act === 'redo' ? 1 : -1).catch(() => {});
        return;
      }
      if (btn?.dataset.act === 'layout') { this.layoutMenu(btn); return; }
      if (btn?.dataset.act === 'finish') { this.onFinish?.(); return; }
      if (btn?.dataset.act === 'print') {
        if (window.SaturnNativePrint) this.post({ type: 'print' }); else window.print();
        return;
      }
      if (btn?.dataset.zoom) { this.setZoom(+btn.dataset.zoom); this.closePop(); return; }
      if (btn?.dataset.pop === 'zoom') { this.openPop('zoom', btn); return; }
      if (btn?.dataset.act === 'image') {
        const editor = this.getEditor();
        const holder = this.caretElement()?.closest('.codex-editor__redactor > .ce-block');
        const index = holder ? [...holder.parentElement.children].indexOf(holder) : editor.blocks.getBlocksCount() - 1;
        editor.blocks.insert('media', { kind: 'image' }, {}, index + 1, true);
        return;
      }
      if (!btn || !this.safeRange()) return;
      if (btn.dataset.act === 'painter') { this.pickFormat(btn); return; }
      if (btn.dataset.act === 'size-dec' || btn.dataset.act === 'size-inc') { this.stepSize(btn.dataset.act === 'size-inc' ? 1 : -1); return; }
      if (btn.dataset.font !== undefined) { this.applyClass('span', btn.dataset.font ? `sc-f-${btn.dataset.font}` : null, 'span[class^="sc-f-"]'); this.refresh(); return; }
      if (btn.dataset.cmd) {
        this.restore();
        document.execCommand(btn.dataset.cmd);
        this.range = document.getSelection().getRangeAt(0).cloneRange();
        this.refresh();
      } else if (btn.dataset.pop) {
        this.openPop(btn.dataset.pop, btn);
      } else if (btn.dataset.act === 'inlineCode') {
        this.wrap('code', 'inline-code');
      } else if (btn.dataset.act === 'comment') {
        const range = this.range?.cloneRange();
        this.hide();
        window.SaturnComments.start(range);
      } else if (btn.dataset.act === 'toCode') {
        this.toCodeBlock(this.codeLang);
      } else if (btn.dataset.color !== undefined) {
        this.wrap(btn.dataset.kind === 'bg' ? 'mark' : 'span', btn.dataset.color ? `sc-${btn.dataset.kind === 'bg' ? 'bg' : 'c'}-${btn.dataset.color}` : null);
      } else if (btn.dataset.type) {
        // Кнопка списка на панели: повторное нажатие возвращает обычный текст.
        const toggleOff = !btn.classList.contains('fbar-item') && btn.classList.contains('on');
        this.convert(toggleOff ? 'text' : btn.dataset.type);
      } else if (btn.dataset.ai) {
        this.askAI(btn.dataset.ai);
      }
    }

    openPop(kind, anchor) {
      if ((kind !== 'zoom' && !this.safeRange()) || (kind === 'block' && !this.canConvert())) return;
      if (!this.pop.hidden && this.pop.dataset.kind === kind) { this.closePop(); return; }
      this.showTip(null);
      this.pop.dataset.kind = kind;
      let html = '';
      if (kind === 'color') {
        const row = (k, title) => `<div class="fbar-pop-title">${title}</div><div class="fbar-swatches">
          <button data-color="" data-kind="${k}" class="sw sw-none" title="Без цвета">A</button>
          ${COLORS.map(([c, n]) => `<button data-color="${c}" data-kind="${k}" class="sw ${k === 'bg' ? 'sc-bg-' + c : 'sc-c-' + c}" title="${n}">A</button>`).join('')}
        </div>`;
        html = row('text', 'Цвет текста') + row('bg', 'Фон');
      } else if (kind === 'textcolor' || kind === 'bgcolor') {
        const k = kind === 'textcolor' ? 'text' : 'bg';
        html = `<div class="fbar-pop-title">${k === 'text' ? 'Цвет текста' : 'Цвет выделения'}</div><div class="fbar-swatches">
          <button data-color="" data-kind="${k}" class="sw sw-none" title="Без цвета">A</button>
          ${COLORS.map(([c, n]) => `<button data-color="${c}" data-kind="${k}" class="sw ${k === 'bg' ? 'sc-bg-' + c : 'sc-c-' + c}" title="${n}">A</button>`).join('')}
        </div>`;
      } else if (kind === 'font') {
        const cur = this.el.querySelector('.tb-font-name').textContent;
        html = `<div class="fbar-pop-title">Шрифт</div>` + [['', 'Системный'], ...FONTS].map(([k, n]) =>
          `<button data-font="${k}" class="fbar-item tb-font-item${n === cur ? ' current' : ''}"><span class="${k ? 'sc-f-' + k : ''}">${n}</span></button>`).join('');
      } else if (kind === 'zoom') {
        const cur = this.el.querySelector('.tb-zoom-val').textContent;
        html = `<div class="fbar-pop-title">Масштаб</div>` + [50, 75, 90, 100, 110, 125, 150, 200].map((z) =>
          `<button data-zoom="${z}" class="fbar-item${cur === z + '%' ? ' current' : ''}"><span>${z}%</span></button>`).join('');
      } else if (kind === 'block') {
        // В колонке ещё одни колонки не нужны.
        const nested = !!this.currentBlock()?.holder.parentElement.closest('.cols');
        html = `<div class="fbar-pop-title">Превратить в</div>` + BLOCK_TYPES.filter((t) => !(nested && t.type === 'columns')).map((t) =>
          `<button data-type="${t.key}" class="fbar-item fbar-type${t.key === this.blockKey ? ' current' : ''}">${t.icon}<span>${t.title}</span>${t.key === this.blockKey ? '<svg class="fbar-check" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12.5 4.5 4.5L19 7"/></svg>' : ''}</button>`).join('');
      } else if (kind === 'ai') {
        html = `<div class="fbar-pop-title">Artifact AI · выделенный текст</div>` +
          AI_ACTIONS.map(([k, n]) => `<button data-ai="${k}" class="fbar-item">${icon.sparkles}${n}</button>`).join('');
      } else if (kind === 'link') {
        // type="text": поле url отвергает адреса без https:// («example.com»), и форма молча не отправлялась.
        const cur = this.caretElement()?.closest('a')?.getAttribute('href') || '';
        html = `<form class="fbar-link" novalidate><input type="text" inputmode="url" autocomplete="off" spellcheck="false" placeholder="Вставьте ссылку и нажмите Enter" value="${esc(cur)}"></form>`;
      }
      this.pop.innerHTML = html;
      this.pop.classList.toggle('fbar-pop-types', kind === 'block');
      this.pop.hidden = false;
      const ar = anchor.getBoundingClientRect(), br = this.el.getBoundingClientRect();
      this.pop.style.left = `${Math.max(0, ar.left - br.left)}px`;
      // Длинный список не должен уходить за край окна.
      this.pop.style.maxHeight = '';
      const pr = this.pop.getBoundingClientRect();
      if (pr.bottom > window.innerHeight - 12) this.pop.style.maxHeight = `${Math.max(160, window.innerHeight - 12 - pr.top)}px`;
      if (kind === 'link') {
        const form = this.pop.querySelector('form'), input = form.querySelector('input');
        setTimeout(() => input.focus(), 30);
        form.addEventListener('submit', (ev) => {
          ev.preventDefault();
          let url = input.value.trim();
          if (url && !/^[a-z][a-z0-9+.-]*:/i.test(url)) url = (/^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/.test(url) ? 'mailto:' : 'https://') + url;
          this.restore();
          const sel = document.getSelection();
          const editable = this.caretElement()?.closest('[contenteditable="true"]');
          if (!url) {
            // Пустое поле — снять ссылку под курсором или с выделения.
            const a = this.caretElement()?.closest('a');
            if (a && sel.isCollapsed) { const r = document.createRange(); r.selectNodeContents(a); sel.removeAllRanges(); sel.addRange(r); }
            document.execCommand('unlink');
          } else if (sel.rangeCount && sel.isCollapsed) {
            // Без выделения — вставляем саму ссылку текстом, как в Notion и Google Docs.
            document.execCommand('insertHTML', false, `<a href="${esc(url)}">${esc(url.replace(/^mailto:/, ''))}</a>&nbsp;`);
          } else {
            document.execCommand('createLink', false, url);
          }
          editable?.dispatchEvent(new Event('input', { bubbles: true }));
          this.hide();
        });
      }
    }

    /** «Макет»: новый раздел с колонками сразу после блока под курсором (пустой абзац заменяется разделом). */
    layoutMenu(anchor) {
      const C = window.SaturnColumns;
      const editor = this.getEditor();
      if (!C || !editor) return;
      const holder = this.range && (this.range.startContainer.nodeType === 1 ? this.range.startContainer : this.range.startContainer.parentElement)?.closest('#editor > .codex-editor > .codex-editor__redactor > .ce-block');
      const top = holder ? [...holder.parentElement.children].indexOf(holder) : editor.blocks.getBlocksCount() - 1;
      window.SaturnUI.menu(anchor, [
        { header: 'Новый раздел страницы' },
        ...C.LAYOUTS.map((l) => ({ label: l.title, icon: C.layoutIcon(l.widths), onClick: () => C.insertSection(editor, top, l.widths) })),
      ], { width: 250 });
    }

    closePop() {
      if (this.pop) { this.pop.hidden = true; this.pop.innerHTML = ''; }
      this.showPreview(null);
    }

    /** Карточка-превью рядом с меню типов: как будет выглядеть блок. */
    showPreview(item) {
      if (!this.preview) return;
      const t = item && BLOCK_TYPES.find((x) => x.key === item.dataset.type);
      if (!t) { this.preview.hidden = true; return; }
      this.preview.innerHTML = `<div class="pv-sheet">${t.preview}</div><div class="pv-desc">${t.desc}</div>`;
      this.preview.hidden = false;
      const pr = this.pop.getBoundingClientRect(), ir = item.getBoundingClientRect(), br = this.el.getBoundingClientRect();
      const w = this.preview.offsetWidth, h = this.preview.offsetHeight;
      let x = pr.right + 8;
      if (x + w > window.innerWidth - 8) x = pr.left - w - 8;
      const y = Math.max(8, Math.min(ir.top - 6, window.innerHeight - h - 8));
      this.preview.style.left = `${x - br.left}px`;
      this.preview.style.top = `${y - br.top}px`;
    }

    /** Оборачивает выделение в тег с классом; без класса — снимает такую разметку. Повторный цвет меняет класс, а не вкладывает. */
    wrap(tag, cls, kindSel) {
      if (!this.safeRange()) return;
      this.restore();
      const sel = document.getSelection();
      if (!sel.rangeCount) return;
      const range = sel.getRangeAt(0);
      const kind = kindSel || (tag === 'span' ? 'span[class^="sc-c-"]' : tag === 'mark' ? 'mark' : 'code.inline-code');
      const base = range.commonAncestorContainer.nodeType === 1 ? range.commonAncestorContainer : range.commonAncestorContainer.parentElement;
      const owner = base.closest(kind);
      const editable = base.closest('[contenteditable="true"]');
      let target = null;

      if (owner && range.toString() === owner.textContent) {
        if (cls) { owner.className = cls; target = owner; } else { const first = owner.firstChild; owner.replaceWith(...owner.childNodes); target = first; }
      } else {
        const frag = range.extractContents();
        frag.querySelectorAll(kind).forEach((n) => n.replaceWith(...n.childNodes));
        if (cls) {
          const el = document.createElement(tag);
          el.className = cls;
          el.appendChild(frag);
          range.insertNode(el);
          target = el;
        } else {
          range.insertNode(frag);
        }
      }
      if (target && target.nodeType === 1) {
        const r = document.createRange();
        r.selectNodeContents(target);
        sel.removeAllRanges();
        sel.addRange(r);
        this.range = r.cloneRange();
      }
      // Editor.js узнаёт об изменении через MutationObserver, но «input» надёжнее для сохранения.
      editable?.dispatchEvent(new Event('input', { bubbles: true }));
      this.closePop();
      this.place();
    }

    async convert(key) {
      if (!this.canConvert()) return;
      const block = this.currentBlock();
      const editor = this.currentEditor();
      this.hide();
      await convertBlock(editor, block, key);
    }

    /** Выделенный фрагмент уходит в новый блок кода сразу после текущего. */
    toCodeBlock(lang) {
      if (!this.canConvert()) return;
      const editor = this.currentEditor();
      const block = this.currentBlock();
      if (!editor || !block || !this.range) return;
      const text = this.range.toString();
      const index = editor.blocks.getBlockIndex(block.id);
      this.restore();
      document.execCommand('delete');
      editor.blocks.insert('code', { code: text, language: lang && lang !== 'plaintext' ? lang : 'auto' }, {}, index + 1, true);
      if (!block.holder.textContent.trim()) editor.blocks.delete(index);
      this.hide();
    }

    askAI(action) {
      const text = this.range ? this.range.toString() : '';
      if (!text.trim() || !this.safeRange()) return;
      const id = String(Date.now());
      this.pending.ai = { id, range: this.range.cloneRange() };
      this.closePop();
      this.el.classList.add('thinking');
      this.post({ type: 'ai', action, text, requestId: id });
    }

    aiResult(id, text, error) {
      const p = this.pending.ai;
      this.pending.ai = null;
      this.el.classList.remove('thinking');
      if (!p || p.id !== id) return;
      if (error) { this.flash(error); return; }
      this.range = p.range;
      if (!this.safeRange()) return;
      this.restore();
      document.execCommand('insertText', false, text);
      this.hide();
    }

    flash(message) {
      this.pop.dataset.kind = 'msg';
      this.pop.innerHTML = `<div class="fbar-msg">${esc(message)}</div>`;
      this.pop.style.left = '0px';
      this.pop.hidden = false;
      setTimeout(() => this.closePop(), 3200);
    }
  }

  window.SaturnTools = { SaturnCode, Underline, Strike, TextColor, Highlight, Code, FormatBar, looksLikeCode, BLOCK_TYPES, blockKey, convertBlock };
})();
