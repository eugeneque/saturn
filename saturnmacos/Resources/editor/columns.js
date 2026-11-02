// Колонки как в Notion: блок, внутри которого 2–4 колонки, у каждой свой редактор со всеми блоками.
// Ширину колонок меняют, перетаскивая промежуток между ними.
(function () {
  const { icons, Editors } = window.SaturnUI;
  const MIN = 12; // минимальная ширина колонки, %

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
      if (!cols || !cols.length) {
        const n = Math.max(2, Math.min(4, data.count || 2));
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

    build() {
      this.wrap.innerHTML = '';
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
        col.style.flexBasis = c.width + '%';
        col.style.animationDelay = i * 60 + 'ms';
        const holder = document.createElement('div');
        holder.className = 'col-editor';
        // Editor.js родителя не следит за изменениями внутри — о них сообщает onChange вложенного редактора.
        holder.dataset.mutationFree = 'true';
        col.appendChild(holder);
        this.wrap.appendChild(col);
        this.holders.push(holder);
      });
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
          data: { blocks: c.blocks },
          readOnly: this.readOnly,
          minHeight: 0,
          placeholder: i === 0 && this.fresh ? 'Колонка — «/» для блоков' : '',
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
        try { await ed.isReady; const d = await ed.save(); return d.blocks; } catch (e) { return this.columns[i].blocks; }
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
        cols[i].style.flexBasis = a.width + '%';
        cols[i + 1].style.flexBasis = b.width + '%';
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
        col.animate([{ flexBasis: col.style.flexBasis }, { flexBasis: 100 / this.columns.length + '%' }], { duration: 260, easing: 'cubic-bezier(.2,.8,.2,1)' });
        col.style.flexBasis = 100 / this.columns.length + '%';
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
      return [
        ...[2, 3, 4].map((k) => ({
          icon: toolIcon(k), title: `${k} колонки`, isActive: n === k, closeOnActivate: true,
          onActivate: () => this.setCount(k),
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

  window.SaturnColumns = { Columns };
})();
