const status = document.getElementById('status');
const frame = document.getElementById('page');
const token = location.hash.slice(1);
try {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw new Error();
  const response = await fetch('/v1/w/public/' + encodeURIComponent(token), { cache: 'no-store', referrerPolicy: 'no-referrer' });
  if (!response.ok) throw new Error();
  const page = await response.json();
  document.title = (page.title || 'Без названия') + ' · Artifact';
  let cover = null;
  try { cover = JSON.parse(page.cover); if (cover?.kind === 'image' && cover.file) cover.src = '/v1/f/' + encodeURIComponent(cover.file); } catch {}
  addEventListener('message', e => {
    if (e.source !== frame.contentWindow || e.origin !== location.origin || e.data?.saturnEditor?.type !== 'ready') return;
    frame.contentWindow.saturn.load({ title: page.title, icon: page.icon, data: page.content, cover, wide: !!page.wide, smallText: !!page.smallText, readOnly: true, pages: [], dates: false });
  });
  frame.src = 'editor/index.html'; frame.hidden = false; status.hidden = true;
} catch { status.textContent = 'Страница недоступна или ссылка больше не действует.'; }
