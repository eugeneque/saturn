// Эмодзи Apple на любой платформе. На macOS и iOS ничего не делает — там системный Apple Color Emoji.
// На остальных находит эмодзи в тексте страницы и подключает семейству «Apple Emoji» (оно стоит в --sans
// после Inter) только нужные куски шрифта (emoji-NN.woff2, собирает scripts/build-emoji-font.py).
// Подключаем из JS, а не статическим @font-face: браузер скачивает каждый кусок, чей unicode-range задевает
// текст, а последовательности (👍🏽, 👨‍👩‍👧, флаги) рисуются, только если все их символы входят в диапазон
// одного куска. Поэтому у каждого куска диапазон — ровно символы найденных на странице эмодзи, а порядок
// подключения (см. flush) решает, какой кусок рисует кластер, если диапазонов подходит несколько.
(() => {
  const apple = /Mac|iPhone|iPad|iPod/.test(navigator.platform || '') || /Macintosh|iPhone|iPad/.test(navigator.userAgent);
  if (apple || !document.fonts || typeof FontFace !== 'function' || window.SaturnEmojiFont) return;

  const base = new URL('.', document.currentScript ? document.currentScript.src : location.href).href;
  // Последовательность эмодзи: флаг из двух букв, кейкап, пиктограмма с VS16/оттенком/тегами и ZWJ-цепочкой.
  const RE = /\p{Regional_Indicator}{2}|[#*0-9]\uFE0F?\u20E3|\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier}|[\u{E0020}-\u{E007F}])*(?:\u200D\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})*)*|\p{Emoji_Modifier}/gu;
  const QUICK = /[\u00A9\u00AE\u203C-\u3299\u{1F000}-\u{1FAFF}]/u;

  const seen = new Set();      // уже учтённые последовательности
  const pending = [];          // найдены до загрузки карты
  const need = new Map();      // кусок → символы, которые он должен покрывать
  const faces = new Map();     // кусок → подключённый FontFace
  const latest = new Map();    // кусок → последний запрошенный диапазон
  const rank = new Map();      // кусок → ранг (см. chunkOf)
  const dirty = new Set();
  const files = new Map();     // кусок → Promise<ArrayBuffer>: файл качаем один раз, как бы ни менялся диапазон
  let map = null, mapLoading = false, flushQueued = false;

  // Кусок и его ранг. Без оттенка кожи — по первому символу (ранг 2), с одним оттенком (👩🏽‍💻) — по символу
  // и оттенку (ранг 1), пары с разными оттенками (🧑🏻‍❤️‍🧑🏿) — один общий кусок (ранг 0).
  const TONE = /[\u{1F3FB}-\u{1F3FF}]/gu;
  const chunkOf = (seq) => {
    const cp = seq.codePointAt(0), tones = new Set(seq.match(TONE));
    if (tones.size > 1) return [map.pairs, 0];
    if (tones.size === 1) {
      const t = map.tones[cp], n = t ? t[[...tones][0].codePointAt(0) - 0x1F3FB] : -1;
      return [n, 1];
    }
    const runs = map.runs;
    let lo = 0, hi = runs.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1, r = runs[mid];
      if (cp < r[0]) hi = mid - 1; else if (cp > r[1]) lo = mid + 1; else return [r[2], 2];
    }
    return [-1, 2];
  };

  const range = (cps) => {
    const s = [...cps].sort((a, b) => a - b), out = [];
    for (let i = 0; i < s.length; i++) {
      let j = i;
      while (j + 1 < s.length && s[j + 1] === s[j] + 1) j++;
      out.push(i === j ? `U+${s[i].toString(16)}` : `U+${s[i].toString(16)}-${s[j].toString(16)}`);
      i = j;
    }
    return out.join(', ');
  };

  function flush() {
    flushQueued = false;
    for (const n of dirty) {
      if (!files.has(n)) {
        files.set(n, fetch(`${base}emoji-${String(n).padStart(2, '0')}.woff2`).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject())));
      }
      const unicodeRange = range(need.get(n));
      latest.set(n, unicodeRange);
      files.get(n).then((buf) => new FontFace('Apple Emoji', buf, { unicodeRange }).load()).then((face) => {
        if (latest.get(n) !== unicodeRange) return;   // пока грузился, диапазон уже расширили
        const old = faces.get(n);
        if (old) document.fonts.delete(old);   // прежний вариант того же куска, с более узким диапазоном
        faces.set(n, face);
        document.fonts.add(face);
        // Из подходящих кусков браузер берёт добавленный последним: куски с большим рангом держим после
        // меньших, чтобы, например, 👩‍💻 рисовал его кусок, а не кусок 👩🏽‍💻, чей диапазон тоже его покрывает.
        for (const [m, f] of faces) if (rank.get(m) > rank.get(n)) { document.fonts.delete(f); document.fonts.add(f); }
      }, () => {});
    }
    dirty.clear();
  }

  function use(seq) {
    if (!map) { pending.push(seq); loadMap(); return; }
    const [n, r] = chunkOf(seq);
    if (n < 0) return;
    let set = need.get(n);
    if (!set) { need.set(n, (set = new Set())); rank.set(n, r); }
    let grew = false;
    for (const ch of seq) { const cp = ch.codePointAt(0); if (!set.has(cp)) { set.add(cp); grew = true; } }
    if (!grew) return;
    dirty.add(n);
    if (!flushQueued) { flushQueued = true; queueMicrotask(flush); }
  }

  function scan(text) {
    if (!text || !QUICK.test(text)) return;
    for (const m of text.matchAll(RE)) {
      if (!seen.has(m[0])) { seen.add(m[0]); use(m[0]); }
    }
  }

  function loadMap() {
    if (mapLoading) return;
    mapLoading = true;
    fetch(base + 'emoji-map.json').then((r) => r.json()).then((m) => {
      map = m;
      pending.splice(0).forEach(use);
    }, () => {});
  }

  function scanNode(node) {
    if (node.nodeType === 3) return scan(node.data);
    if (node.nodeType !== 1 || node.nodeName === 'SCRIPT' || node.nodeName === 'STYLE') return;
    scan(node.textContent);
    if (node.matches('input, textarea')) scan(node.value);
    node.querySelectorAll('input, textarea, [placeholder]').forEach((el) => { scan(el.value); scan(el.getAttribute('placeholder')); });
  }

  new MutationObserver((list) => {
    for (const m of list) {
      if (m.type === 'characterData') scan(m.target.data);
      else m.addedNodes.forEach(scanNode);
    }
  }).observe(document, { childList: true, subtree: true, characterData: true });
  // Значения полей в DOM не попадают — смотрим их при вводе и фокусе.
  for (const ev of ['input', 'focusin']) document.addEventListener(ev, (e) => scan(e.target && e.target.value), true);
  if (document.documentElement) scanNode(document.documentElement);

  window.SaturnEmojiFont = { scan };
})();
