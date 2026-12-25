# Artifact на корпоративном сервере

Сервер общий с другими проектами (`ubuntuai`, пользователь `ai`). Artifact работает службой systemd за действующим nginx,
код сервер забирает из GitHub сам — как oracle-tender. Свой Node.js 24 лежит в `/opt/artifact`, системный не меняется.

## 1. Связать сервер с GitHub

Один раз, от пользователя `ai` (без sudo):

```bash
ssh-keygen -t ed25519 -N "" -C "artifact-server" -f ~/.ssh/artifact_deploy
printf '\nHost github-artifact\n  HostName github.com\n  User git\n  IdentityFile ~/.ssh/artifact_deploy\n  IdentitiesOnly yes\n' >> ~/.ssh/config
chmod 600 ~/.ssh/config
cat ~/.ssh/artifact_deploy.pub
```

Показанную строку добавить в GitHub: репозиторий `saturn` → Settings → Deploy keys → Add deploy key, «Allow write access» не включать.
Ключ и имя `github-artifact` отдельные, потому что один deploy key действует только для одного репозитория.

```bash
ssh -T git@github-artifact      # на вопрос ответить yes; ждём «successfully authenticated»
```

Если порт 22 наружу закрыт: в блоке `github-artifact` заменить `HostName` на `ssh.github.com` и добавить `Port 443`.

## 2. Установить

```bash
git clone git@github-artifact:eugeneque/saturn.git ~/artifact
cd ~/artifact
sudo ./install.sh --admin you@example.com
```

Интерфейс откроется на `http://<адрес сервера>:8080`, пароль админки скрипт покажет в конце. Порт занят — `--http-port 8090`.

**Имя и HTTPS.** Без HTTPS пароли идут по сети открыто, а браузер не даёт записывать встречи и копировать в буфер. Когда есть
имя и сертификат:

```bash
sudo ./install.sh --domain artifact.example.ru --cert /путь/fullchain.pem --key /путь/privkey.pem
```

Другие сайты nginx при этом остаются как были. Сертификат обновили — `sudo systemctl reload nginx`.

**Прежние данные.** Остановить службу, положить в `/var/lib/artifact` содержимое старой папки данных (`saturn.sqlite`,
`license-ed25519.pem`, `vault-key`, `secret`, `files`, `mail`), удалить `saturn.sqlite-wal` и `-shm`, если их не было в копии,
`sudo chown -R ai: /var/lib/artifact`, запустить службу.

## 3. Обновлять

| | |
|---|---|
| Вручную | `sudo ./update.sh` |
| Из интерфейса | Админка → «Обновление» |
| Каждую ночь в 03:15 МСК | `sudo ./update.sh --enable-auto`, выключить — `--disable-auto` |
| Проверить, состояние | `sudo ./update.sh --check`, `sudo ./update.sh --status` |

Ставится то, что в `main` на GitHub. Перед обновлением сохраняется копия базы и ключей в `/var/backups/artifact` (последние 3).
Если новая версия не запустилась, скрипт показывает команды возврата; ночью эту же версию он второй раз не поставит.

## Где что лежит

| | |
|---|---|
| Настройки, LDAP | `/etc/artifact/artifact.env`, после правки `sudo systemctl restart artifact` |
| Данные | `/var/lib/artifact` — **включить в резервное копирование** целиком: копии при обновлении не содержат файлов и почты |
| Веб-версия, сайт, установщики | `/var/www/artifact` (`app`, `site`, `download`) |
| Сайт nginx | `/etc/nginx/sites-available/artifact.conf`; `install.sh` без `--update` пишет его заново |
| Журнал | `journalctl -u artifact -n 100 --no-pager` |

Встречи расшифровываются в облаке (RouterAI). Whisper на самом сервере не ставится: он занял бы все ядра и ~600 МБ диска.

Выпуск приложений для macOS и Windows на этот сервер пока не настроен: GitHub Actions выкладывает их по SSH, а сюда не заходит.
Пока не задана переменная репозитория `SATURN_SERVER`, эти workflow только гоняют тесты.
