// XLSX разбирается локально. В документ попадают только блоки и inline-разметка Artifact.
(() => {
  const { esc, Pop, Bridge } = window.SaturnUI;
  const MAX_BYTES = 10 * 1024 * 1024;
  let libraries;
  function loadLibraries() {
    if (!libraries) libraries = Promise.all(['vendor/exceljs.min.js', 'vendor/ssf.js'].map(src => new Promise((resolve, reject) => {
      const script = document.createElement('script'); script.src = src;
      script.onload = resolve; script.onerror = () => reject(new Error('Не удалось загрузить модуль импорта.'));
      document.head.appendChild(script);
    }))).catch(err => { libraries = null; throw err; });
    return libraries;
  }
  const palette = { gray: '8d8d8d', brown: 'a66c4c', orange: 'e8943a', yellow: 'd5b32d', green: '4e9b69', blue: '4b88d1', purple: '9467bd', pink: 'd575a5', red: 'd85858' };
  function themeColors(workbook) {
    const xml = workbook.model.themes?.theme1;
    if (!xml) return [];
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    const scheme = doc.getElementsByTagNameNS('*', 'clrScheme')[0];
    const order = ['lt1', 'dk1', 'lt2', 'dk2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'hlink', 'folHlink'];
    return order.map(name => {
      const el = scheme?.getElementsByTagNameNS('*', name)[0]?.firstElementChild;
      return el?.getAttribute('lastClr') || el?.getAttribute('val');
    });
  }
  function colorName(color, themes, background = false) {
    const indexed = ['000000','ffffff','ff0000','00ff00','0000ff','ffff00','ff00ff','00ffff'];
    let rgb = color?.argb?.slice(-6) || themes[color?.theme] || ((color?.indexed >= 0 && color.indexed < 16) ? indexed[color.indexed % 8] : null);
    if (!/^[\da-f]{6}$/i.test(rgb || '')) return null;
    let values = rgb.match(/../g).map(n => parseInt(n, 16));
    const tint = color?.tint || 0;
    values = values.map(v => tint < 0 ? v * (1 + tint) : v + (255 - v) * tint);
    if (Math.max(...values) - Math.min(...values) < 18) {
      if (background ? Math.min(...values) > 245 : Math.max(...values) < 45) return null;
      return 'gray';
    }
    // Сопоставляем оттенок, а не светлоту: светлая заливка Excel остаётся цветной.
    const normal = v => { const min = Math.min(...v), span = Math.max(...v) - min; return v.map(n => (n - min) / (span || 1)); };
    const wanted = normal(values);
    return Object.entries(palette).filter(([name]) => name !== 'gray').sort((a, b) => {
      const distance = hex => normal(hex.match(/../g).map(n => parseInt(n, 16))).reduce((sum, n, i) => sum + (n - wanted[i]) ** 2, 0);
      return distance(a[1]) - distance(b[1]);
    })[0][0];
  }
  function styled(text, font, themes) {
    let html = esc(text).replace(/\r\n?|\n/g, '<br>');
    if (font?.bold) html = `<b>${html}</b>`;
    if (font?.italic) html = `<i>${html}</i>`;
    if (font?.underline) html = `<u>${html}</u>`;
    if (font?.strike) html = `<s>${html}</s>`;
    if (/consolas|courier|menlo|monaco|monospace/i.test(font?.name || '')) html = `<code class="inline-code">${html}</code>`;
    const color = colorName(font?.color, themes);
    return color ? `<span class="sc-c-${color}">${html}</span>` : html;
  }
  function cellHTML(cell, themes) {
    if (cell.isMerged && cell.master.address !== cell.address) return '';
    let value = cell.value;
    if (value == null) return '';
    if (typeof value === 'object' && ('formula' in value || 'sharedFormula' in value)) {
      // ExcelJS не вычисляет формулы. При отсутствии кэша сохраняем саму формулу текстом.
      value = value.result ?? `=${cell.formula || value.formula || value.sharedFormula}`;
    }
    let html;
    if (value?.richText) html = value.richText.map(run => styled(run.text, { ...cell.font, ...run.font }, themes)).join('');
    else {
      let text;
      if (value instanceof Date) {
        const serial = (value.getTime() - Date.UTC(1899, 11, 30)) / 86400000;
        try { text = SSF.format((cell.numFmt || 'yyyy-mm-dd').replace(/([dmy])\.(?=[dmy])/gi, '$1"."'), serial); } catch { text = value.toISOString().slice(0, 10); }
      } else if (typeof value === 'number') {
        try { text = SSF.format(cell.numFmt || 'General', value); } catch { text = String(value); }
      } else if (typeof value === 'boolean') text = value ? 'TRUE' : 'FALSE';
      else text = typeof value === 'object' ? value.text ?? value.error ?? '' : String(value);
      html = styled(text, cell.font, themes);
      if (value?.hyperlink && /^(https?:\/\/|mailto:|tel:)/i.test(value.hyperlink)) html = `<a href="${esc(value.hyperlink)}">${html}</a>`;
    }
    const fill = cell.fill;
    const bg = fill?.type === 'pattern' && fill.pattern === 'solid' ? colorName(fill.fgColor, themes, true) : null;
    return bg ? `<mark class="sc-bg-${bg}">${html}</mark>` : html;
  }
  function point(address) {
    const m = /^\$?([A-Z]+)\$?(\d+)$/.exec(address);
    if (!m) throw new Error('Некорректный диапазон объединённых ячеек.');
    return { row: +m[2] - 1, col: [...m[1]].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1 };
  }
  function tableData(sheet, headings, themes) {
    let rows = 0, cols = 0;
    sheet.eachRow(row => row.eachCell(cell => { if (cell.value != null) { rows = Math.max(rows, cell.row); cols = Math.max(cols, cell.col); } }));
    const merges = (sheet.model.merges || []).map(range => {
      const [a, b = a] = range.split(':'); const start = point(a), end = point(b);
      rows = Math.max(rows, end.row + 1); cols = Math.max(cols, end.col + 1);
      return { ...start, rows: end.row - start.row + 1, cols: end.col - start.col + 1 };
    });
    if (!rows || !cols) throw new Error(`Лист «${sheet.name}» пуст.`);
    if (rows > 1000 || cols > 100 || rows * cols > 10000) throw new Error(`Лист «${sheet.name}» слишком большой: максимум 1000 строк, 100 столбцов и 10 000 ячеек. Разделите его на несколько листов.`);
    let size = 0;
    const content = Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (_, c) => {
      const html = cellHTML(sheet.getCell(r + 1, c + 1), themes); size += html.length;
      if (size > 2_000_000) throw new Error('В листе слишком много текста для одной таблицы.');
      return html;
    }));
    return { withHeadings: headings, content, merges, numberedColumns: [] };
  }
  async function read(buffer) {
    if (!buffer.byteLength || buffer.byteLength > MAX_BYTES) throw new Error('Выберите XLSX размером до 10 МБ.');
    await loadLibraries();
    const workbook = new ExcelJS.Workbook();
    try { await workbook.xlsx.load(buffer); } catch { throw new Error('Не удалось прочитать XLSX. Проверьте файл и снимите защиту паролем.'); }
    if (!workbook.worksheets.length) throw new Error('В книге нет листов.');
    return workbook;
  }
  function open(editor, anchor, afterId = null) {
    if (document.body.classList.contains('read-only')) return;
    const owner = editor.blocks.getBlockByIndex(0)?.holder.closest('.codex-editor');
    const available = () => owner?.isConnected && !document.body.classList.contains('read-only');
    const root = document.createElement('div'); root.className = 'sat-xlsx';
    root.innerHTML = '<strong>Импорт XLSX</strong><p>Лист станет редактируемой таблицей. Формулы — сохранёнными значениями, оформление — в стиле Artifact.</p><button type="button" class="xlsx-pick">Выбрать файл .xlsx</button><input type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" hidden><label hidden>Лист<select aria-label="Лист Excel"></select></label><label><input type="checkbox" class="xlsx-heading" checked> Первая строка — шапка</label><p class="xlsx-status" role="status"></p><button type="button" class="xlsx-insert" disabled>Вставить таблицу</button>';
    let closed = false, workbook, request = 0;
    const pop = new Pop(anchor, root, { width: 340, onClose: () => { closed = true; } });
    const pick = root.querySelector('.xlsx-pick'), input = root.querySelector('input[type=file]');
    const select = root.querySelector('select'), insert = root.querySelector('.xlsx-insert'), status = root.querySelector('.xlsx-status');
    const load = async (buffer, name) => {
      const current = ++request;
      insert.disabled = true; workbook = null; status.textContent = 'Читаем файл…';
      try {
        const result = await read(buffer);
        if (closed || current !== request || !available()) return;
        workbook = result; select.replaceChildren(...workbook.worksheets.map(sheet => new Option(sheet.name, String(sheet.id))));
        select.parentElement.hidden = false; status.textContent = name; insert.disabled = false;
      } catch (err) { if (current === request) status.textContent = err.message; }
    };
    pick.addEventListener('click', async () => {
      if (window.SaturnNativeXlsx) {
        const file = await Bridge.request({ type: 'pickXlsx' }, 600000);
        if (!file || closed) return;
        if (file.error) { ++request; workbook = null; insert.disabled = true; status.textContent = file.error; return; }
        await load(Uint8Array.from(atob(file.base64), c => c.charCodeAt(0)), file.name);
      } else input.click();
    });
    input.addEventListener('change', async () => {
      const file = input.files[0]; if (!file) return;
      ++request; workbook = null; insert.disabled = true;
      if (!/\.xlsx$/i.test(file.name) || file.size > MAX_BYTES) { status.textContent = 'Выберите файл .xlsx размером до 10 МБ.'; return; }
      try { await load(await file.arrayBuffer(), file.name); } catch { status.textContent = 'Не удалось прочитать файл.'; }
    });
    insert.addEventListener('click', async () => {
      if (!workbook || !available()) return;
      insert.disabled = true;
      try {
        const data = tableData(workbook.getWorksheet(+select.value), root.querySelector('.xlsx-heading').checked, themeColors(workbook));
        await Bridge.history?.capture();
        if (closed || !available()) return;
        const index = afterId ? editor.blocks.getBlockIndex(afterId) + 1 : editor.blocks.getBlocksCount();
        editor.blocks.insert('table', data, {}, index, true);
        await Bridge.history?.capture();
        await Bridge.saveNow?.();
        pop.close();
      } catch (err) { status.textContent = err.message; insert.disabled = false; }
    });
    return pop;
  }
  window.SaturnXlsx = { open, read, tableData, themeColors };
})();
