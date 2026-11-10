// Словарь встреч — как Meetings/Glossary.swift: правильные фамилии, имена и термины («Кордюкова», «Миртек»).
// Строка — запись, после « — » пояснение («Кордюкова Елена — HR»). Работает в трёх местах: подсказка Whisper,
// исправление расшифровки по созвучию («Гардюкова», «Кардюковой» → «Кордюкова», «Кордюковой») и подсказка модели.

export const GLOSSARY_KEY = 'meetings.glossary';

export function parseGlossary(text = '', attendees = []) {
  const seen = new Set();
  const entries = [];
  for (const raw of [...String(text).split('\n'), ...attendees]) {
    const line = String(raw).trim();
    if (!line || line.startsWith('#')) continue;
    let term = line, note = '';
    for (const sep of [' — ', ' – ', ' - ', ': ']) {
      const i = line.indexOf(sep);
      if (i >= 0) { term = line.slice(0, i).trim(); note = line.slice(i + sep.length).trim(); break; }
    }
    if (!term || term.includes('@') || seen.has(term.toLowerCase())) continue;
    seen.add(term.toLowerCase());
    entries.push({ term, note });
  }
  return entries;
}

/** Начальная подсказка Whisper: похожий на речь текст с нужными словами. */
export function whisperPrompt(entries) {
  if (!entries.length) return '';
  let out = 'Совещание. Участники и термины: ';
  entries.forEach((e, i) => {
    const next = (i ? ', ' : '') + e.term;
    if (out.length + next.length <= 400) out += next;
  });
  return out + '.';
}

/** Подсказка модели: правильные написания и кто есть кто. */
export function glossaryHint(entries) {
  if (!entries.length) return '';
  return `Правильные написания имён, фамилий и терминов: ${entries.map((e) => e.note ? `${e.term} (${e.note})` : e.term).join('; ')}. ` +
    'Если в расшифровке похожее по звучанию слово (другая буква, другое окончание) — это они, пиши именно так. ';
}

const LATIN = { a: 'а', b: 'б', c: 'к', d: 'д', e: 'е', f: 'ф', g: 'г', h: 'х', i: 'и', j: 'дж', k: 'к', l: 'л', m: 'м', n: 'н', o: 'о', p: 'п',
  q: 'к', r: 'р', s: 'с', t: 'т', u: 'у', v: 'в', w: 'в', x: 'кс', y: 'и', z: 'з' };
const SOUNDS = { ё: 'а', е: 'и', э: 'и', ы: 'и', я: 'а', о: 'а', ю: 'у', б: 'п', в: 'ф', г: 'к', д: 'т', ж: 'ш', з: 'с', щ: 'ш', ц: 'с',
  ь: '', ъ: '', й: 'и' };

/** Как слово звучит: безударные о/а и е/и, звонкие и глухие неразличимы — «Кордюков», «Гардюков» звучат одинаково. */
export function sound(s) {
  let out = '';
  for (const ch of s.toLowerCase()) {
    const piece = LATIN[ch] ? [...LATIN[ch]].map((c) => SOUNDS[c] ?? c).join('') : SOUNDS[ch] ?? ch;
    for (const c of piece) if (out.at(-1) !== c) out += c;
  }
  return out;
}

function distance(a, b) {
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cur = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = cur;
    }
  }
  return row[b.length];
}

const ENDINGS = new Set(['', 'а', 'я', 'у', 'ю', 'е', 'и', 'ы', 'о', 'й', 'ой', 'ей', 'ою', 'ею', 'ом', 'ем', 'ым', 'им', 'ых', 'их', 'ов', 'ев',
  'ая', 'яя', 'ую', 'юю', 'ий', 'ый', 'ое', 'ого', 'его', 'ому', 'ему', 'ыми', 'ими', 'ам', 'ям', 'ах', 'ях', 'ами', 'ями', 'м', 'х']);
const cyrillic = (s) => /[Ѐ-ӿ]/.test(s);
const isLetter = (ch) => /\p{L}/u.test(ch);

function words(entries) {
  const out = [], seen = new Set();
  for (const e of entries) {
    for (const text of e.term.split(/[^\p{L}-]+/u)) {
      if ([...text].length < 4 || seen.has(text.toLowerCase())) continue;
      seen.add(text.toLowerCase());
      // Основы: без 0–2 последних «а», «я», «й», «ь» (и «и», «ы» перед «й»); несклоняемые («Алексеенко») — целиком.
      const cores = [text];
      let core = text;
      while (cores.length < 3 && core.length > 4 && (/[аяйь]$/i.test(core) || (cores.length === 2 && /[иы]$/i.test(core)))) {
        core = core.slice(0, -1);
        cores.push(core);
      }
      out.push({ text, cores: cores.map((c) => ({ text: c, key: sound(c) })), cyrillic: cyrillic(text) });
    }
  }
  return out;
}

function replace(token, list) {
  if ([...token].length < 4) return null;
  const lower = token.toLowerCase();
  const capitalized = token[0] !== token[0].toLowerCase();
  const script = cyrillic(token);
  let best = null, tie = false;
  const less = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
  for (const w of list) {
    if (w.cyrillic !== script) continue;
    // Точно как в словаре — только вернуть заглавную букву («ступак» → «Ступак»).
    if (lower === w.text.toLowerCase()) return token === w.text || capitalized ? null : w.text;
    for (const core of w.cores) {
      const n = core.text.length;
      for (let length = Math.max(4, n - 1); length <= Math.min(token.length, n + 1); length++) {
        const rest = lower.slice(length);
        if (!ENDINGS.has(rest)) continue;
        const key = sound(lower.slice(0, length));
        if (key[0] !== core.key[0]) continue;
        const d = distance(key, core.key);
        // Отличие — один звук в середине; строчное слово — только при полном совпадении звучания.
        if (!(d === 0 || (capitalized && core.key.length >= 6 && d === 1 && key.at(-1) === core.key.at(-1)))) continue;
        const fixed = core.text + rest, rank = [d, Math.abs(length - n), n];
        if (!best) { best = { fixed, word: w.text, rank }; continue; }
        if (less(rank, best.rank) < 0) {
          if (best.word !== w.text && best.rank[0] === d) tie = true; else if (best.rank[0] > d) tie = false;
          best = { fixed, word: w.text, rank };
        } else if (best.word !== w.text && best.rank[0] === d && best.fixed.toLowerCase() !== fixed.toLowerCase()) tie = true;
      }
    }
  }
  if (!best || tie) return null;
  const result = token === token.toUpperCase() ? best.fixed.toUpperCase() : best.fixed;
  return result === token ? null : result;
}

/** Исправляет слова, похожие по звучанию на записи словаря, сохраняя окончание. */
export function fixText(text, entries) {
  if (!text || !entries.length) return text;
  const list = words(entries);
  if (!list.length) return text;
  let out = '', token = '';
  const flush = () => { if (token) out += replace(token, list) ?? token; token = ''; };
  for (const ch of text) { if (isLetter(ch)) token += ch; else { flush(); out += ch; } }
  flush();
  return out;
}

/** Все тексты саммари через словарь. */
export function fixSummary(s, entries) {
  if (!entries.length || !s) return s;
  const f = (t) => fixText(String(t ?? ''), entries);
  return {
    ...s, title: f(s.title), summary: f(s.summary), decisions: (s.decisions || []).map(f), questions: (s.questions || []).map(f),
    tasks: (s.tasks || []).map((t) => ({ ...t, who: f(t.who), what: f(t.what) })),
    dates: (s.dates || []).map((a) => ({ ...a, what: f(a.what) })),
    topics: (s.topics || []).map((t) => ({ ...t, title: f(t.title) })),
    sections: (s.sections || []).map((x) => ({ ...x, title: f(x.title), points: (x.points || []).map(f), outcome: f(x.outcome) })),
  };
}
