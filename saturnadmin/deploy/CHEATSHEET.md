# Шпаргалка по серверу

## Вход в админку

Почта из `ADMIN_EMAILS` и пароль `ADMIN_PASSWORD` из `/opt/saturn/.env`. Он работает и тогда, когда LDAP недоступен.

## Подключить LDAP

В `/opt/saturn/.env` (все параметры — в `saturnadmin/.env.example`):

```
LDAP_URL=ldaps://dc.example.com
LDAP_BASE_DN=dc=example,dc=com
LDAP_BIND_DN=cn=saturn,ou=service,dc=example,dc=com
LDAP_BIND_PASSWORD='пароль служебной записи'
```

Свой корневой сертификат положите в `/opt/saturn/data` и укажите `LDAP_CA_FILE=/data/ldap-ca.pem`. Затем:

```bash
cd /opt/saturn/app/deploy
docker compose up -d
docker compose logs --tail 30 saturnadmin
```

В журнале должно быть `Вход через LDAP: …`; ошибки каталога начинаются с `LDAP:`.

## Медленные запросы

Caddy пишет журнал запросов в `/opt/saturn/caddy/data/access.log` (файл root-only, читать через контейнер) (JSON, `duration` — секунды, ротация 20 МБ × 5).
Запросы дольше полусекунды среди последних 20 000 строк журнала:

```bash
ssh deploy@<домен> 'cd /opt/saturn/app/deploy && docker compose exec -T caddy tail -n 20000 /data/access.log | grep -E "\"duration\":([1-9]|0\.[5-9])" | tail -30'
```
