// Сборка расшифровки встречи из того, что вернули распознаватель и разделение голосов. Без сети и программ — всё
// проверяется тестами (test/transcript.test.ts). Используется в transcribe.ts.

import type { Turn } from './voices.ts';

/** Единица распознанной речи: слово или отрезок. speaker — метка облака (уже уникальная в пределах дорожки), voice — итоговый голос. */
export interface Unit { start: number; end: number; text: string; speaker?: string; voice?: number }
export type Speaker = 'me' | 'others';
export interface Phrase { start: number; end: number; text: string; speaker: Speaker; voice?: number }

/** Фразы, которые Whisper и похожие модели выдумывают на шуме: титры из обучающих видео. */
export const HALLUCINATIONS = ['продолжение следует', 'субтитры', 'dimatorzok', 'редактор субтитров', 'спасибо за просмотр', 'подписывайтесь на канал'];

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : Number(v) || 0);
const spk = (v: unknown) => (v == null || v === '' ? undefined : String(v).replace(/^speaker[_ ]?/i, ''));

/**
 * Ответ /audio/transcriptions (verbose_json) → отрезки и слова со временем от начала дорожки.
 * Метка говорящего бывает у отрезков (Azure MAI), у слов (xAI, Gemini) или нигде; к ней добавляется номер куска,
 * потому что у разных кусков облако нумерует голоса заново.
 */
export function parseCloud(json: any, offset: number, chunk: number) {
    const tag = (s: unknown) => { const v = spk(s); return v == null ? undefined : `${chunk}:${v}`; };
    const segments: Unit[] = (Array.isArray(json?.segments) ? json.segments : []).map((s: any) => ({
        start: offset + num(s.start), end: offset + num(s.end), text: String(s.text ?? '').trim(), speaker: tag(s.speaker ?? s.speaker_id),
    })).filter((s: Unit) => s.text);
    const words: Unit[] = (Array.isArray(json?.words) ? json.words : []).map((w: any) => ({
        start: offset + num(w.start), end: offset + num(w.end), text: String(w.word ?? w.text ?? '').trim(), speaker: tag(w.speaker ?? w.speaker_id),
    })).filter((w: Unit) => w.text);
    // Без отрезков и слов — только текст: одна реплика на весь кусок.
    if (!segments.length && !words.length && String(json?.text ?? '').trim()) {
        segments.push({ start: offset, end: offset + num(json.duration), text: String(json.text).trim() });
    }
    return { segments, words };
}

/**
 * Из чего собирать реплики. Слова — когда метки говорящего стоят на словах и в словах есть пунктуация:
 * тогда реплика делится ровно на смене голоса, а не посреди отрезка. Иначе — отрезки (в них пунктуация точно есть).
 */
export function pickUnits(segments: Unit[], words: Unit[], diarize = true): Unit[] {
    // Один голос (микрофон) делить незачем: отрезки целее, и эхо по ним распознаётся надёжнее, чем по словам.
    if (!diarize && segments.length) return segments;
    const wordSpeakers = words.some((w) => w.speaker != null);
    const punctuated = words.some((w) => /[.,!?…]/.test(w.text));
    if (words.length && punctuated && (wordSpeakers || !segments.some((s) => s.speaker != null))) return words;
    return segments;
}

/** Сколько разных голосов назвало облако. */
export const cloudVoices = (units: Unit[]) => new Set(units.map((u) => u.speaker).filter((s) => s != null)).size;

/** Метки облака → номера голосов по первому появлению. */
export function numberSpeakers(units: Unit[]): Unit[] {
    const order = new Map<string, number>();
    return units.map((u) => {
        if (u.speaker == null) return u;
        if (!order.has(u.speaker)) order.set(u.speaker, order.size);
        return { ...u, voice: order.get(u.speaker) };
    });
}

/**
 * Облако делило голоса по кускам, и в каждом куске нумерация своя. Метку куска сопоставляем голосу локального
 * разделения (sherpa — один на всю запись), с которым она дольше всего звучит одновременно. Границы реплик остаются
 * облачными — они точнее, — а «кто это» берётся сквозной.
 */
export function linkSpeakers(units: Unit[], turns: Turn[]): Unit[] {
    const share = new Map<string, Map<number, number>>();
    for (const u of units) {
        if (u.speaker == null) continue;
        const m = share.get(u.speaker) ?? new Map<number, number>();
        share.set(u.speaker, m);
        for (const t of turns) if (t.end > u.start && t.start < u.end) m.set(t.voice, (m.get(t.voice) ?? 0) + Math.min(t.end, u.end) - Math.max(t.start, u.start));
    }
    const map = new Map<string, number>();
    let extra = Math.max(-1, ...turns.map((t) => t.voice)) + 1;
    for (const [label, m] of share) {
        let best = -1, voice: number | undefined;
        for (const [v, d] of m) if (d > best) { best = d; voice = v; }
        map.set(label, voice ?? extra++);
    }
    return units.map((u) => (u.speaker == null ? u : { ...u, voice: map.get(u.speaker) }));
}

const SENTENCE_END = /[.!?…]["»)]?$/;

/**
 * Единицы одного голоса → реплики. Новая реплика — только на смене голоса или долгой паузе; длинный монолог
 * режется на конце предложения (не посреди фразы), чтобы реплики двух дорожек вставали между собой по времени.
 */
export function group(units: Unit[], speaker: Speaker, o: { pause?: number; maxLen?: number } = {}): Phrase[] {
    const pause = o.pause ?? 1.5, maxLen = o.maxLen ?? 30;
    const out: Phrase[] = [];
    for (const u of [...units].sort((a, b) => a.start - b.start)) {
        const last = out.at(-1);
        const same = last && last.voice === u.voice;
        const gap = last ? u.start - last.end : Infinity;
        const long = last && last.end - last.start > maxLen && SENTENCE_END.test(last.text);
        // Отрезок оборвался посреди фразы — продолжение того же голоса приклеиваем даже после паузы подольше.
        const unfinished = last && !SENTENCE_END.test(last.text) && gap < pause * 2;
        if (last && same && !long && (gap < pause || unfinished)) {
            last.text = `${last.text} ${u.text}`.replace(/\s+([,.!?…:;])/g, '$1');
            last.end = Math.max(last.end, u.end);
        } else {
            out.push({ start: u.start, end: Math.max(u.end, u.start), text: u.text, speaker, ...(u.voice != null ? { voice: u.voice } : {}) });
        }
    }
    return out;
}

/** Выдуманные фразы и повтор подсказки на тишине. */
export function dropHallucinations(phrases: Phrase[], prompt = '') {
    const p = prompt.toLowerCase().trim();
    return phrases.filter((x) => {
        const t = x.text.toLowerCase();
        return !HALLUCINATIONS.some((h) => t.includes(h)) && !t.includes('участники и термины') && !(p && p.length > 20 && t.includes(p.slice(0, 40)));
    });
}

/** Одна фраза много раз подряд у одного голоса — модель зациклилась, оставляем первую (как Transcriber.dropLoops в macOS). */
export function dropLoops(phrases: Phrase[]) {
    const last = new Map<string, Phrase>();
    return phrases.filter((p) => {
        const key = `${p.speaker}:${p.voice ?? ''}`, prev = last.get(key);
        if (prev && prev.text === p.text && p.start - prev.start < 10) return false;
        last.set(key, p);
        return true;
    });
}

const stems = (t: string) => t.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean).map((w) => w.slice(0, 5));

/**
 * Эхо: без наушников голос собеседников попадает и в микрофон, и Whisper пишет его второй раз как «Я».
 * Реплику «Я» убираем, если почти все её слова в то же время звучат у собеседников.
 */
export function dropEcho(phrases: Phrase[]) {
    const others = phrases.filter((p) => p.speaker === 'others');
    if (!others.length) return phrases;
    return phrases.filter((p) => {
        if (p.speaker !== 'me') return true;
        const mine = stems(p.text);
        if (!mine.length) return false;
        const near = new Set(others.filter((o) => o.end > p.start - 2 && o.start < p.end + 2).flatMap((o) => stems(o.text)));
        if (!near.size) return true;
        const hit = mine.filter((w) => near.has(w)).length;
        return hit / mine.length < 0.6;
    });
}

const FILLERS = new Set(['да', 'угу', 'ага', 'ну', 'так', 'мгм', 'хм', 'ясно', 'понятно', 'хорошо', 'окей', 'ок', 'конечно', 'точно', 'верно', 'ладно', 'ой', 'а', 'м', 'эм', 'ммм', 'yes', 'ok']);
const label = (p: Phrase) => `${p.speaker}:${p.voice ?? ''}`;

/**
 * Поддакивания («угу», «да-да») внутри чужой реплики рвут её на куски и ничего не добавляют — убираем.
 * Только если короткие, только из слов-заполнителей и целиком внутри реплики другого человека.
 */
export function dropBackchannels(phrases: Phrase[]) {
    return phrases.filter((p) => {
        const words = p.text.toLowerCase().split(/[^\p{L}]+/u).filter(Boolean);
        if (!words.length || words.length > 3 || !words.every((w) => FILLERS.has(w))) return true;
        return !phrases.some((q) => q !== p && label(q) !== label(p) && q.start <= p.start + 0.3 && q.end >= p.end - 0.3 && q.end - q.start > p.end - p.start + 2);
    });
}

/** Готовые реплики → одна расшифровка по времени, без мусора. */
export function finish(phrases: Phrase[], prompt = '') {
    const sorted = dropHallucinations(phrases, prompt).sort((a, b) => a.start - b.start || (a.speaker === 'me' ? -1 : 1));
    return dropBackchannels(dropEcho(dropLoops(sorted)));
}

/**
 * Дорожки (единицы речи с голосами) → расшифровка. Эхо убирается до склейки реплик: иначе эхо и своя фраза
 * сразу после него склеятся в одну реплику и пропадут вместе. Микрофон с несколькими голосами (встреча в одной
 * комнате) — это уже не «Я», а собеседники по голосам.
 */
export function assemble(tracks: { speaker: Speaker; units: Unit[] }[], prompt = '') {
    const resolved = tracks.map((t) => {
        const many = new Set(t.units.map((u) => u.voice).filter((v) => v != null)).size >= 2;
        const speaker: Speaker = t.speaker === 'me' && many ? 'others' : t.speaker;
        return { speaker, units: many ? t.units : t.units.map(({ voice: _v, ...u }): Unit => u) };
    });
    const raw: Phrase[] = resolved.flatMap((t) => t.units.map((u) => ({ start: u.start, end: Math.max(u.end, u.start), text: u.text, speaker: t.speaker, ...(u.voice != null ? { voice: u.voice } : {}) })));
    const kept = new Set(dropEcho(dropHallucinations(raw, prompt)));
    let i = 0;
    const grouped = resolved.flatMap((t) => group(t.units.filter(() => kept.has(raw[i++])), t.speaker));
    return finish(grouped, prompt);
}

/**
 * Куски для облака: не длиннее max секунд, разрезы — в паузах (silences — [начало, конец] тишины), ближайших
 * к границе куска, но не раньше чем за минуту до неё, — чтобы не резать слово.
 */
export function planChunks(duration: number, silences: [number, number][], max: number): [number, number][] {
    if (duration <= max) return [[0, duration]];
    const out: [number, number][] = [];
    let from = 0;
    while (duration - from > max) {
        const limit = from + max;
        const pauses = silences.map(([a, b]) => (a + b) / 2).filter((m) => m > limit - 60 && m < limit);
        const cut = pauses.length ? Math.max(...pauses) : limit;
        out.push([from, cut]);
        from = cut;
    }
    out.push([from, duration]);
    return out;
}

/** «silence_start: 12.3» / «silence_end: 14.1 | …» из вывода ffmpeg silencedetect. */
export function parseSilences(text: string): [number, number][] {
    const out: [number, number][] = [];
    let start: number | null = null;
    for (const m of text.matchAll(/silence_(start|end):\s*(-?\d+(?:\.\d+)?)/g)) {
        if (m[1] === 'start') start = Math.max(0, Number(m[2]));
        else if (start != null) { out.push([start, Number(m[2])]); start = null; }
    }
    return out;
}
