#!/bin/bash
# Однократная подготовка сервера (Ubuntu/Debian) под saturnadmin. Запускать от root:
#   ssh root@HOST bash -s -- "'<публичный ключ деплоя>'" <домен> <почты админов через запятую> < setup-server.sh
# Повторный запуск безопасен: ничего не ломает и .env не перезаписывает.
set -euo pipefail

DEPLOY_KEY="${1:?нужен публичный SSH-ключ для GitHub Actions}"
DOMAIN="${2:?нужен домен, например 1-2-3-4.sslip.io}"
ADMIN_EMAILS="${3:?нужны почты админов}"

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
grep -qxF "$DEPLOY_KEY" /home/deploy/.ssh/authorized_keys 2>/dev/null || echo "$DEPLOY_KEY" >> /home/deploy/.ssh/authorized_keys
chown deploy:deploy /home/deploy/.ssh/authorized_keys
chmod 600 /home/deploy/.ssh/authorized_keys

install -d -o deploy -g deploy /opt/saturn /opt/saturn/app /opt/saturn/site /opt/saturn/downloads
install -d /opt/saturn/caddy/data /opt/saturn/caddy/config
install -d -m 700 -o 1000 -g 1000 /opt/saturn/data   # в контейнере — пользователь node (uid 1000)

if [ ! -f /opt/saturn/.env ]; then
    cat > /opt/saturn/.env <<ENV
DOMAIN=$DOMAIN
PUBLIC_URL=https://$DOMAIN
ADMIN_EMAILS=$ADMIN_EMAILS
# SMTP_URL=smtps://name%40yandex.ru:app-password@smtp.yandex.ru:465
# MAIL_FROM=Artifact <name@yandex.ru>
LICENSE_DAYS=14
BETA_DEFAULT_DAYS=90
ENV
    chmod 600 /opt/saturn/.env
    chown deploy:deploy /opt/saturn/.env
fi

ufw allow OpenSSH >/dev/null
ufw allow 80/tcp >/dev/null
ufw allow 443 >/dev/null
ufw --force enable >/dev/null

echo "Готово: /opt/saturn, пользователь deploy, ufw 22/80/443."
