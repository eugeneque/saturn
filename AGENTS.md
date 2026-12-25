# Правила работы с пользователем

- Явная просьба пользователя реализовать или исправить функциональность означает поручение выполнить работу до проверяемого результата.
- Не запрашивать повторное подтверждение уже согласованного объёма работы. Самостоятельно принимать обратимые технические решения в рамках задачи.
- При обнаружении ошибок продолжать исправления и проверки, а не завершать работу сообщением о незавершённости.
- Задавать вопросы только при действительно недостающей информации, которую нельзя получить из проекта, или при обязательном ограничении безопасности. Объяснять конкретную причину вопроса.
- Не выдавать частичный результат за готовое решение. В итоговом сообщении сообщать фактически выполненные изменения и результаты проверок.
- Сохранять существующие пользовательские изменения; не откатывать чужую работу.
- Выполнять задачи максимально быстро: не повторять исследования и проверки без необходимости, сразу выбирать кратчайший путь к проверяемому результату и не растягивать работу лишними шагами.
- При длительных сборках и публикациях сразу сообщать промежуточный результат и текущий этап: например, отдельно «код уже в main», «идёт сборка» и «опубликовано». Не создавать впечатление, что быстрая операция всё ещё выполняется.

# Устройство репозитория

Монорепозиторий Artifact. Импортов между папками нет: общее между платформами — только API `saturnadmin`; если что-то нужно двум платформам, это либо API на сервере, либо осознанный дубль.

| Папка | Что внутри |
|---|---|
| `saturnmacos` | Нативное macOS-приложение (SwiftUI + AppKit), основная разработка |
| `saturnios`, `saturnandroid` | Пока только README-заглушки |
| `saturnwin` | Windows-приложение на Electron: окно — веб-версия с сервера, плюс нативная часть (трей, панель, медиа) |
| `saturnweb` | Веб-версия (`/app/`): ES-модули без сборки, Preact + htm из `vendor/` |
| `saturnsite` | Статичный публичный сайт: лендинг, скачивание |
| `saturnadmin` | Сервер аккаунтов и админ-панель: Node 24, TypeScript запускается напрямую без сборки, база — встроенный SQLite |
| `docs` | Документация, в т.ч. `saturn-openapi.json` — спецификация API |

# Интерфейс веб-версии

- Новые экраны и элементы собираются из компонентов дизайн-системы (облик BoardUI): `saturnweb/src/ui.js`, `src/ds.js`, `src/settingsui.js`; витрина — `#/design`, перечень — в [saturnweb/README.md](saturnweb/README.md). Свой CSS для кнопок, полей, меню, меток, карточек не писать.
- Нет нужного компонента — добавить его в `src/ds.js` (класс `ds-*`, только токены из `editor/tokens.css`) и пример на витрину `src/design.js`.
- Длинные пояснения — в `HelpTip` или пустое состояние; правка объекта — в боковой панели `sheet`.

# Сборка и проверки

- `saturnadmin`: `npm run check` (tsc --noEmit), `npm test` (`node --test test/*.test.ts`); точечные наборы — `npm run test:metrics`, `npm run test:collaboration`; регрессии редактора — `node --test test/table.e2e.ts test/table-safety.e2e.ts test/table-layout.e2e.ts` (с `TEST_BROWSER=webkit` — в WebKit).
- `saturnmacos`: `./scripts/build-app.sh` (из папки `saturnmacos`), установщик — `./scripts/build-dmg.sh`, выпуск — `VERSION=x.y.z NOTES="…" ./scripts/release.sh`. Для отладки рендера: `swift build && .build/debug/Saturn --snapshot /tmp/snap`.
- `saturnwin`: `npm test`, смоук — `node scripts/smoke.js`, установщик — `npm run dist` (собирается и на macOS).
- `saturnweb` и `saturnsite`: сборки нет; веб локально поднимается вместе с сервером: `cd saturnadmin && WEB_DIR=../saturnweb ADMIN_EMAILS=dev@saturn.test ADMIN_PASSWORD=dev-password DATA_DIR=data-dev npm run dev` → http://localhost:8787/app/.

# Связанные копии кода

Редактор страниц живёт в двух копиях: `saturnmacos/Resources/editor` (WKWebView) и `saturnweb/editor` (браузер). Правки блоков, таблиц, slash-меню и т.п. нужно осознанно вносить в обе копии и проверять e2e-тестами из `saturnadmin`.

# CI/CD

Push в `main` запускает workflow по изменённым папкам (`.github/workflows/`):

- `saturnadmin.yml` — `npm run check` + `npm test`. На сервер не выкладывает: корпоративный сервер забирает `main` сам (`update.sh`, см. `saturnadmin/deploy/CORPORATE.md`); выкладка на отдельный сервер с Docker — только вручную.
- `saturnmacos.yml` — тесты; если задана переменная репозитория `SATURN_SERVER` — сборка и подпись DMG, публикация архива и ленты обновлений `appcast.xml`.
- `saturnwin.yml` — тесты; если задана `SATURN_SERVER` — установщик, выкладка `latest.yml` и `Saturn-Setup.exe` на сервер.

Push сам по себе не доставка: на сервере изменения появятся после `update.sh` (вручную, из админки или ночью; админка `/admin`, веб `/app/`).

# Соглашения

- Документация и сообщения в репозитории — на русском.
- Время в API — миллисекунды Unix. Ответы API — JSON; ошибки — `{ "error": "текст для пользователя" }` с кодом 4xx, может быть машинный `code`.
- Данные сервера — в `DATA_DIR`: `saturn.sqlite`, `license-ed25519.pem` (потеря = приложения перестанут принимать токены), `vault-key`, `secret` — всё это бэкапить, в репозиторий не коммитить.
- Ключ подписи токенов Ed25519 вшит в приложения; серверный адрес и ключ для релиза macOS передаются через `SATURN_SERVER` и `SATURN_LICENSE_KEY`.

# Подробности

По каждой папке есть свой README с полным описанием: [saturnadmin](saturnadmin/README.md) (API, развёртывание), [saturnmacos](saturnmacos/README.md), [saturnwin](saturnwin/README.md), [saturnweb](saturnweb/README.md), [saturnsite](saturnsite/README.md), [saturnios](saturnios/README.md), [saturnandroid](saturnandroid/README.md). Обзор репозитория — [README.md](README.md), спецификация API — `docs/saturn-openapi.json`.
