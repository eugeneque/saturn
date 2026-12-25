import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { config } from '../config.ts';
import { HttpError, redirect } from '../http.ts';
import { audit } from '../store.ts';
import { ago, csrfField, html, page } from './html.ts';
import { admin, requireAdmin, sendHtml } from './routes.ts';

/**
 * «Обновление»: новая версия из GitHub по кнопке. Сам сервер прав root не имеет, поэтому только кладёт файл-запрос
 * DATA_DIR/update-request; systemd (artifact-update-web.path) замечает его и запускает update.sh --web, а тот пишет
 * version, state и web.log в UPDATE_STATE_DIR.
 */
const request = join(config.dataDir, 'update-request');
const read = (name: string) => { try { return readFileSync(join(config.updateStateDir, name), 'utf8').trim(); } catch { return ''; } };

const RESULTS: Record<string, string> = {
    updated: 'Установлена новая версия',
    uptodate: 'Новой версии нет — установлена последняя',
    failed: 'Обновление не удалось, подробности в журнале ниже',
};

function current() {
    const s = Object.fromEntries(read('state').split('\n').map((l) => l.split('=', 2)));
    const started = Number(s.started) * 1000 || 0;
    // Больше часа обновление не идёт (TimeoutStartSec) — значит, сервер перезагрузили посреди работы.
    const busy = existsSync(request) || (s.state === 'running' && Date.now() - started < 3600_000);
    return { busy, result: s.state === 'running' ? 'failed' : s.state as string | undefined, finished: Number(s.finished) * 1000 || started };
}

const guard = () => { if (!config.updateStateDir) throw new HttpError(404, 'Не найдено'); };

admin.on('GET', '/admin/update', (c) => {
    guard();
    const a = requireAdmin(c);
    const { busy, result, finished } = current();
    const log = read('web.log');
    if (busy) c.res.setHeader('refresh', '4');
    sendHtml(c.res, 200, page('Обновление', html`
<div class="head"><h1>Обновление</h1></div>
<div class="card">
  <p><b>Установлена:</b> ${read('version') || 'неизвестно'}</p>
  <p class="muted">${busy ? 'Обновление идёт. На время перезапуска страница может не открываться несколько секунд.'
        : result ? html`${RESULTS[result] ?? result} · ${ago(finished)}` : 'Перед установкой сервер сохраняет копию базы.'}</p>
  ${busy ? '' : html`<form method="post" action="/admin/update">${csrfField(a)}<button class="primary">Проверить и обновить</button></form>`}
  ${log ? html`<blockquote>${log.slice(-8000)}</blockquote>` : ''}
</div>`, a, 'update'));
});

admin.on('POST', '/admin/update', (c) => {
    guard();
    const a = requireAdmin(c);
    if (current().busy) throw new HttpError(409, 'Обновление уже идёт');
    writeFileSync(request, '');
    audit(a.email, 'server.update', null);
    redirect(c.res, '/admin/update');
});
