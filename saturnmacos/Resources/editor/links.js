// Ссылки как в Notion: три вида — обычная ссылка, упоминание (значок сервиса + «Сервис: название»)
// и закладка с большим превью. Метаданные страницы (заголовок, картинку, значок) достаёт Artifact — см. LinkPreview.swift.
(function () {
  const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const URL_RE = /^https?:\/\/[^\s<>"]+$/i;

  const host = (url) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch (e) { return url; } };
  const shortURL = (url) => { try { const u = new URL(url); return (u.hostname.replace(/^www\./, '') + u.pathname + u.search).replace(/\/$/, ''); } catch (e) { return url; } };

  const icon = {
    link: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/></svg>',
    mention: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="2.5" y="7" width="19" height="10" rx="5"/><circle cx="7.5" cy="12" r="1.6" fill="currentColor" stroke="none"/><path d="M11 12h6"/></svg>',
    preview: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3.5" width="18" height="17" rx="3"/><path d="M3 13.5l4.5-4 5 4.5 3-2.5L21 15M3 17h18"/></svg>',
    open: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 4h6v6M20 4l-9 9M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4"/></svg>',
    copy: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="8" y="8" width="12" height="12" rx="2.5"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></svg>',
    unlink: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1M4 4l16 16"/></svg>',
    globe: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.7 3.8 5.7 3.8 9s-1.3 6.3-3.8 9c-2.5-2.7-3.8-5.7-3.8-9S9.5 5.7 12 3Z"/></svg>',
  };

  const STYLES = [['link', 'Ссылка'], ['mention', 'Упоминание'], ['preview', 'Превью']];

  // MARK: - Метаданные от Artifact

  let post = () => {};
  const waiting = new Map();
  let seq = 0;

  /** Метаданные ссылки: { url, title, description, image, icon, site }. Без ответа — хотя бы домен. */
  function unfurl(url) {
    const fallback = { url, title: '', description: '', image: '', icon: '', site: host(url) };
    return new Promise((resolve) => {
      const id = 'u' + (++seq);
      const done = (meta) => { waiting.delete(id); resolve(Object.assign(fallback, meta || {})); };
      waiting.set(id, done);
      post({ type: 'unfurl', url, requestId: id });
      setTimeout(() => waiting.has(id) && done(null), 15000);
    });
  }

  function unfurlResult(id, meta) { waiting.get(id)?.(meta); }

  const open = (url) => post({ type: 'open', url });

  // MARK: - Упоминание (inline)

  const mentionHTML = (m) =>
    `<a href="${esc(m.url)}" class="sc-mention" data-icon="${esc(m.icon)}"><span class="sc-mention-site">${esc(m.site)}:</span> ${esc(m.title || shortURL(m.url))}</a>`;

  /** Упоминание неизменяемо внутри строки и показывает значок сервиса (атрибуты оформления не сохраняются). */
  function decorate(root) {
    for (const a of root.querySelectorAll('a.sc-mention')) {
      if (a.contentEditable !== 'false') a.contentEditable = 'false';
      const src = a.dataset.icon;
      if (src && a.dataset.iconShown !== src) {
        a.dataset.iconShown = src;
        // Значок проверяется заранее: битая картинка остаётся глобусом из CSS.
        const img = new Image();
        img.onload = () => a.style.setProperty('--icon', `url("${src.replace(/"/g, '%22')}")`);
        img.src = src;
      }
    }
  }

  /** Невидимый inline-инструмент: нужен только чтобы санитайзер Editor.js сохранял класс и значок у ссылок. */
  class LinkStyle {
    static get isInline() { return true; }
    static get title() { return 'Вид ссылки'; }
    static get sanitize() { return { a: { href: true, class: true, 'data-icon': true } }; }
    render() { const b = document.createElement('button'); b.type = 'button'; b.hidden = true; return b; }
    surround() {}
    checkState() { return false; }
  }

  // MARK: - Закладка (блок)

  class Bookmark {
    static get toolbox() { return { title: 'Закладка', icon: icon.preview.replace('<svg ', '<svg width="17" height="17" ') }; }
    static get isReadOnlySupported() { return true; }
    static get sanitize() { return { url: false, title: false, description: false, image: false, icon: false, site: false }; }

    constructor({ data, api, block, readOnly }) {
      this.data = { url: data.url || '', title: data.title || '', description: data.description || '', image: data.image || '', icon: data.icon || '', site: data.site || '' };
      this.api = api;
      this.block = block;
      this.readOnly = readOnly;
      this.wrap = null;
    }

    render() {
      this.wrap = document.createElement('div');
      this.wrap.className = 'bm';
      this.wrap.contentEditable = 'false';
      if (this.data.url && !this.data.title && !this.data.image) this.load(this.data.url);
      else this.paint();
      return this.wrap;
    }

    paint() {
      const w = this.wrap, d = this.data;
      w.bookmark = this;
      if (!d.url) {
        w.innerHTML = `<form class="bm-ask">${icon.preview}<input type="url" placeholder="Вставьте ссылку и нажмите Enter" spellcheck="false"></form>`;
        const input = w.querySelector('input');
        input.addEventListener('keydown', (e) => e.stopPropagation());
        input.addEventListener('paste', (e) => e.stopPropagation());
        w.querySelector('form').addEventListener('submit', (e) => {
          e.preventDefault();
          let url = input.value.trim();
          if (url && !/^[a-z]+:/i.test(url)) url = 'https://' + url;
          if (url) this.load(url);
        });
        if (!this.readOnly) setTimeout(() => input.focus(), 30);
        return;
      }
      w.innerHTML = `
        <div class="bm-card" title="${esc(d.url)}">
          ${d.image ? `<div class="bm-image"><img alt="" src="${esc(d.image)}"></div>` : ''}
          <div class="bm-body">
            <div class="bm-title">${esc(d.title || shortURL(d.url))}</div>
            ${d.description ? `<div class="bm-desc">${esc(d.description)}</div>` : ''}
            <div class="bm-site"><span class="bm-icon">${icon.globe}</span><span>${esc(d.site || host(d.url))}</span><span class="bm-url">${esc(shortURL(d.url))}</span></div>
          </div>
        </div>`;
      const img = w.querySelector('.bm-image img');
      if (img) img.onerror = () => img.parentElement.remove();
      if (d.icon) {
        const ic = new Image();
        ic.onload = () => { const slot = w.querySelector('.bm-icon'); if (slot) slot.replaceChildren(ic); };
        ic.src = d.icon;
      }
      w.querySelector('.bm-card').addEventListener('click', () => open(d.url));
    }

    async load(url) {
      this.data.url = url;
      this.wrap.innerHTML = `<div class="bm-card bm-loading"><div class="bm-image"></div><div class="bm-body"><div class="bm-title">${esc(shortURL(url))}</div><div class="bm-site">Загружаю превью…</div></div></div>`;
      const meta = await unfurl(url);
      Object.assign(this.data, meta, { url });
      this.paint();
      this.block?.dispatchChange();
    }

    renderSettings() {
      if (!this.data.url) return [];
      return [
        { icon: icon.mention, title: 'Сделать упоминанием', onActivate: () => this.become('mention') },
        { icon: icon.link, title: 'Сделать ссылкой', onActivate: () => this.become('link') },
      ];
    }

    /** Превращает закладку обратно в строку текста со ссылкой или упоминанием. */
    become(style) {
      const index = this.api.blocks.getBlockIndex(this.block.id);
      const d = this.data;
      const html = style === 'mention' ? mentionHTML(d) : `<a href="${esc(d.url)}">${esc(d.title || d.url)}</a>`;
      this.api.blocks.insert('paragraph', { text: html }, {}, index, true, true);
    }

    save() { return { ...this.data }; }
    validate(data) { return true; }
  }

  // MARK: - Меню вида ссылки

  /** Всплывает после вставки ссылки (выбор вида) и при наведении на ссылку, упоминание или закладку. */
  class LinkMenu {
    constructor(getEditor) {
      this.getEditor = getEditor;
      this.target = null;
      this.hoverTimer = null;
      this.leaveTimer = null;
      this.build();

      const editor = document.getElementById('editor');
      new MutationObserver(() => decorate(editor)).observe(editor, { childList: true, subtree: true });

      document.addEventListener('paste', (e) => this.onPaste(e), true);
      editor.addEventListener('mouseover', (e) => this.onHover(e));
      editor.addEventListener('mouseout', (e) => this.onLeave(e));
      editor.addEventListener('click', (e) => this.onEditorClick(e));
      document.addEventListener('keydown', (e) => {
        if (!this.visible) return;
        if (e.key === 'Escape') { e.preventDefault(); this.hide(); } else if (this.mode === 'choose' && !e.metaKey) this.hide();
      }, true);
      document.addEventListener('mousedown', (e) => { if (this.visible && !this.el.contains(e.target)) this.hide(); });
      window.addEventListener('scroll', () => this.visible && this.place(), { passive: true });
    }

    get visible() { return this.el.classList.contains('visible'); }

    build() {
      const el = document.createElement('div');
      el.className = 'lmenu';
      el.innerHTML = `
        <div class="lmenu-head">Вставить как</div>
        <div class="lmenu-styles">${STYLES.map(([k, n]) => `<button data-style="${k}">${icon[k]}<span>${n}</span></button>`).join('')}</div>
        <div class="lmenu-row">
          <span class="lmenu-url"></span>
          <button data-act="open" title="Открыть">${icon.open}</button>
          <button data-act="copy" title="Скопировать ссылку">${icon.copy}</button>
          <button data-act="unlink" title="Убрать ссылку">${icon.unlink}</button>
        </div>`;
      document.body.appendChild(el);
      this.el = el;
      el.addEventListener('mousedown', (e) => e.preventDefault());
      el.addEventListener('mouseenter', () => clearTimeout(this.leaveTimer));
      el.addEventListener('mouseleave', () => this.mode === 'hover' && this.scheduleHide());
      el.addEventListener('click', (e) => {
        const b = e.target.closest('button');
        if (!b || !this.target) return;
        if (b.dataset.style) this.apply(b.dataset.style);
        else this.act(b.dataset.act, b);
      });
    }

    // MARK: Цель

    /** Цель меню: ссылка в тексте или закладка. */
    describe(t) {
      if (t.bookmark) return { url: t.bookmark.data.url, style: 'preview' };
      return { url: t.getAttribute('href') || '', style: t.classList.contains('sc-mention') ? 'mention' : 'link' };
    }

    show(target, mode) {
      clearTimeout(this.leaveTimer);
      this.target = target;
      this.mode = mode;
      const { url, style } = this.describe(target);
      if (!url) return;
      this.el.classList.toggle('choose', mode === 'choose');
      this.el.querySelector('.lmenu-url').textContent = shortURL(url);
      for (const b of this.el.querySelectorAll('[data-style]')) b.classList.toggle('on', b.dataset.style === style);
      this.place();
      this.el.classList.add('visible');
    }

    hide() {
      clearTimeout(this.hoverTimer);
      clearTimeout(this.leaveTimer);
      this.el.classList.remove('visible');
      this.target = null;
    }

    scheduleHide() {
      clearTimeout(this.leaveTimer);
      this.leaveTimer = setTimeout(() => this.hide(), 280);
    }

    place() {
      if (!this.target?.isConnected) { this.hide(); return; }
      const box = this.target.bookmark ? this.target.querySelector('.bm-card') || this.target : this.target;
      const rects = box.getClientRects();
      const r = rects[rects.length - 1] || box.getBoundingClientRect();
      const w = this.el.offsetWidth || 300, h = this.el.offsetHeight || 90;
      let x = this.target.bookmark ? r.right - w : r.left;
      x = Math.max(12, Math.min(x, window.innerWidth - w - 12));
      let y = this.target.bookmark ? r.top + 8 : r.bottom + 8;
      if (y + h > window.innerHeight - 8) y = Math.max(8, (rects[0] || r).top - h - 8);
      this.el.style.left = `${x}px`;
      this.el.style.top = `${y}px`;
    }

    // MARK: События

    onPaste(e) {
      const text = (e.clipboardData?.getData('text/plain') || '').trim();
      if (!URL_RE.test(text)) return;
      const sel = document.getSelection();
      const node = sel?.anchorNode && (sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement);
      const editable = node?.closest('#editor [contenteditable="true"]');
      if (!editable || node.closest('.sc-code, .bm')) return;
      e.preventDefault();
      e.stopImmediatePropagation();

      // Выделенный текст становится ссылкой; на пустом месте — ссылка и выбор вида.
      if (!sel.isCollapsed && sel.toString().trim()) {
        document.execCommand('createLink', false, text);
        return;
      }
      document.execCommand('insertHTML', false, `<a href="${esc(text)}" data-new="1">${esc(text)}</a>&nbsp;`);
      const a = editable.querySelector('a[data-new]');
      if (!a) return;
      a.removeAttribute('data-new');
      editable.dispatchEvent(new Event('input', { bubbles: true }));
      this.show(a, 'choose');
    }

    onHover(e) {
      if (this.visible && this.mode === 'choose') return;
      const t = e.target.closest('a[href]:not(.sc-page), .bm');
      if (!t || (t.classList.contains('bm') && !t.bookmark?.data.url)) return;
      clearTimeout(this.leaveTimer);
      if (this.visible && this.target === t) return;
      clearTimeout(this.hoverTimer);
      this.hoverTimer = setTimeout(() => this.show(t, 'hover'), this.visible ? 120 : 450);
    }

    onLeave(e) {
      const t = e.target.closest('a[href], .bm');
      if (!t || t.contains(e.relatedTarget)) return;
      clearTimeout(this.hoverTimer);
      if (this.visible && this.mode === 'hover' && !this.el.contains(e.relatedTarget)) this.scheduleHide();
    }

    /** Упоминание открывается кликом, обычная ссылка — с ⌘ (без него клик ставит курсор для правки). */
    onEditorClick(e) {
      const a = e.target.closest('a[href]');
      if (!a) return;
      if (a.classList.contains('sc-mention') || e.metaKey) { e.preventDefault(); open(a.getAttribute('href')); }
    }

    // MARK: Действия

    act(kind, button) {
      const { url } = this.describe(this.target);
      if (kind === 'open') { open(url); this.hide(); }
      else if (kind === 'copy') {
        navigator.clipboard?.writeText(url);
        button.classList.add('done');
        setTimeout(() => button.classList.remove('done'), 1200);
      } else if (kind === 'unlink') {
        const t = this.target;
        this.hide();
        if (t.bookmark) { const api = this.getEditor(); api?.blocks.delete(api.blocks.getBlockIndex(t.bookmark.block.id)); return; }
        const editable = t.closest('[contenteditable="true"]');
        t.replaceWith(document.createTextNode(t.textContent));
        editable?.dispatchEvent(new Event('input', { bubbles: true }));
      }
    }

    async apply(style) {
      const t = this.target;
      const { url, style: current } = this.describe(t);
      this.hide();
      if (style === current) return;
      if (t.bookmark) { t.bookmark.become(style); return; }

      const editable = t.closest('[contenteditable="true"]');
      const changed = () => editable?.dispatchEvent(new Event('input', { bubbles: true }));

      if (style === 'link') {
        const a = document.createElement('a');
        a.href = url;
        a.textContent = t.classList.contains('sc-mention') ? t.textContent.replace(/^[^:]+:\s*/, '') || url : url;
        t.replaceWith(a);
        changed();
      } else if (style === 'mention') {
        t.classList.add('sc-loading');
        const meta = await unfurl(url);
        if (!t.isConnected) return;
        const holder = document.createElement('span');
        holder.innerHTML = mentionHTML(meta);
        t.replaceWith(holder.firstChild);
        changed();
      } else if (style === 'preview') {
        this.toBookmark(t, url);
      }
    }

    /** Ссылка уходит из строки в отдельную закладку под ней (или вместо строки, если та опустела). */
    toBookmark(a, url) {
      const api = window.SaturnUI.Editors.owner(a)?.editor || this.getEditor();
      const holder = a.closest('.ce-block');
      if (!api || !holder) return;
      const index = [...holder.parentElement.children].indexOf(holder);
      const editable = a.closest('[contenteditable="true"]');
      a.remove();
      const block = api.blocks.getBlockByIndex(index);
      const empty = block?.name === 'paragraph' && !editable.textContent.replace(/ /g, ' ').trim();
      if (!empty) editable.dispatchEvent(new Event('input', { bubbles: true }));
      api.blocks.insert('bookmark', { url }, {}, empty ? index : index + 1, false, empty);
    }
  }

  window.SaturnLinks = {
    Bookmark, LinkStyle, LinkMenu, unfurlResult,
    connect(fn) { post = fn; },
  };
})();
