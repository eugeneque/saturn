// Базы данных как в Notion: строки со свойствами разных типов и несколько видов — таблица и доска.
// Строку можно открыть отдельной страницей Artifact. Всё хранится в данных блока.
(function () {
  const { esc, uid, icons, Pages, Bridge, Pop, menu, submenu, flip } = window.SaturnUI;

  const svg = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
  const TYPES = {
    title: ['Название', svg('<path d="M5 7V5h14v2M12 5v14M9 19h6"/>')],
    text: ['Текст', svg('<path d="M4 7h16M4 12h16M4 17h10"/>')],
    number: ['Число', svg('<path d="M10 4 8 20M16 4l-2 16M5 9h15M4 15h15"/>')],
    select: ['Выбор', svg('<circle cx="12" cy="12" r="8.5"/><path d="m8.5 11 3.5 3.5 3.5-3.5"/>')],
    multi: ['Несколько', svg('<path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.5" cy="6" r="1.2"/><circle cx="4.5" cy="12" r="1.2"/><circle cx="4.5" cy="18" r="1.2"/>')],
    checkbox: ['Флажок', svg('<rect x="4" y="4" width="16" height="16" rx="4"/><path d="m8 12 3 3 5-6"/>')],
    date: ['Дата', svg('<rect x="4" y="5" width="16" height="15" rx="3"/><path d="M4 10h16M9 3v4M15 3v4"/>')],
    url: ['Ссылка', svg('<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>')],
  };
  const COLORS = [
    ['gray', 'Серый'], ['brown', 'Коричневый'], ['orange', 'Оранжевый'], ['yellow', 'Жёлтый'], ['green', 'Зелёный'],
    ['blue', 'Синий'], ['purple', 'Фиолетовый'], ['pink', 'Розовый'], ['red', 'Красный'],
  ];
  const VIEWS = {
    table: ['Таблица', svg('<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M3 9.5h18M3 14.8h18M9 9.5V20"/>')],
    board: ['Доска', svg('<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M9 4v16M15 4v11"/>')],
    gallery: ['Галерея', svg('<rect x="3.5" y="4" width="7" height="7" rx="1.8"/><rect x="13.5" y="4" width="7" height="7" rx="1.8"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.8"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.8"/>')],
    list: ['Список', svg('<path d="M9 6h11M9 12h11M9 18h11"/><rect x="3.5" y="4.5" width="3" height="3" rx=".8"/><rect x="3.5" y="10.5" width="3" height="3" rx=".8"/><rect x="3.5" y="16.5" width="3" height="3" rx=".8"/>')],
  };
  /** Виды из карточек: доска, галерея, список. */
  const CARDS = new Set(['board', 'gallery', 'list']);
  const COVERS = ['orange', 'blue', 'green', 'purple', 'pink', 'yellow'];
  const CALCS = {
    count: ['Всего', (rows) => rows.length],
    filled: ['Заполнено', (rows, v) => rows.filter((r) => !empty(v(r))).length],
    empty: ['Пусто', (rows, v) => rows.filter((r) => empty(v(r))).length],
    percent: ['Заполнено, %', (rows, v) => rows.length ? Math.round(rows.filter((r) => !empty(v(r))).length / rows.length * 100) + '%' : '—'],
    sum: ['Сумма', (rows, v) => fmtNum(nums(rows, v).reduce((a, b) => a + b, 0)), 'number'],
    avg: ['Среднее', (rows, v) => { const n = nums(rows, v); return n.length ? fmtNum(n.reduce((a, b) => a + b, 0) / n.length) : '—'; }, 'number'],
    min: ['Минимум', (rows, v) => { const n = nums(rows, v); return n.length ? fmtNum(Math.min(...n)) : '—'; }, 'number'],
    max: ['Максимум', (rows, v) => { const n = nums(rows, v); return n.length ? fmtNum(Math.max(...n)) : '—'; }, 'number'],
  };

  const empty = (v) => v === undefined || v === null || v === '' || v === false || (Array.isArray(v) && !v.length);
  const nums = (rows, v) => rows.map(v).map(Number).filter((n) => !isNaN(n) && n !== null);
  const fmtNum = (n) => (Math.round(n * 100) / 100).toLocaleString('ru-RU');
  const fmtDate = (s) => { const d = new Date(s); return isNaN(d) ? s : d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short', year: 'numeric' }); };
  const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html !== undefined) e.innerHTML = html; return e; };
  const tag = (o) => `<span class="db-tag c-${o.color}">${esc(o.name)}</span>`;

  /** Новая база: название, теги и статус, три пустые строки, таблица и доска. */
  function blank(start) {
    const opt = (name, color) => ({ id: uid(), name, color });
    const tags = { id: uid(), name: 'Теги', type: 'multi', options: [opt('учёба', 'orange'), opt('личное', 'yellow'), opt('работа', 'gray')] };
    const status = { id: uid(), name: 'Статус', type: 'select', options: [opt('Не начато', 'gray'), opt('В работе', 'blue'), opt('Готово', 'green')] };
    const views = [{ id: uid(), type: 'table', name: 'Таблица' }, { id: uid(), type: 'board', name: 'Доска', group: status.id }];
    // Из «/ → Галерея» и т. п.: нужный вид — первым.
    if (start === 'board') views.reverse();
    else if (VIEWS[start] && start !== 'table') views.unshift({ id: uid(), type: start, name: VIEWS[start][0] });
    return {
      title: '',
      props: [{ id: 'title', name: 'Название', type: 'title' }, tags, status],
      rows: [0, 1, 2].map(() => ({ id: uid(), page: '', cells: {} })),
      views,
      view: views[0].id,
    };
  }

  let instances = 0;

  class Database {
    static get toolbox() { return { title: 'База данных', icon: icons.database.replace('<svg ', '<svg width="17" height="17" ') }; }
    static get isReadOnlySupported() { return true; }
    static get sanitize() { return { title: false, props: false, rows: false, views: false, view: false }; }

    constructor({ data, api, block, readOnly }) {
      this.d = data && Array.isArray(data.props) ? JSON.parse(JSON.stringify(data)) : blank(data && data.start);
      this.api = api;
      this.block = block;
      this.readOnly = readOnly;
      this.query = '';
      this.key = 'db' + (++instances);
      this.off = Pages.onChange(() => {
        if (this.d.rows.some((r) => r.page) && !this.wrap?.contains(document.activeElement)) this.paintBody();
      });
    }

    // MARK: - Данные

    get view() { return this.d.views.find((v) => v.id === this.d.view) || this.d.views[0]; }
    prop(id) { return this.d.props.find((p) => p.id === id); }

    titleOf(row) {
      const p = row.page && Pages.get(row.page);
      return p ? p.title : (row.cells.title || '');
    }

    value(row, p) { return p.type === 'title' ? this.titleOf(row) : row.cells[p.id]; }

    textOf(row, p) {
      const v = this.value(row, p);
      if (empty(v)) return '';
      if (p.type === 'select') return p.options.find((o) => o.id === v)?.name || '';
      if (p.type === 'multi') return v.map((id) => p.options.find((o) => o.id === id)?.name).filter(Boolean).join(', ');
      if (p.type === 'checkbox') return v ? '✓' : '';
      return String(v);
    }

    /** Строки текущего вида: поиск, затем сортировка. */
    rows() {
      let rows = this.d.rows;
      const q = this.query.trim().toLowerCase();
      if (q) rows = rows.filter((r) => this.d.props.some((p) => this.textOf(r, p).toLowerCase().includes(q)));
      const s = this.view.sort, p = s && this.prop(s.prop);
      if (p) {
        const key = (r) => {
          const v = this.value(r, p);
          if (p.type === 'number') return empty(v) ? -Infinity : Number(v);
          if (p.type === 'checkbox') return v ? 1 : 0;
          if (p.type === 'select') return empty(v) ? 999 : p.options.findIndex((o) => o.id === v);
          return this.textOf(r, p).toLowerCase();
        };
        const dir = s.dir === 'desc' ? -1 : 1;
        rows = [...rows].sort((a, b) => {
          const x = key(a), y = key(b);
          if (typeof x === 'string' && typeof y === 'string') {
            if (!x !== !y) return x ? -1 : 1; // пустые — в конец
            return x.localeCompare(y, 'ru') * dir;
          }
          return (x < y ? -1 : x > y ? 1 : 0) * dir;
        });
      }
      return rows;
    }

    /** Изменение без перерисовки (текст в ячейке) или с перерисовкой вида. */
    changed(repaint) {
      if (repaint) this.paintBody(true);
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.block?.dispatchChange(), 200);
    }

    // MARK: - Каркас

    render() {
      const w = el('div', 'db');
      this.wrap = w;
      w.database = this;
      w.contentEditable = 'false';
      w.dataset.mutationFree = 'true';
      for (const t of ['keydown', 'keyup', 'paste', 'drop', 'dragover', 'dragstart', 'input', 'beforeinput', 'cut', 'copy']) {
        w.addEventListener(t, (e) => e.stopPropagation());
      }
      w.innerHTML = `
        <div class="db-head"><div class="db-name" ${this.readOnly ? '' : 'contenteditable="plaintext-only"'} spellcheck="false" data-placeholder="Без названия"></div></div>
        <div class="db-bar">
          <div class="db-tabs"><span class="db-ink"></span></div>
          <div class="db-tools">
            <label class="db-search">${icons.search}<input type="text" placeholder="Поиск" spellcheck="false"></label>
            <button type="button" class="db-btn" data-act="sort">Сортировка</button>
            <button type="button" class="db-new" data-act="new">Новая</button>
          </div>
        </div>
        <div class="db-body"></div>`;
      const name = w.querySelector('.db-name');
      name.textContent = this.d.title || '';
      name.addEventListener('input', () => { this.d.title = name.textContent.trim(); this.changed(); });
      name.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); name.blur(); } });

      const search = w.querySelector('.db-search');
      const input = search.querySelector('input');
      search.addEventListener('mousedown', () => { search.classList.add('open'); setTimeout(() => input.focus(), 0); });
      input.addEventListener('blur', () => { if (!input.value) search.classList.remove('open'); });
      input.addEventListener('input', () => { this.query = input.value; this.paintBody(true); });
      input.addEventListener('keydown', (e) => { if (e.key === 'Escape') { input.value = ''; this.query = ''; input.blur(); this.paintBody(true); } });

      w.querySelector('[data-act="sort"]').addEventListener('click', (e) => this.sortMenu(e.currentTarget));
      w.querySelector('[data-act="new"]').addEventListener('click', () => this.addRow());
      if (this.readOnly) w.querySelectorAll('.db-new, [data-act="sort"]').forEach((b) => b.remove());

      this.body = w.querySelector('.db-body');
      this.paintTabs();
      this.paintBody();
      return w;
    }

    paintTabs() {
      const tabs = this.wrap.querySelector('.db-tabs');
      tabs.querySelectorAll('button').forEach((b) => b.remove());
      const ink = tabs.querySelector('.db-ink');
      for (const v of this.d.views) {
        const b = el('button', 'db-tab' + (v.id === this.view.id ? ' on' : ''), `${VIEWS[v.type][1]}<span>${esc(v.name)}</span>`);
        b.type = 'button';
        b.addEventListener('click', () => {
          if (v.id === this.view.id) { if (!this.readOnly) this.viewMenu(b, v); return; }
          this.d.view = v.id;
          this.paintTabs();
          this.paintBody(false, true);
          this.changed();
        });
        b.addEventListener('contextmenu', (e) => { e.preventDefault(); if (!this.readOnly) this.viewMenu(b, v); });
        tabs.insertBefore(b, ink);
      }
      if (!this.readOnly) {
        const add = el('button', 'db-tab db-tab-add', `${icons.plus}<span>Вид</span>`);
        add.type = 'button';
        add.addEventListener('click', () => menu(add, Object.entries(VIEWS).map(([type, [name, icon]]) => ({
          label: name, icon, onClick: () => {
            const v = { id: uid(), type, name };
            if (type === 'board') v.group = this.d.props.find((p) => p.type === 'select')?.id;
            this.d.views.push(v);
            this.d.view = v.id;
            this.paintTabs();
            this.paintBody(false, true);
            this.changed();
          },
        }))));
        tabs.insertBefore(add, ink);
      }
      // Подчёркивание переезжает под активный вид.
      requestAnimationFrame(() => {
        const on = tabs.querySelector('.db-tab.on');
        if (!on) return;
        ink.style.width = on.offsetWidth + 'px';
        ink.style.transform = `translateX(${on.offsetLeft}px)`;
      });
    }

    /** move — плавно переставить строки (FLIP), swap — проявить новый вид. */
    paintBody(move, swap) {
      if (!this.body) return;
      const paint = () => {
        this.body.innerHTML = '';
        if (this.view.type === 'board') this.paintBoard();
        else if (this.view.type === 'gallery' || this.view.type === 'list') this.paintCards(this.view.type);
        else this.paintTable();
      };
      if (move) flip(this.body, paint); else paint();
      if (swap) this.body.animate([{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }], { duration: 280, easing: 'cubic-bezier(.2,.8,.2,1)' });
      const sort = this.wrap.querySelector('[data-act="sort"]');
      if (sort) {
        const s = this.view.sort, p = s && this.prop(s.prop);
        sort.classList.toggle('on', !!p);
        sort.textContent = p ? `${p.name} ${s.dir === 'desc' ? '↓' : '↑'}` : 'Сортировка';
      }
    }

    // MARK: - Таблица

    width(p) { return (this.view.widths || {})[p.id] || (p.type === 'title' ? 280 : 180); }

    paintTable() {
      const props = this.d.props;
      const scroll = el('div', 'db-scroll');
      const t = el('div', 'db-table');
      const cols = () => props.map((p) => this.width(p) + 'px').join(' ') + ' minmax(44px, 1fr)';
      t.style.gridTemplateColumns = cols();

      for (const p of props) {
        const c = el('div', 'db-hcell', `<span class="db-hic">${TYPES[p.type][1]}</span><span class="db-hname">${esc(p.name)}</span><i class="db-resize"></i>`);
        c.addEventListener('click', (e) => { if (!e.target.classList.contains('db-resize') && !this.readOnly) this.propMenu(c, p); });
        c.querySelector('.db-resize').addEventListener('mousedown', (e) => this.resizeColumn(e, p, t, cols));
        t.appendChild(c);
      }
      const add = el('button', 'db-hcell db-hadd', icons.plus);
      add.type = 'button';
      add.title = 'Новое свойство';
      if (this.readOnly) add.disabled = true; else add.addEventListener('click', () => this.addPropMenu(add));
      t.appendChild(add);

      for (const row of this.rows()) {
        const r = el('div', 'db-row');
        r.dataset.flip = row.id;
        props.forEach((p, i) => {
          const c = el('div', 'db-cell');
          if (i === 0 && !this.readOnly) {
            const grip = el('button', 'db-grip', icons.grip);
            grip.type = 'button';
            grip.addEventListener('click', () => this.rowMenu(grip, row));
            c.appendChild(grip);
          }
          const box = el('div', 'db-val');
          c.appendChild(box);
          this.renderCell(row, p, box);
          r.appendChild(c);
        });
        r.appendChild(el('div', 'db-cell db-filler'));
        t.appendChild(r);
      }

      if (!this.readOnly) {
        const more = el('button', 'db-addrow', `${icons.plus}<span>Новая</span>`);
        more.type = 'button';
        more.addEventListener('click', () => this.addRow());
        t.appendChild(more);
      }

      // Итоги по колонкам.
      const rows = this.rows();
      const calc = this.view.calc || {};
      for (const p of props) {
        const kind = calc[p.id];
        const c = el('button', 'db-calc' + (kind ? ' on' : ''));
        c.type = 'button';
        if (kind && CALCS[kind]) {
          c.innerHTML = `<span>${CALCS[kind][0]}</span><b>${esc(String(CALCS[kind][1](rows, (r) => this.value(r, p))))}</b>`;
        } else {
          c.innerHTML = '<span>Посчитать</span>';
        }
        if (!this.readOnly) c.addEventListener('click', () => this.calcMenu(c, p));
        t.appendChild(c);
      }
      t.appendChild(el('div', 'db-calc db-filler'));

      scroll.appendChild(t);
      this.body.appendChild(scroll);
      if (!this.d.rows.length) this.body.appendChild(el('div', 'db-empty', 'Пока пусто — нажмите «Новая», чтобы добавить строку.'));
      else if (!this.rows().length) this.body.appendChild(el('div', 'db-empty', 'Ничего не нашлось.'));
    }

    resizeColumn(e, p, table, cols) {
      e.preventDefault();
      e.stopPropagation();
      const x0 = e.clientX, w0 = this.width(p);
      this.view.widths = this.view.widths || {};
      document.body.classList.add('db-resizing');
      const move = (ev) => {
        this.view.widths[p.id] = Math.max(90, Math.round(w0 + ev.clientX - x0));
        table.style.gridTemplateColumns = cols();
      };
      const up = () => {
        window.removeEventListener('mousemove', move);
        window.removeEventListener('mouseup', up);
        document.body.classList.remove('db-resizing');
        this.changed();
      };
      window.addEventListener('mousemove', move);
      window.addEventListener('mouseup', up);
    }

    // MARK: - Ячейки

    /** Рисует значение свойства в box; та же функция — для таблицы, доски и карточки строки. */
    renderCell(row, p, box) {
      box.innerHTML = '';
      box.onclick = null;
      box.dataset.cell = `${this.key}:${row.id}:${p.id}`;
      box.className = `db-val t-${p.type}`;
      const v = this.value(row, p);
      const ro = this.readOnly;

      if (p.type === 'title' || p.type === 'text' || p.type === 'number' || p.type === 'url') {
        const text = el('div', 'db-text');
        if (!ro) text.contentEditable = 'plaintext-only';
        text.spellcheck = false;
        text.textContent = empty(v) ? '' : String(v);
        text.dataset.placeholder = p.type === 'title' ? 'Без названия' : '';
        text.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); text.blur(); } });
        text.addEventListener('input', () => {
          const s = text.textContent;
          if (p.type === 'title') {
            row.cells.title = s;
            if (row.page && Pages.get(row.page)) {
              clearTimeout(this.renameTimer);
              this.renameTimer = setTimeout(() => Bridge.post({ type: 'renamePage', id: row.page, title: s.trim() }), 300);
            }
          } else {
            row.cells[p.id] = s;
          }
          this.changed();
        });
        if (p.type === 'number') {
          text.addEventListener('blur', () => {
            const n = parseFloat(text.textContent.replace(',', '.').replace(/\s/g, ''));
            row.cells[p.id] = isNaN(n) ? '' : n;
            text.textContent = isNaN(n) ? '' : String(n);
            this.changed();
          });
        }
        box.appendChild(text);
        if (p.type === 'title') {
          const open = el('button', 'db-open', `${icons.open}<span>Открыть</span>`);
          open.type = 'button';
          open.addEventListener('click', (e) => { e.stopPropagation(); this.openRow(row); });
          box.appendChild(open);
        }
        if (p.type === 'url' && !empty(v)) {
          const go = el('button', 'db-open db-go', icons.open);
          go.type = 'button';
          go.addEventListener('click', () => {
            let url = String(row.cells[p.id]).trim();
            if (!/^[a-z]+:/i.test(url)) url = 'https://' + url;
            Bridge.post({ type: 'open', url });
          });
          box.appendChild(go);
        }
        return;
      }

      if (p.type === 'select' || p.type === 'multi') {
        const ids = p.type === 'multi' ? (v || []) : (empty(v) ? [] : [v]);
        box.innerHTML = ids.map((id) => p.options.find((o) => o.id === id)).filter(Boolean).map(tag).join('') || '<span class="db-ph"></span>';
        if (!ro) box.onclick = () => this.optionPicker(box, row, p);
        return;
      }

      if (p.type === 'checkbox') {
        const b = el('button', 'db-check' + (v ? ' on' : ''), icons.check);
        b.type = 'button';
        if (!ro) b.addEventListener('click', () => {
          row.cells[p.id] = !row.cells[p.id];
          b.classList.toggle('on', !!row.cells[p.id]);
          this.changed(this.view.type === 'board' ? false : !!this.view.calc?.[p.id]);
        });
        box.appendChild(b);
        return;
      }

      if (p.type === 'date') {
        box.innerHTML = empty(v) ? '<span class="db-ph"></span>' : `<span class="db-date">${esc(fmtDate(v))}</span>`;
        if (!ro) box.onclick = () => this.datePicker(box, row, p);
      }
    }

    /** Перерисовать все места, где показано это значение (таблица, доска, карточка). */
    refresh(row, p) {
      if (this.view.type === 'board' && p.id === this.view.group) { this.paintBody(true); }
      document.querySelectorAll(`[data-cell="${this.key}:${row.id}:${p.id}"]`).forEach((box) => {
        this.renderCell(row, p, box);
        box.querySelectorAll('.db-tag').forEach((t) => t.classList.add('pop'));
      });
      if (CARDS.has(this.view.type)) {
        const card = this.body.querySelector(`.db-card[data-row="${row.id}"]`);
        if (card) this.paintCard(card, row);
      }
    }

    optionPicker(anchor, row, p) {
      const root = el('div', 'db-opts');
      root.innerHTML = `<div class="db-opts-sel"><input type="text" placeholder="Найдите или создайте…" spellcheck="false"></div><div class="db-opts-hint">Выберите вариант или создайте новый</div><div class="db-opts-list"></div>`;
      const input = root.querySelector('input');
      const sel = root.querySelector('.db-opts-sel');
      const list = root.querySelector('.db-opts-list');
      let items = [], cursor = 0;

      const selected = () => p.type === 'multi' ? (row.cells[p.id] || []) : (empty(row.cells[p.id]) ? [] : [row.cells[p.id]]);
      const setSel = (ids) => {
        row.cells[p.id] = p.type === 'multi' ? ids : (ids[0] || '');
        this.refresh(row, p);
        this.changed();
        paint();
      };
      const toggle = (o) => {
        const cur = selected();
        if (p.type === 'multi') setSel(cur.includes(o.id) ? cur.filter((x) => x !== o.id) : [...cur, o.id]);
        else { setSel(cur[0] === o.id ? [] : [o.id]); pop.close(); }
      };

      const paint = () => {
        sel.querySelectorAll('.db-tag').forEach((t) => t.remove());
        for (const id of selected()) {
          const o = p.options.find((x) => x.id === id);
          if (!o) continue;
          const t = el('span', `db-tag c-${o.color}`, `${esc(o.name)}<i>×</i>`);
          t.querySelector('i').addEventListener('click', () => setSel(selected().filter((x) => x !== id)));
          sel.insertBefore(t, input);
        }
        const q = input.value.trim().toLowerCase();
        const found = p.options.filter((o) => o.name.toLowerCase().includes(q));
        list.innerHTML = '';
        items = [];
        found.forEach((o) => {
          const r = el('div', 'db-opt' + (selected().includes(o.id) ? ' on' : ''), `${icons.grip}${tag(o)}<button type="button" class="db-opt-more">${icons.dots}</button>`);
          r.addEventListener('click', (e) => { if (!e.target.closest('.db-opt-more')) toggle(o); });
          r.querySelector('.db-opt-more').addEventListener('click', (e) => this.optionMenu(e.currentTarget, p, o, () => { this.refreshAll(p); paint(); }));
          list.appendChild(r);
          items.push(() => toggle(o));
        });
        if (q && !p.options.some((o) => o.name.toLowerCase() === q)) {
          const color = COLORS[p.options.length % COLORS.length][0];
          const r = el('div', 'db-opt db-opt-new', `<span>Создать</span>${tag({ name: input.value.trim(), color })}`);
          const create = () => {
            const o = { id: uid(), name: input.value.trim(), color };
            p.options.push(o);
            input.value = '';
            toggle(o);
            if (p.type === 'multi') paint();
          };
          r.addEventListener('click', create);
          list.appendChild(r);
          items.push(create);
        }
        cursor = Math.min(cursor, items.length - 1);
        list.querySelectorAll('.db-opt').forEach((r, i) => r.classList.toggle('focus', i === cursor));
      };

      const pop = new Pop(anchor, root, { width: 300, gap: -anchor.offsetHeight, className: 'sp-pop-flat' });
      pop.onKey = (e) => {
        if (e.key === 'ArrowDown') { e.preventDefault(); cursor = Math.min(cursor + 1, items.length - 1); paint(); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); cursor = Math.max(cursor - 1, 0); paint(); }
        else if (e.key === 'Enter') { e.preventDefault(); items[cursor]?.(); }
        else if (e.key === 'Backspace' && !input.value && selected().length) { setSel(selected().slice(0, -1)); }
      };
      input.addEventListener('input', () => { cursor = 0; paint(); });
      paint();
      setTimeout(() => input.focus(), 20);
    }

    optionMenu(anchor, p, o, done) {
      const name = el('input', 'sp-inline-input');
      name.value = o.name;
      name.spellcheck = false;
      name.addEventListener('input', () => { o.name = name.value.trim() || o.name; done(); this.changed(); });
      const pop = menu(anchor, [
        { node: name },
        { label: 'Удалить', icon: icons.trash, danger: true, onClick: () => {
          p.options = p.options.filter((x) => x !== o);
          for (const r of this.d.rows) {
            const v = r.cells[p.id];
            if (Array.isArray(v)) r.cells[p.id] = v.filter((x) => x !== o.id); else if (v === o.id) r.cells[p.id] = '';
          }
          done(); this.changed(true);
        } },
        { sep: true },
        { header: 'Цвет' },
        ...COLORS.map(([c, label]) => ({
          label, icon: `<span class="db-swatch c-${c}"></span>`, checked: o.color === c,
          onClick: () => { o.color = c; done(); this.changed(); },
        })),
      ], { child: true });
      setTimeout(() => { name.focus(); name.select(); }, 20);
      return pop;
    }

    refreshAll(p) {
      for (const row of this.d.rows) {
        document.querySelectorAll(`[data-cell="${this.key}:${row.id}:${p.id}"]`).forEach((box) => this.renderCell(row, p, box));
      }
      if (CARDS.has(this.view.type)) this.paintBody(true);
    }

    datePicker(anchor, row, p) {
      const root = el('div', 'db-datepop', `<input type="date"><button type="button" class="db-btn">Очистить</button>`);
      const input = root.querySelector('input');
      input.value = row.cells[p.id] || '';
      const pop = new Pop(anchor, root, { width: 240 });
      input.addEventListener('change', () => { row.cells[p.id] = input.value; this.refresh(row, p); this.changed(); });
      root.querySelector('button').addEventListener('click', () => { row.cells[p.id] = ''; this.refresh(row, p); this.changed(); pop.close(); });
      setTimeout(() => input.focus(), 20);
    }

    // MARK: - Строки

    addRow(group) {
      const row = { id: uid(), page: '', cells: {} };
      const g = this.view.type === 'board' && this.prop(this.view.group);
      if (g) {
        const key = group !== undefined ? group : (g.options[0]?.id || '');
        if (key) row.cells[g.id] = g.type === 'multi' ? [key] : key;
      }
      this.d.rows.push(row);
      this.query = '';
      const input = this.wrap.querySelector('.db-search input');
      if (input) { input.value = ''; input.parentElement.classList.remove('open'); }
      this.changed(true);
      // Курсор — сразу в название новой строки.
      const box = this.body.querySelector(`[data-cell="${this.key}:${row.id}:title"] .db-text`);
      if (box) box.focus();
      else if (CARDS.has(this.view.type)) {
        const card = this.body.querySelector(`.db-card[data-row="${row.id}"]`);
        if (card) this.peek(card, row);
      }
    }

    rowMenu(anchor, row) {
      menu(anchor, [
        { label: row.page && Pages.get(row.page) ? 'Открыть страницу' : 'Открыть как страницу', icon: icons.open, onClick: () => this.openRow(row) },
        { label: 'Дублировать', icon: icons.plus, onClick: () => {
          const copy = JSON.parse(JSON.stringify(row));
          copy.id = uid(); copy.page = '';
          copy.cells.title = this.titleOf(row);
          this.d.rows.splice(this.d.rows.indexOf(row) + 1, 0, copy);
          this.changed(true);
        } },
        { sep: true },
        { label: 'Удалить', icon: icons.trash, danger: true, onClick: () => this.deleteRow(row) },
      ]);
    }

    deleteRow(row) {
      const node = this.body.querySelector(`[data-flip="${row.id}"]`);
      const drop = () => { this.d.rows = this.d.rows.filter((r) => r !== row); this.changed(true); };
      if (!node) return drop();
      node.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateX(-12px)' }], { duration: 180, easing: 'ease-in' }).onfinish = drop;
    }

    /** Строка становится страницей Artifact: при первом открытии страница создаётся с названием строки. */
    async openRow(row) {
      if (!row.page || !Pages.get(row.page)) {
        const p = await Bridge.request({ type: 'createPage', title: this.titleOf(row).trim() });
        if (!p) return;
        row.page = p.id;
        this.changed();
      }
      Bridge.openPage(row.page);
    }

    /** Карточка строки: все свойства в одном окне (клик по карточке на доске). */
    peek(anchor, row) {
      const root = el('div', 'db-peek');
      const head = el('div', 'db-peek-head');
      const title = el('div');
      this.renderCell(row, this.prop('title'), title);
      head.appendChild(title);
      root.appendChild(head);
      for (const p of this.d.props) {
        if (p.type === 'title') continue;
        const line = el('div', 'db-peek-row', `<span class="db-peek-name">${TYPES[p.type][1]}${esc(p.name)}</span>`);
        const box = el('div', 'db-val');
        line.appendChild(box);
        this.renderCell(row, p, box);
        root.appendChild(line);
      }
      const foot = el('div', 'db-peek-foot');
      const open = el('button', 'db-btn', `${icons.open}<span>Открыть страницей</span>`);
      open.type = 'button';
      open.addEventListener('click', () => { pop.close(); this.openRow(row); });
      const del = el('button', 'db-btn danger', `${icons.trash}<span>Удалить</span>`);
      del.type = 'button';
      del.addEventListener('click', () => { pop.close(); this.deleteRow(row); });
      foot.append(open, del);
      if (!this.readOnly) root.appendChild(foot);
      const pop = new Pop(anchor, root, { width: 360, className: 'sp-pop-peek', onClose: () => CARDS.has(this.view.type) && this.paintBody(true) });
      if (!this.titleOf(row)) setTimeout(() => title.querySelector('.db-text')?.focus(), 30);
    }

    // MARK: - Доска

    groupKey(row, g) {
      const v = row.cells[g.id];
      const id = Array.isArray(v) ? v[0] : v;
      return id && g.options.some((o) => o.id === id) ? id : '';
    }

    paintBoard() {
      const v = this.view;
      let g = this.prop(v.group);
      if (!g || (g.type !== 'select' && g.type !== 'multi')) {
        g = this.d.props.find((p) => p.type === 'select') || this.d.props.find((p) => p.type === 'multi');
        if (g) v.group = g.id;
      }
      if (!g) {
        const e = el('div', 'db-empty', 'Доска раскладывает строки по свойству «Выбор». ');
        const b = el('button', 'db-btn', 'Добавить «Статус»');
        b.type = 'button';
        b.addEventListener('click', () => {
          const s = { id: uid(), name: 'Статус', type: 'select', options: [
            { id: uid(), name: 'Не начато', color: 'gray' }, { id: uid(), name: 'В работе', color: 'blue' }, { id: uid(), name: 'Готово', color: 'green' }] };
          this.d.props.push(s);
          v.group = s.id;
          this.changed(true);
        });
        if (!this.readOnly) e.appendChild(b);
        this.body.appendChild(e);
        return;
      }

      const board = el('div', 'db-board');
      const rows = this.rows();
      const groups = [{ key: '', o: null }, ...g.options.map((o) => ({ key: o.id, o }))];
      for (const gr of groups) {
        const list = rows.filter((r) => this.groupKey(r, g) === gr.key);
        if (!gr.o && !list.length) continue;
        const col = el('div', 'db-col');
        col.dataset.group = gr.key;
        col.innerHTML = `<div class="db-col-head">${gr.o ? tag(gr.o) : '<span class="db-tag c-none">Без значения</span>'}<span class="db-count">${list.length}</span></div>`;
        if (!this.readOnly) {
          const plus = el('button', 'db-col-plus', icons.plus);
          plus.type = 'button';
          plus.addEventListener('click', () => this.addRow(gr.key));
          col.firstElementChild.appendChild(plus);
        }
        const cards = el('div', 'db-cards');
        for (const row of list) cards.appendChild(this.cardEl(row));
        col.appendChild(cards);
        if (!this.readOnly) {
          const add = el('button', 'db-addrow', `${icons.plus}<span>Новая</span>`);
          add.type = 'button';
          add.addEventListener('click', () => this.addRow(gr.key));
          col.appendChild(add);
          this.dropZone(col, cards, g, gr.key);
        }
        board.appendChild(col);
      }
      if (!this.readOnly) {
        const add = el('button', 'db-col db-col-add', `${icons.plus}<span>Группа</span>`);
        add.type = 'button';
        add.addEventListener('click', () => window.SaturnUI.prompt(add, {
          placeholder: 'Название группы',
          onSubmit: (name) => {
            if (!name) return;
            g.options.push({ id: uid(), name, color: COLORS[g.options.length % COLORS.length][0] });
            this.changed(true);
          },
        }));
        board.appendChild(add);
      }
      this.body.appendChild(board);
    }

    /** Галерея — сетка карточек, список — строки с названием и свойствами справа. */
    paintCards(kind) {
      const box = el('div', kind === 'gallery' ? 'db-gallery' : 'db-list');
      for (const row of this.rows()) {
        box.appendChild(this.cardEl(row));
      }
      if (!this.readOnly) {
        const add = el('button', kind === 'gallery' ? 'db-card db-card-new' : 'db-addrow', `${icons.plus}<span>Новая</span>`);
        add.type = 'button';
        add.addEventListener('click', () => this.addRow());
        box.appendChild(add);
      }
      this.body.appendChild(box);
    }

    cardEl(row) {
      const card = el('div', 'db-card');
      card.dataset.flip = row.id;
      card.dataset.row = row.id;
      this.paintCard(card, row);
      if (!this.readOnly && this.view.type === 'board') {
        card.draggable = true;
        card.addEventListener('dragstart', (e) => {
          this.drag = row;
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('application/x-saturn-row', row.id);
          requestAnimationFrame(() => card.classList.add('dragging'));
        });
        card.addEventListener('dragend', () => {
          card.classList.remove('dragging');
          this.body.querySelectorAll('.db-card-ph').forEach((x) => x.remove());
          this.body.querySelectorAll('.db-col.over').forEach((x) => x.classList.remove('over'));
          this.drag = null;
        });
      }
      card.addEventListener('click', () => this.peek(card, row));
      return card;
    }

    paintCard(card, row) {
      const meta = this.d.props
        .filter((p) => p.type !== 'title' && p.id !== this.view.group && !empty(this.value(row, p)))
        .map((p) => {
          const v = this.value(row, p);
          if (p.type === 'select' || p.type === 'multi') {
            return (Array.isArray(v) ? v : [v]).map((id) => p.options.find((o) => o.id === id)).filter(Boolean).map(tag).join('');
          }
          if (p.type === 'checkbox') return `<span class="db-card-check">${icons.check}${esc(p.name)}</span>`;
          if (p.type === 'date') return `<span class="db-card-text">${esc(fmtDate(v))}</span>`;
          return `<span class="db-card-text">${esc(String(v))}</span>`;
        }).join('');
      const page = row.page && Pages.get(row.page);
      // В галерее у карточки — цветная «обложка», постоянная для строки.
      const cover = this.view.type === 'gallery' ? `<div class="db-card-cover c-${COVERS[[...row.id].reduce((a, c) => a + c.charCodeAt(0), 0) % COVERS.length]}">${page && page.icon ? `<span>${esc(page.icon)}</span>` : ''}</div>` : '';
      card.innerHTML = `${cover}<div class="db-card-title">${page && page.icon ? `<span>${esc(page.icon)}</span>` : ''}${esc(this.titleOf(row) || 'Без названия')}</div>${meta ? `<div class="db-card-meta">${meta}</div>` : ''}`;
      card.classList.toggle('untitled', !this.titleOf(row));
    }

    /** Перетаскивание карточек между группами с местом-подсказкой. */
    dropZone(col, cards, g, key) {
      const ph = () => {
        let p = this.body.querySelector('.db-card-ph');
        if (!p) { p = el('div', 'db-card-ph'); }
        return p;
      };
      col.addEventListener('dragover', (e) => {
        if (!this.drag) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        this.body.querySelectorAll('.db-col.over').forEach((x) => x !== col && x.classList.remove('over'));
        col.classList.add('over');
        const after = [...cards.querySelectorAll('.db-card:not(.dragging)')].find((c) => {
          const r = c.getBoundingClientRect();
          return e.clientY < r.top + r.height / 2;
        });
        const p = ph();
        const dragged = this.body.querySelector('.db-card.dragging');
        if (dragged) p.style.height = dragged.offsetHeight + 'px';
        if (after) { if (p.nextSibling !== after) cards.insertBefore(p, after); } else if (p.parentElement !== cards || p.nextSibling) cards.appendChild(p);
      });
      col.addEventListener('drop', (e) => {
        if (!this.drag) return;
        e.preventDefault();
        const row = this.drag;
        const p = this.body.querySelector('.db-card-ph');
        let before = p && p.nextElementSibling;
        while (before && !before.classList.contains('db-card')) before = before.nextElementSibling;
        const beforeRow = before && this.d.rows.find((r) => r.id === before.dataset.row);
        // Новое значение группы.
        if (g.type === 'multi') {
          const old = (row.cells[g.id] || []).filter((id) => id !== this.groupKey(row, g) && id !== key);
          row.cells[g.id] = key ? [key, ...old] : old;
        } else {
          row.cells[g.id] = key;
        }
        // Новое место среди строк.
        this.d.rows = this.d.rows.filter((r) => r !== row);
        const at = beforeRow && beforeRow !== row ? this.d.rows.indexOf(beforeRow) : this.d.rows.length;
        this.d.rows.splice(at, 0, row);
        if (this.view.sort) this.view.sort = null;
        this.drag = null;
        this.changed(true);
      });
      col.addEventListener('dragleave', (e) => {
        if (!col.contains(e.relatedTarget)) { col.classList.remove('over'); }
      });
    }

    // MARK: - Меню

    propMenu(anchor, p) {
      const name = el('input', 'sp-inline-input');
      name.value = p.name;
      name.spellcheck = false;
      name.addEventListener('input', () => {
        p.name = name.value.trim() || p.name;
        anchor.querySelector('.db-hname').textContent = p.name;
        this.changed();
      });
      const v = this.view;
      menu(anchor, [
        { node: name },
        p.type !== 'title' && { label: 'Тип', icon: TYPES[p.type][1], hint: TYPES[p.type][0], submenu: (b) => submenu(b,
          Object.entries(TYPES).filter(([t]) => t !== 'title').map(([t, [label, icon]]) => ({
            label, icon, checked: p.type === t, onClick: () => { this.convert(p, t); this.changed(true); Pop.closeAll(); },
          }))) },
        { sep: true },
        { label: 'По возрастанию', icon: svg('<path d="M12 19V5M6 11l6-6 6 6"/>'), checked: v.sort?.prop === p.id && v.sort.dir !== 'desc',
          onClick: () => { v.sort = { prop: p.id, dir: 'asc' }; this.changed(true); } },
        { label: 'По убыванию', icon: svg('<path d="M12 5v14M6 13l6 6 6-6"/>'), checked: v.sort?.prop === p.id && v.sort.dir === 'desc',
          onClick: () => { v.sort = { prop: p.id, dir: 'desc' }; this.changed(true); } },
        { sep: true },
        { label: 'Свойство слева', icon: icons.plus, onClick: () => this.insertProp(this.d.props.indexOf(p)) },
        { label: 'Свойство справа', icon: icons.plus, onClick: () => this.insertProp(this.d.props.indexOf(p) + 1) },
        p.type !== 'title' && { sep: true },
        p.type !== 'title' && { label: 'Удалить свойство', icon: icons.trash, danger: true, onClick: () => {
          this.d.props = this.d.props.filter((x) => x !== p);
          for (const r of this.d.rows) delete r.cells[p.id];
          for (const view of this.d.views) { if (view.sort?.prop === p.id) view.sort = null; if (view.group === p.id) view.group = null; }
          this.changed(true);
        } },
      ], { width: 240 });
      setTimeout(() => { name.focus(); name.select(); }, 20);
    }

    addPropMenu(anchor) { this.typeMenu(anchor, (t) => this.insertProp(this.d.props.length, t)); }

    typeMenu(anchor, pick) {
      menu(anchor, [
        { header: 'Тип свойства' },
        ...Object.entries(TYPES).filter(([t]) => t !== 'title').map(([t, [label, icon]]) => ({ label, icon, onClick: () => pick(t) })),
      ], { align: 'end' });
    }

    insertProp(index, type) {
      if (!type) {
        const head = this.body.querySelectorAll('.db-hcell')[Math.min(index, this.d.props.length - 1)];
        return this.typeMenu(head || this.body, (t) => this.insertProp(index, t));
      }
      const p = { id: uid(), name: TYPES[type][0], type };
      if (type === 'select' || type === 'multi') p.options = [];
      this.d.props.splice(Math.max(1, index), 0, p);
      this.changed(true);
      if (this.body.scrollWidth) this.body.querySelector('.db-scroll')?.scrollTo({ left: 1e5, behavior: 'smooth' });
    }

    /** Смена типа свойства с переводом значений. */
    convert(p, type) {
      const old = p.type;
      if (old === type) return;
      const text = (r) => this.textOf(r, p);
      if (type === 'select' || type === 'multi') {
        if (old === 'select' || old === 'multi') {
          for (const r of this.d.rows) {
            const v = r.cells[p.id];
            r.cells[p.id] = type === 'multi' ? (empty(v) ? [] : Array.isArray(v) ? v : [v]) : (Array.isArray(v) ? (v[0] || '') : v);
          }
        } else {
          p.options = [];
          for (const r of this.d.rows) {
            const names = text(r).split(type === 'multi' ? ',' : /$^/).map((s) => s.trim()).filter(Boolean);
            const ids = names.map((n) => {
              let o = p.options.find((x) => x.name === n);
              if (!o) { o = { id: uid(), name: n, color: COLORS[p.options.length % COLORS.length][0] }; p.options.push(o); }
              return o.id;
            });
            r.cells[p.id] = type === 'multi' ? ids : (ids[0] || '');
          }
        }
      } else {
        for (const r of this.d.rows) {
          const s = text(r);
          if (type === 'checkbox') r.cells[p.id] = !!s && s !== '0';
          else if (type === 'number') { const n = parseFloat(s.replace(',', '.')); r.cells[p.id] = isNaN(n) ? '' : n; }
          else if (type === 'date') r.cells[p.id] = isNaN(new Date(s)) ? '' : new Date(s).toISOString().slice(0, 10);
          else r.cells[p.id] = s;
        }
        delete p.options;
      }
      p.type = type;
      if (p.type !== 'number') for (const v of this.d.views) if (v.calc && CALCS[v.calc[p.id]]?.[2] === 'number') delete v.calc[p.id];
    }

    calcMenu(anchor, p) {
      const v = this.view;
      v.calc = v.calc || {};
      const kinds = Object.entries(CALCS).filter(([, c]) => !c[2] || c[2] === p.type);
      menu(anchor, [
        { label: 'Ничего', checked: !v.calc[p.id], onClick: () => { delete v.calc[p.id]; this.changed(true); } },
        { sep: true },
        ...kinds.map(([k, [label]]) => ({ label, checked: v.calc[p.id] === k, onClick: () => { v.calc[p.id] = k; this.changed(true); } })),
      ], { width: 200 });
    }

    sortMenu(anchor) {
      const v = this.view;
      menu(anchor, [
        { header: 'Сортировать по' },
        ...this.d.props.map((p) => ({
          label: p.name, icon: TYPES[p.type][1], checked: v.sort?.prop === p.id,
          onClick: () => { v.sort = { prop: p.id, dir: v.sort?.prop === p.id && v.sort.dir === 'asc' ? 'desc' : 'asc' }; this.changed(true); },
        })),
        v.sort && { sep: true },
        v.sort && { label: v.sort.dir === 'desc' ? 'По возрастанию' : 'По убыванию', onClick: () => { v.sort.dir = v.sort.dir === 'desc' ? 'asc' : 'desc'; this.changed(true); } },
        v.sort && { label: 'Без сортировки', icon: icons.trash, danger: true, onClick: () => { v.sort = null; this.changed(true); } },
      ], { align: 'end', width: 230 });
    }

    viewMenu(anchor, v) {
      const name = el('input', 'sp-inline-input');
      name.value = v.name;
      name.spellcheck = false;
      name.addEventListener('input', () => {
        v.name = name.value.trim() || v.name;
        anchor.querySelector('span').textContent = v.name;
        this.changed();
      });
      const groups = this.d.props.filter((p) => p.type === 'select' || p.type === 'multi');
      menu(anchor, [
        { node: name },
        v.type === 'board' && groups.length > 0 && { label: 'Группировать по', icon: VIEWS.board[1], hint: this.prop(v.group)?.name || '', submenu: (b) => submenu(b,
          groups.map((p) => ({ label: p.name, icon: TYPES[p.type][1], checked: v.group === p.id, onClick: () => { v.group = p.id; this.changed(true); Pop.closeAll(); } }))) },
        { label: 'Дублировать', icon: icons.plus, onClick: () => {
          const copy = JSON.parse(JSON.stringify(v));
          copy.id = uid(); copy.name = v.name + ' (копия)';
          this.d.views.splice(this.d.views.indexOf(v) + 1, 0, copy);
          this.d.view = copy.id;
          this.paintTabs(); this.changed(true);
        } },
        this.d.views.length > 1 && { sep: true },
        this.d.views.length > 1 && { label: 'Удалить вид', icon: icons.trash, danger: true, onClick: () => {
          this.d.views = this.d.views.filter((x) => x !== v);
          if (this.d.view === v.id) this.d.view = this.d.views[0].id;
          this.paintTabs(); this.paintBody(false, true); this.changed();
        } },
      ], { width: 240 });
      setTimeout(() => { name.focus(); name.select(); }, 20);
    }

    save() { return JSON.parse(JSON.stringify(this.d)); }
    validate() { return true; }
    destroy() { this.off?.(); }
  }

  window.SaturnDatabase = { Database, blank };
})();
