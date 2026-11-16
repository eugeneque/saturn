// Черновик настроек проекта или пространства: пока открыта страница настроек, правки копятся здесь и
// уходят на сервер одной записью по кнопке «Сохранить». Без открытого черновика функции пишут сразу (как раньше).
import { useEffect, useState } from '../vendor/preact-htm.js';
import { api } from './api.js';
import * as S from './store.js';

let draft = null; // { kind: 'folder' | 'space', id, patch }
const listeners = new Set();
const emit = () => listeners.forEach((fn) => fn({}));

export function useDraft() {
  const [, set] = useState(0);
  useEffect(() => { listeners.add(set); return () => listeners.delete(set); }, []);
  return draft;
}

export function begin(kind, id) {
  if (draft?.kind === kind && draft.id === id) return;
  draft = { kind, id, patch: {} };
  emit();
}
export function end() { draft = null; emit(); }
const mine = (kind, id) => draft && draft.kind === kind && draft.id === id;
export const dirty = () => !!draft && Object.keys(draft.patch).length > 0;
export const changedKeys = () => (draft ? Object.keys(draft.patch) : []);

/** Проект или пространство с несохранёнными правками поверх. */
export function folder(id) { const f = S.folder(id); return f && mine('folder', id) ? { ...f, ...draft.patch } : f; }
export function space(id) { const s = S.space(id); return s && mine('space', id) ? { ...s, ...draft.patch } : s; }

export function updateFolder(id, patch) {
  if (!mine('folder', id)) return S.updateFolder(id, patch);
  Object.assign(draft.patch, patch); emit();
}
export function updateSpace(id, patch) {
  if (!mine('space', id)) return S.updateSpace(id, patch);
  Object.assign(draft.patch, patch); emit();
}

export function discard() { if (draft) { draft.patch = {}; emit(); } }
/** Снимок несохранённых правок и возврат к нему (отмена правок встроенного редактора без ложной «грязи»). */
export const snapshot = () => (draft ? { ...draft.patch } : null);
export function restore(patch) { if (draft && patch) { draft.patch = { ...patch }; emit(); } }

/** Сохранение одной записью. Ошибка сервера (например, неверный путь статусов) оставляет черновик как есть. */
export async function commit() {
  if (!dirty()) return true;
  const { kind, id, patch } = draft;
  const item = kind === 'folder' ? S.folder(id) : S.space(id);
  if (!item) return false;
  const { id: _id, sort, updated: _u, ...data } = { ...item, ...patch };
  const saved = await api('/v1/w/records', { kind, id, data, sort });
  // Сервер нормализует настройки (чистит ссылки, раскладку) — берём его версию.
  const { id: _i, sort: _s, updated: _u2, ...clean } = saved && typeof saved === 'object' ? saved : data;
  Object.assign(item, kind === 'folder' ? clean : { ...data, ...clean });
  if (mine(kind, id)) draft.patch = {};
  S.changed(); emit();
  return true;
}
