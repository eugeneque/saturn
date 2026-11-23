// Общие кусочки интерфейса редактора: всплывающие окна (меню, выбор страниц, галерея обложек) и индекс страниц Artifact.
(function () {
  const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const uid = () => Math.random().toString(36).slice(2, 10);

  const svg = (d, extra = '') => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" ${extra}>${d}</svg>`;
  const icons = {
    page: svg('<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h4"/>'),
    plus: svg('<path d="M12 5v14M5 12h14"/>'),
    search: svg('<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4-4"/>'),
    trash: svg('<path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/>'),
    open: svg('<path d="M14 4h6v6M20 4l-9 9M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4"/>'),
    check: svg('<path d="m5 12 5 5 9-10"/>'),
    chevron: svg('<path d="m9 6 6 6-6 6"/>'),
    dots: '<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>',
    grip: '<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="9" cy="6" r="1.6"/><circle cx="15" cy="6" r="1.6"/><circle cx="9" cy="12" r="1.6"/><circle cx="15" cy="12" r="1.6"/><circle cx="9" cy="18" r="1.6"/><circle cx="15" cy="18" r="1.6"/></svg>',
    image: svg('<rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="9" cy="10" r="1.8"/><path d="m21 16-5-5-9 9"/>'),
    columns: svg('<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M12 4v16"/>'),
    columns3: svg('<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M9 4v16M15 4v16"/>'),
    database: svg('<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M3 9.5h18M9 9.5V20"/>'),
    link: svg('<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/><path d="m9.5 16.5 5-5M11 11.5h3.5V15"/>'),
  };

  // MARK: - Индекс страниц (присылает Artifact)

  const Pages = {
    list: [],
    byId: new Map(),
    current: '',
    listeners: new Set(),
    set(list, current) {
      this.list = list || [];
      if (current !== undefined) this.current = current;
      this.byId = new Map(this.list.map((p) => [p.id, p]));
      for (const fn of this.listeners) fn();
    },
    get(id) { return this.byId.get(id); },
    title(p) { return (p && p.title) || 'Без названия'; },
    onChange(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); },
    search(q) {
      const s = q.trim().toLowerCase();
      const all = this.list.filter((p) => p.id !== this.current);
      if (!s) return all.slice(0, 50);
      return all.filter((p) => this.title(p).toLowerCase().includes(s) || (p.path || '').toLowerCase().includes(s)).slice(0, 50);
    },
  };

  /** Задачи проектов для упоминаний (ключ вида SYNT-12): ключ, название, статус, проект, исполнитель. */
  const Tasks = {
    list: [],
    byKey: new Map(),
    listeners: new Set(),
    set(list) {
      this.list = list || [];
      this.byKey = new Map(this.list.map((t) => [String(t.key).toUpperCase(), t]));
      for (const fn of this.listeners) fn();
    },
    get(key) { return this.byKey.get(String(key || '').toUpperCase()); },
    onChange(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); },
    search(q) {
      const s = q.trim().toLowerCase();
      if (!s) return this.list.slice(0, 50);
      return this.list.filter((t) => [t.key, t.title, t.project, t.assignee].some((v) => String(v || '').toLowerCase().includes(s))).slice(0, 50);
    },
  };

  // MARK: - Связь с Artifact (запрос → ответ)

  let post = () => {};
  const waiting = new Map();
  const Bridge = {
    connect(fn) { post = fn; },
    post: (msg) => post(msg),
    request(msg, timeout = 20000) {
      return new Promise((resolve) => {
        const id = 'r' + uid();
        waiting.set(id, resolve);
        post(Object.assign({}, msg, { requestId: id }));
        setTimeout(() => { if (waiting.has(id)) { waiting.delete(id); resolve(null); } }, timeout);
      });
    },
    reply(id, value) { const fn = waiting.get(id); if (fn) { waiting.delete(id); fn(value); } },
    openPage: (id) => post({ type: 'openPage', id }),
  };

  // MARK: - Редакторы на странице

  /**
   * Главный редактор и редакторы колонок. Editor.js считает «своим» любой клик внутри общего редактора
   * и не закрывает меню блоков во вложенных — закрываем сами: открытым остаётся только тот, где курсор.
   */
  const editors = new Set();
  const Editors = {
    add(editor, holder) { const e = { editor, holder }; editors.add(e); return () => editors.delete(e); },
    /** Снимок просмотра: saver Editor.js отключён, но BlockAPI сохраняет метки комментариев.
     * Текст остаётся contenteditable=false, включая вложенные редакторы. */
    async save(editor) {
      if (!editor.readOnly.isEnabled) return editor.save();
      const blocks = await Promise.all(Array.from({ length: editor.blocks.getBlocksCount() }, async (_, i) => {
        const saved = await editor.blocks.getBlockByIndex(i).save();
        if (!saved) throw new Error('Не удалось сохранить комментарий к блоку');
        const { id, tool, data, tunes } = saved;
        if (tool === 'stub') return data;
        return { id, type: tool, data, ...(tunes && Object.keys(tunes).length ? { tunes } : {}) };
      }));
      return { blocks };
    },
    /** Самый глубокий редактор, внутри которого target. */
    owner(target) {
      let owner = null;
      for (const e of editors) if (e.holder.contains(target) && (!owner || owner.holder.contains(e.holder))) owner = e;
      return owner;
    },
    closeOthers(target) {
      const owner = target ? this.owner(target) : null;
      for (const e of editors) {
        if (e === owner) continue;
        try { e.editor.toolbar.close(); } catch (err) {}
      }
    },
  };
  window.addEventListener('mousedown', (e) => { if (!e.target.closest?.('.sp-pop, .fbar, .lmenu')) Editors.closeOthers(e.target); }, true);
  window.addEventListener('keydown', (e) => { if (e.target.closest?.('#editor')) Editors.closeOthers(e.target); }, true);

  // MARK: - Всплывающие окна

  const stack = [];

  /** Ключи внутри окна не должны доходить до Editor.js: его обработчики на document (capture) отдают их текущему блоку. */
  window.addEventListener('keydown', (e) => {
    const top = stack[stack.length - 1];
    const inside = e.target.closest && e.target.closest('.sp-pop');
    if (!top || (!inside && !top.grabKeys)) return;
    e.stopPropagation();
    if (e.key === 'Escape') { e.preventDefault(); top.close(); return; }
    top.onKey?.(e);
  }, true);

  window.addEventListener('mousedown', (e) => {
    for (let i = stack.length - 1; i >= 0; i--) {
      const p = stack[i];
      if (p.el.contains(e.target) || p.anchor?.contains?.(e.target)) break;
      p.close();
    }
  }, true);


  class Pop {
    /** anchor — элемент или прямоугольник; content — узел или HTML. */
    constructor(anchor, content, opts = {}) {
      // Окно, открытое не из другого окна, закрывает остальные.
      const parent = opts.child ? stack.length - 1 : anchor instanceof Element ? stack.findIndex((p) => p.el.contains(anchor)) : -1;
      while (stack.length > parent + 1) stack[stack.length - 1].close();

      this.anchor = anchor;
      this.opts = opts;
      this.grabKeys = !!opts.grabKeys;
      this.el = document.createElement('div');
      this.el.className = 'sp-pop' + (opts.className ? ' ' + opts.className : '');
      if (opts.width) this.el.style.width = opts.width + 'px';
      if (typeof content === 'string') this.el.innerHTML = content; else if (content) this.el.appendChild(content);
      document.body.appendChild(this.el);
      stack.push(this);
      this.place();
      requestAnimationFrame(() => this.el.classList.add('open'));
      // Окно следует за якорем: прокрутка, перерисовка таблицы, изменение размеров.
      let last = '';
      const follow = () => {
        if (!stack.includes(this)) return;
        // Якорь перерисовали — окно остаётся на месте.
        if (this.anchor instanceof Element && !this.anchor.isConnected) return requestAnimationFrame(follow);
        const r = this.rect();
        const key = `${r.left}|${r.top}|${r.width}|${this.el.offsetHeight}|${window.innerWidth}|${window.innerHeight}`;
        if (key !== last) { last = key; this.place(); }
        requestAnimationFrame(follow);
      };
      requestAnimationFrame(follow);
    }

    rect() {
      const a = this.anchor;
      if (a instanceof Element) return a.getBoundingClientRect();
      return a;
    }

    place() {
      const r = this.rect();
      const w = this.el.offsetWidth, h = this.el.offsetHeight;
      const gap = this.opts.gap ?? 6;
      let x = this.opts.align === 'end' ? r.right - w : this.opts.align === 'center' ? r.left + r.width / 2 - w / 2 : r.left;
      x = Math.max(10, Math.min(x, window.innerWidth - w - 10));
      let y = r.bottom + gap;
      const up = y + h > window.innerHeight - 10 && r.top - gap - h > 10;
      if (up) y = r.top - gap - h;
      this.el.classList.toggle('up', up);
      this.el.style.left = x + 'px';
      this.el.style.top = Math.max(10, y) + 'px';
    }

    close() {
      const i = stack.indexOf(this);
      if (i < 0) return;
      while (stack.length > i + 1) stack[stack.length - 1].close();
      stack.splice(i, 1);
      this.el.classList.remove('open');
      this.el.classList.add('closing');
      setTimeout(() => this.el.remove(), 180);
      this.opts.onClose?.();
    }

    static closeAll() { while (stack.length) stack[stack.length - 1].close(); }
  }

  /**
   * Меню: items — [{ label, icon, hint, danger, checked, checkbox, onClick, keep, sep, header }].
   * Стрелки и Enter работают как в системном меню.
   */
  function menu(anchor, items, opts = {}) {
    const root = document.createElement('div');
    root.className = 'sp-menu';
    const checkboxMenu = items.some(it => it?.checkbox);
    if (checkboxMenu) root.setAttribute('role', 'menu');
    const buttons = [];
    for (const it of items) {
      if (!it) continue;
      if (it.sep) { root.appendChild(Object.assign(document.createElement('hr'), { className: 'sp-sep' })); continue; }
      if (it.header) { const h = document.createElement('div'); h.className = 'sp-menu-head'; h.textContent = it.header; root.appendChild(h); continue; }
      if (it.node) { root.appendChild(it.node); continue; }
      const b = document.createElement('button');
      b.type = 'button';
      if (checkboxMenu) b.setAttribute('role', 'menuitem');
      if (it.checkbox) {
        b.setAttribute('role', 'menuitemcheckbox');
        b.setAttribute('aria-checked', String(!!it.checked));
      }
      b.className = 'sp-item' + (it.danger ? ' danger' : '') + (it.checked ? ' checked' : '');
      b.innerHTML = `${it.icon ? `<span class="sp-ic">${it.icon}</span>` : ''}<span class="sp-label">${esc(it.label)}</span>` +
        (it.hint ? `<span class="sp-hint">${esc(it.hint)}</span>` : '') +
        (it.checkbox ? `<span class="sp-checkbox" aria-hidden="true">${it.checked ? icons.check : ''}</span>` : it.checked ? `<span class="sp-check">${icons.check}</span>` : '') +
        (it.submenu ? `<span class="sp-sub">${icons.chevron}</span>` : '');
      b.addEventListener('mousedown', (e) => e.preventDefault());
      b.addEventListener('click', () => {
        if (it.submenu) { it.submenu(b); return; }
        if (!it.keep) pop.close();
        it.onClick?.();
      });
      b.addEventListener('mouseenter', () => focus(buttons.indexOf(b)));
      root.appendChild(b);
      buttons.push(b);
    }
    let cursor = -1;
    const focus = (i) => {
      buttons.forEach((b, j) => b.classList.toggle('focus', j === i));
      cursor = i;
      buttons[i]?.scrollIntoView({ block: 'nearest' });
    };
    const pop = new Pop(anchor, root, Object.assign({ grabKeys: true }, opts));
    pop.onKey = (e) => {
      if (!buttons.length) return;
      if (e.key === 'ArrowDown') { e.preventDefault(); focus((cursor + 1) % buttons.length); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); focus((cursor - 1 + buttons.length) % buttons.length); }
      else if ((e.key === 'Enter' || e.key === ' ') && cursor >= 0) { e.preventDefault(); buttons[cursor].click(); }
    };
    return pop;
  }

  /** Вложенное меню справа от пункта. */
  function submenu(item, items, opts = {}) {
    const r = item.getBoundingClientRect();
    const rect = { left: r.right + 4, right: r.right + 4, top: r.top - 6, bottom: r.top - 6, width: 0, height: 0 };
    const pop = menu(rect, items, Object.assign({ child: true, gap: 0 }, opts));
    // Не влезает справа — открываем слева от пункта.
    if (pop.el.getBoundingClientRect().left < r.right) { pop.el.style.left = Math.max(10, r.left - 4 - pop.el.offsetWidth) + 'px'; }
    return pop;
  }

  /** Окно выбора страницы: поиск по названию, «Создать страницу». onPick({ id }) или onCreate(title). */
  function pagePicker(anchor, { onPick, onCreate, title = 'Ссылка на страницу' } = {}) {
    return listPicker(anchor, {
      title, placeholder: 'Найти страницу…', onPick, onCreate,
      search: (q) => Pages.search(q),
      row: (p) => `<span class="sp-ic sp-emoji">${p.icon ? esc(p.icon) : icons.page}</span>
          <span class="sp-label">${esc(Pages.title(p))}${p.path ? `<small>${esc(p.path)}</small>` : ''}</span>`,
      createLabel: (name) => (name ? `Новая страница «${esc(name)}»` : 'Новая страница'),
    });
  }

  const TASK_STATUS = { todo: 'К выполнению', progress: 'В работе', done: 'Выполнено', error: 'Ошибки', failed: 'Не выполнено', rejected: 'Отклонено' };
  /** Выбор задачи проекта по ключу, названию, проекту или исполнителю. */
  function taskPicker(anchor, { onPick, title = 'Упомянуть задачу' } = {}) {
    return listPicker(anchor, {
      title, placeholder: 'Ключ или название задачи…', onPick, empty: 'Задач с ключами пока нет — создайте их в проекте',
      search: (q) => Tasks.search(q),
      row: (t) => `<span class="sp-ic sp-task-key sp-task-${esc(t.status)}">${esc(t.key)}</span>
          <span class="sp-label">${esc(t.title)}<small>${esc([t.project, TASK_STATUS[t.status], t.assignee].filter(Boolean).join(' · '))}</small></span>`,
    });
  }

  function listPicker(anchor, { onPick, onCreate, title, placeholder, search, row, createLabel, empty = 'Ничего не нашлось' }) {
    const root = document.createElement('div');
    root.className = 'sp-picker';
    root.innerHTML = `
      <div class="sp-picker-head">${esc(title)}</div>
      <label class="sp-search">${icons.search}<input type="text" placeholder="${esc(placeholder)}" spellcheck="false"></label>
      <div class="sp-picker-list"></div>`;
    const input = root.querySelector('input');
    const list = root.querySelector('.sp-picker-list');
    let rows = [], cursor = 0;

    const paint = () => {
      const q = input.value;
      const found = search(q);
      list.innerHTML = '';
      rows = [];
      if (!found.length && !onCreate) list.innerHTML = `<div class="sp-empty">${esc(empty)}</div>`;
      found.forEach((p, i) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'sp-item sp-page';
        b.style.animationDelay = Math.min(i, 10) * 14 + 'ms';
        b.innerHTML = row(p);
        b.addEventListener('click', () => { pop.close(); onPick?.(p); });
        rows.push(b);
        list.appendChild(b);
      });
      if (onCreate) {
        const name = q.trim();
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'sp-item sp-create';
        b.innerHTML = `<span class="sp-ic">${icons.plus}</span><span class="sp-label">${createLabel(name)}</span>`;
        b.addEventListener('click', () => { pop.close(); onCreate(name); });
        if (rows.length) list.appendChild(Object.assign(document.createElement('hr'), { className: 'sp-sep' }));
        rows.push(b);
        list.appendChild(b);
      }
      rows.forEach((b, i) => b.addEventListener('mouseenter', () => focus(i)));
      focus(0);
    };
    const focus = (i) => {
      cursor = Math.max(0, Math.min(i, rows.length - 1));
      rows.forEach((b, j) => b.classList.toggle('focus', j === cursor));
      rows[cursor]?.scrollIntoView({ block: 'nearest' });
    };

    const pop = new Pop(anchor, root, { width: 340, className: 'sp-pop-picker' });
    pop.onKey = (e) => {
      if (e.key === 'ArrowDown') { e.preventDefault(); focus(cursor + 1); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); focus(cursor - 1); }
      else if (e.key === 'Enter') { e.preventDefault(); rows[cursor]?.click(); }
    };
    input.addEventListener('input', paint);
    paint();
    setTimeout(() => input.focus(), 20);
    return pop;
  }

  /** Короткая строка ввода во всплывающем окне (переименовать, новая опция…). */
  function prompt(anchor, { value = '', placeholder = '', onSubmit }) {
    const root = document.createElement('form');
    root.className = 'sp-prompt';
    root.innerHTML = `<input type="text" spellcheck="false" placeholder="${esc(placeholder)}" value="${esc(value)}">`;
    const input = root.querySelector('input');
    const pop = new Pop(anchor, root, { width: 240 });
    root.addEventListener('submit', (e) => { e.preventDefault(); pop.close(); onSubmit(input.value.trim()); });
    setTimeout(() => { input.focus(); input.select(); }, 20);
    return pop;
  }

  /** Плавная смена раскладки: элементы с data-flip переезжают со старых мест на новые (FLIP). */
  function flip(root, mutate) {
    const before = new Map();
    root.querySelectorAll('[data-flip]').forEach((el) => before.set(el.dataset.flip, el.getBoundingClientRect()));
    mutate();
    root.querySelectorAll('[data-flip]').forEach((el) => {
      const r = before.get(el.dataset.flip);
      if (!r) { el.classList.add('sp-enter'); return; }
      const n = el.getBoundingClientRect();
      const dx = r.left - n.left, dy = r.top - n.top;
      if (!dx && !dy) return;
      el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: 260, easing: 'cubic-bezier(.2,.8,.2,1)' });
    });
  }

  window.SaturnUI = { esc, uid, icons, Pages, Tasks, TASK_STATUS, Bridge, Editors, Pop, menu, submenu, pagePicker, taskPicker, prompt, flip };
})();
