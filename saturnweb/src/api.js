// Запросы к серверу saturnadmin. Веб-версия отдаётся тем же доменом, поэтому адрес — относительный.
const TOKEN_KEY = 'saturn.token';

export const store = {
  get(key, fallback = null) { try { const v = localStorage.getItem(key); return v == null ? fallback : JSON.parse(v); } catch { return fallback; } },
  set(key, value) { try { value == null ? localStorage.removeItem(key) : localStorage.setItem(key, JSON.stringify(value)); } catch { /* приватное окно */ } },
};

export const token = {
  get: () => store.get(TOKEN_KEY, ''),
  set: (t) => store.set(TOKEN_KEY, t || null),
};

export class ApiError extends Error {
  constructor(message, status, code) { super(message); this.status = status; this.code = code; }
}

/** Вкладка: сервер не присылает ей обратно уведомления о её же правках (saturnadmin/src/events.ts). */
export const session = crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2);

const listeners = new Set();
/** Сеанс закончился (401) — оболочка показывает экран входа. */
export const onUnauthorized = (fn) => listeners.add(fn);

export async function api(path, body, opts = {}) {
  const headers = { 'x-saturn-session': session, 'x-saturn-platform': 'web', 'x-saturn-version': '0.1.0', 'x-saturn-os': navigator.userAgent.slice(0, 60) };
  const t = opts.token === undefined ? token.get() : opts.token;
  if (t) headers.authorization = `Bearer ${t}`;
  let payload;
  if (body instanceof Blob) { payload = body; headers['content-type'] = body.type || 'application/octet-stream'; }
  else if (body !== undefined) { payload = JSON.stringify(body); headers['content-type'] = 'application/json'; }
  let r;
  try {
    r = await fetch(path, { method: body === undefined ? 'GET' : 'POST', headers, body: payload, signal: opts.signal });
  } catch (e) {
    if (e.name === 'AbortError') throw e;
    throw new ApiError('Нет связи с сервером Artifact', 0);
  }
  if (opts.raw) {
    if (!r.ok) throw new ApiError(`HTTP ${r.status}`, r.status);
    return r;
  }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    if (r.status === 401 && t && t === token.get()) listeners.forEach((fn) => fn());
    throw new ApiError(data.error || `Ошибка ${r.status}`, r.status, data.code);
  }
  return data;
}

export const upload = (file) => api('/v1/w/files?name=' + encodeURIComponent(file.name || 'file'), file);

export const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
