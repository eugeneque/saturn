// Разделы страницы с колонками, как макеты (Layouts) в Confluence: блок, внутри которого 1–4 колонки,
// у каждой свой редактор со всеми блоками. Ширину колонок меняют, перетаскивая промежуток между ними, или
// выбирают готовый шаблон в меню раздела (при наведении): равные, широкая слева/справа, три с боковыми.
// Оттуда же — раздел выше или ниже и «Убрать разделение» (блоки возвращаются на страницу).
(function () {
  const { icons, Editors, menu } = window.SaturnUI;
  const MIN = 12; // минимальная ширина колонки, %

  /** Шаблоны раздела: доли колонок в процентах. */
  const LAYOUTS = [
    { key: '1', title: 'Одна колонка', widths: [100] },
    { key: '2', title: 'Две равные', widths: [50, 50] },
    { key: '3', title: 'Три равные', widths: [33.33, 33.33, 33.34] },
    { key: '2-1', title: 'Широкая слева', widths: [66.67, 33.33] },
    { key: '1-2', title: 'Широкая справа', widths: [33.33, 66.67] },
    { key: '1-2-1', title: 'Три с боковыми', widths: [25, 50, 25] },
    { key: '4', title: 'Четыре равные', widths: [25, 25, 25, 25] },
  ];
  /** Значок шаблона: прямоугольник, поделённый в тех же пропорциях. */
  const layoutIcon = (widths) => {
    let x = 3, lines = '';
    widths.slice(0, -1).forEach((w) => { x += (18 * w) / 100; lines += `M${x.toFixed(2)} 5v14`; });
    return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="2.5"/>${lines ? `<path d="${lines}"/>` : ''}</svg>`;
  };
  const sameLayout = (a, b) => a.length === b.length && a.every((w, i) => Math.abs(w - b[i]) < 2);
  const emptySection = (widths) => ({ columns: widths.map((w) => ({ width: w, blocks: [] })) });

  /** Новый раздел после блока index; пустой абзац под курсором раздел заменяет. */
  function insertSection(editor, index, widths) {
    const block = index >= 0 ? editor.blocks.getBlockByIndex(index) : null;
    const empty = block && block.name === 'paragraph' && !block.holder.textContent.trim();
    if (empty) editor.blocks.insert('columns', emptySection(widths), {}, index, true, true);
    else editor.blocks.insert('columns', emptySection(widths), {}, index + 1, true);
  }

  const toolIcon = (n) => (n === 2 ? icons.columns : icons.columns3).replace('<svg ', '<svg width="17" height="17" ');

  class Columns {
    static get toolbox() {
      return [
        { title: '2 колонки', icon: toolIcon(2), data: { count: 2 } },
        { title: '3 колонки', icon: toolIcon(3), data: { count: 3 } },
        { title: '4 колонки', icon: toolIcon(3), data: { count: 4 } },
      ];
    }
    static get isReadOnlySupported() { return true; }
    // Вложенные редакторы уже очищают данные по правилам своих инструментов.
    // Повторная очистка с false удаляла всю inline-разметку таблиц и текста.
    static get sanitize() { return { columns: true, count: false }; }

    constructor({ data, config, api, block, readOnly }) {
      this.api = api;
      this.block = block;
      this.readOnly = readOnly;
      this.config = config || {};
      let cols = Array.isArray(data.columns) ? data.columns : null;
      if ((!cols || !cols.length) && Array.isArray(data.widths)) cols = data.widths.map((w) => ({ width: w, blocks: [] }));
      if (!cols || !cols.length) {
        const n = Math.max(1, Math.min(4, data.count || 2));
        cols = Array.from({ length: n }, () => ({ blocks: [] }));
      }
      this.columns = cols.map((c) => ({ width: c.width || 100 / cols.length, blocks: c.blocks || [] }));
      this.normalize();
      this.editors = [];
      this.fresh = !Array.isArray(data.columns);
    }

    normalize() {
      const sum = this.columns.reduce((s, c) => s + c.width, 0) || 1;
      this.columns.forEach((c) => { c.width = (c.width / sum) * 100; });
    }

    render() {
      this.wrap = document.createElement('div');
      this.wrap.className = 'cols';
      this.wrap.contentEditable = 'false';
      // Всё, что происходит внутри колонок, — дело вложенных редакторов: наружу события не пускаем.
      for (const t of ['keydown', 'keyup', 'paste', 'drop', 'dragover', 'input', 'beforeinput', 'cut', 'copy']) {
        this.wrap.addEventListener(t, (e) => e.stopPropagation());
      }
      this.build();
      return this.wrap;
    }

    /** Меню раздела над его правым краем: шаблоны колонок, раздел выше/ниже, убрать разделение. */
    bar() {
      const b = document.createElement('div');
      b.className = 'cols-bar';
      const widths = this.columns.map((c) => c.width);
      b.innerHTML = LAYOUTS.map((l) => `<button type="button" data-layout="${l.key}" class="${sameLayout(widths, l.widths) ? 'on' : ''}" title="${l.title}">${layoutIcon(l.widths)}</button>`).join('') +
        `<i></i><button type="button" data-act="more" title="Раздел выше, ниже, убрать разделение"><svg viewBox="0 0 24 24" fill="currentColor"><circle cx="6" cy="12" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="18" cy="12" r="1.7"/></svg></button>`;
      b.addEventListener('mousedown', (e) => e.preventDefault());
      b.addEventListener('click', (e) => {
        const btn = e.target.closest('button');
        if (!btn) return;
        if (btn.dataset.layout) this.setLayout(LAYOUTS.find((l) => l.key === btn.dataset.layout).widths);
        else menu(btn, [
          { label: 'Раздел выше', onClick: () => this.addSection(0) },
          { label: 'Раздел ниже', onClick: () => this.addSection(1) },
          { sep: true },
          { label: 'Убрать разделение', onClick: () => this.unwrap() },
          { label: 'Удалить раздел', danger: true, onClick: () => this.api.blocks.delete(this.api.blocks.getBlockIndex(this.block.id)) },
        ], { width: 220 });
      });
      return b;
    }

    addSection(after) {
      const i = this.api.blocks.getBlockIndex(this.block.id);
      this.api.blocks.insert('columns', emptySection([100]), {}, i + after, true);
    }

    /** Блоки из всех колонок возвращаются на страницу по порядку, сам раздел убирается. */
    async unwrap() {
      await this.collect();
      const i = this.api.blocks.getBlockIndex(this.block.id);
      const blocks = this.columns.flatMap((c) => c.blocks);
      blocks.forEach((b, k) => this.api.blocks.insert(b.type, b.data, {}, i + 1 + k, false));
      this.api.blocks.delete(i);
    }

    /** Шаблон колонок: лишние колонки сливаются в последнюю, новые добавляются пустыми. */
    async setLayout(widths) {
      await this.collect();
      const n = widths.length;
      while (this.columns.length < n) this.columns.push({ width: 0, blocks: [] });
      if (this.columns.length > n) {
        const extra = this.columns.splice(n).flatMap((c) => c.blocks);
        this.columns[n - 1].blocks.push(...extra);
      }
      this.columns.forEach((c, i) => { c.width = widths[i]; });
      this.remount();
    }

    build() {
      this.wrap.innerHTML = '';
      this.wrap.classList.toggle('single', this.columns.length === 1);
      this.holders = [];
      this.columns.forEach((c, i) => {
        if (i > 0) {
          const gap = document.createElement('div');
          gap.className = 'cols-gap';
          gap.innerHTML = '<i></i>';
          if (!this.readOnly) gap.addEventListener('mousedown', (e) => this.resize(e, i - 1));
          this.wrap.appendChild(gap);
        }
        const col = document.createElement('div');
        col.className = 'col';
        // Доля ширины — через flex-grow: колонки с промежутками всегда укладываются в ширину раздела.
        col.style.flex = `${c.width} 1 0px`;
        col.style.animationDelay = i * 60 + 'ms';
        const holder = document.createElement('div');
        holder.className = 'col-editor';
        // Editor.js родителя не следит за изменениями внутри — о них сообщает onChange вложенного редактора.
        holder.dataset.mutationFree = 'true';
        col.appendChild(holder);
        this.wrap.appendChild(col);
        this.holders.push(holder);
      });
      if (!this.readOnly) this.wrap.appendChild(this.bar());
    }

    rendered() {
      if (this.editors.length) return;
      this.mount();
    }

    mount() {
      const tools = typeof this.config.tools === 'function' ? this.config.tools() : this.config.tools;
      this.editors = this.columns.map((c, i) => {
        const ed = new EditorJS({
          holder: this.holders[i],
          tools,
          i18n: this.config.i18n,
          inlineToolbar: this.config.inlineToolbar,
          tunes: this.config.tunes,
          data: { blocks: c.blocks },
          readOnly: this.readOnly,
          minHeight: 0,
          placeholder: i === 0 && this.fresh ? (this.columns.length === 1 ? 'Раздел — «/» для блоков' : 'Колонка — «/» для блоков') : '',
          onChange: () => this.changed(),
        });
        ed.isReady.then(() => this.holders[i].classList.add('ready')).catch(() => {});
        ed.release = Editors.add(ed, this.holders[i]);
        return ed;
      });
      if (this.fresh && !this.readOnly) {
        this.editors[0].isReady.then(() => this.editors[0].caret.setToFirstBlock('start')).catch(() => {});
      }
      this.fresh = false;
    }

    changed() {
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.block?.dispatchChange(), 120);
    }

    async collect() {
      const out = await Promise.all(this.editors.map(async (ed, i) => {
        try { await ed.isReady; const d = await Editors.save(ed); return d.blocks; } catch (e) { if (this.readOnly) throw e; return this.columns[i].blocks; }
      }));
      out.forEach((blocks, i) => { this.columns[i].blocks = blocks; });
    }

    /** Перетаскивание промежутка: соседние колонки делят общую ширину. */
    resize(e, i) {
      e.preventDefault();
      const total = this.wrap.getBoundingClientRect().width;
      const a = this.columns[i], b = this.columns[i + 1];
      const pair = a.width + b.width, x0 = e.clientX, w0 = a.width;
      const cols = this.wrap.querySelectorAll(':scope > .col');
      const gap = e.currentTarget;
      gap.classList.add('drag');
      this.wrap.classList.add('resizing');
      document.body.classList.add('cols-resizing');
      const move = (ev) => {
        const w = Math.max(MIN, Math.min(pair - MIN, w0 + ((ev.clientX - x0) / total) * 100));
        a.width = w; b.width = pair - w;
        cols[i].style.flexGrow = a.width;
        cols[i + 1].style.flexGrow = b.width;
      };
      const up = () => {
        window.removeEventListener('mousemove', move);
        window.removeEventListener('mouseup', up);
        gap.classList.remove('drag');
        this.wrap.classList.remove('resizing');
        document.body.classList.remove('cols-resizing');
        this.block?.dispatchChange();
      };
      window.addEventListener('mousemove', move);
      window.addEventListener('mouseup', up);
    }

    /** Новое число колонок: лишние колонки сливаются в последнюю оставшуюся. */
    async setCount(n) {
      if (n === this.columns.length) return;
      await this.collect();
      if (n > this.columns.length) {
        while (this.columns.length < n) this.columns.push({ width: 100 / n, blocks: [] });
      } else {
        const extra = this.columns.splice(n).flatMap((c) => c.blocks);
        this.columns[n - 1].blocks.push(...extra);
      }
      this.columns.forEach((c) => { c.width = 100 / n; });
      this.remount();
    }

    async equalize() {
      this.columns.forEach((c) => { c.width = 100 / this.columns.length; });
      this.wrap.querySelectorAll(':scope > .col').forEach((col) => {
        col.style.flexGrow = 100 / this.columns.length;
      });
      this.block?.dispatchChange();
    }

    remount() {
      this.editors.forEach((ed) => { ed.release?.(); try { ed.destroy(); } catch (e) {} });
      this.editors = [];
      this.build();
      this.mount();
      this.block?.dispatchChange();
    }

    renderSettings() {
      const n = this.columns.length;
      const widths = this.columns.map((c) => c.width);
      return [
        ...LAYOUTS.map((l) => ({
          icon: layoutIcon(l.widths).replace('<svg ', '<svg width="17" height="17" '), title: l.title, isActive: sameLayout(widths, l.widths), closeOnActivate: true,
          onActivate: () => this.setLayout(l.widths),
        })),
        { icon: icons.columns, title: 'Выровнять ширину', closeOnActivate: true, onActivate: () => this.equalize() },
      ];
    }

    async save() {
      await this.collect();
      return { columns: this.columns.map((c) => ({ width: Math.round(c.width * 10) / 10, blocks: c.blocks })) };
    }

    validate() { return true; }

    destroy() {
      this.editors.forEach((ed) => { ed.release?.(); try { ed.destroy(); } catch (e) {} });
    }
  }

  window.SaturnColumns = { Columns, LAYOUTS, layoutIcon, insertSection };
})();
