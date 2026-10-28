# Saturn для браузера

Веб-версия Saturn: то же, что в macOS-приложении, кроме Saturn в вырезе камеры. Адрес — **`/app/`** на домене
сервера (`https://139-100-236-186.sslip.io/app/`). Вход — та же закрытая бета и тот же аккаунт.

Без сборки: ES-модули, [Preact + htm](https://github.com/developit/htm) одним файлом в `vendor/`, значки Lucide
(`src/icons.js`). Данные живут на сервере `saturnadmin` (`/v1/w/*`), а не в браузере — поэтому одна база видна
с любого компьютера.

## Запуск локально

```bash
cd saturnadmin && WEB_DIR=../saturnweb ADMIN_EMAILS=dev@saturn.test DATA_DIR=data-dev npm run dev
```

Откройте http://localhost:8787/app/ — код входа печатается в консоль сервера. На боевом сервере `/app/` отдаёт
Caddy из `/opt/saturn/web` (копия этой папки при каждом деплое, см. `.github/workflows/saturnadmin.yml`).

## Что где

| | macOS | Веб |
|---|---|---|
| Страницы | `Resources/editor` в WKWebView | та же копия `editor/` во фрейме; мост — `editor/web.js` ↔ `src/page.js` |
| База | SQLite профиля | сервер: `saturnadmin/src/workspace.ts`, в браузере — `src/store.js` |
| Файлы, обложки, аватар | папка профиля | `/v1/w/files` → ссылка `/v1/f/<id>` |
| Почта (IMAP) | `Mail/` | сервер: `saturnadmin/src/mailbox.ts`; вид — `src/mail.js` |
| Календари (CalDAV) | `Calendar/` | запросы — через сервер (`/v1/w/caldav`), разбор iCalendar и повторы — `src/calendar/` |
| Даты в тексте | `Automation/DateDetector.swift` | `src/dates.js` |
| Модели | ключи в Связке ключей | Claude и OpenAI — через сервер, ключи там зашифрованы (`vault.ts`); Ollama — из браузера напрямую (`OLLAMA_ORIGINS`) |
| Встречи | детектор звонков, whisper.cpp, Qwen | кнопка «Записать встречу»: микрофон + звук вкладки, расшифровка Whisper (OpenAI) или распознавание речи Chrome, саммари — подключённой моделью |
| Saturn MCP | `Saturn --mcp` (stdio) | `/v1/mcp` по HTTP с личным токеном |
| Новости, превью ссылок, курсы | напрямую | через сервер (`saturnadmin/src/feeds.ts`) |

Чего в браузере нет: Saturn в чёлке, «Сейчас играет» из системных плееров (виджет играет свой поток), локальные
модели внутри приложения, автоматическое обнаружение звонков.

Пароли почты, календарей и ключи моделей хранятся на сервере зашифрованными (ключ — `DATA_DIR/vault-key`) и
обратно в браузер не отдаются.

## Значки

`src/icons.js` собирается из [lucide-static](https://lucide.dev) по именам, которые встречаются в `src/` — добавили
новый значок, пересоберите файл (имя иконки = имя файла в `lucide-static/icons`).
