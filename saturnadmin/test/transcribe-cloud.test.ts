// Облачная расшифровка встречи: две дорожки → куски Opus → /audio/transcriptions (подставной RouterAI) → реплики.
// Нужен ffmpeg с libopus (FFMPEG или из PATH); без него тест пропускается.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';

const ffmpeg = process.env.FFMPEG ?? 'ffmpeg';
const hasFfmpeg = spawnSync(ffmpeg, ['-hide_banner', '-encoders'], { encoding: 'utf8' }).stdout?.includes('libopus') ?? false;

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'saturn-stt-'));
process.env.WHISPER_MODEL = '/nonexistent/whisper.bin';
process.env.WHISPER_VAD = '/nonexistent/vad.bin';
process.env.SHERPA_DIARIZE = '/nonexistent/sherpa';
process.env.TRANSCRIBE_API_KEY = 'test-key';

const requests: any[] = [];
let mode: 'ok' | 'unauthorized' = 'ok';
const cloud = createServer((req, res) => {
    let raw = '';
    req.on('data', (d) => { raw += d; });
    req.on('end', () => {
        const body = JSON.parse(raw);
        requests.push({ url: req.url, auth: req.headers.authorization, body });
        res.setHeader('content-type', 'application/json');
        if (mode === 'unauthorized') { res.statusCode = 401; res.end(JSON.stringify({ error: { message: 'bad key' } })); return; }
        const diarized = !!body.provider?.options?.azure?.diarization?.enabled;
        res.end(JSON.stringify(diarized ? {
            segments: [
                { start: 0.2, end: 1.2, text: 'Коллеги, давайте начнём.', speaker: 0 },
                { start: 1.3, end: 2.2, text: 'Елена, расскажите про бюджет', speaker: 0 },
                { start: 2.4, end: 3.6, text: 'Бюджет вырос на 10%.', speaker: 1 },
            ],
        } : {
            segments: [
                { start: 1.35, end: 2.25, text: 'Елена, расскажите про бюджет', speaker: 0 },
                { start: 3.7, end: 3.9, text: 'Понял, спасибо.', speaker: 0 },
            ],
        }));
    });
});

const { createApp } = await import('../src/app.ts');
const { config } = await import('../src/config.ts');
const { run } = await import('../src/db.ts');
const { createSession } = await import('../src/auth.ts');
const server = createApp();
let base = '', token = '';

const call = async (path: string, body?: object) => {
    const r = await fetch(base + path, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined });
    const data = await r.json();
    if (!r.ok) throw new Error(data.error);
    return data;
};

/** Четыре секунды звука в WebM/Opus, как пишет браузер. */
function recording(id: string) {
    const out = join(config.dataDir, 'files', id);
    const r = spawnSync(ffmpeg, ['-nostdin', '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=300:duration=4', '-c:a', 'libopus', '-f', 'webm', out]);
    assert.equal(r.status, 0, String(r.stderr));
    run('INSERT INTO w_files(id, user_id, name, mime, size, created_at) VALUES(?, ?, ?, ?, ?, ?)', id, 'stt', `${id}.webm`, 'audio/webm', 1, Date.now());
}

async function wait(job: string) {
    for (let i = 0; i < 100; i++) {
        const r = await call(`/v1/w/ai/transcribe/${job}`);
        if (r.state === 'done' || r.state === 'error') return r;
        await new Promise((res) => setTimeout(res, 100));
    }
    throw new Error('расшифровка не закончилась');
}

before(async () => {
    await new Promise<void>((r) => cloud.listen(0, '127.0.0.1', () => r()));
    process.env.TRANSCRIBE_BASE_URL = `http://127.0.0.1:${(cloud.address() as AddressInfo).port}/api/v1`;
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => ((base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`), r())));
    run('INSERT INTO users(id, email, created_at, onboarded_at) VALUES(?, ?, ?, ?)', 'stt', 'stt@test.local', Date.now(), Date.now());
    run("INSERT INTO beta_requests(user_id, status, created_at) VALUES(?, 'approved', ?)", 'stt', Date.now());
    token = createSession('app', 'stt', '', 'web');
});
after(() => { server.close(); cloud.close(); });

test('две дорожки: собеседники по голосам облака, эхо в микрофоне убрано, своя реплика осталась', { skip: !hasFfmpeg && 'нет ffmpeg с libopus' }, async () => {
    recording('mic'); recording('tab');
    const { job } = await call('/v1/w/ai/transcribe', { tracks: [{ file: 'mic', speaker: 'me' }, { file: 'tab', speaker: 'others' }], lang: 'ru', prompt: 'Участники: Елена Смирнова' });
    const r = await wait(job);
    assert.equal(r.state, 'done', r.error);
    assert.equal(r.engine, 'cloud');
    assert.deepEqual(r.phrases.map((p: any) => [p.speaker, p.voice ?? null, p.text]), [
        ['others', 0, 'Коллеги, давайте начнём. Елена, расскажите про бюджет'],
        ['others', 1, 'Бюджет вырос на 10%.'],
        ['me', null, 'Понял, спасибо.'],
    ]);
    assert.equal(requests.length, 2);
    for (const q of requests) {
        assert.equal(q.url, '/api/v1/audio/transcriptions');
        assert.equal(q.auth, 'Bearer test-key');
        assert.equal(q.body.model, 'microsoft/mai-transcribe-2');
        assert.equal(q.body.language, 'ru');
        assert.equal(q.body.response_format, 'verbose_json');
        assert.equal(q.body.input_audio.format, 'ogg');
        assert.ok(Buffer.from(q.body.input_audio.data, 'base64').subarray(0, 4).toString() === 'OggS');
        assert.equal(q.body.prompt, 'Участники: Елена Смирнова');
    }
    assert.equal(requests.filter((q) => q.body.provider?.options?.azure?.diarization?.enabled).length, 1, 'голоса просим только для дорожки собеседников');
});

test('режим «только облако»: неверный ключ — понятная ошибка, без расшифровки на сервере', { skip: !hasFfmpeg && 'нет ffmpeg с libopus' }, async () => {
    mode = 'unauthorized';
    await call('/v1/w/records', { kind: 'setting', id: 'ai.transcribe', data: { value: 'cloud' } });
    const { job } = await call('/v1/w/ai/transcribe', { tracks: [{ file: 'tab', speaker: 'others' }] });
    const r = await wait(job);
    assert.equal(r.state, 'error');
    assert.match(r.error, /ключ не подошёл/);
});

test('старый клиент: одна дорожка и ответ segments', { skip: !hasFfmpeg && 'нет ффмпег' }, async () => {
    mode = 'ok';
    await call('/v1/w/records', { kind: 'setting', id: 'ai.transcribe', data: { value: 'auto' } });
    const { job } = await call('/v1/w/ai/transcribe', { file: 'tab', diarize: true });
    const r = await wait(job);
    assert.equal(r.state, 'done', r.error);
    assert.equal(r.phrases, undefined);
    assert.deepEqual(r.segments.map((s: any) => s.voice), [0, 1]);
});
