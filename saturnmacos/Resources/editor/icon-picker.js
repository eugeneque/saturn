// Выбор значка страницы: эмодзи по разделам, поиск по-русски и по-английски, недавние, случайная и оттенок кожи.
(function () {
  const { esc, Pop, Pages } = window.SaturnUI;
  const { groups, list } = window.SaturnEmoji;

  const COLS = 12;
  const RECENT_KEY = 'saturn.icon.recent';
  const TONE_KEY = 'saturn.icon.tone';
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} },
  };

  const svg = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
  // Значки разделов в нижней полосе: недавние, затем по порядку groups.
  const SECTION_ICONS = [
    svg('<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>'),
    svg('<circle cx="12" cy="12" r="8.5"/><path d="M8.5 14.5c.9 1.2 2 1.8 3.5 1.8s2.6-.6 3.5-1.8"/><circle cx="9.3" cy="10" r=".7" fill="currentColor"/><circle cx="14.7" cy="10" r=".7" fill="currentColor"/>'),
    svg('<circle cx="12" cy="7.5" r="3.5"/><path d="M5 20c.8-3.6 3.6-6 7-6s6.2 2.4 7 6"/>'),
    svg('<path d="M5 19c0-8 5-13 14-14 0 9-5 14-12 14"/><path d="M5 19 13 11"/>'),
    svg('<path d="M14.5 9.5 5 19c-.6.6.1 1.4.7.8l9.6-9.4"/><path d="M14.5 9.5c1.6-1.6 3.6-1.4 4.4-.6.8.8 1 2.8-.6 4.4l-3 3"/><path d="M16 5c.2 1.4.7 2.4 1.5 3M19 8c-1-.3-1.8-.3-2.6 0"/>'),
    svg('<circle cx="12" cy="12" r="8.5"/><path d="m12 7.5 3.4 2.5-1.3 4h-4.2l-1.3-4zM12 3.5v4M15.4 10l4.6-1.4M14.1 14l2.7 4M9.9 14l-2.7 4M8.6 10 4 8.6"/>'),
    svg('<path d="M10.2 20.5 12 14l-5 .5-1.5 2.5-2-.5 1.5-3.5L3.5 9.5l2-.5L7 11.5l5 .5-1.8-6.5h2.2L16 12l3.5.2c1.4.1 1.4 2.4 0 2.5L16 15l-3.6 5.5z"/>'),
    svg('<path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.5.4.8 1 .8 1.6V16h5.4v-.5c0-.6.3-1.2.8-1.6A6 6 0 0 0 12 3"/>'),
    svg('<path d="M12 20.5s-7.5-4.3-7.5-10A4.2 4.2 0 0 1 12 8a4.2 4.2 0 0 1 7.5 2.5c0 5.7-7.5 10-7.5 10"/>'),
    svg('<path d="M5 21V4M5 4.5c4-2 6 1.6 10 0 1.4-.5 2.4-.6 4-.3v9c-1.6-.3-2.6-.2-4 .3-4 1.6-6-2-10 0"/>'),
  ];
  const ICON = {
    search: svg('<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4-4"/>'),
    shuffle: svg('<path d="M3 7h3.5c2 0 3.2 1 4.3 2.6l2.4 4.8C14.3 16 15.5 17 17.5 17H21M3 17h3.5c1.4 0 2.4-.5 3.2-1.3M14.3 8.3c.8-.8 1.8-1.3 3.2-1.3H21M18 4l3 3-3 3M18 14l3 3-3 3"/>'),
  };
  const HANDS = ['✋', '✋🏻', '✋🏼', '✋🏽', '✋🏾', '✋🏿'];
  const TONE_NAMES = ['Без оттенка', 'Светлый', 'Светло-средний', 'Средний', 'Темно-средний', 'Тёмный'];

  // Поиск: каждое слово запроса должно найтись в названии или ключевых словах.
  // Совпадения с начала слова — выше совпадений в середине.
  const haystack = list.map((e) => ' ' + (e[2] + ' ' + e[3]).toLowerCase().replace(/ё/g, 'е'));
  const byChar = new Map(list.map((e, i) => [e[0], i]));
  const search = (q) => {
    const words = q.toLowerCase().replace(/ё/g, 'е').split(/\s+/).filter(Boolean);
    const exact = [], loose = [];
    for (let i = 0; i < list.length; i++) {
      if (!words.every((w) => haystack[i].includes(w))) continue;
      (words.every((w) => haystack[i].includes(' ' + w)) ? exact : loose).push(i);
    }
    return exact.concat(loose);
  };

  /** Недавние: свои выборы, потом значки других страниц. Две строки. */
  function recents() {
    const seen = new Set();
    const out = [];
    const add = (c) => { if (c && !seen.has(c)) { seen.add(c); out.push(c); } };
    store.get(RECENT_KEY, []).forEach(add);
    Pages.list.forEach((p) => add(p.icon));
    return out.slice(0, COLS * 2);
  }
  function remember(c) { store.set(RECENT_KEY, [c, ...store.get(RECENT_KEY, []).filter((x) => x !== c)].slice(0, COLS * 2)); }

  const random = () => list[Math.floor(Math.random() * list.length)][0];

  /**
   * Открыть окно у anchor. current — нынешний значок, onPick(char) — выбран значок ('' — убрать).
   */
  function open(anchor, { current, onPick }) {
    let tone = store.get(TONE_KEY, 0);
    const withTone = (i) => (tone && list[i][4] ? list[i][4][tone - 1] : list[i][0]);
    const nameOf = (c) => { const i = byChar.get(c); return i == null ? c : list[i][2]; };

    const root = document.createElement('div');
    root.className = 'ip';
    root.innerHTML = `
      <div class="cg-tabs ip-tabs"><button type="button" class="on">Эмодзи</button><span class="cg-ink"></span>
        ${current ? '<button type="button" class="ip-remove">Убрать</button>' : ''}</div>
      <div class="ip-bar">
        <label class="ip-search">${ICON.search}<input type="text" placeholder="Поиск…" spellcheck="false"></label>
        <button type="button" class="ip-btn ip-random" title="Случайная">${ICON.shuffle}</button>
        <button type="button" class="ip-btn ip-tone" title="Оттенок кожи"></button>
      </div>
      <div class="ip-scroll"></div>
      <div class="ip-nav"></div>`;
    const pop = new Pop(anchor, root, { width: 420, className: 'sp-pop-flat sp-pop-icon', gap: 8 });
    const input = root.querySelector('input');
    const scroll = root.querySelector('.ip-scroll');
    const nav = root.querySelector('.ip-nav');
    const toneBtn = root.querySelector('.ip-tone');
    requestAnimationFrame(() => {
      const on = root.querySelector('.ip-tabs .on');
      Object.assign(root.querySelector('.cg-ink').style, { width: on.offsetWidth + 'px', transform: `translateX(${on.offsetLeft}px)` });
      input.focus();
    });

    let cells = [];
    let focus = -1;
    const cell = (c, title) => `<button type="button" class="ip-e" data-c="${esc(c)}" title="${esc(title)}">${esc(c)}</button>`;
    const section = (id, title, chars) =>
      `<section data-s="${id}"><h4>${esc(title)}</h4><div class="ip-grid">${chars.map((c) => cell(c, nameOf(c))).join('')}</div></section>`;

    function render() {
      const q = input.value.trim();
      toneBtn.textContent = HANDS[tone];
      if (q) {
        const found = search(q);
        scroll.innerHTML = found.length
          ? `<section><div class="ip-grid">${found.map((i) => cell(withTone(i), list[i][2])).join('')}</div></section>`
          : '<div class="ip-empty">Ничего не найдено</div>';
      } else {
        const rec = recents();
        scroll.innerHTML = (rec.length ? section('r', 'Недавние', rec) : '') +
          groups.map((g, gi) => `<section data-s="${gi}"><h4>${esc(g)}</h4><div class="ip-grid">${
            list.map((e, i) => (e[1] === gi ? cell(withTone(i), e[2]) : '')).join('')}</div></section>`).join('');
      }
      cells = [...scroll.querySelectorAll('.ip-e')];
      setFocus(q && cells.length ? 0 : -1, false);
      nav.classList.toggle('dim', !!q);
      if (q) scroll.scrollTop = 0;
      syncNav();
    }

    nav.innerHTML = ['r', ...groups.keys()].map((id, i) =>
      `<button type="button" data-s="${id}" title="${esc(i ? groups[i - 1] : 'Недавние')}">${SECTION_ICONS[i]}</button>`).join('');
    nav.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (input.value) { input.value = ''; render(); }
      const s = scroll.querySelector(`section[data-s="${b.dataset.s}"]`);
      scroll.scrollTo({ top: s ? s.offsetTop - scroll.offsetTop : 0, behavior: 'smooth' });
    });
    function syncNav() {
      const top = scroll.scrollTop + 8;
      let active = null;
      for (const s of scroll.querySelectorAll('section[data-s]')) if (s.offsetTop - scroll.offsetTop <= top) active = s.dataset.s;
      if (active == null) active = scroll.querySelector('section[data-s]')?.dataset.s;
      nav.querySelectorAll('button').forEach((b) => b.classList.toggle('on', !input.value && b.dataset.s === active));
    }
    scroll.addEventListener('scroll', syncNav, { passive: true });

    function setFocus(i, reveal = true) {
      cells[focus]?.classList.remove('focus');
      focus = i;
      const c = cells[i];
      if (!c) return;
      c.classList.add('focus');
      if (reveal) c.scrollIntoView({ block: 'nearest' });
    }

    function pick(c, close = true) {
      onPick(c);
      if (c) remember(c);
      if (close) pop.close();
    }

    scroll.addEventListener('click', (e) => { const b = e.target.closest('.ip-e'); if (b) pick(b.dataset.c); });
    scroll.addEventListener('mousemove', (e) => { const b = e.target.closest('.ip-e'); if (b && b !== cells[focus]) setFocus(cells.indexOf(b), false); });
    input.addEventListener('input', render);
    root.querySelector('.ip-remove')?.addEventListener('click', () => pick(''));
    root.querySelector('.ip-random').addEventListener('click', () => pick(random(), false));

    toneBtn.addEventListener('click', () => {
      const box = document.createElement('div');
      box.className = 'ip-tones';
      box.innerHTML = HANDS.map((h, i) => `<button type="button" class="ip-e${i === tone ? ' on' : ''}" title="${TONE_NAMES[i]}">${h}</button>`).join('');
      const tp = new Pop(toneBtn, box, { child: true, align: 'end', className: 'sp-pop-tones' });
      box.querySelectorAll('button').forEach((b, i) => b.addEventListener('click', () => {
        tone = i;
        store.set(TONE_KEY, i);
        tp.close();
        const top = scroll.scrollTop;
        render();
        scroll.scrollTop = top;
        input.focus();
      }));
    });

    pop.onKey = (e) => {
      const moves = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: COLS, ArrowUp: -COLS };
      if (e.key in moves && (cells.length && (focus >= 0 || e.key === 'ArrowDown'))) {
        e.preventDefault();
        setFocus(focus < 0 ? 0 : Math.max(0, Math.min(cells.length - 1, focus + moves[e.key])));
      } else if (e.key === 'Enter' && cells[focus]) {
        e.preventDefault();
        pick(cells[focus].dataset.c);
      }
    };

    render();
    return pop;
  }

  window.SaturnIconPicker = { open, random };
})();
