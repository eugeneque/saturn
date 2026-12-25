# Artifact Admin

Сервер аккаунтов Artifact и админ-панель. Один процесс на Node 24 без сборки (TypeScript запускается напрямую),
база — встроенный в Node SQLite.

- **Вход**: через LDAP / Active Directory, а пока он не настроен — по паролю, который задаёт администратор. Регистрации и писем нет.
- **Админка** `/admin`: пользователи с поиском, добавление и пароли (только без LDAP), карточка (подписка, история периодов,
  устройства, блокировка, заметки), журнал действий.
- **База данных** `/admin/db`: все таблицы `saturn.sqlite` с поиском и сортировкой; строку можно изменить, добавить или удалить —
  правка сразу пишется в базу и попадает в журнал. Для `w_pages` и `w_records` метки времени ставятся сами, удаление пишется в `w_deleted`,
  так что приложения получают правку при следующей синхронизации. Строку, изменённую после открытия формы, сохранить не даст.
- **Подписки**: выдать на N дней, до даты или бессрочно; повторная выдача продлевает с конца текущего срока; любой период можно отозвать.
- **Токен подписки** для приложений, подписанный Ed25519: работает без сети, подделать нельзя.

## Запуск локально

```bash
npm install
ADMIN_EMAILS=you@example.com ADMIN_PASSWORD=dev-password npm run dev
```

Откройте http://localhost:8787/admin и войдите с этой почтой и паролем; они же подходят для `/app/`.
Проверки: `npm test` (сквозной сценарий) и `npm run check` (типы).

## Вход пользователей

**LDAP** включается переменной `LDAP_URL` (вместе с `LDAP_BASE_DN`; все параметры — в [`.env.example`](.env.example)). Сервер служебной записью
`LDAP_BIND_DN` ищет человека по `LDAP_USER_FILTER`, затем проверяет пароль подключением от его имени. Пароль нигде не сохраняется.
Аккаунт создаётся при первом входе; прежний аккаунт находится по почте (`LDAP_EMAIL_ATTR`), поэтому она должна совпадать.
Почта из каталога определяет и доступ в админку, так что менять этот атрибут самим пользователям разрешать нельзя.
Кого пускать, задаёт фильтр — например, `(&(sAMAccountName={login})(memberOf=cn=saturn,ou=groups,dc=example,dc=com))`.

Удаление из каталога не завершает уже открытый сеанс: он живёт до 30 дней, токены интеграций — свой срок. Чтобы закрыть доступ сразу,
заблокируйте человека в админке.

**Без LDAP** пользователей добавляют в «Админка → Пользователи» с почтой и паролем; в базе — только хэш scrypt (`user_passwords`).
При настроенном LDAP эти пароли не действуют.

**Администраторы** — почты из `ADMIN_EMAILS`. Входят как все, а ещё им всегда подходит `ADMIN_PASSWORD`: для первого входа и на случай,
если каталог недоступен.

При первом запуске после перехода со входа по письму сервер один раз завершает все прежние сеансы и удаляет таблицы кодов и ссылок.

## Данные

Всё лежит в `DATA_DIR` (по умолчанию `./data`):

| Файл | Что это |
|---|---|
| `saturn.sqlite` | база |
| `license-ed25519.pem` | ключ подписи токенов. **Потеряете — все приложения перестанут принимать новые токены.** |
| `secret` | секрет для подписи ссылок на файлы |

Бэкап — копия всей папки (для SQLite на ходу: `sqlite3 saturn.sqlite ".backup backup.sqlite"`).

## Развёртывание

Боевой сервер — корпоративный, общий с другими проектами: ставится `install.sh`, обновляется `update.sh` из корня репозитория.
Подробно — [`deploy/CORPORATE.md`](deploy/CORPORATE.md).

### Отдельный сервер с Docker

Запасной вариант. Адрес — переменная репозитория `SATURN_SERVER` (GitHub → Settings → Secrets and variables → Actions → Variables).

Выкладка — вручную: Actions → saturnadmin → Run workflow. GitHub Actions
([`.github/workflows/saturnadmin.yml`](../.github/workflows/saturnadmin.yml)) гоняет `npm run check` и `npm test`,
затем rsync'ом кладёт код в `/opt/saturn/app` и делает `docker compose up -d --build`. Если `/healthz` не ответил — job красный.

На сервере:

| Путь | Что это |
|---|---|
| `/opt/saturn/.env` | настройки (`DOMAIN`, `ADMIN_EMAILS`, `ADMIN_PASSWORD`, `LDAP_*`, необязательный `BRAVE_SEARCH_KEY` — веб-поиск Миры через Brave Search API; без него DuckDuckGo и Википедия…). Деплой его не трогает; после правки — `docker compose up -d` |
| `/opt/saturn/data` | `DATA_DIR`: база и ключ подписи — **бэкапить** |
| `/opt/saturn/app` | код из репозитория, перезаписывается каждым деплоем |

Перед приложением — Caddy с HTTPS (`deploy/Caddyfile`, сертификат Let's Encrypt для `DOMAIN`). Он же отдаёт лендинг
(`/opt/saturn/site`, копия `saturnsite/` при каждом деплое) и установщики `/download/*` из `/opt/saturn/downloads`:

```bash
scp saturnmacos/build/Artifact.dmg deploy@<домен>:/opt/saturn/downloads/Saturn.dmg
```
Сменить домен: A-запись на сервер, поменять `DOMAIN` и `PUBLIC_URL` в `.env`, `docker compose up -d`, затем `SATURN_SERVER`, `DEPLOY_HOST`
и `DEPLOY_KNOWN_HOSTS` в GitHub и выпустить приложения заново: адрес вшит в них.

Логи:

```bash
ssh deploy@<домен> 'cd /opt/saturn/app/deploy && docker compose logs -f saturnadmin'
```

#### Подготовить такой сервер

Скрипт занимает порты 80 и 443 и включает ufw. Если порты заняты другим сайтом, он остановится.

1. Скопировать на него [`deploy/setup-server.sh`](deploy/setup-server.sh) и запустить (Docker, пользователь `deploy`, ufw):
   `sudo bash setup-server.sh new <домен> <почты админов>`.
2. Вписать в GitHub то, что скрипт показал в конце: переменную `SATURN_SERVER` и секреты `DEPLOY_HOST`, `DEPLOY_SSH_KEY`,
   `DEPLOY_KNOWN_HOSTS`.
3. Нужны прежние данные — до первого запуска перенести `/opt/saturn/data` целиком (владелец — uid 1000).
4. Actions → saturnadmin → Run workflow, а когда сервер ответит — saturnmacos и saturnwin: сборка для macOS берёт с него ключ подписи.

Установленные приложения ищут обновления на прежнем адресе, поэтому после смены сервера их нужно скачать заново.

Персональные данные пользователей из РФ по 152-ФЗ должны храниться в России.

## Веб-версия

`saturnweb` хранит данные здесь: `/v1/w/*` (страницы, пространства, виджеты, настройки, события, файлы, почта по IMAP,
прокси CalDAV, модели, новости) и `/v1/mcp` — Artifact MCP по HTTP. Нужен вход.
Пароли и ключи — в `w_secrets`, зашифрованы ключом `DATA_DIR/vault-key` (**бэкапить вместе с базой**).
Файлы — `DATA_DIR/files`, кэш писем — `DATA_DIR/mail`. Для разработки `WEB_DIR=../saturnweb` — сервер сам отдаёт `/app/`.

Те же данные синхронизирует macOS (`Data/Sync.swift`): `GET /v1/w/changes?since=<мс>` — страницы, пространства, папки,
ящики, календари и модели, изменённые с `since`, и удалённое (`w_deleted`); `POST /v1/w/sync` — правки с устройства
(страница с более поздней правкой на сервере не перезаписывается). Пароли ящиков и ключи моделей
`POST /v1/w/secrets/reveal` отдаёт только сеансам приложений (macOS, iOS, Android, Windows), браузеру — нет.

### Расшифровка встреч

`POST /v1/w/ai/transcribe` принимает обе дорожки встречи (`tracks`: микрофон `me` и звук встречи `others`) одной задачей,
`GET /v1/w/ai/transcribe/:id` отдаёт прогресс и готовые реплики. Код — `src/transcribe.ts`, сборка реплик — `src/transcript.ts`.

- **Облако** (по умолчанию, если у пользователя подключён RouterAI как «Другой провайдер ИИ»): дорожка режется по паузам
  на куски до 45 минут, куски обеих дорожек идут в `/audio/transcriptions` параллельно (`TRANSCRIBE_PARALLEL`, по умолчанию 6
  на сервер). Модель по умолчанию `microsoft/mai-transcribe-2` (0,18 ₽/мин) сама делит собеседников по голосам; другие —
  в Настройках → «Автоматизация и ИИ» → «Расшифровка встреч». Общий ключ сервера, если у пользователя своего нет:
  `TRANSCRIBE_API_KEY`, `TRANSCRIBE_BASE_URL` (по умолчанию `https://routerai.ru/api/v1`), `TRANSCRIBE_MODEL`.
- **Сервер** — whisper.cpp large-v3-turbo + Silero VAD (`WHISPER_CLI`, `WHISPER_MODEL`, `WHISPER_VAD`, `FFMPEG`), по одной
  задаче за раз. Включается в настройках или сам, если облако не ответило.
- **Голоса**: метки облака, если запись уместилась в один кусок; иначе — sherpa-onnx (`SHERPA_DIARIZE`), его голоса сквозные
  на всю запись, а границы реплик остаются облачными. Реплика делится на смене голоса или паузе, не посреди фразы;
  эхо собеседников в микрофоне и поддакивания внутри чужой речи убираются.

## API для приложений

Все платформы (macOS, iOS, Android, Windows) ходят в одно API. Авторизация — `Authorization: Bearer <token>`.
Ответы — JSON, ошибки — `{ "error": "текст для пользователя" }` с кодом 4xx.

| Метод | Что делает |
|---|---|
| `POST /v1/auth/login` `{login, password, device?, platform?, appVersion?, osVersion?}` | Вход → `{token, user, beta, plan, license}`. Ошибки: 401 `bad_credentials`, 403 `blocked` или `ldap_no_email`, 429 — слишком много попыток, 503 `ldap_unavailable` |
| `GET /v1/me` | `{user, beta, plan, license}` — звать при старте и раз в день. Заголовки `X-Saturn-Platform`, `X-Saturn-Version`, `X-Saturn-OS` по желанию |
| `POST /v1/me/profile` `{name?, nickname}` | Онбординг: имя и ник (3–24 символа `a-z0-9_.`, уникален; 409 `nickname_taken`) → как `/v1/me` |
| `GET /v1/me/sessions` | Сеансы аккаунта для «Настройки → Аккаунт → Устройства»: `{sessions: [{id, device, platform, createdAt, lastUsedAt, current}]}` |
| `POST /v1/me/sessions/revoke` `{id}` или `{others: true}` | Выйти на другом устройстве или на всех, кроме текущего → `{ok, revoked}`; сервисным токенам недоступно |
| `POST /v1/auth/logout` | Завершить сеанс |
| `GET /v1/license/public-key` | `{alg: "Ed25519", key}` — 32 байта в base64, вшиваются в приложение |

`platform` — `macos`, `ios`, `android`, `windows` или `web`. `beta` — всегда `approved`: поле осталось для уже установленных приложений.
`user` — `{id, email, name, nickname, onboarded}`. Ошибки могут нести машинный `code` рядом с `error`.

### Токен подписки (`license`)

`base64url(JSON) + "." + base64url(подпись)`; подписывается строка до точки ключом Ed25519.

```json
{ "v": 1, "sub": "u_…", "email": "…", "plan": "pro", "until": 1767225600000, "beta": "approved", "iat": …, "exp": … }
```

Приложение проверяет подпись вшитым ключом и считает план действующим, пока `now < exp` и (`until == null` или `now < until`).
`exp` — через `LICENSE_DAYS` дней: столько Artifact работает без сети. Время — миллисекунды Unix.

Проверка на Swift (CryptoKit):

```swift
let parts = license.split(separator: ".")
let key = try Curve25519.Signing.PublicKey(rawRepresentation: Data(base64Encoded: publicKey)!)
let valid = key.isValidSignature(base64url(parts[1]), for: Data(parts[0].utf8))
```
