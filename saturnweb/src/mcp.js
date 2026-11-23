// Artifact MCP: агенты (Claude Code, Codex, Cursor) читают базу по HTTP — как UI/MCPView.swift, но вместо
// `Artifact --mcp` по stdio — адрес /v1/mcp на сервере и личный токен.
import { useEffect, useState } from '../vendor/preact-htm.js';
import { api } from './api.js';
import * as S from './store.js';
import { confirmBox, html, Icon, Moment, relative, Serif, toast, Toggle } from './ui.js';

const TOOLS = [
  ['search', 'Полнотекстовый поиск по страницам'], ['read_page', 'Содержимое страницы в Markdown'], ['list_spaces', 'Пространства, папки и число страниц'],
  ['list_pages', 'Страницы пространства или папки'], ['create_page', 'Создать страницу из Markdown · нужна запись'], ['append_to_page', 'Дописать в конец страницы · нужна запись'],
];

export function MCPView() {
  S.useData();
  const [info, setInfo] = useState(null);
  const [token, setToken] = useState('');
  const load = () => api('/v1/w/mcp').then(setInfo).catch((e) => toast(e.message, true));
  useEffect(() => { load(); const t = setInterval(load, 15000); return () => clearInterval(t); }, []);
  const url = `${location.origin}/v1/mcp`;
  const shown = token || '<токен>';
  const commands = [
    ['Claude Code', `claude mcp add --transport http artifact ${url} --header "Authorization: Bearer ${shown}"`],
    ['Codex', `[mcp_servers.artifact]\nurl = "${url}"\nhttp_headers = { Authorization = "Bearer ${shown}" }`],
    ['Cursor', JSON.stringify({ mcpServers: { artifact: { url, headers: { Authorization: `Bearer ${shown}` } } } }, null, 2)],
  ];
  const issue = async () => {
    if (info?.hasToken && !await confirmBox('Выпустить новый токен?', 'Прежний перестанет работать — агентам понадобится новый.', { ok: 'Выпустить', danger: false })) return;
    const r = await api('/v1/w/mcp/token', {});
    setToken(r.token); load();
  };
  const copy = (t) => navigator.clipboard.writeText(t).then(() => toast('Скопировано'));
  const row = (title, detail, on, set) => html`<div class="set-row"><div class="grow"><div>${title}</div><div>${detail}</div></div><${Toggle} on=${on} onChange=${set} /></div>`;

  return html`<div class="scroll"><div class="section">
    <${Moment} style="border-radius:var(--card-r);height:220px;margin-bottom:28px" corners=${['Artifact MCP', 'HTTP', 'v0.2.0']}>
      <div style="height:100%;display:flex;flex-direction:column;justify-content:center;padding:0 32px;max-width:640px">
        <${Serif} lead="Ваши агенты" italic="знают то же, что и вы." size=${34} />
        <div style="color:rgba(255,255,255,.62);margin-top:10px">Подключите Claude Code, Codex или любого MCP-клиента — они смогут искать по базе, читать страницы и, если разрешите, записывать новые.</div>
      </div><//>
    <div class="set-group">
      ${row('Доступ агентов', 'Выключите — и Artifact ответит агентам отказом', S.setting('mcp.enabled') !== '0', (v) => S.setSetting('mcp.enabled', v ? '1' : '0'))}
      ${row('Разрешить запись', 'create_page и append_to_page: агенты смогут создавать и дописывать страницы', S.setting('mcp.write') === '1', (v) => S.setSetting('mcp.write', v ? '1' : '0'))}
    </div>
    <div class="serif" style="font-size:22px;margin:24px 0 10px">Подключение</div>
    <div class="set-group"><div class="set-row"><div class="grow"><div>Личный токен</div>
      <div>${token ? 'Скопируйте сейчас — больше он показан не будет.' : info?.hasToken ? `Выпущен ${relative(info.created)}. Сам токен не хранится — можно выпустить новый.` : 'Агент входит с ним вместо вашего пароля.'}</div></div>
      <button class="btn" onClick=${issue}>${info?.hasToken ? 'Новый токен' : 'Выпустить токен'}</button></div>
      ${token ? html`<div class="set-row"><code class="code grow">${token}</code><button class="btn" onClick=${() => copy(token)}><${Icon} name="copy" /></button></div>` : null}</div>
    ${commands.map(([name, cmd]) => html`<div style="margin-top:12px"><div class="row" style="margin-bottom:6px"><b class="grow">${name}</b><button class="btn small" onClick=${() => copy(cmd)}><${Icon} name="copy" /> Копировать</button></div>
      <div class="code">${cmd}</div></div>`)}
    <div class="serif" style="font-size:22px;margin:28px 0 10px">Инструменты</div>
    <div class="set-group">${TOOLS.map(([n, d]) => html`<div class="set-row"><code style="width:150px;font-family:var(--mono)">${n}</code><span class="muted">${d}</span></div>`)}</div>
    <div class="serif" style="font-size:22px;margin:28px 0 10px">Журнал</div>
    ${info?.log?.length ? html`<div class="set-group">${info.log.slice(0, 100).map((l) => html`<div class="set-row">
      <span style=${{ color: l.ok ? '#30D158' : 'var(--danger)' }}>${l.ok ? '✓' : '✗'}</span><code style="width:130px">${l.tool}</code>
      <span class="grow muted ellipsis">${l.summary}</span><span class="muted small">${l.client}</span><span class="faint small" style="width:110px;text-align:right">${relative(l.ts)}</span></div>`)}</div>`
      : html`<div class="muted">Агенты ещё не обращались к Artifact.</div>`}
  </div></div>`;
}
