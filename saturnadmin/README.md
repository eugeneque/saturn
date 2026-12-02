# Artifact Admin

Сервер аккаунтов Artifact и админ-панель. Один процесс на Node 24 без сборки (TypeScript запускается напрямую),
база — встроенный в Node SQLite, из зависимостей только `nodemailer`.

- **Закрытая бета**: анкета на лендинге (`saturnsite`) → заявка в админке → «Пустить» (письмо со ссылкой на установщик) →
  вход в приложение по коду. Код на почту уходит **только одобренным**; остальным API отвечает 403 с `code`.
- **Админка** `/admin`: заявки (пустить / отклонить, сразу с Pro на выбранный срок), пользователи с поиском,
  карточка (подписка, история периодов, устройства, блокировка, заметки), журнал действий.
- **База данных** `/admin/db`: все таблицы `saturn.sqlite` с поиском и сортировкой; строку можно изменить, добавить или удалить —
  правка сразу пишется в базу и попадает в журнал. Для `w_pages` и `w_records` метки времени ставятся сами, удаление пишется в `w_deleted`,
  так что приложения получают правку при следующей синхронизации. Строку, изменённую после открытия формы, сохранить не даст.
- **Подписки**: выдать на N дней, до даты или бессрочно; повторная выдача продлевает с конца текущего срока; любой период можно отозвать.
- **Токен подписки** для приложений, подписанный Ed25519: работает без сети, подделать нельзя.

## Запуск локально

```bash
npm install
ADMIN_EMAILS=you@example.com npm run dev
```

Откройте http://localhost:8787/admin. Без `SMTP_URL` письма с кодами печатаются в консоль.
Проверки: `npm test` (сквозной сценарий) и `npm run check` (типы).

## Данные

Всё лежит в `DATA_DIR` (по умолчанию `./data`):

| Файл | Что это |
|---|---|
| `saturn.sqlite` | база |
| `license-ed25519.pem` | ключ подписи токенов. **Потеряете — все приложения перестанут принимать новые токены.** |
| `secret` | секрет для хэшей кодов входа |

Бэкап — копия всей папки (для SQLite на ходу: `sqlite3 saturn.sqlite ".backup backup.sqlite"`).

## Развёртывание

Боевой сервер: **https://139-100-236-186.sslip.io/admin** (VPS 139.100.236.186, Ubuntu 24.04).

Выкладка автоматическая: push в `main` с изменениями в `saturnadmin/` → GitHub Actions
([`.github/workflows/saturnadmin.yml`](../.github/workflows/saturnadmin.yml)) гоняет `npm run check` и `npm test`,
затем rsync'ом кладёт код в `/opt/saturn/app` и делает `docker compose up -d --build`. Если `/healthz` не ответил — job красный.
Запустить вручную: Actions → saturnadmin → Run workflow.

На сервере:

| Путь | Что это |
|---|---|
| `/opt/saturn/.env` | настройки (`DOMAIN`, `ADMIN_EMAILS`, `SMTP_URL`, необязательный `BRAVE_SEARCH_KEY` — веб-поиск Миры через Brave Search API; без него DuckDuckGo и Википедия…). Деплой его не трогает; после правки — `docker compose up -d` |
| `/opt/saturn/data` | `DATA_DIR`: база и ключ подписи — **бэкапить** |
| `/opt/saturn/app` | код из репозитория, перезаписывается каждым деплоем |

Перед приложением — Caddy с HTTPS (`deploy/Caddyfile`, сертификат Let's Encrypt для `DOMAIN`). Он же отдаёт лендинг
(`/opt/saturn/site`, копия `saturnsite/` при каждом деплое) и установщики `/download/*` из `/opt/saturn/downloads` —
ссылка `DOWNLOAD_URL` (по умолчанию `PUBLIC_URL/download/Saturn.dmg`) уходит в письме об одобрении:

```bash
scp saturnmacos/build/Artifact.dmg deploy@139.100.236.186:/opt/saturn/downloads/Saturn.dmg
```
Сменить домен: A-запись на сервер, поменять `DOMAIN` и `PUBLIC_URL` в `.env`, `docker compose up -d`.

Логи и коды входа (пока не задан `SMTP_URL`):

```bash
ssh deploy@139.100.236.186 'cd /opt/saturn/app/deploy && docker compose logs -f saturnadmin'
```

Новый сервер готовится один раз скриптом [`deploy/setup-server.sh`](deploy/setup-server.sh) (Docker, пользователь `deploy`, ufw),
затем в секреты репозитория кладутся `DEPLOY_HOST`, `DEPLOY_SSH_KEY` (приватный ключ `deploy`) и `DEPLOY_KNOWN_HOSTS`.

Персональные данные пользователей из РФ по 152-ФЗ должны храниться в России.

## Веб-версия

`saturnweb` хранит данные здесь: `/v1/w/*` (страницы, пространства, виджеты, настройки, события, файлы, почта по IMAP,
прокси CalDAV, модели, новости) и `/v1/mcp` — Artifact MCP по HTTP. Нужен одобренный доступ в бету.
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
| `POST /v1/auth/request` `{email, device?, platform?}` | Письмо для входа (не чаще раза в минуту): кнопка «Войти» со ссылкой `/auth/<link>` и 6-значный код. Ответ `{ok, poll}`. Только если заявку одобрили, иначе 403: `code` = `beta_waiting`, `beta_rejected`, `beta_none` или `blocked` |
| `POST /v1/auth/poll` `{poll, device?, platform?, appVersion?, osVersion?}` | Приложение спрашивает раз в 2 с: `{pending: true}`, пока кнопку в письме не нажали, потом — как `verify`. 410 `login_expired` — ссылка устарела или ей уже вошли |
| `POST /v1/auth/verify` `{email, code, device?, platform?, appVersion?, osVersion?}` | Код → `{token, user, beta, plan, license}` |
| `GET /v1/me` | `{user, beta, plan, license}` — звать при старте и раз в день. Если доступ закрыли, сеанс жив, но `beta` ≠ `approved` — приложение показывает экран входа. Заголовки `X-Saturn-Platform`, `X-Saturn-Version`, `X-Saturn-OS` по желанию |
| `POST /v1/me/profile` `{name?, nickname}` | Онбординг: имя и ник (3–24 символа `a-z0-9_.`, уникален; 409 `nickname_taken`) → как `/v1/me` |
| `GET /v1/me/sessions` | Сеансы аккаунта для «Настройки → Аккаунт → Устройства»: `{sessions: [{id, device, platform, createdAt, lastUsedAt, current}]}` |
| `POST /v1/me/sessions/revoke` `{id}` или `{others: true}` | Выйти на другом устройстве или на всех, кроме текущего → `{ok, revoked}`; сервисным токенам недоступно |
| `POST /v1/beta/apply` `{platform?, comment?}` | Записаться на тест → `{status}`. Без токена (лендинг): `{email, name, occupation?, comment?, contact?, platform?, consent: true, website: ""}` → `{ok}`; `website` — ловушка для ботов |
| `POST /v1/auth/logout` | Завершить сеанс |
| `GET /v1/license/public-key` | `{alg: "Ed25519", key}` — 32 байта в base64, вшиваются в приложение |

`platform` — `macos`, `ios`, `android`, `windows` или `web`. `beta` — `none`, `waiting`, `approved`, `rejected`.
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
