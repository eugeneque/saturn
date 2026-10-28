// Веб-прокладка для редактора: в macOS он живёт в WKWebView и пишет в webkit.messageHandlers.saturn,
// здесь — во фрейме веб-приложения. Сообщения уходят родителю (src/page.js), а файлы редактор грузит на сервер сам:
// окно выбора файла должно открыться прямо по клику, без пересылки через родителя.
(function () {
  const parentApp = () => window.parent && window.parent !== window ? window.parent.saturnApp : null;

  async function upload(file) {
    const app = parentApp();
    if (!app) return null;
    return app.upload(file);
  }

  function pick(accept) {
    return new Promise((resolve) => {
      const input = document.createElement('input');
      input.type = 'file';
      if (accept) input.accept = accept;
      input.style.display = 'none';
      input.addEventListener('change', () => { resolve(input.files[0] || null); input.remove(); });
      // Отмена выбора: фокус возвращается в окно, а файла нет.
      window.addEventListener('focus', () => setTimeout(() => { if (!input.files.length) { resolve(null); input.remove(); } }, 600), { once: true });
      document.body.appendChild(input);
      input.click();
    });
  }

  const reply = (id, value) => window.saturn && window.saturn.reply(id, value);
  const ACCEPT = { image: 'image/*', video: 'video/*', audio: 'audio/*' };

  const local = {
    async pickFile(msg) {
      const f = await pick(ACCEPT[msg.kind] || '');
      if (!f) return reply(msg.requestId, null);
      const r = await upload(f).catch(() => null);
      reply(msg.requestId, r ? { file: r.id, name: f.name, size: f.size } : null);
    },
    async pickCover(msg) {
      const f = await pick('image/*');
      if (!f) return reply(msg.requestId, null);
      const r = await upload(f).catch(() => null);
      if (!r) return reply(msg.requestId, null);
      reply(msg.requestId, { kind: 'image', file: r.id, y: 50, src: r.url });
    },
    openFile(msg) { window.open('/v1/f/' + encodeURIComponent(msg.file), '_blank', 'noopener'); },
    open(msg) {
      const url = String(msg.url || '');
      if (/^saturn:\/\/page\//.test(url)) return send({ type: 'openPage', id: url.split('/').pop() });
      if (/^(https?|mailto|tel):/i.test(url)) window.open(url, '_blank', 'noopener');
    },
  };

  function send(msg) { window.parent.postMessage({ saturnEditor: msg }, location.origin); }

  window.webkit = {
    messageHandlers: {
      saturn: { postMessage(msg) { (local[msg && msg.type] || send)(msg); } },
    },
  };
})();
