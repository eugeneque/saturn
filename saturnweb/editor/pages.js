// Страницы внутри страниц: блок «Ссылка на страницу» (вызывается через «/») и обложка страницы.
(function () {
  const { esc, icons, Pages, Bridge, Pop, menu, pagePicker } = window.SaturnUI;

  // MARK: - Ссылка на страницу (блок)

  class PageLink {
    static get toolbox() {
      return { title: 'Ссылка на страницу', icon: icons.link.replace('<svg ', '<svg width="17" height="17" ') };
    }
    static get isReadOnlySupported() { return true; }
    static get sanitize() { return { id: false, title: false, icon: false }; }

    constructor({ data, api, block, readOnly }) {
      this.data = { id: data.id || '', title: data.title || '', icon: data.icon || '' };
      this.api = api;
      this.block = block;
      this.readOnly = readOnly;
      this.off = Pages.onChange(() => this.paint());
    }

    render() {
      this.wrap = document.createElement('div');
      this.wrap.className = 'pl-wrap';
      this.wrap.contentEditable = 'false';
      this.paint();
      return this.wrap;
    }

    /** Пустая ссылка (только что из «/») сразу открывает выбор страницы. */
    rendered() {
      this.mounted = true;
      if (!this.data.id && !this.readOnly) setTimeout(() => this.pick(true), 40);
    }

    paint() {
      if (!this.wrap) return;
      const d = this.data;
      if (!d.id) {
        this.wrap.innerHTML = `<button type="button" class="pl pl-empty"><span class="pl-ic">${icons.link}</span><span class="pl-title">Выберите страницу…</span></button>`;
        this.wrap.querySelector('button').addEventListener('click', () => this.pick(false));
        return;
      }
      const p = Pages.get(d.id);
      // Название и значок берём свежими из индекса; в блоке храним копию — для Markdown и поиска.
      if (p && (p.title !== d.title || p.icon !== d.icon)) {
        d.title = p.title; d.icon = p.icon;
        // Во время первой отрисовки блок ещё не готов сообщать об изменениях.
        if (this.mounted) this.block?.dispatchChange();
      }
      const missing = Pages.list.length > 0 && !p;
      this.wrap.innerHTML = `
        <a class="pl${missing ? ' pl-missing' : ''}" role="link" title="${missing ? 'Страница удалена' : esc(p && p.path ? `${p.path} / ${d.title || 'Без названия'}` : 'Открыть страницу')}">
          <span class="pl-ic">${d.icon ? `<span class="pl-emoji">${esc(d.icon)}</span>` : icons.page}</span>
          <span class="pl-title">${esc(d.title || 'Без названия')}</span>
        </a>`;
      const a = this.wrap.querySelector('a');
      a.addEventListener('click', (e) => {
        e.preventDefault();
        if (!missing) Bridge.openPage(d.id);
      });
      a.addEventListener('contextmenu', (e) => {
        if (this.readOnly) return;
        e.preventDefault();
        menu({ left: e.clientX, right: e.clientX, top: e.clientY, bottom: e.clientY, width: 0, height: 0 }, [
          { label: 'Открыть', icon: icons.open, onClick: () => !missing && Bridge.openPage(d.id) },
          { label: 'Другая страница…', icon: icons.link, onClick: () => this.pick(false) },
          { sep: true },
          { label: 'Удалить ссылку', icon: icons.trash, danger: true, onClick: () => this.remove() },
        ]);
      });
    }

    pick(fresh) {
      let chosen = false;
      const pop = pagePicker(this.wrap.firstElementChild || this.wrap, {
        onPick: (p) => { chosen = true; this.set(p); },
        onCreate: async (title) => {
          chosen = true;
          const p = await Bridge.request({ type: 'createPage', title });
          if (p) this.set(p);
        },
      });
      // Notion убирает пустую ссылку, если страницу так и не выбрали.
      const prev = pop.opts.onClose;
      pop.opts.onClose = () => { prev?.(); setTimeout(() => { if (fresh && !chosen && !this.data.id) this.remove(); }, 0); };
    }

    set(p) {
      Object.assign(this.data, { id: p.id, title: p.title || '', icon: p.icon || '' });
      this.paint();
      this.wrap.firstElementChild?.classList.add('pl-pop');
      this.block?.dispatchChange();
    }

    remove() {
      const i = this.api.blocks.getBlockIndex(this.block.id);
      if (i >= 0) this.api.blocks.delete(i);
    }

    save() { return { ...this.data }; }
    validate() { return true; }
    destroy() { this.off?.(); }
  }

  // MARK: - Обложка

  const GRADIENTS = [
    ['saturn', 'linear-gradient(120deg, #1F8A8A, #7E8BFF)'],
    ['sunset', 'linear-gradient(120deg, #FF8A5B, #E45FB0 50%, #7E8BFF)'],
    ['dusk', 'linear-gradient(160deg, #2B2E4A, #5B4B8A 55%, #E07A5F)'],
    ['aurora', 'linear-gradient(120deg, #0B3D3A, #1F8A8A 45%, #B6F0C9)'],
    ['night', 'radial-gradient(circle at 20% 30%, #3A3F73, #0F1226 70%)'],
    ['peach', 'linear-gradient(135deg, #FBD3B4, #F6A7A0)'],
    ['mint', 'linear-gradient(135deg, #D5F5E8, #7FD1B9)'],
    ['sky', 'linear-gradient(160deg, #DCEEFF, #7AA7F5)'],
    ['rose', 'linear-gradient(135deg, #FDE2E4, #F8A5C2)'],
    ['lemon', 'linear-gradient(135deg, #FFF6C7, #F9D56E)'],
    ['sand', 'linear-gradient(135deg, #F4E7D3, #E2C9A6)'],
    ['graphite', 'linear-gradient(135deg, #3A3B40, #16171C)'],
  ];
  const COLORS = [
    ['red', '#E16259'], ['orange', '#F5A35C'], ['yellow', '#F2CF63'], ['green', '#6FBF8E'],
    ['blue', '#5E9FD8'], ['purple', '#A685D6'], ['beige', '#E8DCCB'], ['ink', '#26272D'],
  ];
  const PATTERNS = [
    ['dots', 'radial-gradient(rgba(31,138,138,.35) 1.5px, transparent 1.6px) 0 0 / 18px 18px, linear-gradient(135deg, #F3F7F6, #E6EFEE)'],
    ['grid', 'linear-gradient(rgba(60,60,80,.08) 1px, transparent 1px) 0 0 / 28px 28px, linear-gradient(90deg, rgba(60,60,80,.08) 1px, transparent 1px) 0 0 / 28px 28px, #F7F6F3'],
    ['stripes', 'repeating-linear-gradient(-45deg, #FBECDD 0 18px, #F8E0C7 18px 36px)'],
    ['orbits', 'radial-gradient(circle at 78% 120%, transparent 0 90px, rgba(255,255,255,.5) 91px 92px, transparent 93px 150px, rgba(255,255,255,.35) 151px 152px, transparent 153px), radial-gradient(circle at 78% 120%, #F9D56E 0 60px, transparent 61px), linear-gradient(160deg, #1B1E3C, #3B2F6B)'],
  ];
  const SWATCH = Object.fromEntries([...GRADIENTS, ...COLORS, ...PATTERNS]);

  /** CSS-фон обложки по её описанию. */
  function coverBackground(c) {
    if (!c) return '';
    if (c.kind === 'gradient' || c.kind === 'color' || c.kind === 'pattern') return SWATCH[c.value] || '';
    const src = c.kind === 'url' ? c.url : c.src;
    return src ? `url("${String(src).replace(/"/g, '%22')}") center ${c.y ?? 50}% / cover no-repeat` : '';
  }

  class Cover {
    constructor({ el, head, onChange }) {
      this.el = el;
      this.head = head;
      this.onChange = onChange;
      this.data = null;
      this.readOnly = false;
      this.img = el.querySelector('.cover-img');
      el.querySelector('[data-cover="change"]').addEventListener('click', (e) => this.gallery(e.currentTarget));
      el.querySelector('[data-cover="move"]').addEventListener('click', () => this.reposition());
      el.querySelector('[data-cover="remove"]').addEventListener('click', () => this.set(null));
      el.querySelector('[data-cover="done"]').addEventListener('click', () => this.finishReposition());
    }

    load(data, readOnly) {
      this.readOnly = readOnly;
      this.data = data && data.kind ? data : null;
      this.paint(false);
    }

    get isImage() { return !!this.data && (this.data.kind === 'image' || this.data.kind === 'url'); }

    paint(animate = true) {
      const has = !!this.data;
      document.body.classList.toggle('has-cover', has);
      this.el.classList.toggle('image', this.isImage);
      if (!has) { this.el.classList.remove('shown'); return; }
      const bg = coverBackground(this.data);
      if (animate && this.el.classList.contains('shown')) {
        // Смена обложки — мягкая вспышка: новая картинка проявляется поверх старой.
        const ghost = this.img.cloneNode();
        ghost.classList.add('cover-ghost');
        this.el.insertBefore(ghost, this.img.nextSibling);
        this.img.style.background = bg;
        ghost.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 420, easing: 'ease-out' }).onfinish = () => ghost.remove();
      } else {
        this.img.style.background = bg;
      }
      requestAnimationFrame(() => this.el.classList.add('shown'));
    }

    set(data) {
      if (this.readOnly) return;
      this.data = data;
      this.paint();
      const { src, ...stored } = data || {};
      this.onChange(data ? JSON.stringify(stored) : '');
    }

    /** Случайная обложка из галереи — как «Add cover» в Notion. */
    addRandom() {
      const [value] = GRADIENTS[Math.floor(Math.random() * GRADIENTS.length)];
      this.set({ kind: 'gradient', value });
    }

    gallery(anchor) {
      if (this.readOnly) return;
      const root = document.createElement('div');
      root.className = 'cg';
      const section = (title, list, kind) => `
        <div class="cg-title">${title}</div>
        <div class="cg-grid">${list.map(([v, bg], i) => `<button type="button" class="cg-tile${this.data?.kind === kind && this.data.value === v ? ' on' : ''}" data-kind="${kind}" data-value="${v}" style="background:${bg};animation-delay:${i * 18}ms"></button>`).join('')}</div>`;
      root.innerHTML = `
        <div class="cg-tabs"><button type="button" class="on" data-tab="gallery">Галерея</button><button type="button" data-tab="upload">Загрузить</button><button type="button" data-tab="link">Ссылка</button><span class="cg-ink"></span></div>
        <div class="cg-pane" data-pane="gallery">
          ${section('Градиенты', GRADIENTS, 'gradient')}
          ${section('Цвета', COLORS, 'color')}
          ${section('Узоры', PATTERNS, 'pattern')}
        </div>
        <div class="cg-pane" data-pane="upload" hidden>
          <button type="button" class="cg-upload">${icons.image}<span>Выбрать изображение…</span></button>
          <p class="cg-note">JPG, PNG, HEIC или GIF. Лучше всего — шире 1500 пикселей.</p>
        </div>
        <form class="cg-pane" data-pane="link" hidden>
          <input type="url" placeholder="Вставьте ссылку на картинку…" spellcheck="false">
          <button type="submit" class="cg-submit">Поставить обложку</button>
        </form>`;
      // Пока галерея открыта, страница под ней не листается — окно стоит на месте, листается только оно само.
      const html = document.documentElement;
      const overflow = html.style.overflow;
      html.style.overflow = 'hidden';
      const pop = new Pop(anchor, root, { width: 420, align: 'end', className: 'sp-pop-cover', onClose: () => { html.style.overflow = overflow; } });
      const ink = root.querySelector('.cg-ink');
      const moveInk = (b) => { ink.style.width = b.offsetWidth + 'px'; ink.style.transform = `translateX(${b.offsetLeft}px)`; };
      requestAnimationFrame(() => moveInk(root.querySelector('.cg-tabs .on')));
      root.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => {
        root.querySelectorAll('[data-tab]').forEach((x) => x.classList.toggle('on', x === b));
        root.querySelectorAll('[data-pane]').forEach((p) => { p.hidden = p.dataset.pane !== b.dataset.tab; });
        moveInk(b);
        pop.place();
        if (b.dataset.tab === 'link') root.querySelector('input').focus();
      }));
      root.querySelectorAll('.cg-tile').forEach((t) => t.addEventListener('click', () => {
        root.querySelectorAll('.cg-tile').forEach((x) => x.classList.toggle('on', x === t));
        this.set({ kind: t.dataset.kind, value: t.dataset.value });
      }));
      root.querySelector('.cg-upload').addEventListener('click', async () => {
        pop.close();
        const c = await Bridge.request({ type: 'pickCover' }, 10 * 60 * 1000);
        if (c && c.kind) { this.set(c); }
      });
      root.querySelector('form').addEventListener('submit', (e) => {
        e.preventDefault();
        let url = root.querySelector('input').value.trim();
        if (!url) return;
        if (!/^[a-z]+:/i.test(url)) url = 'https://' + url;
        pop.close();
        this.set({ kind: 'url', url, y: 50 });
      });
    }

    /** Перетаскивание картинки по вертикали, как «Reposition» в Notion. */
    reposition() {
      if (this.readOnly) return;
      if (!this.isImage) return;
      this.el.classList.add('moving');
      const start = this.data.y ?? 50;
      let y = start;
      const down = (e) => {
        e.preventDefault();
        const y0 = e.clientY, base = y;
        const h = this.el.offsetHeight;
        const move = (ev) => {
          y = Math.max(0, Math.min(100, base - ((ev.clientY - y0) / h) * 100));
          this.img.style.backgroundPositionY = y + '%';
        };
        const up = () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); };
        window.addEventListener('mousemove', move);
        window.addEventListener('mouseup', up);
      };
      this.img.addEventListener('mousedown', down);
      this.stopMoving = (save) => {
        this.img.removeEventListener('mousedown', down);
        this.el.classList.remove('moving');
        if (save && y !== start) this.set({ ...this.data, y: Math.round(y) });
      };
    }

    finishReposition() { this.stopMoving?.(true); this.stopMoving = null; }
  }

  window.SaturnPages = { PageLink, Cover };
})();
