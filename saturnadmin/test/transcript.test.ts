import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    assemble, dropBackchannels, dropEcho, finish, group, linkSpeakers, numberSpeakers, parseCloud, parseSilences, pickUnits, planChunks, type Phrase,
} from '../src/transcript.ts';

test('ответ облака: метки голосов на отрезках (Azure MAI) — со сдвигом куска и номером куска', () => {
    const r = parseCloud({ segments: [
        { id: 0, start: 0.32, end: 4, text: 'Добрый день, вы дозвонились в службу поддержки.', speaker: 0 },
        { id: 1, start: 4.6, end: 8.8, text: 'Здравствуйте, у меня вопрос по заказу.', speaker: 1 },
    ] }, 100, 2);
    assert.deepEqual(r.segments.map((s) => [s.start, s.speaker]), [[100.32, '2:0'], [104.6, '2:1']]);
    const units = pickUnits(r.segments, r.words);
    assert.equal(units, r.segments);
    assert.deepEqual(numberSpeakers(units).map((u) => u.voice), [0, 1]);
});

test('метки на словах (xAI, Gemini): реплика делится ровно на смене голоса, а не по отрезку', () => {
    const r = parseCloud({
        segments: [{ start: 0, end: 6, text: 'Добрый день, вы дозвонились. Здравствуйте, вопрос.' }],
        words: [
            { word: 'Добрый', start: 0.2, end: 0.6, speaker: 0 }, { word: 'день,', start: 0.6, end: 1, speaker: 0 },
            { word: 'вы', start: 1, end: 1.2, speaker: 0 }, { word: 'дозвонились.', start: 1.2, end: 2, speaker: 0 },
            { word: 'Здравствуйте,', start: 2.4, end: 3, speaker: 1 }, { word: 'вопрос.', start: 3, end: 3.6, speaker: 1 },
        ],
    }, 0, 0);
    const units = numberSpeakers(pickUnits(r.segments, r.words));
    const phrases = group(units, 'others');
    assert.deepEqual(phrases.map((p) => [p.voice, p.text]), [[0, 'Добрый день, вы дозвонились.'], [1, 'Здравствуйте, вопрос.']]);
});

test('слова без пунктуации не используются — пунктуация отрезков важнее', () => {
    const r = parseCloud({ segments: [{ start: 0, end: 2, text: 'Привет, коллеги.', speaker: 0 }], words: [{ word: 'привет', start: 0, end: 1 }, { word: 'коллеги', start: 1, end: 2 }] }, 0, 0);
    assert.equal(pickUnits(r.segments, r.words), r.segments);
});

test('реплика, оборванная посреди фразы, склеивается; новая — на смене голоса или долгой паузе', () => {
    const phrases = group([
        { start: 0, end: 3, text: 'Я считаю, что бюджет', voice: 0 },
        { start: 4.2, end: 6, text: 'надо увеличить на 10%.', voice: 0 },
        { start: 6.3, end: 8, text: 'Согласен.', voice: 1 },
        { start: 8.2, end: 9, text: 'Но позже.', voice: 1 },
        { start: 20, end: 22, text: 'Следующий вопрос.', voice: 1 },
    ], 'others');
    assert.deepEqual(phrases.map((p) => p.text), ['Я считаю, что бюджет надо увеличить на 10%.', 'Согласен. Но позже.', 'Следующий вопрос.']);
});

test('длинный монолог режется только на конце предложения', () => {
    const units = Array.from({ length: 12 }, (_, i) => ({ start: i * 4, end: i * 4 + 3.8, text: i % 3 === 2 ? 'конец мысли.' : 'и дальше', voice: 0 }));
    const phrases = group(units, 'others', { maxLen: 20 });
    assert.ok(phrases.length > 1);
    for (const p of phrases.slice(0, -1)) assert.match(p.text, /\.$/);
});

test('эхо собеседников в микрофоне убирается, своя речь — нет', () => {
    const ph: Phrase[] = [
        { start: 10, end: 14, text: 'Давайте перенесём релиз на пятницу', speaker: 'others', voice: 0 },
        { start: 10.3, end: 14.2, text: 'давайте перенесём релиз на пятницу', speaker: 'me' },
        { start: 15, end: 17, text: 'Нет, пятница не подходит', speaker: 'me' },
    ];
    assert.deepEqual(dropEcho(ph).map((p) => p.text), ['Давайте перенесём релиз на пятницу', 'Нет, пятница не подходит']);
});

test('поддакивание внутри чужой реплики не рвёт её; отдельный ответ «Да.» остаётся', () => {
    const ph: Phrase[] = [
        { start: 0, end: 20, text: 'Длинный доклад о ходе проекта и сроках…', speaker: 'others', voice: 0 },
        { start: 8, end: 8.5, text: 'Угу.', speaker: 'me' },
        { start: 21, end: 21.5, text: 'Да.', speaker: 'me' },
    ];
    assert.deepEqual(dropBackchannels(ph).map((p) => p.text), ['Длинный доклад о ходе проекта и сроках…', 'Да.']);
});

test('голоса разных кусков сводятся к сквозным голосам sherpa', () => {
    const units = [
        { start: 0, end: 5, text: 'а', speaker: '0:0' }, { start: 5, end: 9, text: 'б', speaker: '0:1' },
        { start: 2700, end: 2705, text: 'в', speaker: '1:0' }, { start: 2706, end: 2710, text: 'г', speaker: '1:1' },
    ];
    const turns = [{ start: 0, end: 5, voice: 0 }, { start: 5, end: 9, voice: 1 }, { start: 2700, end: 2705, voice: 1 }, { start: 2706, end: 2710, voice: 0 }];
    assert.deepEqual(linkSpeakers(units, turns).map((u) => u.voice), [0, 1, 1, 0]);
});

test('итог: выдумки Whisper, повторы и порядок по времени', () => {
    const out = finish([
        { start: 5, end: 6, text: 'Продолжение следует...', speaker: 'others' },
        { start: 3, end: 4, text: 'Привет', speaker: 'others', voice: 0 },
        { start: 1, end: 2, text: 'Начнём', speaker: 'me' },
        { start: 7, end: 8, text: 'Привет', speaker: 'others', voice: 0 },
    ]);
    assert.deepEqual(out.map((p) => p.text), ['Начнём', 'Привет']);
});

test('куски режутся в паузе у границы, не длиннее предела', () => {
    assert.deepEqual(planChunks(100, [], 2700), [[0, 100]]);
    const chunks = planChunks(6000, [[2650, 2652], [2710, 2712], [5320, 5324]], 2700);
    assert.deepEqual(chunks, [[0, 2651], [2651, 5322], [5322, 6000]]);
    assert.deepEqual(planChunks(6000, [], 2700), [[0, 2700], [2700, 5400], [5400, 6000]]);
});

test('паузы из вывода ffmpeg silencedetect', () => {
    assert.deepEqual(parseSilences('[silencedetect @ 0x1] silence_start: 1.5\n[silencedetect @ 0x1] silence_end: 2.75 | silence_duration: 1.25\nsilence_start: 10\n'), [[1.5, 2.75]]);
});

test('эхо убирается до склейки: своя фраза сразу после эха остаётся', () => {
    const out = assemble([
        { speaker: 'me', units: [{ start: 1.35, end: 2.25, text: 'Елена, расскажите про бюджет' }, { start: 3.7, end: 3.9, text: 'Понял, спасибо.' }] },
        { speaker: 'others', units: [{ start: 1.3, end: 2.2, text: 'Елена, расскажите про бюджет', voice: 0 }, { start: 2.4, end: 3.6, text: 'Бюджет вырос на 10%.', voice: 1 }] },
    ]);
    assert.deepEqual(out.map((p) => [p.speaker, p.text]), [['others', 'Елена, расскажите про бюджет'], ['others', 'Бюджет вырос на 10%.'], ['me', 'Понял, спасибо.']]);
});

test('микрофон с несколькими голосами (одна комната) — собеседники по голосам', () => {
    const out = assemble([{ speaker: 'me', units: [{ start: 0, end: 1, text: 'Начнём.', voice: 0 }, { start: 2, end: 3, text: 'Давайте.', voice: 1 }] }]);
    assert.deepEqual(out.map((p) => [p.speaker, p.voice]), [['others', 0], ['others', 1]]);
});
