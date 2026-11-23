# Шпаргалка по серверу

## Код входа (пока не настроен SMTP_URL)

Сначала запросить код в приложении (действует 10 минут, новый — не чаще раза в минуту).

**Из веб-консоли хостинга** (она ломает `|` и `\`, поэтому без них):

```bash
cd /opt/saturn/app/deploy
docker compose logs --tail 30 saturnadmin
```

Искать последнюю строку `[mail] → почта: 123456 — код входа в Artifact`.

**С Мака по SSH** (когда ключ этого Мака будет в `/home/deploy/.ssh/authorized_keys`):

```bash
ssh deploy@139.100.236.186 'cd /opt/saturn/app/deploy && docker compose logs --tail 500 saturnadmin | grep -A1 "\[mail\]" | tail -2'
```

## Чтобы коды приходили на почту

В `/opt/saturn/.env`:

```
SMTP_URL=smtps://имя%40yandex.ru:пароль_приложения@smtp.yandex.ru:465
MAIL_FROM=Artifact <имя@yandex.ru>
```

`@` в логине — `%40`. Адрес в `MAIL_FROM` должен совпадать с логином, иначе Яндекс отклонит письмо.
Пароль — не от почты, а «пароль приложения» (id.yandex.ru → Безопасность → Пароли приложений → Почта).

Затем:

```bash
cd /opt/saturn/app/deploy
docker compose up -d
```

## Медленные запросы

Caddy пишет журнал запросов в `/opt/saturn/caddy/data/access.log` (файл root-only, читать через контейнер) (JSON, `duration` — секунды, ротация 20 МБ × 5).
Запросы дольше полусекунды среди последних 20 000 строк журнала:

```bash
ssh deploy@139.100.236.186 'cd /opt/saturn/app/deploy && docker compose exec -T caddy tail -n 20000 /data/access.log | grep -E "\"duration\":([1-9]|0\.[5-9])" | tail -30'
```
