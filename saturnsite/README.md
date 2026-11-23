# Сайт Artifact

Лендинг закрытой беты: коротко о продукте и в самом низу — анкета на тестирование. Статика без сборки:
`index.html`, `downloads.html` (macOS `/download/Saturn.dmg`, Windows `/download/win/Saturn-Setup.exe`, Web `/app/`), `site.css`, `site.js`, `downloads.js`, `privacy.html`.

Анкета отправляет `POST /v1/beta/apply` на сервер `saturnadmin` — сайт сам ничего не хранит. Заявка появляется
в админке (`/admin/requests`); когда её одобряют, человеку уходит письмо со ссылкой на установщик, и он может войти
в приложение по этой почте. Остальным приложение код не отправляет.

## Локально

Сервер — конфигурация `admin` в `.claude/launch.json` (порт 8787), сайт — `site` (порт 8790):

```bash
python3 -m http.server 8790 -d saturnsite
```

На `localhost` (не на 8787) `site.js` сам шлёт анкету на `http://localhost:8787`.

## На сервере

Сайт раздаёт тот же Caddy, что и API (`saturnadmin/deploy/Caddyfile`): `/` — эта папка, `/v1/*` и `/admin` — saturnadmin,
`/download/*` — установщики из `/opt/saturn/downloads`. Выкладывается тем же workflow, что и сервер, при изменениях в `saturnsite/`.

Перед публичным запуском впишите реквизиты оператора персональных данных в `privacy.html`.
