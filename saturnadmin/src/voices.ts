// Голоса собеседников: разбор вывода sherpa-onnx и раздача голосов репликам — как Meetings/Diarizer.swift в macOS.

export interface Segment { start: number; end: number; text: string; voice?: number }
export interface Turn { start: number; end: number; voice: number }

/** «0.318 -- 6.865 speaker_00» → отрезки; голоса нумеруются по первому появлению (как Diarizer.parse в macOS). */
export function parseTurns(text: string): Turn[] {
    const order = new Map<number, number>();
    const out: Turn[] = [];
    for (const m of text.matchAll(/(\d+(?:\.\d+)?)\s*--\s*(\d+(?:\.\d+)?)\s+speaker_(\d+)/g)) {
        const raw = Number(m[3]);
        if (!order.has(raw)) order.set(raw, order.size);
        out.push({ start: Number(m[1]), end: Number(m[2]), voice: order.get(raw)! });
    }
    return out.sort((a, b) => a.start - b.start);
}

/** Реплике — голос, который звучит в её время дольше всех; в паузе — ближайший. Один голос — делить незачем. */
export function assignVoices(segments: Segment[], turns: Turn[]): Segment[] {
    if (new Set(turns.map((t) => t.voice)).size < 2) return segments;
    return segments.map((s) => {
        const end = s.end > s.start ? s.end : s.start + 5;
        const share = new Map<number, number>();
        for (const t of turns) if (t.end > s.start && t.start < end) share.set(t.voice, (share.get(t.voice) ?? 0) + Math.min(t.end, end) - Math.max(t.start, s.start));
        let voice: number | undefined;
        let best = -1;
        for (const [v, d] of share) if (d > best) { best = d; voice = v; }
        if (voice == null && turns.length) {
            voice = turns.reduce((a, b) => Math.abs((a.start + a.end) / 2 - s.start) <= Math.abs((b.start + b.end) / 2 - s.start) ? a : b).voice;
        }
        return { ...s, voice };
    });
}
