// Блоки как в Notion, которых нет в Editor.js: раскрывающийся список и заголовок, медиа (картинка, видео, аудио, файл),
// встраивание по ссылке, HTML, оглавление, хлебные крошки, формула; inline — формула, дата и упоминание страницы.
(function () {
  const { esc, icons, Pages, Bridge, Editors, Pop } = window.SaturnUI;

  const svg = (d, w = 1.8) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
  const sized = (s) => s.replace('<svg ', '<svg width="17" height="17" ');
  const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html !== undefined) e.innerHTML = html; return e; };
  const normURL = (s) => { const u = (s || '').trim(); return u && !/^[a-z][a-z0-9+.-]*:/i.test(u) ? 'https://' + u : u; };
  const host = (url) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch (e) { return url; } };

  const ICON = {
    toggle: svg('<path d="m6 9 4 3-4 3z" fill="currentColor"/><path d="M13 12h7M13 6h7M13 18h7"/>'),
    arrow: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M9 6.5v11l8-5.5z"/></svg>',
    image: svg('<rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="9" cy="10" r="1.8"/><path d="m21 16-5-5-9 9"/>'),
    video: svg('<rect x="3" y="4" width="18" height="16" rx="3"/><path d="m10 9 5 3-5 3z"/>'),
    audio: svg('<path d="M4 10v4h3l4 4V6L7 10zM15 9a4 4 0 0 1 0 6M17.5 6.5a7.5 7.5 0 0 1 0 11"/>'),
    file: svg('<path d="m20 11.5-8.2 8.2a5 5 0 0 1-7.1-7.1l8.5-8.5a3.3 3.3 0 0 1 4.7 4.7l-8.5 8.5a1.7 1.7 0 0 1-2.4-2.4L14.6 7.3"/>'),
    embed: svg('<path d="M8 4H6a2 2 0 0 0-2 2v2M16 4h2a2 2 0 0 1 2 2v2M8 20H6a2 2 0 0 1-2-2v-2M16 20h2a2 2 0 0 0 2-2v-2"/><path d="M10.5 13.5a2.5 2.5 0 0 0 3.5 0l1.5-1.5a2.5 2.5 0 0 0-3.5-3.5l-.5.5M13.5 10.5a2.5 2.5 0 0 0-3.5 0L8.5 12a2.5 2.5 0 0 0 3.5 3.5l.5-.5"/>'),
    html: svg('<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M10 12l-2 2 2 2M14 12l2 2-2 2"/>'),
    toc: svg('<path d="M4 6h10M7 12h13M7 18h10M4 12h.01M4 18h.01"/>'),
    crumbs: svg('<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h.01M12 13l1.5 3M15 13h.01"/>'),
    equation: svg('<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M15.5 7.5h-7l4 4.5-4 4.5h7"/>'),
    upload: svg('<path d="M12 16V4M7 9l5-5 5 5M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/>'),
    open: icons.open,
    trash: icons.trash,
    edit: svg('<path d="M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4"/>'),
    eye: svg('<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>'),
  };

  /** Вложенный редактор со всеми блоками: такой же, как в колонке. */
  function nestedEditor(holder, { config, blocks, readOnly, placeholder, onChange }) {
    const tools = typeof config.tools === 'function' ? config.tools() : config.tools;
    const ed = new EditorJS({
      holder, tools, i18n: config.i18n, inlineToolbar: config.inlineToolbar, tunes: config.tunes,
      data: { blocks }, readOnly, minHeight: 0, placeholder, onChange,
    });
    ed.isReady.then(() => holder.classList.add('ready')).catch(() => {});
    ed.release = Editors.add(ed, holder);
    return ed;
  }

  /** События вложенного редактора — его дело: наружу (к Editor.js страницы) не пускаем. */
  const isolate = (node) => {
    for (const t of ['keydown', 'keyup', 'paste', 'drop', 'dragover', 'input', 'beforeinput', 'cut', 'copy']) node.addEventListener(t, (e) => e.stopPropagation());
  };

  const caretAtStart = (node) => {
    const sel = document.getSelection();
    if (!sel.rangeCount || !sel.isCollapsed) return false;
    const r = document.createRange();
    r.selectNodeContents(node);
    r.setEnd(sel.getRangeAt(0).startContainer, sel.getRangeAt(0).startOffset);
    return r.toString() === '';
  };

  // MARK: - Раскрывающийся список и заголовки

  class Toggle {
    static get toolbox() { return { title: 'Раскрывающийся список', icon: sized(ICON.toggle) }; }
    static get isReadOnlySupported() { return true; }
    static get sanitize() { return { text: {}, level: false, open: false, blocks: true }; }
    static get conversionConfig() { return { export: 'text', import: (text) => ({ text, level: 0 }) }; }

    constructor({ data, config, api, block, readOnly }) {
      this.api = api;
      this.block = block;
      this.readOnly = readOnly;
      this.config = config || {};
      this.data = { text: data.text || '', level: data.level || 0, open: data.open !== undefined ? !!data.open : true, blocks: data.blocks || [] };
      this.editor = null;
    }

    render() {
      const d = this.data;
      const w = el('div', `tg${d.level ? ' tg-h' + d.level : ''}${d.open ? ' open' : ''}`);
      w.innerHTML = `
        <div class="tg-head"><button type="button" class="tg-arrow" contenteditable="false" tabindex="-1">${ICON.arrow}</button>
          <div class="tg-title" contenteditable="${!this.readOnly}" spellcheck="true"></div></div>
        <div class="tg-body" contenteditable="false"><div class="tg-editor"></div></div>`;
      this.wrap = w;
      this.title = w.querySelector('.tg-title');
      this.title.innerHTML = d.text;
      this.title.dataset.placeholder = d.level ? `Заголовок ${d.level}` : 'Раскрывающийся список';
      this.body = w.querySelector('.tg-body');
      this.holder = w.querySelector('.tg-editor');
      this.holder.dataset.mutationFree = 'true';
      isolate(this.body);
      w.querySelector('.tg-arrow').addEventListener('mousedown', (e) => e.preventDefault());
      w.querySelector('.tg-arrow').addEventListener('click', () => this.setOpen(!this.data.open));
      this.title.addEventListener('keydown', (e) => this.onKey(e));
      this.title.addEventListener('input', () => this.title.classList.toggle('empty', !this.title.textContent.trim()));
      this.title.classList.toggle('empty', !this.title.textContent.trim());
      return w;
    }

    rendered() { if (this.data.open) this.mount(); }

    mount(focus) {
      if (this.editor) { if (focus) this.focusInside(); return; }
      this.editor = nestedEditor(this.holder, {
        config: this.config, blocks: this.data.blocks, readOnly: this.readOnly,
        placeholder: 'Пусто. Пишите внутри или нажмите «/»',
        onChange: () => { clearTimeout(this.timer); this.timer = setTimeout(() => this.block?.dispatchChange(), 120); },
      });
      if (focus) this.focusInside();
    }

    focusInside() { this.editor?.isReady.then(() => this.editor.caret.setToFirstBlock('start')).catch(() => {}); }

    async setOpen(open, focus) {
      if (open === this.data.open) { if (open && focus) this.mount(true); return; }
      if (!open) await this.collect();
      this.data.open = open;
      this.wrap.classList.toggle('open', open);
      if (open) {
        this.mount(focus);
        this.body.animate([{ opacity: 0, transform: 'translateY(-4px)' }, { opacity: 1, transform: 'none' }], { duration: 200, easing: 'cubic-bezier(.2,.8,.2,1)' });
      } else {
        this.unmount();
      }
      this.block?.dispatchChange();
    }

    unmount() { if (!this.editor) return; this.editor.release?.(); try { this.editor.destroy(); } catch (e) {} this.editor = null; this.holder.innerHTML = ''; }

    onKey(e) {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault(); e.stopPropagation();
        // Как в Notion: пустой заголовок списка превращается в абзац; иначе — внутрь открытого списка.
        if (!this.title.textContent.trim() && !this.data.blocks.length && !this.editor) return this.toParagraph();
        if (this.data.open) return this.mount(true);
        const i = this.api.blocks.getBlockIndex(this.block.id);
        this.api.blocks.insert('paragraph', {}, {}, i + 1, true);
        this.api.caret.setToBlock(i + 1, 'start');
      } else if (e.key === 'Backspace' && caretAtStart(this.title) && !this.title.textContent) {
        e.preventDefault(); e.stopPropagation();
        this.toParagraph();
      } else if (e.key === 'Enter' && e.metaKey) {
        e.preventDefault(); this.setOpen(!this.data.open);
      }
    }

    toParagraph() {
      const i = this.api.blocks.getBlockIndex(this.block.id);
      this.api.blocks.insert(this.data.level ? 'header' : 'paragraph', this.data.level ? { text: this.title.innerHTML, level: this.data.level } : { text: this.title.innerHTML }, {}, i, true, true);
      this.api.caret.setToBlock(i, 'start');
    }

    async collect() {
      if (!this.editor) return;
      try { await this.editor.isReady; this.data.blocks = (await Editors.save(this.editor)).blocks; } catch (e) { if (this.readOnly) throw e; }
    }

    renderSettings() {
      return [0, 1, 2, 3].map((l) => ({
        icon: sized(ICON.toggle), title: l ? `Заголовок ${l}` : 'Обычный список', isActive: this.data.level === l, closeOnActivate: true,
        onActivate: () => {
          this.data.level = l;
          this.wrap.className = `tg${l ? ' tg-h' + l : ''}${this.data.open ? ' open' : ''}`;
          this.title.dataset.placeholder = l ? `Заголовок ${l}` : 'Раскрывающийся список';
          this.block?.dispatchChange();
        },
      }));
    }

    async save() {
      await this.collect();
      return { text: this.title.innerHTML, level: this.data.level, open: this.data.open, blocks: this.data.blocks };
    }

    validate() { return true; }
    destroy() { this.unmount(); }
  }

  // MARK: - Медиа: картинка, видео, аудио, файл

  const MEDIA = {
    image: { title: 'Изображение', add: 'Добавить изображение', icon: ICON.image, accept: 'image' },
    video: { title: 'Видео', add: 'Добавить видео', icon: ICON.video, accept: 'video' },
    audio: { title: 'Аудио', add: 'Добавить аудио', icon: ICON.audio, accept: 'audio' },
    file: { title: 'Файл', add: 'Добавить файл', icon: ICON.file, accept: 'file' },
  };

  /** Файл из папки профиля отдаёт сам Artifact (см. MediaSchemeHandler). */
  const mediaSrc = (d) => (d.file ? `saturn-media://local/${encodeURIComponent(d.file)}` : d.url);
  const fmtSize = (n) => !n ? '' : n < 1024 ? `${n} Б` : n < 1048576 ? `${(n / 1024).toFixed(0)} КБ` : `${(n / 1048576).toFixed(1).replace('.', ',')} МБ`;

  /** Ссылка на видеосервис → адрес плеера для iframe. */
  function videoEmbed(url) {
    let m;
    if ((m = url.match(/(?:youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/)|youtu\.be\/)([\w-]{6,})/))) return `https://www.youtube-nocookie.com/embed/${m[1]}`;
    if ((m = url.match(/vimeo\.com\/(?:video\/)?(\d+)/))) return `https://player.vimeo.com/video/${m[1]}`;
    if ((m = url.match(/loom\.com\/share\/(\w+)/))) return `https://www.loom.com/embed/${m[1]}`;
    if ((m = url.match(/rutube\.ru\/video\/(\w+)/))) return `https://rutube.ru/play/embed/${m[1]}`;
    return '';
  }

  /** Окно «Загрузить / Ссылка» для пустого медиа-блока. */
  function mediaSource(anchor, kind, onDone) {
    const m = MEDIA[kind];
    const root = el('div', 'md-src');
    root.innerHTML = `
      <div class="cg-tabs"><button type="button" class="on" data-tab="upload">Загрузить</button><button type="button" data-tab="link">Ссылка</button><span class="cg-ink"></span></div>
      <div class="cg-pane" data-pane="upload"><button type="button" class="cg-upload">${ICON.upload}<span>Выбрать файл…</span></button>
        <p class="cg-note">${kind === 'image' ? 'JPG, PNG, GIF, HEIC или WebP' : kind === 'video' ? 'MP4 или MOV. Или ссылка на YouTube, Vimeo, Rutube' : kind === 'audio' ? 'MP3, M4A, WAV' : 'Любой файл до 200 МБ'}</p></div>
      <form class="cg-pane" data-pane="link" hidden><input type="url" placeholder="Вставьте ссылку…" spellcheck="false"><button type="submit" class="cg-submit">${m.add.replace('Добавить', 'Вставить')}</button></form>`;
    const pop = new Pop(anchor, root, { width: 420, className: 'sp-pop-cover' });
    const ink = root.querySelector('.cg-ink');
    const moveInk = (b) => { ink.style.width = b.offsetWidth + 'px'; ink.style.transform = `translateX(${b.offsetLeft}px)`; };
    requestAnimationFrame(() => moveInk(root.querySelector('.cg-tabs .on')));
    root.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => {
      root.querySelectorAll('[data-tab]').forEach((x) => x.classList.toggle('on', x === b));
      root.querySelectorAll('[data-pane]').forEach((p) => { p.hidden = p.dataset.pane !== b.dataset.tab; });
      moveInk(b);
      if (b.dataset.tab === 'link') root.querySelector('input').focus();
    }));
    root.querySelector('.cg-upload').addEventListener('click', async () => {
      pop.close();
      const f = await Bridge.request({ type: 'pickFile', kind }, 10 * 60 * 1000);
      if (f && f.file) onDone({ file: f.file, name: f.name || '', size: f.size || 0, url: '' });
    });
    root.querySelector('form').addEventListener('submit', (e) => {
      e.preventDefault();
      const url = normURL(root.querySelector('input').value);
      if (!url) return;
      pop.close();
      onDone({ url, file: '', name: decodeURIComponent(url.split(/[?#]/)[0].split('/').pop() || host(url)), size: 0 });
    });
    return pop;
  }

  class Media {
    static get toolbox() {
      return Object.entries(MEDIA).map(([kind, m]) => ({ title: m.title, icon: sized(m.icon), data: { kind } }));
    }
    static get isReadOnlySupported() { return true; }
    static get sanitize() { return { kind: false, file: false, url: false, name: false, size: false, caption: {}, width: false }; }

    constructor({ data, api, block, readOnly }) {
      this.api = api;
      this.block = block;
      this.readOnly = readOnly;
      this.data = { kind: MEDIA[data.kind] ? data.kind : 'image', file: data.file || '', url: data.url || '', name: data.name || '', size: data.size || 0, caption: data.caption || '', width: data.width || 100 };
    }

    render() {
      this.wrap = el('div', 'md');
      this.wrap.contentEditable = 'false';
      this.paint();
      return this.wrap;
    }

    rendered() { if (!this.has && !this.readOnly) setTimeout(() => this.ask(), 60); }

    get has() { return !!(this.data.file || this.data.url); }

    paint() {
      const d = this.data, m = MEDIA[d.kind], w = this.wrap;
      w.className = `md md-${d.kind}`;
      if (!this.has) {
        w.innerHTML = `<button type="button" class="md-empty">${m.icon}<span>${m.add}</span></button>`;
        w.firstElementChild.addEventListener('click', () => !this.readOnly && this.ask());
        return;
      }
      const src = esc(mediaSrc(d));
      if (d.kind === 'file') {
        w.innerHTML = `<button type="button" class="md-file">${ICON.file}<span class="md-name">${esc(d.name || 'Файл')}</span><span class="md-size">${fmtSize(d.size)}</span></button>`;
        w.firstElementChild.addEventListener('click', () => this.open());
        return;
      }
      let media;
      if (d.kind === 'image') media = `<img alt="" src="${src}" draggable="false">`;
      else if (d.kind === 'video') {
        const e = d.url && videoEmbed(d.url);
        media = e ? `<iframe src="${esc(e)}" allow="autoplay; fullscreen; picture-in-picture" allowfullscreen></iframe>` : `<video controls preload="metadata" src="${src}"></video>`;
      } else media = `<div class="md-audio">${ICON.audio}<div><div class="md-name">${esc(d.name || 'Аудио')}</div><audio controls preload="metadata" src="${src}"></audio></div></div>`;
      w.innerHTML = `<figure class="md-fig" style="width:${d.kind === 'audio' ? 100 : d.width}%">${media}
        ${d.kind === 'image' && !this.readOnly ? '<i class="md-handle md-l"></i><i class="md-handle md-r"></i>' : ''}
        <figcaption contenteditable="${!this.readOnly}" data-placeholder="Подпись"></figcaption></figure>`;
      const cap = w.querySelector('figcaption');
      cap.innerHTML = d.caption;
      cap.classList.toggle('empty', !cap.textContent.trim());
      cap.addEventListener('input', () => { this.data.caption = cap.innerHTML; cap.classList.toggle('empty', !cap.textContent.trim()); });
      cap.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); } });
      const img = w.querySelector('img');
      if (img) img.onerror = () => img.classList.add('broken');
      w.querySelectorAll('.md-handle').forEach((h) => h.addEventListener('mousedown', (e) => this.resize(e, h.classList.contains('md-l'))));
    }

    ask() { mediaSource(this.wrap.firstElementChild || this.wrap, this.data.kind, (src) => { Object.assign(this.data, src); this.paint(); this.block?.dispatchChange(); }); }

    open() {
      if (this.data.file) Bridge.post({ type: 'openFile', file: this.data.file });
      else if (this.data.url) Bridge.post({ type: 'open', url: this.data.url });
    }

    /** Ширина картинки — тянем за край, картинка остаётся по центру. */
    resize(e, left) {
      e.preventDefault();
      const fig = this.wrap.querySelector('.md-fig');
      const total = this.wrap.getBoundingClientRect().width, w0 = fig.getBoundingClientRect().width, x0 = e.clientX;
      const move = (ev) => {
        const dx = (ev.clientX - x0) * (left ? -2 : 2);
        this.data.width = Math.round(Math.max(20, Math.min(100, ((w0 + dx) / total) * 100)));
        fig.style.width = this.data.width + '%';
      };
      const up = () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); this.block?.dispatchChange(); };
      window.addEventListener('mousemove', move);
      window.addEventListener('mouseup', up);
    }

    renderSettings() {
      if (!this.has) return [];
      return [
        { icon: ICON.open, title: this.data.kind === 'file' ? 'Открыть файл' : 'Открыть оригинал', closeOnActivate: true, onActivate: () => this.open() },
        { icon: ICON.upload, title: 'Заменить…', closeOnActivate: true, onActivate: () => this.ask() },
      ];
    }

    save() { return { ...this.data }; }
    validate() { return true; }
  }

  // MARK: - Встраивание

  /** Ссылка → адрес для iframe: известные сервисы встраиваются плеером, остальное — как есть. */
  function embedURL(url) {
    const v = videoEmbed(url);
    if (v) return { src: v, ratio: 16 / 9 };
    let m;
    if (/figma\.com\/(file|design|proto|board)\//.test(url)) return { src: `https://www.figma.com/embed?embed_host=saturn&url=${encodeURIComponent(url)}`, h: 450 };
    if ((m = url.match(/open\.spotify\.com\/(track|album|playlist|episode|show)\/(\w+)/))) return { src: `https://open.spotify.com/embed/${m[1]}/${m[2]}`, h: m[1] === 'track' || m[1] === 'episode' ? 152 : 380 };
    if ((m = url.match(/codepen\.io\/([\w-]+)\/pen\/(\w+)/))) return { src: `https://codepen.io/${m[1]}/embed/${m[2]}?default-tab=result`, h: 400 };
    if ((m = url.match(/gist\.github\.com\/[\w-]+\/(\w+)/))) return { src: `${url.replace(/\/$/, '')}.pibb`, h: 360 };
    if (/google\.[a-z.]+\/maps|maps\.app\.goo\.gl/.test(url)) return { src: `https://maps.google.com/maps?q=${encodeURIComponent(url)}&output=embed`, h: 400 };
    if (/docs\.google\.com\//.test(url)) return { src: url.replace(/\/(edit|view)([?#].*)?$/, '/preview'), h: 520 };
    return { src: url, h: 420 };
  }

  class Embed {
    static get toolbox() { return { title: 'Встроить', icon: sized(ICON.embed) }; }
    static get isReadOnlySupported() { return true; }
    static get sanitize() { return { url: false, height: false }; }

    constructor({ data, block, readOnly }) {
      this.block = block;
      this.readOnly = readOnly;
      this.data = { url: data.url || '', height: data.height || 0 };
    }

    render() { this.wrap = el('div', 'em'); this.wrap.contentEditable = 'false'; this.paint(); return this.wrap; }

    paint() {
      const d = this.data, w = this.wrap;
      if (!d.url) {
        w.innerHTML = `<form class="bm-ask">${ICON.embed}<input type="url" placeholder="Ссылка: YouTube, Figma, Google Docs, Spotify, карты…" spellcheck="false"></form>`;
        const input = w.querySelector('input');
        isolate(w.firstElementChild);
        w.querySelector('form').addEventListener('submit', (e) => {
          e.preventDefault();
          const url = normURL(input.value);
          if (!url) return;
          d.url = url; this.paint(); this.block?.dispatchChange();
        });
        if (!this.readOnly) setTimeout(() => input.focus(), 30);
        return;
      }
      const e = embedURL(d.url);
      const style = d.height ? `height:${d.height}px` : e.ratio ? `aspect-ratio:${e.ratio}` : `height:${e.h}px`;
      w.innerHTML = `<div class="em-frame" style="${style}"><iframe src="${esc(e.src)}" allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture" allowfullscreen loading="lazy"></iframe></div>
        <div class="em-bar"><span>${esc(host(d.url))}</span><button type="button" data-act="open">${ICON.open}Открыть</button></div>
        ${this.readOnly ? '' : '<i class="em-grip"></i>'}`;
      w.querySelector('[data-act="open"]').addEventListener('click', () => Bridge.post({ type: 'open', url: d.url }));
      w.querySelector('.em-grip')?.addEventListener('mousedown', (ev) => this.resize(ev));
    }

    resize(e) {
      e.preventDefault();
      const frame = this.wrap.querySelector('.em-frame');
      const h0 = frame.offsetHeight, y0 = e.clientY;
      this.wrap.classList.add('resizing');
      const move = (ev) => { this.data.height = Math.round(Math.max(120, h0 + ev.clientY - y0)); frame.style.aspectRatio = 'auto'; frame.style.height = this.data.height + 'px'; };
      const up = () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); this.wrap.classList.remove('resizing'); this.block?.dispatchChange(); };
      window.addEventListener('mousemove', move);
      window.addEventListener('mouseup', up);
    }

    renderSettings() {
      return this.data.url ? [{ icon: ICON.edit, title: 'Другая ссылка', closeOnActivate: true, onActivate: () => { this.data.url = ''; this.data.height = 0; this.paint(); } }] : [];
    }

    save() { return { ...this.data }; }
    validate() { return true; }
  }

  // MARK: - HTML

  /** Высоту содержимого сообщает сам документ внутри песочницы. */
  const HTML_PROBE = `<script>(function(){var p=function(){parent.postMessage({saturnHTML:window.name,h:document.documentElement.scrollHeight},'*')};addEventListener('load',p);new ResizeObserver(p).observe(document.documentElement);})();<\/script>`;
  const HTML_BASE = '<style>html,body{margin:0}body{padding:12px 14px;font:15px/1.6 -apple-system,sans-serif;color:#191919}@media (prefers-color-scheme:dark){html,body{color:#ECEAE4}}</style>';
  const htmlFrames = new Map();
  window.addEventListener('message', (e) => {
    const d = e.data;
    if (d && d.saturnHTML && htmlFrames.has(d.saturnHTML)) htmlFrames.get(d.saturnHTML)(d.h);
  });
  let htmlSeq = 0;

  class Html {
    static get toolbox() { return { title: 'HTML', icon: sized(ICON.html) }; }
    static get isReadOnlySupported() { return true; }
    static get enableLineBreaks() { return true; }
    static get sanitize() { return { html: true }; }

    constructor({ data, block, readOnly }) {
      this.block = block;
      this.readOnly = readOnly;
      this.data = { html: data.html || '' };
      this.name = 'h' + (++htmlSeq);
      this.editing = !this.data.html && !readOnly;
    }

    render() {
      this.wrap = el('div', 'hb');
      this.wrap.contentEditable = 'false';
      isolate(this.wrap);
      this.paint();
      return this.wrap;
    }

    paint() {
      const w = this.wrap;
      w.innerHTML = `
        <div class="hb-bar"><span>HTML</span>${this.readOnly ? '' : `<button type="button" data-act="toggle">${this.editing ? ICON.eye + 'Просмотр' : ICON.edit + 'Изменить'}</button>`}</div>
        ${this.editing ? '<textarea class="hb-code" spellcheck="false" placeholder="<div>Ваш HTML, CSS и JavaScript</div>"></textarea>' : `<iframe class="hb-frame" sandbox="allow-scripts allow-popups" name="${this.name}"></iframe>`}`;
      w.querySelector('[data-act="toggle"]')?.addEventListener('click', () => { this.editing = !this.editing; this.paint(); });
      if (this.editing) {
        const ta = w.querySelector('textarea');
        ta.value = this.data.html;
        const fit = () => { ta.style.height = 'auto'; ta.style.height = Math.max(120, ta.scrollHeight) + 'px'; };
        ta.addEventListener('input', () => { this.data.html = ta.value; fit(); this.block?.dispatchChange(); });
        ta.addEventListener('keydown', (e) => { if (e.key === 'Tab') { e.preventDefault(); document.execCommand('insertText', false, '  '); } });
        requestAnimationFrame(fit);
        setTimeout(() => ta.focus(), 30);
      } else {
        const frame = w.querySelector('iframe');
        htmlFrames.set(this.name, (h) => { frame.style.height = Math.min(Math.max(h, 40), 2000) + 'px'; });
        frame.srcdoc = HTML_BASE + this.data.html + HTML_PROBE;
      }
    }

    save() { return { ...this.data }; }
    validate() { return true; }
    destroy() { htmlFrames.delete(this.name); }
  }

  // MARK: - Оглавление

  class Toc {
    static get toolbox() { return { title: 'Оглавление', icon: sized(ICON.toc) }; }
    static get isReadOnlySupported() { return true; }

    constructor({ block }) { this.block = block; this.sig = ''; }

    render() {
      this.wrap = el('nav', 'toc');
      this.wrap.contentEditable = 'false';
      this.root = document.getElementById('editor');
      this.observer = new MutationObserver(() => { clearTimeout(this.timer); this.timer = setTimeout(() => this.paint(), 160); });
      this.observer.observe(this.root, { childList: true, subtree: true, characterData: true });
      this.paint();
      return this.wrap;
    }

    headings() {
      return [...this.root.querySelectorAll('.ce-header, .tg[class*="tg-h"] > .tg-head .tg-title')].filter((h) => !h.closest('.toc')).map((h) => {
        const level = h.classList.contains('tg-title') ? +h.closest('.tg').className.match(/tg-h(\d)/)[1] : +(h.tagName.match(/H(\d)/) || [0, 2])[1];
        return { h, level, text: h.textContent.trim() };
      });
    }

    paint() {
      if (!this.wrap) return;
      const list = this.headings();
      const sig = list.map((x) => x.level + x.text).join('|');
      if (sig === this.sig && this.wrap.childElementCount) return;
      this.sig = sig;
      this.list = list;
      if (!list.length) { this.wrap.innerHTML = '<div class="toc-empty">Добавьте заголовки — они появятся здесь</div>'; return; }
      const min = Math.min(...list.map((x) => x.level));
      this.wrap.innerHTML = list.map((x, i) => `<a data-i="${i}" style="padding-left:${(x.level - min) * 18 + 2}px">${esc(x.text || 'Без названия')}</a>`).join('');
      this.wrap.querySelectorAll('a').forEach((a) => a.addEventListener('click', () => {
        const h = this.list[+a.dataset.i]?.h;
        if (!h?.isConnected) return;
        h.scrollIntoView({ behavior: 'smooth', block: 'center' });
        h.classList.remove('flash'); void h.offsetWidth; h.classList.add('flash');
      }));
    }

    save() { return {}; }
    validate() { return true; }
    destroy() { this.observer?.disconnect(); }
  }

  // MARK: - Хлебные крошки

  class Breadcrumb {
    static get toolbox() { return { title: 'Хлебные крошки', icon: sized(ICON.crumbs) }; }
    static get isReadOnlySupported() { return true; }

    render() {
      this.wrap = el('div', 'bc');
      this.wrap.contentEditable = 'false';
      this.off = Pages.onChange(() => this.paint());
      this.paint();
      return this.wrap;
    }

    paint() {
      const p = Pages.get(Pages.current);
      const parts = ((p && p.path) || '').split(' / ').filter(Boolean);
      const title = (document.getElementById('title')?.textContent.trim()) || Pages.title(p);
      const icon = p && p.icon ? `<span class="bc-emoji">${esc(p.icon)}</span>` : icons.page;
      this.wrap.innerHTML = [...parts.map((s) => `<span>${esc(s)}</span>`), `<span class="bc-here">${icon}${esc(title)}</span>`].join('<i>/</i>');
    }

    save() { return {}; }
    validate() { return true; }
    destroy() { this.off?.(); }
  }

  // MARK: - Формулы (TeX → MathML, Temml)

  function tex(src, display) {
    if (!window.temml) return `<code>${esc(src)}</code>`;
    try { return temml.renderToString(src, { displayMode: display, throwOnError: true }); }
    catch (e) { return `<span class="eq-err" title="${esc(String(e.message || e))}">${esc(src)}</span>`; }
  }

  /** Поле ввода TeX с живым превью. */
  function texEditor(anchor, { value, display, onChange, onDone }) {
    const root = el('form', 'eq-edit');
    root.innerHTML = `<textarea spellcheck="false" placeholder="${display ? 'Например: \\int_0^1 x^2\\,dx = \\frac13' : 'E = mc^2'}"></textarea>
      <div class="eq-prev"></div><div class="eq-foot"><span>TeX · ⏎ — готово, ⇧⏎ — новая строка</span><button type="submit" class="cg-submit">Готово</button></div>`;
    const ta = root.querySelector('textarea'), prev = root.querySelector('.eq-prev');
    ta.value = value || '';
    const paint = () => { prev.innerHTML = ta.value.trim() ? tex(ta.value, true) : '<span class="eq-hint">Предпросмотр</span>'; };
    ta.addEventListener('input', () => { paint(); onChange?.(ta.value); });
    ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); pop.close(); } });
    root.addEventListener('submit', (e) => { e.preventDefault(); pop.close(); });
    const pop = new Pop(anchor, root, { width: 380, onClose: () => onDone?.(ta.value.trim()) });
    paint();
    setTimeout(() => { ta.focus(); ta.select(); }, 20);
    return pop;
  }

  class Equation {
    static get toolbox() { return { title: 'Формула', icon: sized(ICON.equation) }; }
    static get isReadOnlySupported() { return true; }
    static get sanitize() { return { tex: true }; }

    constructor({ data, api, block, readOnly }) { this.api = api; this.block = block; this.readOnly = readOnly; this.data = { tex: data.tex || '' }; }

    render() {
      this.wrap = el('div', 'eq');
      this.wrap.contentEditable = 'false';
      this.wrap.addEventListener('click', () => !this.readOnly && this.edit());
      this.paint();
      return this.wrap;
    }

    rendered() { if (!this.data.tex && !this.readOnly) setTimeout(() => this.edit(), 60); }

    paint(src = this.data.tex) {
      this.wrap.classList.toggle('empty', !src.trim());
      this.wrap.innerHTML = src.trim() ? tex(src, true) : `${ICON.equation}<span>Пустая формула — нажмите, чтобы ввести TeX</span>`;
    }

    edit() {
      if (this.pop) return;
      this.wrap.classList.add('editing');
      this.pop = texEditor(this.wrap, {
        value: this.data.tex, display: true,
        onChange: (v) => this.paint(v),
        onDone: (v) => {
          this.pop = null;
          this.wrap.classList.remove('editing');
          this.data.tex = v;
          this.paint();
          this.block?.dispatchChange();
        },
      });
    }

    save() { return { ...this.data }; }
    validate() { return true; }
  }

  // MARK: - Inline: формула, дата, упоминание страницы

  /**
   * Inline-формула хранится как <span class="sc-math">TeX</span>: исходник — в тексте (его видят поиск и Markdown),
   * а отрисовка — в shadow DOM, который при сохранении не попадает в разметку.
   */
  function paintMath(span) {
    const src = span.textContent;
    if (span.dataset.painted === src && span.shadowRoot) return;
    span.contentEditable = 'false';
    const root = span.shadowRoot || span.attachShadow({ mode: 'open' });
    root.innerHTML = `<style>:host{cursor:default}.e{color:#C0392B;font:12px ui-monospace,monospace}math{font-size:1.05em}</style>${tex(src, false)}`;
    span.dataset.painted = src;
  }

  const DATE_FMT = { day: 'numeric', month: 'long', year: 'numeric' };
  const dateText = (iso) => {
    const d = new Date(iso + 'T00:00');
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const diff = Math.round((d - today) / 86400000);
    return diff === 0 ? 'Сегодня' : diff === 1 ? 'Завтра' : diff === -1 ? 'Вчера' : d.toLocaleDateString('ru-RU', DATE_FMT);
  };

  /** Свежие названия у упоминаний страниц и «Сегодня/Завтра» у дат. */
  function decorate(root) {
    root.querySelectorAll('span.sc-math').forEach(paintMath);
    root.querySelectorAll('a.sc-page').forEach((a) => {
      if (a.contentEditable !== 'false') a.contentEditable = 'false';
      const p = Pages.get((a.getAttribute('href') || '').replace('#page:', ''));
      if (p) { const t = '@' + Pages.title(p); if (a.textContent !== t) a.textContent = t; }
      a.classList.toggle('missing', Pages.list.length > 0 && !p);
    });
    root.querySelectorAll('time.sc-date').forEach((t) => {
      if (t.contentEditable !== 'false') t.contentEditable = 'false';
      const s = '@' + dateText(t.getAttribute('datetime'));
      if (t.textContent !== s) t.textContent = s;
    });
  }

  const editorRoot = document.getElementById('editor') || document.body;
  if (document.getElementById('editor')) {
    new MutationObserver(() => decorate(editorRoot)).observe(editorRoot, { childList: true, subtree: true, characterData: true });
    Pages.onChange(() => decorate(editorRoot));
  }

  // Клики по inline-элементам: упоминание открывает страницу, формула — правку, дата — выбор даты.
  document.addEventListener('click', (e) => {
    const page = e.target.closest?.('a.sc-page');
    if (page) { e.preventDefault(); e.stopPropagation(); const id = page.getAttribute('href').replace('#page:', ''); if (Pages.get(id)) Bridge.openPage(id); return; }
    if (document.body.classList.contains('read-only')) return;
    const math = e.target.closest?.('span.sc-math');
    if (math) { e.preventDefault(); editInlineMath(math); return; }
    const date = e.target.closest?.('time.sc-date');
    if (date) { e.preventDefault(); datePicker(date, (iso) => { date.setAttribute('datetime', iso); decorate(editorRoot); changed(date); }); }
  }, true);

  const changed = (node) => node.closest('[contenteditable="true"]')?.dispatchEvent(new Event('input', { bubbles: true }));

  function editInlineMath(span) {
    texEditor(span, {
      value: span.textContent, display: false,
      onDone: (v) => {
        if (!v) { const parent = span.parentElement; span.remove(); parent && changed(parent); return; }
        span.textContent = v; paintMath(span); changed(span);
      },
    });
  }

  /** Выбор даты: быстрые варианты и календарь. */
  function datePicker(anchor, onPick) {
    const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const add = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return iso(d); };
    const quick = [['Сегодня', add(0)], ['Завтра', add(1)], ['Через неделю', add(7)], ['Вчера', add(-1)]];
    const input = el('input', 'sp-inline-input');
    input.type = 'date';
    const pop = window.SaturnUI.menu(anchor, [
      { header: 'Дата' },
      ...quick.map(([label, v]) => ({ label, hint: new Date(v + 'T00:00').toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' }), onClick: () => onPick(v) })),
      { sep: true },
      { node: input },
    ], { width: 240 });
    // Первый вариант сразу в фокусе: Enter — «Сегодня».
    pop.el.querySelector('.sp-item')?.dispatchEvent(new Event('mouseenter'));
    input.addEventListener('change', () => { if (input.value) { pop.close(); onPick(input.value); } });
    return pop;
  }

  /** Невидимые inline-инструменты: только чтобы санитайзер Editor.js сохранял разметку дат. */
  class DateTool {
    static get isInline() { return true; }
    static get title() { return 'Дата'; }
    static get sanitize() { return { time: { class: true, datetime: true } }; }
    render() { const b = document.createElement('button'); b.type = 'button'; b.hidden = true; return b; }
    surround() {}
    checkState() { return false; }
  }

  window.SaturnBlocks = {
    Toggle, Media, Embed, Html, Toc, Breadcrumb, Equation, DateTool,
    MEDIA, ICON, tex, texEditor, datePicker, decorate, mediaSrc, videoEmbed,
  };
})();
