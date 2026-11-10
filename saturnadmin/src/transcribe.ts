import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, unlinkSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { member } from './api.ts';
import { config } from './config.ts';
import { one } from './db.ts';
import { HttpError, json, str } from './http.ts';
import { assignVoices, parseTurns } from './voices.ts';
import { ws } from './workspace.ts';

/**
 * Расшифровка встреч веб-версии — тот же whisper.cpp, что в macOS (Meetings/Whisper.swift): large-v3-turbo Q5_0
 * и детектор речи Silero, с теми же параметрами и тем же фильтром «титров». Звук браузер уже загрузил в файлы
 * (`/v1/w/files`), сюда приходит только его id. Расшифровка долгая, поэтому это задача: POST ставит её в очередь,
 * GET отдаёт прогресс и реплики. Одновременно идёт одна — whisper занимает все ядра.
 *
 * Программы и модели: WHISPER_CLI и FFMPEG (по умолчанию из PATH), WHISPER_MODEL и WHISPER_VAD — иначе модели
 * скачиваются в DATA_DIR/models при запуске сервера и сверяются по sha256 (как scripts/vendor-llm.sh в macOS).
 *
 * Дорожку собеседников (diarize) после Whisper делим по голосам тем же sherpa-onnx, что в macOS (Meetings/Diarizer.swift):
 * сегментация pyannote 3.0 + отпечаток голоса WeSpeaker ResNet34, тот же порог. Программа — SHERPA_DIARIZE
 * (в образе /opt/sherpa/bin/…); нет программы — реплики приходят без голоса, как раньше.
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

/** Фразы, которые Whisper выдумывает на шуме: титры из обучающих видео. */
const HALLUCINATIONS = ['продолжение следует', 'субтитры', 'dimatorzok', 'редактор субтитров', 'спасибо за просмотр', 'подписывайтесь на канал'];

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

type Segment = import("./voices.ts").Segment;
interface Job {
    id: string;
    userId: string;
    fileId: string;
    lang: string;
    /** Подсказка Whisper: фамилии и термины из словаря встреч. */
    prompt: string;
    /** Разделить реплики по голосам (дорожка собеседников). */
    diarize: boolean;
    state: 'queued' | 'preparing' | 'running' | 'voices' | 'done' | 'error';
    progress: number;
    segments: Segment[];
    error: string;
    finished: number;
}

const jobs = new Map<string, Job>();
const queue: Job[] = [];
let busy = false;

/** Запуск с выводом: stdout программы целиком. */
function capture(bin: string, args: string[]) {
    return new Promise<string>((resolve, reject) => {
        const p = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
        let out = '', tail = '';
        p.stdout.on('data', (d: Buffer) => { out += d.toString(); });
        p.stderr.on('data', (d: Buffer) => { tail = (tail + d.toString()).slice(-2000); });
        p.on('error', (e: any) => reject(new Error(e.code === 'ENOENT' ? `${bin} не установлен на сервере` : e.message)));
        p.on('close', (code) => code === 0 ? resolve(out) : reject(new Error(`${bin} завершился с ошибкой (${code}): ${tail.trim().split('\n').at(-1) ?? ''}`)));
    });
}

function run(bin: string, args: string[], onErr?: (text: string) => void) {
    return new Promise<void>((resolve, reject) => {
        const p = spawn(bin, args, { stdio: ['ignore', 'ignore', 'pipe'] });
        let tail = '';
        p.stderr.on('data', (d: Buffer) => { const t = d.toString(); tail = (tail + t).slice(-2000); onErr?.(t); });
        p.on('error', (e: any) => reject(new Error(e.code === 'ENOENT' ? `${bin} не установлен на сервере` : e.message)));
        p.on('close', (code) => code === 0 ? resolve() : reject(new Error(`${bin} завершился с ошибкой (${code}): ${tail.trim().split('\n').at(-1) ?? ''}`)));
    });
}

async function transcribe(job: Job) {
    job.state = 'preparing';
    await prepareModels();
    if (!existsSync(modelPath) || !existsSync(vadPath)) throw new Error(prepareError ? `Модель Whisper не скачалась: ${prepareError}` : 'Модель Whisper ещё загружается на сервер');
    job.state = 'running';
    const tmp = mkdtempSync(join(tmpdir(), 'saturn-whisper-'));
    try {
        // Whisper читает WAV 16 кГц моно 16 бит; браузер пишет WebM/Opus.
        const wav = join(tmp, 'audio.wav');
        // Без метаданных: sherpa-onnx читает только простой WAV (RIFF, fmt, data).
        await run(ffmpegBin, ['-nostdin', '-loglevel', 'error', '-i', join(config.dataDir, 'files', job.fileId), '-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le',
            '-map_metadata', '-1', '-fflags', '+bitexact', '-flags:a', '+bitexact', wav]);
        const threads = String(Math.min(availableParallelism(), 8));
        const args = ['-m', modelPath, '-l', job.lang, '-f', wav, '-oj', '-of', join(tmp, 'out'), '-t', threads, '-pp', '--suppress-nst', '--vad', '-vm', vadPath];
        // Подсказка — на каждое окно, а не только на первые 30 секунд: фамилии звучат и через час.
        if (job.prompt) args.push('--prompt', job.prompt, '--carry-initial-prompt');
        await run(whisperBin, args,
            (text) => { const m = /progress\s*=\s*(\d+)%/.exec(text); if (m) job.progress = Number(m[1]) / 100; });
        const out = JSON.parse(readFileSync(join(tmp, 'out.json'), 'utf8'));
        job.segments = (out.transcription ?? []).map((s: any) => ({ start: (s.offsets?.from ?? 0) / 1000, end: (s.offsets?.to ?? 0) / 1000, text: String(s.text ?? '').trim() }))
            .filter((s: Segment) => s.text && !HALLUCINATIONS.some((h) => s.text.toLowerCase().includes(h))
                // На тишине Whisper иногда повторяет саму подсказку.
                && !s.text.toLowerCase().includes('участники и термины'));
        if (job.diarize && job.segments.length && existsSync(sherpaBin)) {
            job.state = 'voices';
            try {
                const out = await capture(sherpaBin, [`--segmentation.pyannote-model=${join(modelsDir, FILES.segmentation.name)}`,
                    `--embedding.model=${join(modelsDir, FILES.embedding.name)}`, '--clustering.cluster-threshold=0.5',
                    '--min-duration-on=0.3', '--min-duration-off=0.5', `--segmentation.num-threads=${threads}`, `--embedding.num-threads=${threads}`, wav]);
                job.segments = assignVoices(job.segments, parseTurns(out));
            } catch (e: any) {
                // Голоса — улучшение, а не условие: без них реплики остаются общими «Собеседники».
                console.error('Разделение голосов не удалось:', e?.message ?? e);
            }
        }
        job.progress = 1;
    } finally {
        rmSync(tmp, { recursive: true, force: true });
    }
}

async function next() {
    if (busy) return;
    const job = queue.shift();
    if (!job) return;
    busy = true;
    try {
        await transcribe(job);
        job.state = 'done';
    } catch (e: any) {
        job.state = 'error';
        job.error = e?.message ?? String(e);
    }
    job.finished = Date.now();
    busy = false;
    // Готовые задачи браузер забирает сразу; через час забываем.
    for (const [id, j] of jobs) if (j.finished && Date.now() - j.finished > 3_600_000) jobs.delete(id);
    void next();
}

ws.on('POST', '/v1/w/ai/transcribe', (c) => {
    const user = member(c);
    const fileId = str(c.body.file, 100);
    if (!one('SELECT 1 FROM w_files WHERE id = ? AND user_id = ?', fileId, user.id)) throw new HttpError(404, 'Запись не найдена');
    const job: Job = { id: randomBytes(12).toString('base64url'), userId: user.id, fileId, lang: str(c.body.lang, 5) || 'ru', prompt: str(c.body.prompt, 600), diarize: c.body.diarize === true, state: 'queued', progress: 0, segments: [], error: '', finished: 0 };
    jobs.set(job.id, job);
    queue.push(job);
    void next();
    json(c.res, 200, { job: job.id });
});

ws.on('GET', '/v1/w/ai/transcribe/:id', (c) => {
    const user = member(c);
    const job = jobs.get(c.params.id);
    if (!job || job.userId !== user.id) throw new HttpError(404, 'Расшифровка не найдена — возможно, сервер перезапускался');
    const ahead = job.state === 'queued' ? queue.indexOf(job) + (busy ? 1 : 0) : 0;
    json(c.res, 200, { state: job.state, progress: job.progress, ahead, error: job.error || undefined, segments: job.state === 'done' ? job.segments : undefined });
});
