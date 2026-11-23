// Даты в тексте страницы: Artifact находит их (DateDetector.swift), сверяет с календарём и подсвечивает свободные.
// При наведении — карточка: что в этот день в календаре и «Добавить в календарь» (событие со ссылкой на страницу и задачами).
// Подсветка — CSS Custom Highlight API: разметка страницы не меняется и в сохранённый текст ничего не попадает.
(function () {
  const UI = window.SaturnUI;
  const supported = typeof Highlight === 'function' && !!window.CSS?.highlights;
  let enabled = false;
  let timer = null;
  let round = 0;
  let marks = [];      // { range, state, label, ... }
  let card = null;
  let shown = null;    // метка, для которой открыта карточка
  let hideTimer = null;
  let fallback = null; // слой подчёркиваний, если Highlight API нет

  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };

  /** Поля, где пишут текст: абзацы, заголовки, пункты списков, ячейки. Обёртки с полями внутри — пропускаем. */
  function fields() {
    return [...document.querySelectorAll('#editor [contenteditable="true"]')]
      .filter((f) => !f.querySelector('[contenteditable="true"]') && !f.closest('.db-bar'));
  }

  function configure(on) {
    enabled = !!on;
    if (!enabled) clear(); else schedule(50);
  }

  function schedule(delay = 650) {
    if (!enabled) return;
    clearTimeout(timer);
    timer = setTimeout(scan, delay);
  }

  async function scan() {
    const list = fields();
    const texts = list.map((f) => f.textContent || '');
    if (!texts.some((t) => /\d|завтра|сегодня|через|понедельник|вторник|сред|четверг|пятниц|суббот|воскресен/i.test(t))) { paint([]); return; }
    const mine = ++round;
    const found = await UI.Bridge.request({ type: 'dates', texts }, 8000);
    if (mine !== round || !Array.isArray(found)) return;
    const next = [];
    for (const m of found) {
      const field = list[m.i];
      if (!field?.isConnected) continue;
      const range = rangeAt(field, m.from, m.to);
      if (range) next.push(Object.assign({}, m, { range, field }));
    }
    paint(next);
  }

  /** Смещения в тексте поля → Range по текстовым узлам. */
  function rangeAt(root, from, to) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let pos = 0, start = null, node;
    const range = document.createRange();
    while ((node = walker.nextNode())) {
      const len = node.nodeValue.length;
      if (!start && from <= pos + len) { range.setStart(node, from - pos); start = node; }
      if (start && to <= pos + len) { range.setEnd(node, to - pos); return range; }
      pos += len;
    }
    return null;
  }

  function paint(next) {
    marks = next;
    if (supported) {
      for (const state of ['free', 'busy', 'linked']) {
        const ranges = marks.filter((m) => m.state === state).map((m) => m.range);
        if (ranges.length) CSS.highlights.set('sat-date-' + state, new Highlight(...ranges)); else CSS.highlights.delete('sat-date-' + state);
      }
    } else {
      drawFallback();
    }
    if (shown && !marks.some((m) => same(m, shown))) hide(true);
  }

  function clear() { round++; paint([]); }

  /** Без Highlight API — подчёркивания отдельным слоем поверх текста. */
  function drawFallback() {
    fallback?.remove();
    fallback = el('div', 'sd-layer');
    for (const m of marks) {
      if (m.state === 'busy') continue;
      for (const r of m.range.getClientRects()) {
        const u = el('div', 'sd-under sd-' + m.state);
        Object.assign(u.style, { left: r.left + scrollX + 'px', top: r.top + scrollY + 'px', width: r.width + 'px', height: r.height + 'px' });
        fallback.appendChild(u);
      }
    }
    document.body.appendChild(fallback);
  }

  const same = (a, b) => a.i === b.i && a.from === b.from && a.to === b.to;

  function hit(x, y) {
    for (const m of marks) {
      for (const r of m.range.getClientRects()) {
        if (x >= r.left - 1 && x <= r.right + 1 && y >= r.top - 2 && y <= r.bottom + 2) return { m, r };
      }
    }
    return null;
  }

  let pending = false;
  document.addEventListener('mousemove', (e) => {
    if (!marks.length || pending) return;
    pending = true;
    requestAnimationFrame(() => {
      pending = false;
      if (card?.contains(e.target)) { clearTimeout(hideTimer); return; }
      const h = hit(e.clientX, e.clientY);
      if (h) { clearTimeout(hideTimer); if (!shown || !same(shown, h.m)) show(h.m, h.r); }
      else if (shown) { clearTimeout(hideTimer); hideTimer = setTimeout(() => hide(), 260); }
    });
  });
  // Клик по дате тоже открывает карточку — курсор может просто стоять на месте.
  document.addEventListener('click', (e) => {
    if (!marks.length || card?.contains(e.target)) return;
    const h = hit(e.clientX, e.clientY);
    if (h && (!shown || !same(shown, h.m))) { clearTimeout(hideTimer); show(h.m, h.r); }
  }, true);
  window.addEventListener('resize', () => { if (!supported) drawFallback(); hide(true); });
  // Закрываем только при прокрутке страницы или блока с датой: меню Editor.js прокручивают свои списки сами.
  document.addEventListener('scroll', (e) => {
    if (shown && (e.target === document || e.target.contains?.(shown.field))) hide(true);
  }, true);

  function show(m, rect) {
    hide(true);
    shown = m;
    card = el('div', 'sd-card sd-' + m.state);
    const head = el('div', 'sd-head');
    head.appendChild(el('span', 'sd-dot'));
    head.appendChild(el('span', 'sd-when', m.label));
    card.appendChild(head);

    const note = {
      free: 'В календаре свободно',
      busy: m.hasTime ? 'В это время уже занято' : 'В этот день уже есть события',
      linked: 'Событие уже создано из этой страницы',
    }[m.state];
    card.appendChild(el('div', 'sd-note', note));
    if (m.events?.length) {
      const list = el('div', 'sd-events');
      for (const ev of m.events.slice(0, 3)) {
        const row = el('div', 'sd-event');
        row.appendChild(el('span', 'sd-time', ev.time));
        row.appendChild(el('span', 'sd-title', ev.title));
        if (ev.page) { row.classList.add('sd-link'); row.title = 'Открыть страницу события'; row.addEventListener('click', () => UI.Bridge.openPage(ev.page)); }
        list.appendChild(row);
      }
      if (m.events.length > 3) list.appendChild(el('div', 'sd-more', 'и ещё ' + (m.events.length - 3)));
      card.appendChild(list);
    }

    const actions = el('div', 'sd-actions');
    if (m.state !== 'linked') {
      const add = el('button', 'sd-primary', m.ai ? 'В календарь + задачи' : 'Добавить в календарь');
      add.type = 'button';
      add.addEventListener('click', () => {
        const block = m.field.closest('.ce-block');
        UI.Bridge.post({ type: 'dateAdd', start: m.start, end: m.end ?? null, hasTime: !!m.hasTime, text: m.text,
          context: (m.field.textContent || '').trim(), around: around(m.field), blockId: block?.dataset.id || '' });
        hide(true);
      });
      actions.appendChild(add);
    }
    const open = el('button', 'sd-quiet', 'Календарь');
    open.type = 'button';
    open.addEventListener('click', () => { UI.Bridge.post({ type: 'openCalendar' }); hide(true); });
    actions.appendChild(open);
    card.appendChild(actions);

    document.body.appendChild(card);
    const w = card.offsetWidth, hgt = card.offsetHeight;
    let left = Math.min(rect.left, innerWidth - w - 12);
    let top = rect.bottom + 6;
    if (top + hgt > innerHeight - 8) top = rect.top - hgt - 6;
    card.style.left = Math.max(8, left) + 'px';
    card.style.top = top + 'px';
    requestAnimationFrame(() => card?.classList.add('open'));
    card.addEventListener('mouseleave', () => { hideTimer = setTimeout(() => hide(), 260); });
    card.addEventListener('mouseenter', () => clearTimeout(hideTimer));
  }

  function hide(now) {
    clearTimeout(hideTimer);
    shown = null;
    if (!card) return;
    const c = card;
    card = null;
    if (now) { c.remove(); return; }
    c.classList.remove('open');
    setTimeout(() => c.remove(), 150);
  }

  /** Соседние абзацы — чтобы модель поняла, о чём речь (задачи она берёт только из абзаца с датой). */
  function around(field) {
    const block = field.closest('.ce-block');
    const all = [...document.querySelectorAll('#editor > .codex-editor > .codex-editor__redactor > .ce-block')];
    const i = all.indexOf(block);
    if (i < 0) return '';
    return [...all.slice(Math.max(0, i - 2), i), ...all.slice(i + 1, i + 3)]
      .map((b) => b.innerText.trim()).filter(Boolean).join('\n').slice(0, 1600);
  }

  /** Задачи от модели — чек-листом сразу после абзаца с датой. */
  async function insertTodos(editor, blockId, items) {
    if (!editor || !items?.length) return;
    await editor.isReady;
    let index = blockId ? editor.blocks.getBlockIndex(blockId) : -1;
    if (index == null || index < 0) index = editor.blocks.getBlocksCount() - 1;
    const data = { style: 'checklist', meta: {}, items: items.map((content) => ({ content, meta: { checked: false }, items: [] })) };
    editor.blocks.insert('list', data, {}, index + 1, false);
    schedule(300);
  }

  window.SaturnDates = { configure, schedule, insertTodos, refresh: () => schedule(50) };
})();
