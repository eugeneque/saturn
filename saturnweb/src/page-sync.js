// Очередь одной вкладки. Транспорт и хранилище передаются явно — тот же код проверяется двумя клиентами.
const fields = ['content', 'title', 'icon', 'cover', 'spaceId', 'folderId', 'sort'];
const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const diff = (base, value) => Object.fromEntries(fields.filter(k => k in value && !equal(base[k], value[k])).map(k => [k, value[k]]));
export class PageSync {
  constructor({ request, storage, scope, clientId, changed = () => {}, remote = () => {} }) {
    Object.assign(this, { request, storage, scope, clientId, changed, remote });
    this.pages = new Map(); this.active = true;
    this.prefix = `saturn.pageDraft.v2.${encodeURIComponent(scope)}.`;
  }
  key(id) { return `${this.prefix}${encodeURIComponent(id)}.${this.clientId}`; }
  state(id) { return this.pages.get(id); }
  busy(id) { const s = this.state(id); return !!(s && (s.dirty || s.sending || Object.keys(s.patch).length)); }
  seed(id, doc) {
    if (!this.pages.has(id)) this.pages.set(id, { base: structuredClone(doc), patch: {}, version: 0, dirty: false, status: 'saved', remote: null });
    return this.state(id);
  }
  visible(id) { const s = this.state(id); return s ? { ...s.base, ...s.patch } : null; }
  persist(id) {
    const s = this.state(id);
    try {
      if (Object.keys(s.patch).length) this.storage.setItem(this.key(id), JSON.stringify({ pageId: id, clientId: this.clientId, base: s.base, patch: s.patch, updated: Date.now(), recoveryId: s.recoveryId }));
      else this.storage.removeItem(this.key(id));
      s.storageError = false;
    } catch { s.storageError = true; }
    this.changed(id);
  }
  markDirty(id) { const s = this.state(id); if (s) s.dirty = true; }
  edit(id, patch, fallback) {
    const s = this.state(id) || this.seed(id, fallback);
    if ('content' in patch) s.dirty = false;
    if (!Object.keys(s.patch).length) s.since = Date.now();
    s.patch = { ...s.patch, ...patch }; s.recoveryId = null; s.version++; s.message = '';
    // Вернули как было на сервере — отправлять нечего (так же правка, пришедшая от соавтора, не уходит обратно).
    if (!s.sending) for (const k of Object.keys(s.patch)) if (k in s.base && equal(s.base[k], s.patch[k])) delete s.patch[k];
    s.status = Object.keys(s.patch).length ? 'pending' : 'saved';
    this.persist(id);
  }
  async load(id) {
    const s = this.state(id);
    if (s && this.busy(id)) return this.visible(id);
    const doc = await this.request(`/v1/w/pages/${encodeURIComponent(id)}`);
    if (!this.active) throw new Error('Аккаунт изменился');
    if (this.busy(id)) return this.visible(id);
    if (s) { s.base = doc; s.remote = null; } else this.seed(id, doc);
    return doc;
  }
  async fetchRemote(id) {
    const doc = await this.request(`/v1/w/pages/${encodeURIComponent(id)}`);
    if (!this.active) return null;
    const s = this.state(id);
    if (s && (!s.remote || doc.updated >= s.remote.updated)) s.remote = doc;
    return s?.remote || doc;
  }
  /** Чужая версия уже показана в редакторе: база — она, своё — только то, чем редактор от неё отличается. */
  rebase(id, doc, local = {}) {
    const s = this.state(id);
    if (!s || !this.active) return;
    if (!s.sending) { s.base = doc; s.remote = null; }
    const visible = { ...this.visible(id), ...local };
    s.patch = diff(s.base, visible); s.version++; s.recoveryId = null;
    if (['conflict', 'error'].includes(s.status) || !s.sending) s.status = Object.keys(s.patch).length ? 'pending' : 'saved';
    this.persist(id);
  }
  /** Время последней известной версии сервера: событие о ней же повторно не перечитываем. */
  known(id) { const s = this.state(id); return Math.max(s?.base?.updated || 0, s?.remote?.updated || 0); }
  adopt(id, doc) {
    if (!this.active || this.busy(id)) return false;
    const s = this.state(id) || this.seed(id, doc);
    if (s.remote && s.remote.updated > doc.updated) return false;
    s.base = doc; s.remote = null; s.status = 'saved'; this.changed(id); return true;
  }
  flush(id, retry = false) {
    const s = this.state(id);
    if (!s || !this.active) return Promise.resolve(false);
    if (s.sending) return s.sending;
    if (!retry && ['conflict', 'error'].includes(s.status)) return Promise.resolve(false);
    if (s.dirty && !this.stale(s)) {
      // Вернёмся, когда ожидание истечёт, даже если новых сохранений не будет.
      if (Object.keys(s.patch).length && !s.staleTimer) s.staleTimer = setTimeout(() => { s.staleTimer = null; this.flush(id); }, Math.max(50, 1010 - (Date.now() - (s.since || 0))));
      return Promise.resolve(false);
    }
    s.sending = this.send(id).finally(() => { s.sending = null; this.changed(id); });
    return s.sending;
  }
  async send(id) {
    const s = this.state(id);
    while (this.active && (!s.dirty || this.stale(s)) && Object.keys(s.patch).length) {
      const base = structuredClone(s.base), patch = structuredClone(s.patch), version = s.version;
      s.status = 'saving'; this.persist(id);
      try {
        if (Object.keys(patch).some(k => !(k in base))) throw Object.assign(new Error('Нет исходной версии страницы. Сохраните правки отдельной копией.'), { status: 409 });
        const doc = await this.request(`/v1/w/pages/${encodeURIComponent(id)}/merge`, { base, patch });
        if (!this.active) return false;
        const visible = this.visible(id), sent = { ...base, ...patch };
        s.base = sent;
        s.patch = version === s.version ? {} : diff(sent, visible);
        s.remote = doc; s.status = Object.keys(s.patch).length ? 'pending' : 'saved'; s.since = Date.now();
        this.persist(id);
        if (!equal(diff(sent, doc), {})) this.remote(id);
      } catch (e) {
        if (!this.active) return false;
        s.status = e.status === 409 ? 'conflict' : (!e.status || e.status >= 500) ? 'offline' : 'error';
        s.message = e.message || 'Нет связи с сервером'; this.persist(id); return false;
      }
    }
    return !this.busyExceptSending(id);
  }
  /**
   * Пока редактор не передал последний ввод (dirty), отправку откладываем, чтобы не слать полуслово. Но при
   * непрерывном наборе — не дольше секунды: иначе соавторы не увидят ни строчки, пока человек не остановится.
   */
  stale(s) { return Object.keys(s.patch).length > 0 && Date.now() - (s.since || 0) > 1000; }
  busyExceptSending(id) { const s = this.state(id); return s.dirty || Object.keys(s.patch).length > 0; }
  drafts(id) {
    const prefix = `${this.prefix}${encodeURIComponent(id)}.`, out = [];
    for (let i = 0; i < this.storage.length; i++) {
      const key = this.storage.key(i); if (!key?.startsWith(prefix) || key === this.key(id)) continue;
      try { const value = JSON.parse(this.storage.getItem(key)); if (value?.base && value?.patch) out.push({ ...value, key }); } catch { /* чужая или повреждённая запись */ }
    }
    const current = this.state(id) && { ...this.state(id).base, ...(this.state(id).remote || {}) };
    // Черновики предыдущей версии: доступны для явного восстановления, никогда не отправляются из двух вкладок автоматически.
    const legacy = `saturn.pageDraft.${this.scope}.${id}`;
    try { const value = JSON.parse(this.storage.getItem(legacy)); if (value?.base && value?.patch) out.push({ ...value, key: legacy, updated: value.updated || 0 }); } catch { /* нет старого черновика */ }
    // Черновик, все правки которого уже есть на сервере, ничего не несёт — удаляем его, иначе плашка висит вечно.
    return out.filter(d => {
      if (!current || !Object.keys(d.patch).every(k => equal(d.patch[k], current[k]))) return true;
      this.discard(d.key); return false;
    }).sort((a, b) => b.updated - a.updated);
  }
  discard(key) { try { this.storage.removeItem(key); } catch { /* хранилище недоступно */ } }
  restore(id, draft) {
    if (this.busy(id)) throw new Error('Сначала сохраните или восстановите текущую правку');
    const s = this.seed(id, draft.base); s.base = structuredClone(draft.base); s.patch = structuredClone(draft.patch);
    s.version++; s.status = 'pending'; s.recoveryId = null; this.persist(id);
    // Правки перенесены в черновик этой вкладки — исходная запись больше не нужна.
    // Если вкладка-владелец жива, она перезапишет свою запись при следующей правке.
    if (draft.key && draft.key !== this.key(id)) this.discard(draft.key);
    return this.visible(id);
  }
  async recover(id, recoveryId) {
    const s = this.state(id); if (!s || s.sending || s.dirty) throw new Error('Дождитесь сохранения текста редактором');
    const version = s.version;
    s.recoveryId ||= recoveryId; this.persist(id);
    const result = await this.request(`/v1/w/pages/${encodeURIComponent(id)}/recover`, { recoveryId: s.recoveryId, local: this.visible(id) });
    if (!this.active) return null;
    if (s.version === version) { s.base = result.page; s.patch = {}; s.remote = result.page; s.status = 'saved'; this.persist(id); this.remote(id); }
    else { s.recoveryId = null; this.persist(id); }
    return result;
  }
  dispose() { this.active = false; }
}
