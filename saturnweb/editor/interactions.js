// Классическая работа с блоками, как в Notion: выделение блока (Esc), перетаскивание за «⋮⋮», «Дублировать»,
// сочетания клавиш (⌘D, ⌘⇧↑/↓, ⌘⌥0–8, ⌘↵), Markdown внутри строки (**жирный**, *курсив*, `код`, ~~зачёркнутый~~),
// автозамены (-> → →, -- → —) и мелочи ввода: Enter в цитате, Backspace в начале заголовка, Tab не уводит фокус.
// Файл общий для macOS (WKWebView) и веба — держать копии одинаковыми.
(function () {
  const { Editors, Bridge } = window.SaturnUI;
  const T = window.SaturnTools;

  const MAC = /Mac|iPhone|iPad/.test(navigator.platform);
  const mod = (e) => (MAC ? e.metaKey : e.ctrlKey);
  /** Подпись сочетания для меню: ⌘D на Mac, Ctrl+D в остальных системах. */
  const keyHint = (k, { shift, alt } = {}) => MAC
    ? `${alt ? '⌥' : ''}${shift ? '⇧' : ''}⌘${k}`
    : `Ctrl+${alt ? 'Alt+' : ''}${shift ? 'Shift+' : ''}${k}`;
  const readOnly = () => document.body.classList.contains('read-only');
  const sel = () => document.getSelection();

  // MARK: - Блоки

  /** Блок, в котором узел: редактор-владелец (страница, колонка, раскрывающийся список), индекс и BlockAPI. */
  function blockAt(node) {
    const el = node && (node.nodeType === 1 ? node : node.parentElement);
    const holder = el?.closest?.('.ce-block');
    const owner = holder && Editors.owner(holder);
    if (!owner?.editor?.blocks) return null;
    const index = [...holder.parentElement.children].filter((n) => n.classList.contains('ce-block')).indexOf(holder);
    const block = owner.editor.blocks.getBlockByIndex(index);
    return block ? { editor: owner.editor, holder, index, block } : null;
  }

  const holderOf = (editor, i) => editor.blocks.getBlockByIndex(i)?.holder || null;

  /** Метки комментариев в копии не нужны: тред остаётся у исходного текста. */
  function stripComments(v) {
    if (typeof v === 'string') return v.replace(/<ins class="saturn-comment"[^>]*>([\s\S]*?)<\/ins>/g, '$1');
    if (Array.isArray(v)) return v.map(stripComments);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, stripComments(x)]));
    return v;
  }

  /** Копия блока сразу под ним. Возвращает индекс копии. */
  async function duplicate(editor, index) {
    const block = editor.blocks.getBlockByIndex(index);
    if (!block) return -1;
    await Bridge.history?.capture();
    const saved = await block.save();
    if (!saved) return -1;
    const data = stripComments(JSON.parse(JSON.stringify(saved.data)));
    const copy = editor.blocks.insert(saved.tool, data, {}, index + 1, false);
    if (saved.tunes && Object.keys(saved.tunes).length && copy?.id) await editor.blocks.update(copy.id, data, saved.tunes);
    flash(holderOf(editor, index + 1), 'sat-born');
    return index + 1;
  }

  /** Перенос блока с from на to; DOM-узел блока тот же, поэтому курсор внутри него можно вернуть. */
  function move(editor, from, to) {
    const n = editor.blocks.getBlocksCount();
    if (from === to || to < 0 || to >= n) return false;
    editor.blocks.move(to, from);
    flash(holderOf(editor, to), 'sat-moved');
    return true;
  }

  function flash(holder, cls) {
    if (!holder) return;
    holder.classList.remove(cls);
    void holder.offsetWidth;
    holder.classList.add(cls);
    holder.addEventListener('animationend', () => holder.classList.remove(cls), { once: true });
  }

  /** Сохранённый курсор — чтобы вернуть его после переноса блока. */
  function keepCaret(fn) {
    const s = sel();
    const r = s.rangeCount ? s.getRangeAt(0).cloneRange() : null;
    const editable = document.activeElement;
    fn();
    if (!r || !r.startContainer.isConnected) return;
    editable?.focus?.({ preventScroll: true });
    s.removeAllRanges(); s.addRange(r);
    (r.startContainer.nodeType === 1 ? r.startContainer : r.startContainer.parentElement)?.scrollIntoView?.({ block: 'nearest' });
  }

  // MARK: - «Дублировать» в меню «⋮⋮»

  const DUP_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="8" y="8" width="12" height="12" rx="2.5"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></svg>';

  class DuplicateTune {
    static get isTune() { return true; }
    static get isReadOnlySupported() { return true; }
    constructor({ api, block }) { this.api = api; this.block = block; }
    render() {
      return {
        icon: DUP_ICON,
        title: this.api.i18n.t('Duplicate'),
        secondaryLabel: keyHint('D'),
        closeOnActivate: true,
        onActivate: () => {
          const owner = Editors.owner(this.block.holder);
          if (!owner) return;
          const index = owner.editor.blocks.getBlockIndex(this.block.id);
          if (index >= 0) duplicate(owner.editor, index);
        },
      };
    }
  }

  // MARK: - Выделение блоков (Esc), как в Notion

  /** Выделенные блоки: один редактор, непрерывный диапазон anchor…focus. */
  let picked = null;

  const pickedRange = () => (picked ? [Math.min(picked.anchor, picked.focus), Math.max(picked.anchor, picked.focus)] : null);

  function paint() {
    document.querySelectorAll('#editor .sat-picked').forEach((n) => n.classList.remove('sat-picked'));
    if (!picked) return;
    const [a, b] = pickedRange();
    for (let i = a; i <= b; i++) holderOf(picked.editor, i)?.classList.add('sat-picked');
    holderOf(picked.editor, picked.focus)?.scrollIntoView({ block: 'nearest' });
  }

  function pick(editor, index, extend = false) {
    const n = editor.blocks.getBlocksCount();
    if (!n) return unpick();
    index = Math.max(0, Math.min(index, n - 1));
    if (extend && picked && picked.editor === editor) picked.focus = index;
    else picked = { editor, anchor: index, focus: index };
    // Курсор уходит из текста, иначе клавиши попадут в абзац.
    if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
    sel().removeAllRanges();
    try { editor.toolbar.close(); } catch (e) {}
    paint();
  }

  function unpick() {
    if (!picked) return;
    picked = null;
    paint();
  }

  function pickedText() {
    const [a, b] = pickedRange();
    const parts = [];
    for (let i = a; i <= b; i++) parts.push((holderOf(picked.editor, i)?.innerText || '').replace(/​/g, '').trimEnd());
    return parts.join('\n');
  }

  function pickedHTML() {
    const [a, b] = pickedRange();
    const parts = [];
    for (let i = a; i <= b; i++) {
      const h = holderOf(picked.editor, i);
      const node = h?.querySelector('.ce-block__content');
      if (node) parts.push(node.innerHTML.replace(/ contenteditable="(true|false)"/g, ''));
    }
    return parts.join('');
  }

  async function removePicked() {
    const { editor } = picked;
    const [a, b] = pickedRange();
    unpick();
    await Bridge.history?.capture();
    for (let i = b; i >= a; i--) editor.blocks.delete(i);
    const n = editor.blocks.getBlocksCount();
    requestAnimationFrame(() => {
      try {
        if (a > 0) editor.caret.setToBlock(Math.min(a - 1, n - 1), 'end');
        else if (n) editor.caret.setToBlock(0, 'start');
      } catch (e) {}
    });
  }

  async function duplicatePicked() {
    const { editor } = picked;
    const [a, b] = pickedRange();
    await Bridge.history?.capture();
    // Копии встают одним куском после выделения, в том же порядке.
    for (let i = a; i <= b; i++) {
      const block = editor.blocks.getBlockByIndex(i);
      const saved = await block?.save();
      if (!saved) continue;
      editor.blocks.insert(saved.tool, stripComments(JSON.parse(JSON.stringify(saved.data))), {}, b + 1 + (i - a), false);
      flash(holderOf(editor, b + 1 + (i - a)), 'sat-born');
    }
    picked = { editor, anchor: b + 1, focus: b + 1 + (b - a) };
    paint();
  }

  function movePicked(dir) {
    const { editor } = picked;
    const [a, b] = pickedRange();
    const n = editor.blocks.getBlocksCount();
    if ((dir < 0 && a === 0) || (dir > 0 && b === n - 1)) return;
    // Соседний блок перепрыгивает через выделение.
    if (dir < 0) move(editor, a - 1, b); else move(editor, b + 1, a);
    picked.anchor += dir; picked.focus += dir;
    paint();
  }

  // MARK: - Сочетания клавиш

  /** ⌘⌥цифра → тип блока, как в Notion (7 — раскрывающийся, 9 — страница здесь не поддержаны). */
  const DIGIT_TYPES = { Digit0: 'text', Digit1: 'h1', Digit2: 'h2', Digit3: 'h3', Digit4: 'todo', Digit5: 'ul', Digit6: 'ol', Digit8: 'code' };

  /** ⌘⌥цифра. В Windows Ctrl+Alt — это ещё и AltGr («{», «@» на многих раскладках): там нужна именно цифра. */
  const digitType = (e) => mod(e) && e.altKey && DIGIT_TYPES[e.code] && (MAC || (/^[0-9]$/.test(e.key) && !e.getModifierState?.('AltGraph'))) ? DIGIT_TYPES[e.code] : null;

  /** Открыто какое-нибудь меню или окно — Esc и стрелки принадлежат ему. */
  const menuOpen = () => !!document.querySelector('.sl.open, .sp-pop:not(.closing), #editor .ce-popover--opened, .fbar-pop:not([hidden]), .sat-cmt-open');

  const editableOf = (t) => t?.closest?.('#editor [contenteditable="true"]');

  async function convertAt(at, key) {
    const index = await T.convertBlock(at.editor, at.block, key);
    if (index >= 0) requestAnimationFrame(() => { try { at.editor.caret.setToBlock(index, 'end'); } catch (e) {} });
  }

  window.addEventListener('keydown', (e) => {
    if (readOnly() || e.isComposing) return;

    // Режим выделенных блоков: курсора нет, клавиши управляют блоками.
    if (picked) {
      if (e.target.closest?.('input, textarea, [contenteditable="true"]') && !e.target.closest('#editor')) return;
      const { editor } = picked;
      const k = e.key;
      const stop = () => { e.preventDefault(); e.stopPropagation(); };
      if (k === 'Escape') { stop(); unpick(); return; }
      if ((k === 'ArrowUp' || k === 'ArrowDown') && mod(e) && e.shiftKey) { stop(); movePicked(k === 'ArrowUp' ? -1 : 1); return; }
      if (k === 'ArrowUp' || k === 'ArrowDown') {
        stop();
        const next = picked.focus + (k === 'ArrowUp' ? -1 : 1);
        if (e.shiftKey) pick(editor, next, true); else pick(editor, next);
        return;
      }
      if (k === 'Enter') {
        stop();
        const i = picked.focus;
        unpick();
        try { editor.caret.setToBlock(i, 'end'); } catch (err) {}
        return;
      }
      if (k === 'Backspace' || k === 'Delete') { stop(); removePicked(); return; }
      if (mod(e) && e.code === 'KeyD') { stop(); duplicatePicked(); return; }
      if (digitType(e)) {
        stop();
        const [a, b] = pickedRange();
        const key = digitType(e);
        (async () => { for (let i = a; i <= b; i++) await T.convertBlock(editor, editor.blocks.getBlockByIndex(i), key); paint(); })();
        return;
      }
      if (mod(e) && e.code === 'KeyA') { stop(); picked = { editor, anchor: 0, focus: editor.blocks.getBlocksCount() - 1 }; paint(); return; }
      // ⌘C / ⌘X — через событие copy/cut ниже.
      if (mod(e) && (e.code === 'KeyC' || e.code === 'KeyX')) return;
      if (e.metaKey || e.ctrlKey || e.altKey || k === 'Shift' || k === 'Meta' || k === 'Control' || k === 'Alt') return;
      // Любая другая клавиша снимает выделение и возвращает курсор в блок.
      const i = picked.focus;
      unpick();
      if (k.length === 1 || k === 'Tab') { e.preventDefault(); try { editor.caret.setToBlock(i, 'end'); } catch (err) {} }
      return;
    }

    const editable = editableOf(e.target);
    if (!editable || e.defaultPrevented) return;
    const at = blockAt(editable);
    if (!at) return;
    const stop = () => { e.preventDefault(); e.stopImmediatePropagation(); };

    // Esc — выделить блок, в котором курсор.
    if (e.key === 'Escape' && !menuOpen() && !e.target.closest('.sc-code, .tc-wrap, .db, .wp')) {
      stop();
      pick(at.editor, at.index);
      return;
    }

    if (mod(e) && !e.altKey && e.code === 'KeyD' && !e.shiftKey) {
      stop();
      duplicate(at.editor, at.index).then((i) => { if (i >= 0) requestAnimationFrame(() => { try { at.editor.caret.setToBlock(i, 'end'); } catch (err) {} }); });
      return;
    }

    if (mod(e) && e.shiftKey && !e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      stop();
      keepCaret(() => move(at.editor, at.index, at.index + (e.key === 'ArrowUp' ? -1 : 1)));
      return;
    }

    if (digitType(e)) {
      stop();
      convertAt(at, digitType(e));
      return;
    }

    // ⌘↵ — отметить пункт чек-листа или раскрыть/свернуть раскрывающийся блок.
    if (mod(e) && e.key === 'Enter' && !e.shiftKey && !e.altKey) {
      const check = editable.closest('.cdx-list__item')?.querySelector(':scope > .cdx-list__checkbox, :scope > [class*="checkbox"]');
      const arrow = editable.closest('.tg-head')?.querySelector('.tg-arrow');
      if (check || arrow) {
        stop();
        (check || arrow).click();
        return;
      }
    }

    // Tab в обычном тексте не должен уводить фокус из страницы (раньше курсор улетал в поле комментария).
    if (e.key === 'Tab' && !mod(e) && !e.altKey && editable.matches('.ce-paragraph, .ce-header, .cdx-quote__text, .cdx-quote__caption, .cdx-warning__title, .cdx-warning__message, .tg-title')) {
      e.preventDefault();
      return;
    }

    const s = sel();
    const collapsed = s.rangeCount && s.isCollapsed;
    const before = () => { const r = document.createRange(); r.selectNodeContents(editable); r.setEnd(s.getRangeAt(0).startContainer, s.getRangeAt(0).startOffset); return r.toString().replace(/​/g, ''); };

    // Enter в цитате — новый абзац под ней (Shift+Enter — перенос строки), как в Notion.
    if (e.key === 'Enter' && !e.shiftKey && !mod(e) && !e.altKey && at.block.name === 'quote' && editable.matches('.cdx-quote__text, .cdx-quote__caption') && collapsed) {
      stop();
      const text = editable.closest('.cdx-quote').querySelector('.cdx-quote__text');
      if (!text.textContent.replace(/​/g, '').trim()) {
        // Пустая цитата + Enter — выход из цитаты: становится обычным абзацем.
        convertAt(at, 'text');
        return;
      }
      let html = '';
      if (editable === text) {
        const r = s.getRangeAt(0).cloneRange();
        r.setEnd(editable, editable.childNodes.length);
        const box = document.createElement('div');
        box.appendChild(r.extractContents());
        html = box.innerHTML.replace(/^(<br>)+|(<br>)+$/g, '').replace(/^<div>|<\/div>$/g, '');
        if (!box.textContent.trim()) html = '';
      }
      at.editor.blocks.insert('paragraph', { text: html }, {}, at.index + 1, true);
      requestAnimationFrame(() => { try { at.editor.caret.setToBlock(at.index + 1, 'start'); } catch (err) {} });
      return;
    }

    // Backspace в самом начале заголовка или цитаты — сначала становится обычным текстом (Notion), а не склеивается.
    if (e.key === 'Backspace' && !mod(e) && !e.altKey && !e.shiftKey && collapsed && (at.block.name === 'header' || (at.block.name === 'quote' && editable.matches('.cdx-quote__text'))) && before() === '') {
      stop();
      T.convertBlock(at.editor, at.block, 'text').then((i) => { if (i >= 0) requestAnimationFrame(() => { try { at.editor.caret.setToBlock(i, 'start'); } catch (err) {} }); });
      return;
    }
  }, true);

  // Выделение блоков снимается кликом мимо и не мешает копированию.
  window.addEventListener('mousedown', (e) => { if (picked && !e.target.closest?.('.sp-pop, .sl')) unpick(); }, true);
  for (const type of ['copy', 'cut']) {
    document.addEventListener(type, (e) => {
      if (!picked || e.target.closest?.('input, textarea')) return;
      e.preventDefault();
      e.clipboardData.setData('text/plain', pickedText());
      e.clipboardData.setData('text/html', pickedHTML());
      if (type === 'cut') removePicked();
    }, true);
  }

  // MARK: - Markdown в строке и автозамены

  const SKIP = '.sc-code, .tc-table, .tc-wrap, .db, figcaption, .hb, .eq, code, a, .wp';

  /** Закрывающий знак → разметка. Внутри — без пробелов по краям, как в Notion. */
  const INLINE = [
    { re: /\*\*([^*\s](?:[^*]*[^*\s])?)\*\*$/u, tag: 'b', mk: 2 },
    { re: /__([^_\s](?:[^_]*[^_\s])?)__$/u, tag: 'b', mk: 2 },
    { re: /~~([^~\s](?:[^~]*[^~\s])?)~~$/u, tag: 's', mk: 2 },
    { re: /`([^`]+)`$/u, tag: 'code', cls: 'inline-code', mk: 1 },
    { re: /(?:^|[^*\p{L}\p{N}])\*([^*\s](?:[^*]*[^*\s])?)\*$/u, tag: 'i', mk: 1 },
    { re: /(?:^|[^_\p{L}\p{N}])_([^_\s](?:[^_]*[^_\s])?)_$/u, tag: 'i', mk: 1 },
  ];

  /** Пары символов → типографский знак. «--» в начале строки не трогаем: «---» — это разделитель. */
  const REPLACE = [['->', '→'], ['<-', '←'], ['>=', '≥'], ['<=', '≤'], ['--', '—']];

  /** Элемент, созданный из Markdown: следующий символ должен лечь уже после него, а не внутрь. */
  let exitEl = null;

  function textCaret(editable) {
    const s = sel();
    if (!s.rangeCount || !s.isCollapsed) return null;
    const r = s.getRangeAt(0);
    if (r.startContainer.nodeType !== 3 || !editable.contains(r.startContainer)) return null;
    return { node: r.startContainer, offset: r.startOffset };
  }

  function inlineMarkdown(editable, data) {
    const c = textCaret(editable);
    if (!c) return;
    const parent = c.node.parentElement;
    if (parent.closest(SKIP)) return;
    const before = c.node.data.slice(0, c.offset);

    if ('>-='.includes(data)) {
      for (const [from, to] of REPLACE) {
        if (!before.endsWith(from)) continue;
        if (from === '--' && !before.slice(0, -2).trim()) return;
        if (from === '--' && before.endsWith('---')) return;
        c.node.replaceData(c.offset - 2, 2, to);
        const r = document.createRange(); r.setStart(c.node, c.offset - 1); r.collapse(true);
        sel().removeAllRanges(); sel().addRange(r);
        editable.dispatchEvent(new Event('input', { bubbles: true }));
        return;
      }
      return;
    }

    if (!'*_`~'.includes(data)) return;
    for (const p of INLINE) {
      const m = before.match(p.re);
      if (!m) continue;
      const inner = m[1];
      const start = c.offset - inner.length - p.mk * 2;
      if (start < 0) continue;
      const r = document.createRange();
      r.setStart(c.node, start); r.setEnd(c.node, c.offset);
      r.deleteContents();
      const el = document.createElement(p.tag);
      if (p.cls) el.className = p.cls;
      el.textContent = inner;
      r.insertNode(el);
      // Короткая подсветка без классов — чтобы ничего лишнего не попало в сохранённый HTML.
      if (!matchMedia('(prefers-reduced-motion: reduce)').matches) el.animate?.([{ backgroundColor: 'color-mix(in srgb, var(--accent) 24%, transparent)' }, { backgroundColor: 'transparent' }], { duration: 600, easing: 'ease-out' });
      const after = document.createRange(); after.setStartAfter(el); after.collapse(true);
      sel().removeAllRanges(); sel().addRange(after);
      exitEl = el;
      editable.dispatchEvent(new Event('input', { bubbles: true }));
      return;
    }
  }

  window.addEventListener('beforeinput', (e) => {
    if (!exitEl) return;
    const el = exitEl;
    if (e.inputType !== 'insertText' || !e.data || !el.isConnected) { exitEl = null; return; }
    const s = sel();
    if (!s.rangeCount || !s.isCollapsed) { exitEl = null; return; }
    const r = s.getRangeAt(0);
    // Курсор в конце созданного элемента (браузер «прилипает» к нему) или сразу после него.
    const atEnd = (r.startContainer === el.parentNode && r.startOffset === [...el.parentNode.childNodes].indexOf(el) + 1)
      || (el.contains(r.startContainer) && (() => { const t = document.createRange(); t.selectNodeContents(el); t.setStart(r.startContainer, r.startOffset); return t.toString() === ''; })());
    exitEl = null;
    if (!atEnd) return;
    e.preventDefault();
    let text = el.nextSibling;
    if (!text || text.nodeType !== 3) { text = document.createTextNode(''); el.after(text); }
    // Пробел на краю строки браузер схлопывает и возвращает курсор внутрь элемента — ставим неразрывный, как он сам.
    const ch = e.data === ' ' && (!text.data || text.data[0] === ' ') ? '\u00A0' : e.data;
    text.insertData(0, ch);
    const c = document.createRange(); c.setStart(text, ch.length); c.collapse(true);
    s.removeAllRanges(); s.addRange(c);
    el.closest('[contenteditable="true"]')?.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: e.data }));
  }, true);
  window.addEventListener('mousedown', () => { exitEl = null; }, true);
  window.addEventListener('keydown', (e) => { if (e.key.startsWith('Arrow') || e.key === 'Home' || e.key === 'End') exitEl = null; }, true);

  window.addEventListener('input', (e) => {
    if (e.inputType !== 'insertText' || !e.data || e.data.length !== 1 || readOnly()) return;
    const editable = editableOf(e.target);
    if (!editable || editable.closest('.sc-code')) return;
    inlineMarkdown(editable, e.data);
  }, true);

  // MARK: - Перетаскивание блоков за «⋮⋮»

  let passClick = false;
  let drag = null;

  /** Блок, напротив которого стоит панель «+ ⋮⋮» (как определяет «+» в slash.js). */
  function blockForToolbar(btn) {
    const ed = btn.closest('.codex-editor');
    if (!ed) return null;
    const y = btn.getBoundingClientRect().top + btn.offsetHeight / 2;
    const blocks = [...ed.querySelectorAll(':scope > .codex-editor__redactor > .ce-block')];
    const holder = blocks.find((b) => { const r = b.getBoundingClientRect(); return y >= r.top - 4 && y <= r.bottom + 4; });
    return holder ? { at: blockAt(holder), blocks } : null;
  }

  function dropIndex(blocks, y) {
    for (let i = 0; i < blocks.length; i++) {
      const r = blocks[i].getBoundingClientRect();
      if (y < r.top + r.height / 2) return i;
    }
    return blocks.length;
  }

  function startDrag(d, e) {
    const { holder } = d.at;
    const r = holder.getBoundingClientRect();
    const ghost = holder.cloneNode(true);
    ghost.querySelectorAll('[contenteditable]').forEach((n) => n.removeAttribute('contenteditable'));
    ghost.querySelectorAll('[id]').forEach((n) => n.removeAttribute('id'));
    ghost.className = 'sat-ghost';
    ghost.style.width = r.width + 'px';
    document.body.appendChild(ghost);
    const line = document.createElement('div');
    line.className = 'sat-drop';
    document.body.appendChild(line);
    holder.classList.add('sat-drag-src');
    document.body.classList.add('sat-dragging');
    try { d.at.editor.toolbar.close(); } catch (err) {}
    sel().removeAllRanges();
    Object.assign(d, { ghost, line, dx: e.clientX - r.left, dy: Math.min(e.clientY - r.top, 24), started: true });
  }

  function dragMove(e) {
    const d = drag;
    if (!d.started) {
      if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < 4) return;
      startDrag(d, e);
    }
    d.ghost.style.transform = `translate(${e.clientX - d.dx}px, ${e.clientY - d.dy}px)`;
    const i = dropIndex(d.blocks, e.clientY);
    d.target = i;
    const edge = i < d.blocks.length ? d.blocks[i].getBoundingClientRect().top - 2 : d.blocks[d.blocks.length - 1].getBoundingClientRect().bottom + 1;
    const box = d.blocks[0].parentElement.getBoundingClientRect();
    Object.assign(d.line.style, { left: box.left + 'px', width: box.width + 'px', transform: `translateY(${edge - 1.5}px)` });
    // Без лишнего хода: место «перед собой» и «после себя» — это то же место.
    d.line.classList.toggle('off', i === d.at.index || i === d.at.index + 1);
    // Автопрокрутка у края окна.
    const edgeZone = 60;
    if (e.clientY < edgeZone) window.scrollBy(0, -12); else if (e.clientY > window.innerHeight - edgeZone) window.scrollBy(0, 12);
  }

  function endDrag(apply) {
    const d = drag;
    drag = null;
    window.removeEventListener('mousemove', dragMove, true);
    if (!d?.started) return d;
    d.ghost.remove(); d.line.remove();
    d.at.holder.classList.remove('sat-drag-src');
    document.body.classList.remove('sat-dragging');
    if (apply && d.target !== undefined) {
      const from = d.at.index;
      const to = d.target > from ? d.target - 1 : d.target;
      if (to !== from) {
        Bridge.history?.capture().catch(() => {});
        move(d.at.editor, from, to);
      }
    }
    return d;
  }

  window.addEventListener('mousedown', (e) => {
    const btn = e.target.closest?.('#editor .ce-toolbar__settings-btn');
    if (!btn || readOnly() || e.button !== 0) return;
    if (passClick) { passClick = false; return; }
    const found = blockForToolbar(btn);
    if (!found?.at) return;
    // Editor.js открывает меню по mousedown — откладываем: это может быть начало перетаскивания.
    e.preventDefault(); e.stopPropagation();
    drag = { btn, at: found.at, blocks: found.blocks, x: e.clientX, y: e.clientY, started: false };
    window.addEventListener('mousemove', dragMove, true);
  }, true);

  window.addEventListener('mouseup', (e) => {
    if (!drag) return;
    const d = endDrag(true);
    if (d && !d.started) {
      // Это был клик — открываем обычное меню блока Editor.js.
      passClick = true;
      d.btn.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, view: window, clientX: e.clientX, clientY: e.clientY }));
      passClick = false;
    }
  }, true);
  window.addEventListener('keydown', (e) => { if (drag && e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); endDrag(false); } }, true);
  window.addEventListener('blur', () => { if (drag) endDrag(false); });

  // MARK: - «+ ⋮⋮» после набора текста

  // Editor.js показывает «+ ⋮⋮» только при переходе мыши на другой блок, а после ввода прячет их. Тянешься к ручке
  // в том же блоке, где печатал, — её нет. Возвращаем при любом движении мыши над блоком с курсором.
  window.addEventListener('mousemove', (e) => {
    if (drag || e.buttons || readOnly()) return;
    const holder = e.target.closest?.('#editor .ce-block');
    if (!holder) return;
    const at = blockAt(holder);
    if (!at) return;
    const bar = holder.closest('.codex-editor')?.querySelector(':scope > .ce-toolbar');
    if (!bar || bar.classList.contains('ce-toolbar--opened') || menuOpen()) return;
    if (at.editor.blocks.getCurrentBlockIndex() !== at.index) return;
    try { at.editor.toolbar.open(); } catch (err) {}
  }, { passive: true });

  // MARK: - Появление новых блоков

  /** Новый блок проявляется мягко; пачки (загрузка страницы, чужая правка целиком) — без анимации. */
  const root = document.getElementById('editor');
  if (root) {
    new MutationObserver((list) => {
      if (!document.body.classList.contains('editing') || drag) return;
      const added = [];
      for (const m of list) for (const n of m.addedNodes) if (n.nodeType === 1 && n.classList.contains('ce-block')) added.push(n);
      if (!added.length || added.length > 2) return;
      for (const n of added) if (!n.classList.contains('sat-moved')) flash(n, 'sat-born');
    }).observe(root, { childList: true, subtree: true });
  }

  window.SaturnInteract = { DuplicateTune, duplicate, move, pick, unpick, blockAt, keyHint, MAC };
})();
