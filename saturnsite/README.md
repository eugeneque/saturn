# Сайт Artifact

Лендинг: коротко о продукте, вход в веб-версию и скачивание. Статика без сборки:
`index.html`, `downloads.html` (macOS `/download/Saturn.dmg`, Windows `/download/win/Saturn-Setup.exe`, Web `/app/`), `site.css`, `site.js`, `downloads.js`, `privacy.html`.

Анкеты и регистрации на сайте нет: аккаунты приходят из LDAP или их заводит администратор в `/admin/users`.

## Локально

Сервер — конфигурация `admin` в `.claude/launch.json` (порт 8787), сайт — `site` (порт 8790):

```bash
python3 -m http.server 8790 -d saturnsite
```

На `localhost` (не на 8787) ссылки входа ведут на `http://localhost:8787`.

## На сервере

Сайт раздаёт тот же nginx, что и API (`install.sh`): `/` — эта папка, `/v1/*` и `/admin` — saturnadmin,
`/download/*` — установщики из `/var/www/artifact/download`. Обновляется вместе с сервером (`update.sh`).

Перед публичным запуском впишите реквизиты оператора персональных данных в `privacy.html`.
