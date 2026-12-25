# Artifact для Windows

Приложение на Electron: окно Artifact — это веб-версия сервера (`/app/`, см. [saturnweb](../saturnweb/README.md)), поэтому все страницы,
пространства, задачи, почта, календари, новости, виджеты, модели, MCP, «Что нового» и вход работают так же, как на macOS и в вебе,
и всегда на последней версии. Нативная часть добавляет то, чего в браузере нет. Исходники других платформ сюда не копируются:
окно обращается к модулям страницы через `executeJavaScript` (`src/webbridge.js`).

| macOS | Windows |
|---|---|
| Artifact в вырезе камеры | Плавающая панель по центру верхнего края экрана (`overlay/`, `src/overlay.js`): «таблетка» с маскотом, при наведении раскрывается |
| Значок в строке меню | Значок в трее: открыть, новая страница, запись встречи, панель вкл/выкл, настройки, обновления, автозапуск |
| Настроение по журналам Claude Code и Codex | То же: `src/agents.js` читает `%USERPROFILE%\.claude\projects` и `.codex\sessions` (или `CODEX_HOME`), `src/activity.js` — порт ActivityHub |
| «Сейчас играет» (MediaRemote + мост) | Системные медиа-сессии Windows (SMTC) через PowerShell, `src/media.js`: Spotify, Яндекс Музыка, Apple Music, вкладки браузеров; пауза, трек вперёд/назад. Музыка — наушники, видео — попкорн |
| Обнаружение звонков (микрофон CoreAudio) | Реестр `CapabilityAccessManager\ConsentStore\microphone` (`LastUsedTimeStop = 0`) + заголовки окон браузеров: Телемост, Zoom, Discord, Compass, Element (`src/meetingdetect.js`) |
| Запись встречи: микрофон + process tap | Микрофон + звук всей системы (WASAPI loopback через `setDisplayMediaRequestHandler`); дальше — запись, расшифровка на сервере и саммари как в вебе |
| Sparkle | `electron-updater`: лента `latest.yml` в `/download/win/`, тихая загрузка, установка при выходе или по плашке «Обновить» на панели |
| `saturn://page/<id>`, `whats-new`, `pro` | Те же ссылки (протокол регистрируется установщиком) |
| Ollama из приложения | Окно подставляет origin Ollama, `OLLAMA_ORIGINS` не нужен |

Закрытие окна оставляет Artifact в трее; выход — «Выход» в меню трея.

## Запуск и сборка

```bash
cd saturnwin
npm install
npm start                 # сервер — http://localhost:8787, другой — SATURN_SERVER=https://домен
npm test                  # разбор журналов, настроение, реестр микрофона, классификация плеера
node scripts/smoke.js     # запускает приложение и проверяет окно и панель
npm pkg set saturnServer=https://домен              # адрес, который вшивается в приложение (не коммитить)
SATURN_SERVER=https://домен npm run dist            # dist/Saturn-Setup-<версия>.exe + latest.yml (собирается и на macOS)
```

После push изменений `saturnwin/**` в `main` workflow `.github/workflows/saturnwin.yml` запускает тесты, собирает установщик
(версия `0.1.<номер запуска>`) и выкладывает его на сервер: `/download/win/Saturn-Setup.exe`
и `latest.yml` последним. Нужны те же Secrets, что и для macOS: `DEPLOY_HOST`, `DEPLOY_SSH_KEY`, `DEPLOY_KNOWN_HOSTS`, и переменная `SATURN_SERVER`.

## Чего пока нет

- Установщик не подписан сертификатом Windows: SmartScreen покажет предупреждение.
- Локальные модели внутри приложения (whisper.cpp и Qwen/llama-server): расшифровку встреч делает сервер, саммари — подключённая модель, Ollama работает.
- `Artifact --mcp` по stdio: вместо него HTTP-адрес `/v1/mcp` на странице «Artifact MCP».
- Части с Windows-API (плеер, реестр микрофона, WASAPI loopback, трей, автозапуск) покрыты тестами разбора, но на живой Windows ещё не запускались:
  проверьте их на машине с Windows.
