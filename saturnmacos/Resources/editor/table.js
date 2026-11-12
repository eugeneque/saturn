// Расширение стандартной таблицы: прямоугольные объединения и нумерованные столбцы.
(() => {
  class SaturnTable extends Table {
    constructor(options) {
      super(options);
      const data = options.data || {};
      this.merges = Array.isArray(data.merges) ? data.merges.map(m => ({ ...m })) : [];
      this.numberedColumns = Array.isArray(data.numberedColumns) ? [...data.numberedColumns] : [];
      this.stickyHeadings = data.stickyHeadings !== false;
    }
    render() {
      this.stopStickyHeadings?.();
      const container = super.render();
      const table = this.table;
      const grid = table.table;
      this.anchor = null;
      this.selection = null;
      // Инструменты строк и колонок используют реальные границы ячеек общей сетки.
      table.getHoveredCell = e => {
        const cell = document.elementFromPoint(e.clientX, e.clientY)?.closest('.tc-cell');
        if (!cell || !grid.contains(cell)) return { row: table.hoveredRow, column: table.hoveredColumn };
        return { row: [...grid.children].indexOf(cell.parentElement) + 1, column: [...cell.parentElement.children].indexOf(cell) + 1 };
      };
      table.updateToolboxesPosition = (row = table.hoveredRow, col = table.hoveredColumn) => {
        if (!table.isColumnMenuShowing && col > 0 && col <= table.numberOfColumns)
          table.toolboxColumn.show(() => ({ left: `calc((100% - var(--cell-size)) / (${table.numberOfColumns} * 2) * (1 + (${col} - 1) * 2))` }));
        if (!table.isRowMenuShowing && row > 0 && row <= table.numberOfRows) {
          const cell = [...table.getRow(row).children].find(c => c.style.display !== 'none');
          if (cell) table.toolboxRow.show(() => ({ top: `${cell.getBoundingClientRect().top - grid.getBoundingClientRect().top + cell.getBoundingClientRect().height / 2}px` }));
        }
      };
      const setHeadings = table.setHeadingsSetting.bind(table);
      table.setHeadingsSetting = value => { this.data.withHeadings = !!value; setHeadings(value); this.paint(); this.changed(); };
      // Сохраняем геометрию при вставке и удалении строк и столбцов.
      for (const [method, axis, adding] of [['addRow', 'row', true], ['deleteRow', 'row', false], ['addColumn', 'col', true], ['deleteColumn', 'col', false]]) {
        const original = table[method].bind(table);
        table[method] = (index, ...args) => {
          if (method === 'addColumn' && index === 1 && this.numberedColumns.includes(0)) index = 2;
          const before = axis === 'row' ? table.numberOfRows : table.numberOfColumns;
          const at = index > 0 && index <= before ? index - 1 : before;
          // При удалении начала объединения переносим содержимое в следующую ячейку.
          if (!adding) for (const m of this.merges) {
            const start = m[axis], size = axis === 'row' ? 'rows' : 'cols';
            if (at === start && m[size] > 1) {
              const from = table.getCell(m.row + 1, m.col + 1);
              const to = table.getCell(m.row + 1 + (axis === 'row' ? 1 : 0), m.col + 1 + (axis === 'col' ? 1 : 0));
              if (from && to) to.innerHTML = from.innerHTML;
            }
          }
          const result = original(index, ...args);
          const after = axis === 'row' ? table.numberOfRows : table.numberOfColumns;
          if (before === after) return result;
          const size = axis === 'row' ? 'rows' : 'cols';
          for (const m of this.merges) {
            if (adding) { if (at <= m[axis]) m[axis]++; else if (at < m[axis] + m[size]) m[size]++; }
            else if (at < m[axis]) m[axis]--; else if (at < m[axis] + m[size]) m[size]--;
          }
          this.merges = this.merges.filter(m => m.rows > 0 && m.cols > 0 && m.rows * m.cols > 1);
          if (axis === 'col') this.numberedColumns = this.numberedColumns.flatMap(c => adding ? [c >= at ? c + 1 : c] : c === at ? [] : [c > at ? c - 1 : c]);
          this.selection = this.anchor = null;
          this.paint();
          this.changed();
          return result;
        };
      }
      if (!this.readOnly) {
        const bar = document.createElement('div');
        bar.className = 'sat-table-actions';
        const button = document.createElement('button');
        button.type = 'button'; button.className = 'sat-table-menu';
        button.setAttribute('aria-label', 'Параметры таблицы');
        button.title = 'Параметры таблицы';
        button.setAttribute('aria-haspopup', 'menu');
        button.innerHTML = window.SaturnUI.icons.dots;
        bar.appendChild(button); container.prepend(bar);
        button.addEventListener('mousedown', e => e.preventDefault());
        button.addEventListener('click', () => this.openMenu(button));

        const headers = document.createElement('div');
        headers.className = 'sat-table-columns';
        table.wrapper.prepend(headers);
        this.headers = headers;
        const pointAt = (x, y) => {
          const cell = document.elementFromPoint(x, y)?.closest('.tc-cell');
          if (!cell || !grid.contains(cell)) return null;
          return { row: [...grid.children].indexOf(cell.parentElement), col: [...cell.parentElement.children].indexOf(cell) };
        };
        const select = (a, b) => {
          let top = Math.min(a.row, b.row), left = Math.min(a.col, b.col);
          let bottom = Math.max(a.row, b.row), right = Math.max(a.col, b.col);
          // Диапазон всегда включает объединённые ячейки целиком.
          let expanded;
          do {
            expanded = false;
            for (const m of this.merges) if (m.row <= bottom && m.row + m.rows - 1 >= top && m.col <= right && m.col + m.cols - 1 >= left) {
              const next = [Math.min(top, m.row), Math.min(left, m.col), Math.max(bottom, m.row + m.rows - 1), Math.max(right, m.col + m.cols - 1)];
              if (next[0] !== top || next[1] !== left || next[2] !== bottom || next[3] !== right) { [top, left, bottom, right] = next; expanded = true; }
            }
          } while (expanded);
          this.selection = { row: top, col: left, rows: bottom - top + 1, cols: right - left + 1 };
          this.paint();
        };
        grid.addEventListener('mousedown', e => {
          if (e.button !== 0) return;
          const start = pointAt(e.clientX, e.clientY); if (!start) return;
          this.anchor = start; select(start, start);
          let dragging = false;
          const move = ev => {
            const end = pointAt(ev.clientX, ev.clientY);
            if (!end || (!dragging && end.row === start.row && end.col === start.col)) return;
            dragging = true; ev.preventDefault(); window.getSelection()?.removeAllRanges(); select(start, end);
          };
          const up = () => { document.removeEventListener('mousemove', move); document.removeEventListener('mouseup', up); };
          document.addEventListener('mousemove', move); document.addEventListener('mouseup', up);
        });
        grid.addEventListener('contextmenu', e => {
          const point = pointAt(e.clientX, e.clientY); if (!point) return;
          e.preventDefault();
          const s = this.selection;
          if (!s || point.row < s.row || point.row >= s.row + s.rows || point.col < s.col || point.col >= s.col + s.cols) select(point, point);
          this.openMenu({ left: e.clientX, right: e.clientX, top: e.clientY, bottom: e.clientY, width: 0, height: 0 });
        });
        headers.addEventListener('mousedown', e => {
          const header = e.target.closest('[data-col]'); if (!header || e.button !== 0) return;
          e.preventDefault(); const col = Number(header.dataset.col);
          const choose = end => select({ row: 0, col }, { row: table.numberOfRows - 1, col: end });
          choose(col);
          const move = ev => { const h = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('[data-col]'); if (h && headers.contains(h)) choose(Number(h.dataset.col)); };
          const up = () => { document.removeEventListener('mousemove', move); document.removeEventListener('mouseup', up); };
          document.addEventListener('mousemove', move); document.addEventListener('mouseup', up);
        });
      }
      // Только лишняя ширина прокручивается внутри таблицы; высоту определяют все её строки.
      const viewport = document.createElement('div');
      viewport.className = 'sat-table-viewport';
      viewport.tabIndex = 0;
      viewport.setAttribute('role', 'region');
      viewport.setAttribute('aria-label', 'Таблица — прокрутка столбцов');
      table.wrapper.before(viewport);
      viewport.appendChild(table.wrapper);
      this.paint();
      this.watchStickyHeadings();
      return container;
    }
    // Настройки таблицы доступны в одном месте — через меню «⋯».
    renderSettings() { return []; }
    watchStickyHeadings() {
      const update = () => {
        this.stickyFrame = null;
        const grid = this.table.table;
        if (!grid.isConnected) return;
        const cells = [...(grid.firstElementChild?.children || [])].filter(cell => cell.style.display !== 'none');
        const bounds = grid.getBoundingClientRect();
        const height = Math.max(0, ...cells.map(cell => cell.getBoundingClientRect().height));
        // overflow-x создаёт собственный scroll-контейнер и мешает position: sticky.
        // Перемещаем исходные ячейки внутри сетки: ширина, объединения и редактирование сохраняются.
        const offset = this.data.withHeadings && this.stickyHeadings
          ? Math.max(0, Math.min(-bounds.top - grid.clientTop, bounds.height - grid.clientTop - height)) : 0;
        grid.style.setProperty('--sat-heading-offset', `${offset}px`);
        grid.classList.toggle('sat-headings-pinned', offset > 0);
      };
      this.scheduleStickyHeadings = () => {
        if (this.stickyFrame == null) this.stickyFrame = requestAnimationFrame(update);
      };
      const schedule = this.scheduleStickyHeadings;
      window.addEventListener('scroll', schedule, true);
      window.addEventListener('resize', schedule);
      const resize = new ResizeObserver(schedule);
      resize.observe(this.table.table);
      resize.observe(document.querySelector('.page') || this.container);
      this.stopStickyHeadings = () => {
        window.removeEventListener('scroll', schedule, true);
        window.removeEventListener('resize', schedule);
        resize.disconnect();
        cancelAnimationFrame(this.stickyFrame);
        this.stickyFrame = null;
      };
      schedule();
    }
    destroy() {
      this.stopStickyHeadings?.();
      super.destroy();
    }
    openMenu(anchor) {
      const { menu, icons } = window.SaturnUI;
      const s = this.selection;
      const merged = s && this.merges.some(m => m.row < s.row + s.rows && m.row + m.rows > s.row && m.col < s.col + s.cols && m.col + m.cols > s.col);
      const numbered = s && s.cols === 1 && this.numberedColumns.includes(s.col);
      const row = (s?.row ?? 0) + 1, col = (s?.col ?? 0) + 1;
      const change = action => async () => {
        await window.SaturnUI.Bridge.history?.capture();
        if (this.container.isConnected) action();
      };
      menu(anchor, [
        { header: 'Параметры таблицы' },
        { label: 'Строка заголовков', checkbox: true, checked: this.data.withHeadings, onClick: change(() => this.table.setHeadingsSetting(!this.data.withHeadings)) },
        { label: 'Закреплять заголовки', checkbox: true, checked: this.stickyHeadings, onClick: change(() => {
          this.stickyHeadings = !this.stickyHeadings; this.paint(); this.changed();
        }) },
        { label: this.data.stretched ? 'Стандартный' : 'Расширенный', icon: icons.columns, onClick: () => {
          this.data.stretched = !this.data.stretched; this.block.stretched = this.data.stretched;
          this.paint(); this.changed();
        } },
        { sep: true },
        { header: 'Ячейки' },
        { label: merged ? 'Разделить ячейки' : 'Объединить ячейки', icon: icons.columns, hint: !merged && (!s || s.rows * s.cols < 2) ? 'Выделите ячейки' : '', onClick: () => merged ? this.split() : this.merge() },
        { label: numbered ? 'Убрать нумерацию' : 'Нумерованный столбец', icon: icons.database, onClick: () => {
          if (numbered) this.numberedColumns = this.numberedColumns.filter(c => c !== s.col);
          else if (!this.numberedColumns.includes(0)) { const before = this.table.numberOfColumns; this.table.addColumn(1); if (this.table.numberOfColumns > before) this.numberedColumns.push(0); }
          this.paint(); this.changed();
        } },
        { sep: true }, { header: 'Строки и столбцы' },
        { label: 'Добавить строку выше', icon: icons.plus, onClick: () => this.table.addRow(row) },
        { label: 'Добавить строку ниже', icon: icons.plus, onClick: () => this.table.addRow(row + 1) },
        { label: 'Добавить столбец слева', icon: icons.plus, onClick: () => this.table.addColumn(col) },
        { label: 'Добавить столбец справа', icon: icons.plus, onClick: () => this.table.addColumn(col + 1) },
        this.table.numberOfRows > 1 && { label: 'Удалить строку', icon: icons.trash, danger: true, onClick: () => this.table.deleteRow(row) },
        this.table.numberOfColumns > 1 && { label: 'Удалить столбец', icon: icons.trash, danger: true, onClick: () => this.table.deleteColumn(col) },
      ], { width: 240 });
    }
    changed() { this.table.table.dispatchEvent(new Event('input', { bubbles: true })); }
    paint() {
      const t = this.table, grid = t.table, rows = t.numberOfRows, cols = t.numberOfColumns;
      this.merges = this.merges.filter(m => Number.isInteger(m.row) && Number.isInteger(m.col) && Number.isInteger(m.rows) && Number.isInteger(m.cols) && m.row >= 0 && m.col >= 0 && m.rows > 0 && m.cols > 0 && m.row + m.rows <= rows && m.col + m.cols <= cols);
      this.container.classList.toggle('sat-table-expanded', !!this.data.stretched);
      this.container.classList.toggle('sat-table-wide', cols >= 6);
      t.wrapper.style.minWidth = `${cols * 140 + (this.readOnly ? 0 : 34)}px`;
      grid.classList.add('sat-merged-table');
      grid.style.gridTemplateColumns = `repeat(${cols}, minmax(10px, 1fr))`;
      if (this.headers && this.headers.childElementCount !== cols) {
        this.headers.style.gridTemplateColumns = `repeat(${cols}, minmax(10px, 1fr))`;
        this.headers.replaceChildren(...Array.from({ length: cols }, (_, col) => {
          const b = document.createElement('button'); b.type = 'button'; b.dataset.col = col;
          b.title = 'Выделить столбец'; b.setAttribute('aria-label', `Выделить столбец ${col + 1}`); return b;
        }));
      }
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
        const cell = t.getCell(r + 1, c + 1); if (!cell) continue;
        cell.style.gridRow = `${r + 1}`; cell.style.gridColumn = `${c + 1}`; cell.style.display = '';
        cell.classList.toggle('sat-cell-selected', !!this.selection && r >= this.selection.row && r < this.selection.row + this.selection.rows && c >= this.selection.col && c < this.selection.col + this.selection.cols);
        const numbered = this.numberedColumns.includes(c);
        cell.dataset.commentable = String(!numbered);
        if (numbered) { const value = r === 0 && this.data.withHeadings ? '№' : String(r + (this.data.withHeadings ? 0 : 1)); if (cell.innerHTML !== value) cell.innerHTML = value; }
        const editable = String(!this.readOnly && !numbered); if (cell.contentEditable !== editable) cell.contentEditable = editable;
      }
      for (const m of this.merges) for (let r = m.row; r < m.row + m.rows; r++) for (let c = m.col; c < m.col + m.cols; c++) {
        const cell = t.getCell(r + 1, c + 1);
        if (r === m.row && c === m.col) { cell.style.gridRow = `${r + 1} / span ${m.rows}`; cell.style.gridColumn = `${c + 1} / span ${m.cols}`; }
        else cell.style.display = 'none';
      }
      this.scheduleStickyHeadings?.();
    }
    merge() {
      const s = this.selection; if (!s || s.rows * s.cols < 2) return;
      const overlaps = m => m.row < s.row + s.rows && m.row + m.rows > s.row && m.col < s.col + s.cols && m.col + m.cols > s.col;
      if (this.merges.some(overlaps) || this.numberedColumns.some(c => c >= s.col && c < s.col + s.cols)) return;
      const cells = [];
      for (let r = s.row; r < s.row + s.rows; r++) for (let c = s.col; c < s.col + s.cols; c++) cells.push(this.table.getCell(r + 1, c + 1));
      const content = cells.map(c => c.innerHTML).filter(html => { const div = document.createElement('div'); div.innerHTML = html; return div.textContent.trim() || div.querySelector('img'); });
      cells.forEach(c => { c.innerHTML = ''; });
      cells[0].innerHTML = content.join('<br>');
      this.merges.push({ ...s }); this.paint(); this.changed();
    }
    split() {
      const s = this.selection; if (!s) return;
      this.merges = this.merges.filter(m => !(m.row < s.row + s.rows && m.row + m.rows > s.row && m.col < s.col + s.cols && m.col + m.cols > s.col));
      this.paint(); this.changed();
    }
    save() {
      // Пустые строки тоже значимы для координат объединений и нумерации.
      const content = Array.from({ length: this.table.numberOfRows }, (_, r) => Array.from({ length: this.table.numberOfColumns }, (_, c) => this.table.getCell(r + 1, c + 1).innerHTML));
      return { withHeadings: this.data.withHeadings, stickyHeadings: this.stickyHeadings, stretched: this.data.stretched, content, merges: this.merges, numberedColumns: this.numberedColumns };
    }
  }
  window.SaturnTable = SaturnTable;
})();
