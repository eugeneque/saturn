import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, unlinkSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { member } from './api.ts';
import { config } from './config.ts';
import { one } from './db.ts';
import { HttpError, json, str } from './http.ts';
import { safeFetch } from './net.ts';
import { customBase } from './services.ts';
import {
    assemble, cloudVoices, linkSpeakers, numberSpeakers, parseCloud, parseSilences, pickUnits, planChunks,
    type Phrase, type Speaker, type Unit,
} from './transcript.ts';
import { assignVoices, parseTurns, type Turn } from './voices.ts';
import { record, records, secret, ws } from './workspace.ts';

/**
 * Расшифровка встреч веб-версии. Браузер загружает дорожки в файлы (`/v1/w/files`) и ставит одну задачу на обе:
 * POST отдаёт id задачи, GET — прогресс и готовые реплики.
 *
 * Два способа, выбор — Настройки → «Автоматизация и ИИ» → «Расшифровка встреч» (`ai.transcribe`):
 * - облако (RouterAI или другой API, совместимый с OpenAI, с /audio/transcriptions): дорожка режется по паузам
 *   на куски до 45 минут, куски обеих дорожек расшифровываются параллельно; модель по умолчанию
 *   microsoft/mai-transcribe-2 сама делит собеседников по голосам. Ключ — подключённый провайдер пользователя
 *   с адресом routerai.ru (или выбранный в настройках), иначе общий TRANSCRIBE_API_KEY сервера.
 * - сервер: whisper.cpp large-v3-turbo Q5_0 + детектор речи Silero, как в macOS (Meetings/Whisper.swift).
 *   Одновременно идёт одна такая работа — whisper занимает все ядра. Если облако не ответило, расшифровывает он.
 *
 * Голоса: в облаке — метки модели; если запись длиннее одного куска (у каждого куска нумерация своя) или облако
 * голоса не разделило — sherpa-onnx (pyannote 3.0 + WeSpeaker ResNet34, как Meetings/Diarizer.swift), который
 * даёт сквозные голоса на всю запись. Реплики собираются в transcript.ts: новая — на смене голоса или паузе,
 * без эха микрофона и поддакиваний внутри чужой речи.
 *
 * Программы и модели: WHISPER_CLI, FFMPEG, SHERPA_DIARIZE, WHISPER_MODEL и WHISPER_VAD — иначе модели скачиваются
 * в DATA_DIR/models при запуске сервера и сверяются по sha256. LOCAL_TRANSCRIBE=0 — не скачивать: только облако.
 */

const env = process.env;
const modelsDir = join(config.dataDir, 'models');

const FILES = {
    model: { name: 'ggml-large-v3-turbo-q5_0.bin', url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q5_0.bin',
        sha256: '394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2' },
    vad: { name: 'ggml-silero-v6.2.0.bin', url: 'https://huggingface.co/ggml-org/whisper-vad/resolve/main/ggml-silero-v6.2.0.bin',
        sha256: '2aa269b785eeb53a82983a20501ddf7c1d9c48e33ab63a41391ac6c9f7fb6987' },
    segmentation: { name: 'pyannote-segmentation-3.0.onnx', url: 'https://huggingface.co/csukuangfj/sherpa-onnx-pyannote-segmentation-3-0/resolve/main/model.onnx',
        sha256: '220ad67ca923bef2fa91f2390c786097bf305bceb5e261d4af67b38e938e1079' },
    embedding: { name: 'wespeaker_en_voxceleb_resnet34_LM.onnx',
        url: 'https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-recongition-models/wespeaker_en_voxceleb_resnet34_LM.onnx',
        sha256: 'e9848563da86f263117134dfd7ad63c92355b37de492b55e325400c9d9c39012' },
};

const whisperBin = env.WHISPER_CLI ?? 'whisper-cli';
const ffmpegBin = env.FFMPEG ?? 'ffmpeg';
const sherpaBin = env.SHERPA_DIARIZE ?? '/opt/sherpa/bin/sherpa-onnx-offline-speaker-diarization';
const modelPath = env.WHISPER_MODEL ?? join(modelsDir, FILES.model.name);
const vadPath = env.WHISPER_VAD ?? join(modelsDir, FILES.vad.name);
const threads = String(Math.min(availableParallelism(), 8));

/** Модель облачной расшифровки по умолчанию: русский, деление по голосам, 0,18 ₽ за минуту в RouterAI. */
export const DEFAULT_CLOUD_MODEL = 'microsoft/mai-transcribe-2';
/** Сколько кусков расшифровывается в облаке одновременно — на весь сервер. */
const CLOUD_PARALLEL = Number(env.TRANSCRIBE_PARALLEL) || 6;

let preparing: Promise<void> | null = null;
let prepareError = '';

async function fetchModel(file: { name: string; url: string; sha256: string }, path: string) {
    if (existsSync(path)) return;
    mkdirSync(modelsDir, { recursive: true });
    const part = `${path}.part`;
    console.log(`Скачиваю ${file.name}…`);
    const res = await fetch(file.url);
    if (!res.ok || !res.body) throw new Error(`${file.name}: HTTP ${res.status}`);
    const hash = createHash('sha256');
    const body = Readable.fromWeb(res.body as any);
    body.on('data', (chunk: Buffer) => hash.update(chunk));
    await pipeline(body, createWriteStream(part));
    if (hash.digest('hex') !== file.sha256) { unlinkSync(part); throw new Error(`Контрольная сумма ${file.name} не сошлась`); }
    renameSync(part, path);
}

/** Модели — один раз на сервер; при ошибке следующий запрос попробует снова. */
export function prepareModels() {
    if (env.LOCAL_TRANSCRIBE === '0') {
        prepareError = 'расшифровка на самом сервере выключена (LOCAL_TRANSCRIBE=0), подключите RouterAI';
        return Promise.resolve();
    }
    preparing ??= (async () => {
        try {
            if (!env.WHISPER_MODEL) await fetchModel(FILES.model, modelPath);
            if (!env.WHISPER_VAD) await fetchModel(FILES.vad, vadPath);
            if (existsSync(sherpaBin)) {
                await fetchModel(FILES.segmentation, join(modelsDir, FILES.segmentation.name));
                await fetchModel(FILES.embedding, join(modelsDir, FILES.embedding.name));
            }
            prepareError = '';
        } catch (e: any) {
            prepareError = e?.message ?? String(e);
            console.error('Модели Whisper не скачались:', prepareError);
            preparing = null;
        }
    })();
    return preparing;
}

// MARK: - Программы

/** Запуск программы: stdout целиком (если нужен) и stderr — построчно наружу и хвостом в ошибку. */
function exec(bin: string, args: string[], o: { stdout?: boolean; onErr?: (text: string) => void } = {}) {
    return new Promise<{ out: string; err: string }>((resolve, reject) => {
        const p = spawn(bin, args, { stdio: ['ignore', o.stdout ? 'pipe' : 'ignore', 'pipe'] });
        let out = '', err = '';
        p.stdout?.on('data', (d: Buffer) => { out += d.toString(); });
        p.stderr!.on('data', (d: Buffer) => { const t = d.toString(); err = (err + t).slice(-200_000); o.onErr?.(t); });
        p.on('error', (e: any) => reject(new Error(e.code === 'ENOENT' ? `${bin} не установлен на сервере` : e.message)));
        p.on('close', (code) => code === 0 ? resolve({ out, err })
            : reject(new Error(`${bin} завершился с ошибкой (${code}): ${err.trim().split('\n').at(-1) ?? ''}`)));
    });
}

/** Тяжёлая работа на процессоре сервера (whisper, sherpa) — строго по одной, остальные ждут. */
let heavyTail: Promise<unknown> = Promise.resolve();
let heavyWaiting = 0;
function heavy<T>(job: Job, fn: () => Promise<T>): Promise<T> {
    heavyWaiting++;
    job.ahead = heavyWaiting - 1;
    const prev = job.state;
    if (job.ahead) job.state = 'queued';
    const run = heavyTail.then(async () => {
        heavyWaiting--;
        job.ahead = 0;
        job.state = prev;
        return fn();
    });
    heavyTail = run.catch(() => {});
    return run;
}

/** Простой ограничитель параллельности для запросов в облако. */
let cloudActive = 0;
const cloudWaiters: (() => void)[] = [];
async function cloudSlot<T>(fn: () => Promise<T>): Promise<T> {
    if (cloudActive >= CLOUD_PARALLEL) await new Promise<void>((r) => cloudWaiters.push(r));
    cloudActive++;
    try { return await fn(); } finally { cloudActive--; cloudWaiters.shift()?.(); }
}

const toWav = (src: string, wav: string) => exec(ffmpegBin, ['-nostdin', '-loglevel', 'error', '-i', src, '-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le',
    // Без метаданных: sherpa-onnx читает только простой WAV (RIFF, fmt, data).
    '-map_metadata', '-1', '-fflags', '+bitexact', '-flags:a', '+bitexact', wav]);
/** Длительность WAV 16 кГц моно 16 бит по размеру файла. */
const wavSeconds = (wav: string) => Math.max(0, (statSync(wav).size - 44) / 32000);

async function silences(wav: string) {
    const { err } = await exec(ffmpegBin, ['-nostdin', '-hide_banner', '-i', wav, '-af', 'silencedetect=noise=-35dB:d=0.5', '-f', 'null', '-']);
    return parseSilences(err);
}

/** Кусок дорожки для облака — Opus 32 кбит/с: час речи около 14 МБ, качество для распознавания то же, что у WAV. */
const toOpus = (wav: string, from: number, to: number, out: string) => exec(ffmpegBin, ['-nostdin', '-loglevel', 'error', '-ss', String(from), '-to', String(to),
    '-i', wav, '-ac', '1', '-ar', '16000', '-c:a', 'libopus', '-b:a', '32k', '-application', 'voip', out]);

async function diarizeTurns(job: Job, wav: string): Promise<Turn[] | null> {
    if (!existsSync(sherpaBin)) return null;
    await prepareModels();
    const seg = join(modelsDir, FILES.segmentation.name), emb = join(modelsDir, FILES.embedding.name);
    if (!existsSync(seg) || !existsSync(emb)) return null;
    try {
        return await heavy(job, async () => {
            job.state = 'voices';
            // Порог 0,5 — как в macOS: на часовой встрече разделяет людей, иногда дробя одного на два голоса.
            const { out } = await exec(sherpaBin, [`--segmentation.pyannote-model=${seg}`, `--embedding.model=${emb}`, '--clustering.cluster-threshold=0.5',
                '--min-duration-on=0.3', '--min-duration-off=0.5', `--segmentation.num-threads=${threads}`, `--embedding.num-threads=${threads}`, wav], { stdout: true });
            return parseTurns(out);
        });
    } catch (e: any) {
        // Голоса — улучшение, а не условие: без них реплики остаются общими «Собеседники».
        console.error('Разделение голосов не удалось:', e?.message ?? e);
        return null;
    }
}

// MARK: - Облако

interface Cloud { base: string; key: string; model: string; trusted: boolean; source: string }

const setting = (userId: string, key: string) => String(record(userId, 'setting', key)?.value ?? '');

/** Облако для расшифровки: способ из настроек, ключ подключённого провайдера (RouterAI) или общий ключ сервера. */
export function cloudFor(userId: string): Cloud | null {
    const mode = setting(userId, 'ai.transcribe') || 'auto';
    if (mode === 'local') return null;
    const model = setting(userId, 'ai.transcribeModel') || env.TRANSCRIBE_MODEL || DEFAULT_CLOUD_MODEL;
    const models = records(userId, 'model') as any[];
    const chosen = setting(userId, 'ai.transcribeProvider');
    const own = models.find((m) => m.provider === 'custom' && m.id === chosen)
        ?? models.find((m) => m.provider === 'custom' && /(^|\.)routerai\.ru$/i.test(hostOf(m.baseURL)));
    if (own) {
        const key = secret(userId, `model/${own.id}`);
        if (key) return { base: String(own.baseURL), key, model, trusted: false, source: own.name || 'RouterAI' };
    }
    if (env.TRANSCRIBE_API_KEY) {
        return { base: (env.TRANSCRIBE_BASE_URL || 'https://routerai.ru/api/v1').replace(/\/+$/, ''), key: env.TRANSCRIBE_API_KEY, model, trusted: true, source: 'сервер' };
    }
    return null;
}

const hostOf = (raw: unknown) => { try { return new URL(String(raw)).hostname; } catch { return ''; } };

/** Как попросить модель разделить голоса: у каждого провайдера RouterAI свой параметр в provider.options. */
function diarizeOptions(model: string): Record<string, unknown> | null {
    if (model.startsWith('microsoft/')) return { azure: { diarization: { enabled: true } } };
    if (model.startsWith('x-ai/')) return { xai: { diarize: true } };
    if (model.startsWith('google/')) return { 'google-ai-studio': { diarization_mode: 'speaker' } };
    if (model.startsWith('elevenlabs/')) return { elevenlabs: { diarize: true } };
    return null;
}

/** Самый длинный кусок для модели: Gemini с голосами — до 30 минут, остальным хватает тела запроса до 25 МБ. */
const chunkLimit = (model: string) => (model.startsWith('google/') ? 25 * 60 : 45 * 60);

async function post(c: Cloud, body: object) {
    const url = `${c.trusted ? c.base : await customBase(c.base)}/audio/transcriptions`;
    const init = { method: 'POST', headers: { authorization: `Bearer ${c.key}`, 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify(body) };
    let status: number, text: string;
    if (c.trusted) {
        const res = await fetch(url, { ...init, signal: AbortSignal.timeout(900_000) }).catch((e) => { throw new CloudError(`нет связи: ${e?.cause?.code ?? e?.message ?? e}`, true); });
        status = res.status; text = await res.text();
    } else {
        const r = await safeFetch(url, { ...init, timeout: 900_000, max: 30 * 1024 * 1024 }).catch((e) => { throw new CloudError(e?.message ?? String(e), true); });
        status = r.status; text = r.body.toString('utf8');
    }
    let data: any = {};
    try { data = JSON.parse(text); } catch { /* не JSON */ }
    if (status >= 400) {
        const message = data?.error?.message ?? (typeof data?.error === 'string' ? data.error : `HTTP ${status}`);
        throw new CloudError(status === 401 ? 'ключ не подошёл (401)' : status === 402 ? 'на балансе закончились деньги (402)' : message,
            status === 429 || status >= 500, status);
    }
    return data;
}

class CloudError extends Error {
    retry: boolean;
    status: number;
    constructor(message: string, retry = false, status = 0) { super(message); this.retry = retry; this.status = status; }
}

/** Кусок → ответ облака: повтор при сбое сети и перегрузке; если модель не приняла таймкоды или опции — запрос попроще. */
async function cloudChunk(c: Cloud, file: string, lang: string, prompt: string, diarize: boolean) {
    const base = { model: c.model, input_audio: { data: readFileSync(file).toString('base64'), format: 'ogg' }, ...(lang ? { language: lang } : {}) };
    const opts = diarize ? diarizeOptions(c.model) : null;
    const full = { ...base, response_format: 'verbose_json', timestamp_granularities: ['word', 'segment'],
        // Подсказка словаря: модели, которые её не знают, поле молча отбрасывают.
        ...(prompt ? { prompt } : {}), ...(opts ? { provider: { options: opts } } : {}) };
    const plain = { ...base, response_format: 'verbose_json' };
    let body: object = full;
    for (let attempt = 0; ; attempt++) {
        try {
            return await cloudSlot(() => post(c, body));
        } catch (e: any) {
            if (e instanceof CloudError && e.status === 400 && body === full) { body = plain; continue; }
            if (!(e instanceof CloudError) || !e.retry || attempt >= 3) throw e;
            await new Promise((r) => setTimeout(r, 2000 * 2 ** attempt));
        }
    }
}

interface Track { fileId: string; speaker: Speaker; diarize: boolean; wav: string; duration: number }

/** Облачная расшифровка всех дорожек: куски параллельно, голоса — облака или sherpa. */
async function viaCloud(job: Job, c: Cloud, tracks: Track[], tmp: string): Promise<TrackUnits[]> {
    const limit = chunkLimit(c.model);
    const plans = await Promise.all(tracks.map(async (t) => planChunks(t.duration, t.duration > limit ? await silences(t.wav) : [], limit)));
    const total = tracks.reduce((s, t) => s + t.duration, 0) || 1;
    let done = 0;
    const results = await Promise.all(tracks.map((t, ti) => Promise.all(plans[ti].map(async ([from, to], ci) => {
        const file = join(tmp, `t${ti}-${ci}.ogg`);
        await toOpus(t.wav, from, to, file);
        const r = parseCloud(await cloudChunk(c, file, job.lang, job.prompt, t.diarize), from, ci);
        done += to - from;
        job.progress = Math.min(0.95, done / total);
        return r;
    }))));
    const out: TrackUnits[] = [];
    for (const [ti, t] of tracks.entries()) {
        const segments = results[ti].flatMap((r) => r.segments), words = results[ti].flatMap((r) => r.words);
        let units = pickUnits(segments, words, t.diarize);
        if (t.diarize && units.length) units = await voices(job, t, units, plans[ti].length);
        out.push({ speaker: t.speaker, units });
    }
    return out;
}

type TrackUnits = { speaker: Speaker; units: Unit[] };

/** Голоса дорожки: облака, если оно разделило голоса в единственном куске; иначе сквозные голоса sherpa. */
async function voices(job: Job, t: Track, units: Unit[], chunks: number): Promise<Unit[]> {
    const cloud = cloudVoices(units);
    if (chunks === 1 && cloud >= 2) return numberSpeakers(units);
    const turns = await diarizeTurns(job, t.wav);
    if (turns?.length && new Set(turns.map((x) => x.voice)).size >= 2) {
        return cloud >= 1 ? linkSpeakers(units, turns) : assignVoices(units, turns);
    }
    return cloud >= 2 ? numberSpeakers(units) : units;
}

// MARK: - Сервер (whisper.cpp)

async function viaLocal(job: Job, tracks: Track[], tmp: string): Promise<TrackUnits[]> {
    await prepareModels();
    if (!existsSync(modelPath) || !existsSync(vadPath)) throw new Error(prepareError ? `Whisper недоступен: ${prepareError}` : 'Модель Whisper ещё загружается на сервер');
    const total = tracks.reduce((s, t) => s + t.duration, 0) || 1;
    let before = 0;
    const out: TrackUnits[] = [];
    for (const [i, t] of tracks.entries()) {
        const share = t.duration / total, start = before;
        const segments = await heavy(job, async () => {
            job.state = 'running';
            const args = ['-m', modelPath, '-l', job.lang || 'auto', '-f', t.wav, '-oj', '-of', join(tmp, `out${i}`), '-t', threads, '-pp', '--suppress-nst', '--vad', '-vm', vadPath];
            // Подсказка — на каждое окно, а не только на первые 30 секунд: фамилии звучат и через час.
            if (job.prompt) args.push('--prompt', job.prompt, '--carry-initial-prompt');
            await exec(whisperBin, args, { onErr: (text) => { const m = /progress\s*=\s*(\d+)%/.exec(text); if (m) job.progress = start + share * Number(m[1]) / 100; } });
            const r = JSON.parse(readFileSync(join(tmp, `out${i}.json`), 'utf8'));
            return (r.transcription ?? []).map((s: any) => ({ start: (s.offsets?.from ?? 0) / 1000, end: (s.offsets?.to ?? 0) / 1000, text: String(s.text ?? '').trim() }))
                .filter((s: Unit) => s.text) as Unit[];
        });
        before += share;
        let units = segments;
        if (t.diarize && units.length) {
            const turns = await diarizeTurns(job, t.wav);
            if (turns) units = assignVoices(units, turns);
        }
        out.push({ speaker: t.speaker, units });
    }
    return out;
}

// MARK: - Задачи

interface Job {
    id: string;
    userId: string;
    tracks: { fileId: string; speaker: Speaker; diarize: boolean }[];
    lang: string;
    /** Подсказка: участники и термины. */
    prompt: string;
    /** Старый клиент: одна дорожка, ответ — segments. */
    legacy: boolean;
    state: 'queued' | 'preparing' | 'running' | 'voices' | 'done' | 'error';
    engine: 'cloud' | 'local' | '';
    progress: number;
    ahead: number;
    phrases: Phrase[];
    note: string;
    error: string;
    finished: number;
}

const jobs = new Map<string, Job>();

async function run(job: Job) {
    const tmp = mkdtempSync(join(tmpdir(), 'saturn-stt-'));
    try {
        job.state = 'preparing';
        const tracks: Track[] = [];
        for (const [i, t] of job.tracks.entries()) {
            const wav = join(tmp, `t${i}.wav`);
            await toWav(join(config.dataDir, 'files', t.fileId), wav);
            const duration = wavSeconds(wav);
            if (duration > 0.5) tracks.push({ ...t, wav, duration });
        }
        job.state = 'running';
        let phrases: TrackUnits[] | null = null;
        const cloud = cloudFor(job.userId);
        if (cloud && tracks.length) {
            job.engine = 'cloud';
            try {
                phrases = await viaCloud(job, cloud, tracks, tmp);
            } catch (e: any) {
                if (setting(job.userId, 'ai.transcribe') === 'cloud') throw new Error(`Облако (${cloud.source}): ${e?.message ?? e}`);
                console.error('Облачная расшифровка не удалась:', e?.message ?? e);
                job.note = `Облако (${cloud.source}) не расшифровало: ${e?.message ?? e}. Расшифровал сервер.`;
                job.progress = 0;
            }
        } else if (setting(job.userId, 'ai.transcribe') === 'cloud') {
            throw new Error('Для облачной расшифровки подключите RouterAI в «Приложениях» → «Другой провайдер ИИ».');
        }
        if (!phrases) {
            job.engine = 'local';
            phrases = await viaLocal(job, tracks, tmp);
        }
        job.phrases = assemble(phrases, job.prompt);
        job.progress = 1;
        job.state = 'done';
    } catch (e: any) {
        job.state = 'error';
        job.error = e?.message ?? String(e);
    } finally {
        rmSync(tmp, { recursive: true, force: true });
        job.finished = Date.now();
        // Готовые задачи браузер забирает сразу; через час забываем.
        for (const [id, j] of jobs) if (j.finished && Date.now() - j.finished > 3_600_000) jobs.delete(id);
    }
}

ws.on('POST', '/v1/w/ai/transcribe', (c) => {
    const user = member(c);
    const legacy = !Array.isArray(c.body.tracks);
    const raw: any[] = legacy ? [{ file: c.body.file, speaker: c.body.diarize === true ? 'others' : 'me', diarize: c.body.diarize === true }] : (c.body.tracks as any[]).slice(0, 4);
    const tracks = raw.map((t) => {
        const fileId = str(t?.file, 100);
        if (!one('SELECT 1 FROM w_files WHERE id = ? AND user_id = ?', fileId, user.id)) throw new HttpError(404, 'Запись не найдена');
        const speaker: Speaker = t?.speaker === 'others' ? 'others' : 'me';
        // Собеседники — всегда по голосам; микрофон — если клиент попросил (встреча в одной комнате).
        return { fileId, speaker, diarize: speaker === 'others' || t?.diarize === true };
    });
    if (!tracks.length) throw new HttpError(400, 'Нет дорожек');
    const job: Job = { id: randomBytes(12).toString('base64url'), userId: user.id, tracks, lang: str(c.body.lang ?? 'ru', 5), prompt: str(c.body.prompt ?? '', 600), legacy,
        state: 'queued', engine: '', progress: 0, ahead: 0, phrases: [], note: '', error: '', finished: 0 };
    jobs.set(job.id, job);
    void run(job);
    json(c.res, 200, { job: job.id });
});

ws.on('GET', '/v1/w/ai/transcribe/:id', (c) => {
    const user = member(c);
    const job = jobs.get(c.params.id);
    if (!job || job.userId !== user.id) throw new HttpError(404, 'Расшифровка не найдена — возможно, сервер перезапускался');
    const done = job.state === 'done';
    json(c.res, 200, {
        state: job.state, progress: job.progress, ahead: job.ahead, engine: job.engine || undefined, note: job.note || undefined, error: job.error || undefined,
        phrases: done && !job.legacy ? job.phrases : undefined,
        segments: done && job.legacy ? job.phrases.map(({ start, end, text, voice }) => ({ start, end, text, ...(voice != null ? { voice } : {}) })) : undefined,
    });
});
