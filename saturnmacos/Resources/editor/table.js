// Расширение стандартной таблицы: прямоугольные объединения и нумерованные столбцы.
(() => {
  class SaturnTable extends Table {
    constructor(options) {
      super(options);
      const data = options.data || {};
      this.merges = Array.isArray(data.merges) ? data.merges.map(m => ({ ...m })) : [];
      this.numberedColumns = Array.isArray(data.numberedColumns) ? [...data.numberedColumns] : [];
    }
    render() {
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
      table.setHeadingsSetting = value => { setHeadings(value); this.paint(); };
      // Сохраняем геометрию при вставке и удалении строк и столбцов.
      for (const [method, axis, adding] of [['addRow', 'row', true], ['deleteRow', 'row', false], ['addColumn', 'col', true], ['deleteColumn', 'col', false]]) {
        const original = table[method].bind(table);
        table[method] = (index, ...args) => {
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
        bar.innerHTML = '<span>Выделите ячейки: нажмите первую, затем последнюю с Shift</span><button type="button" data-action="merge">Объединить</button><button type="button" data-action="split">Разделить</button><button type="button" data-action="number">Нумерованный столбец</button><button type="button" data-action="unnumber">Убрать нумерацию</button>';
        container.prepend(bar);
        bar.addEventListener('mousedown', e => e.preventDefault());
        bar.addEventListener('click', e => {
          const action = e.target.dataset.action;
          if (action === 'merge') this.merge();
          if (action === 'split') this.split();
          if (action === 'unnumber' && this.selection) { this.numberedColumns = this.numberedColumns.filter(c => c !== this.selection.col); this.paint(); this.changed(); }
          if (action === 'number') {
            table.addColumn();
            const col = table.numberOfColumns - 1;
            this.numberedColumns.push(col);
            this.paint(); this.changed();
          }
        });
        grid.addEventListener('mousedown', e => {
          const cell = e.target.closest('.tc-cell');
          if (!cell || !grid.contains(cell)) return;
          const row = cell.parentElement;
          const point = { row: [...grid.children].indexOf(row), col: [...row.children].indexOf(cell) };
          if (e.shiftKey && this.anchor) {
            e.preventDefault();
            this.selection = { row: Math.min(point.row, this.anchor.row), col: Math.min(point.col, this.anchor.col), rows: Math.abs(point.row - this.anchor.row) + 1, cols: Math.abs(point.col - this.anchor.col) + 1 };
          } else { this.anchor = point; this.selection = { ...point, rows: 1, cols: 1 }; }
          this.paint();
        });
      }
      this.paint();
      return container;
    }
    changed() { this.table.table.dispatchEvent(new Event('input', { bubbles: true })); }
    paint() {
      const t = this.table, grid = t.table, rows = t.numberOfRows, cols = t.numberOfColumns;
      this.merges = this.merges.filter(m => Number.isInteger(m.row) && Number.isInteger(m.col) && Number.isInteger(m.rows) && Number.isInteger(m.cols) && m.row >= 0 && m.col >= 0 && m.rows > 0 && m.cols > 0 && m.row + m.rows <= rows && m.col + m.cols <= cols);
      grid.classList.add('sat-merged-table');
      grid.style.gridTemplateColumns = `repeat(${cols}, minmax(10px, 1fr))`;
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
        const cell = t.getCell(r + 1, c + 1); if (!cell) continue;
        cell.style.gridRow = `${r + 1}`; cell.style.gridColumn = `${c + 1}`; cell.style.display = '';
        cell.classList.toggle('sat-cell-selected', !!this.selection && r >= this.selection.row && r < this.selection.row + this.selection.rows && c >= this.selection.col && c < this.selection.col + this.selection.cols);
        const numbered = this.numberedColumns.includes(c);
        if (numbered) { cell.innerHTML = r === 0 && this.data.withHeadings ? '№' : String(r + (this.data.withHeadings ? 0 : 1)); cell.contentEditable = 'false'; }
        else cell.contentEditable = String(!this.readOnly);
      }
      for (const m of this.merges) for (let r = m.row; r < m.row + m.rows; r++) for (let c = m.col; c < m.col + m.cols; c++) {
        const cell = t.getCell(r + 1, c + 1);
        if (r === m.row && c === m.col) { cell.style.gridRow = `${r + 1} / span ${m.rows}`; cell.style.gridColumn = `${c + 1} / span ${m.cols}`; }
        else cell.style.display = 'none';
      }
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
      return { withHeadings: this.data.withHeadings, stretched: this.data.stretched, content, merges: this.merges, numberedColumns: this.numberedColumns };
    }
  }
  window.SaturnTable = SaturnTable;
})();
