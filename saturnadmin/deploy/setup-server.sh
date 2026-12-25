#!/bin/bash
# Однократная подготовка сервера (Ubuntu/Debian) под saturnadmin. Запускать от root:
#   sudo bash setup-server.sh new <домен> <почты админов через запятую>
# new — создать ключ для GitHub Actions и показать, что вписать в GitHub. Вместо new можно передать свой публичный ключ.
# Домен должен указывать на этот сервер. Повторный запуск безопасен: .env не перезаписывается, но new выпускает новый ключ
# взамен прежнего — его нужно снова вписать в GitHub.
set -euo pipefail

DEPLOY_KEY="${1:?нужно new или публичный SSH-ключ для GitHub Actions}"
DOMAIN="${2:?нужен домен, например 1-2-3-4.sslip.io}"
ADMIN_EMAILS="${3:?нужны почты админов}"

# Скрипт рассчитан на отдельный сервер: Caddy занимает порты 80 и 443, а ufw закрывает всё, кроме 22, 80 и 443.
# Рядом с другими сайтами он бы их сломал, поэтому до первой установки порты должны быть свободны.
if [ ! -f /opt/saturn/.env ] && ss -Hltn | awk '{print $4}' | grep -qE ':(80|443)$'; then
    echo "Порт 80 или 443 занят: на сервере уже работает другой сайт. Ничего не изменено." >&2
    exit 1
fi

export DEBIAN_FRONTEND=noninteractive

if ! command -v docker >/dev/null; then
    apt-get update -q
    apt-get install -yq ca-certificates curl rsync ufw
    curl -fsSL https://get.docker.com | sh
fi
command -v rsync >/dev/null || apt-get install -yq rsync

# Пользователь, под которым заходит GitHub Actions: только docker и /opt/saturn.
id deploy >/dev/null 2>&1 || useradd -m -s /bin/bash deploy
usermod -aG docker deploy
install -d -m 700 -o deploy -g deploy /home/deploy/.ssh
if [ "$DEPLOY_KEY" = new ]; then
    KEYS="$(mktemp -d)"
    trap 'rm -rf "$KEYS"' EXIT
    ssh-keygen -q -t ed25519 -N '' -C saturn-github-actions -f "$KEYS/key"
    DEPLOY_KEY="$(cat "$KEYS/key.pub")"
    [ ! -f /home/deploy/.ssh/authorized_keys ] || sed -i '/ saturn-github-actions$/d' /home/deploy/.ssh/authorized_keys
fi
grep -qxF "$DEPLOY_KEY" /home/deploy/.ssh/authorized_keys 2>/dev/null || echo "$DEPLOY_KEY" >> /home/deploy/.ssh/authorized_keys
chown deploy:deploy /home/deploy/.ssh/authorized_keys
chmod 600 /home/deploy/.ssh/authorized_keys

install -d -o deploy -g deploy /opt/saturn /opt/saturn/app /opt/saturn/site /opt/saturn/web /opt/saturn/downloads
install -d /opt/saturn/caddy/data /opt/saturn/caddy/config
install -d -m 700 -o 1000 -g 1000 /opt/saturn/data   # в контейнере — пользователь node (uid 1000)

if [ ! -f /opt/saturn/.env ]; then
    cat > /opt/saturn/.env <<ENV
DOMAIN=$DOMAIN
PUBLIC_URL=https://$DOMAIN
ADMIN_EMAILS=$ADMIN_EMAILS
ADMIN_PASSWORD=$(openssl rand -hex 16)
# LDAP_URL=ldaps://dc.example.com
# LDAP_BASE_DN=dc=example,dc=com
# LDAP_BIND_DN=cn=saturn,ou=service,dc=example,dc=com
# LDAP_BIND_PASSWORD=
LICENSE_DAYS=14
ENV
    chmod 600 /opt/saturn/.env
    chown deploy:deploy /opt/saturn/.env
fi

ufw allow OpenSSH >/dev/null
ufw allow 80/tcp >/dev/null
ufw allow 443 >/dev/null
ufw --force enable >/dev/null

echo "Пароль админки — ADMIN_PASSWORD в /opt/saturn/.env"
echo "Готово: /opt/saturn, пользователь deploy, ufw 22/80/443."

cat <<INFO

GitHub → Settings → Secrets and variables → Actions.

Вкладка Variables:
  SATURN_SERVER = https://$DOMAIN

Вкладка Secrets:
  DEPLOY_HOST = $DOMAIN
  DEPLOY_KNOWN_HOSTS = $DOMAIN $(cut -d' ' -f1,2 /etc/ssh/ssh_host_ed25519_key.pub)
INFO
if [ -n "${KEYS:-}" ]; then
    echo "  DEPLOY_SSH_KEY = всё, что ниже, вместе со строками BEGIN и END (на сервере ключ не сохраняется):"
    cat "$KEYS/key"
else
    echo "  DEPLOY_SSH_KEY = закрытая половина переданного ключа"
fi
