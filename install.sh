#!/usr/bin/env bash
#
#  Artifact · установка на сервер рядом с другими проектами (Ubuntu/Debian, systemd + nginx).
#
#      sudo ./install.sh --admin you@example.com                      интерфейс на http://<адрес сервера>:8080
#      sudo ./install.sh --admin you@example.com --domain a.example.ru              на порту 80 по имени
#      sudo ./install.sh --domain a.example.ru --cert полный.pem --key ключ.pem     HTTPS
#      ./install.sh --help                                            все ключи
#
#  Чужого не трогает: системный Node.js, другие сайты nginx и файрвол остаются как есть.
#  Повторный запуск безопасен: база, ключи и настройки сохраняются. Обновление — update.sh.

set -euo pipefail
umask 022

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PREFIX="${ARTIFACT_PREFIX:-}"          # для проверок без root: каталог вместо «/»
NODE_MAJOR=24                          # package.json → engines; системный Node.js не используем
NODE_ROOT="$PREFIX/opt/artifact"
NODE_BIN="$NODE_ROOT/node/bin"
ENV_DIR="$PREFIX/etc/artifact"
ENV_FILE="$ENV_DIR/artifact.env"
DATA_DIR="$PREFIX/var/lib/artifact"
STATE_DIR="$PREFIX/var/lib/artifact-update"
WWW_DIR="$PREFIX/var/www/artifact"
UNIT_DIR="$PREFIX/etc/systemd/system"
SERVICE=artifact

UPDATE=0; ADMIN=""; DOMAIN=""; CERT=""; KEY=""; HTTP_PORT=""; BACKEND_PORT=""

ok()   { printf '  ✔ %s\n' "$*"; }
info() { printf '  › %s\n' "$*"; }
warn() { printf '  ▲ %s\n' "$*" >&2; }
die()  { printf '\n  ✖ %s\n\n' "$*" >&2; exit 1; }
have() { command -v "$1" >/dev/null 2>&1; }

usage() {
  cat <<'USAGE'
Artifact — установка на сервер.

  sudo ./install.sh --admin почта[,почта] [ключи]

  --admin ПОЧТЫ        кто входит в админку (обязателен при первой установке)
  --domain ИМЯ         открывать по имени на порту 80 (рядом с другими сайтами nginx)
  --cert ФАЙЛ --key ФАЙЛ   сертификат и ключ для --domain: включает HTTPS
  --http-port ПОРТ     порт интерфейса без --domain (по умолчанию 8080)
  --backend-port ПОРТ  внутренний порт сервера (по умолчанию 8787)
  --update             развернуть уже скачанный код; вызывается из update.sh

Без --domain, --cert и --http-port повторный запуск берёт прежние значения.
USAGE
}

while [ $# -gt 0 ]; do
  case "$1" in
    --admin|--domain|--cert|--key|--http-port|--backend-port)
      [ $# -ge 2 ] && [ -n "$2" ] || die "После $1 нужно значение."
      case "$1" in
        --admin) ADMIN="$2" ;; --domain) DOMAIN="$2" ;; --cert) CERT="$2" ;; --key) KEY="$2" ;;
        --http-port) HTTP_PORT="$2" ;; --backend-port) BACKEND_PORT="$2" ;;
      esac
      shift 2 ;;
    --update) UPDATE=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) usage >&2; die "Неизвестный ключ: $1" ;;
  esac
done

[ "$(id -u)" = 0 ] || die "Нужны права root: sudo ./install.sh …"
have systemctl || die "Нужен systemd."
# От имени владельца каталога работают служба, git и npm — root в проекте файлов не оставляет.
OWNER="$(stat -c %U "$ROOT_DIR")"
[ "$OWNER" != root ] || die "Каталог $ROOT_DIR принадлежит root. Склонируйте проект от обычного пользователя, без sudo."
as_owner() { sudo -u "$OWNER" -H "$@"; }

# ── Настройки ────────────────────────────────────────────────────

get_env() { [ -f "$ENV_FILE" ] && sed -n "s/^$1=//p" "$ENV_FILE" | tail -1 || true; }
set_env() {
  local tmp="$ENV_FILE.tmp"
  { grep -v "^$1=" "$ENV_FILE" || true; printf '%s=%s\n' "$1" "$2"; } >"$tmp"
  chmod 600 "$tmp"
  mv -f "$tmp" "$ENV_FILE"
}

port_busy() { [ -n "$(ss -Hltn "sport = :$1")" ]; }
check_port() { [[ "$1" =~ ^[0-9]{1,5}$ ]] && [ "$1" -ge 1 ] && [ "$1" -le 65535 ] || die "Неверный порт: $1"; }

FIRST=0
[ -f "$ENV_FILE" ] || FIRST=1
if [ "$UPDATE" = 1 ]; then
  [ "$FIRST" = 0 ] || die "Artifact ещё не установлен. Сначала: sudo ./install.sh --admin почта"
fi

read_settings() {
  local old_http old_backend
  old_http="$(get_env SITE_PORT)"; old_backend="$(get_env PORT)"
  BACKEND_PORT="${BACKEND_PORT:-${old_backend:-8787}}"
  check_port "$BACKEND_PORT"
  [ "$FIRST" = 0 ] || [ -n "$ADMIN" ] || die "Укажите, кто входит в админку: --admin you@example.com"

  if [ -n "$HTTP_PORT" ] && [ -n "$DOMAIN" ]; then die "--domain и --http-port вместе не нужны: по имени сайт открывается на порту 80 или 443."; fi
  if [ -z "$HTTP_PORT" ] && [ -z "$DOMAIN" ]; then
    DOMAIN="$(get_env SITE_DOMAIN)"
    HTTP_PORT="$old_http"
  fi
  if [ -n "$DOMAIN" ]; then
    [[ "$DOMAIN" =~ ^[A-Za-z0-9.-]+$ ]] || die "Неверное имя: $DOMAIN"
    HTTP_PORT=80
    if [ -z "$CERT$KEY" ] && [ "$DOMAIN" = "$(get_env SITE_DOMAIN)" ]; then CERT="$(get_env SITE_CERT)"; KEY="$(get_env SITE_KEY)"; fi
  fi
  HTTP_PORT="${HTTP_PORT:-8080}"
  check_port "$HTTP_PORT"
  if [ -n "$CERT$KEY" ]; then
    [ -n "$DOMAIN" ] || die "--cert и --key работают вместе с --domain."
    [ -r "$CERT" ] && [ -r "$KEY" ] || die "Не нашёл сертификат или ключ: «$CERT», «$KEY»."
    CERT="$(realpath -s "$CERT")"; KEY="$(realpath -s "$KEY")"
  fi

  # Занятый порт — чужой, если он не из нашей прошлой установки.
  if [ "$BACKEND_PORT" != "$old_backend" ] && port_busy "$BACKEND_PORT"; then
    die "Порт $BACKEND_PORT занят. Выберите другой: --backend-port 8788"
  fi
  if [ -z "$DOMAIN" ] && [ "$HTTP_PORT" != "$old_http" ] && port_busy "$HTTP_PORT"; then
    die "Порт $HTTP_PORT занят. Выберите другой: --http-port 8090"
  fi
}

public_url() {
  if [ -n "$CERT" ]; then echo "https://$DOMAIN"
  elif [ -n "$DOMAIN" ]; then echo "http://$DOMAIN"
  else
    local ip
    ip="$(ip -4 route get 1.1.1.1 2>/dev/null | sed -n 's/.* src \([0-9.]*\).*/\1/p' | head -1)"
    echo "http://${ip:-127.0.0.1}:$HTTP_PORT"
  fi
}

write_settings() {
  install -d -m 700 "$ENV_DIR"
  if [ "$FIRST" = 1 ]; then
    ( umask 077; cat >"$ENV_FILE" <<ENV
# Настройки Artifact. После правки: sudo systemctl restart $SERVICE
# Все параметры — в saturnadmin/.env.example. Значения с пробелами и знаками берите в одинарные кавычки.
ADMIN_PASSWORD=$(openssl rand -hex 16)
# Вход через LDAP. Пока LDAP_URL не задан, пользователей и пароли заводят в админке.
# LDAP_URL=ldaps://dc.example.com
# LDAP_BASE_DN='dc=example,dc=com'
# LDAP_BIND_DN='cn=artifact,ou=service,dc=example,dc=com'
# LDAP_BIND_PASSWORD='пароль'
# LDAP_CA_FILE=/etc/ssl/certs/corp-ca.pem
LICENSE_DAYS=14
# Расшифровка встреч Whisper прямо на сервере: программы не ставятся, модели (~600 МБ) не скачиваются. Облачная работает.
LOCAL_TRANSCRIBE=0
# Ниже — значения из install.sh: их меняют повторным запуском с нужными ключами.
ENV
    )
  fi
  [ -z "$ADMIN" ] || set_env ADMIN_EMAILS "$ADMIN"
  set_env PORT "$BACKEND_PORT"
  set_env PUBLIC_URL "$(public_url)"
  set_env SITE_PORT "$HTTP_PORT"
  set_env SITE_DOMAIN "$DOMAIN"
  set_env SITE_CERT "$CERT"
  set_env SITE_KEY "$KEY"
}

# ── Программы ────────────────────────────────────────────────────

install_packages() {
  local need=() pair
  for pair in nginx:nginx git:git curl:curl xz:xz-utils openssl:openssl ffmpeg:ffmpeg; do
    have "${pair%%:*}" || need+=("${pair##*:}")
  done
  [ ${#need[@]} -gt 0 ] || return 0
  have apt-get || die "Поставьте вручную: ${need[*]}"
  info "ставлю пакеты: ${need[*]}"
  apt-get update -q >/dev/null
  DEBIAN_FRONTEND=noninteractive apt-get install -yq --no-install-recommends "${need[@]}" >/dev/null
}

# Свой Node.js в /opt/artifact: системный нужен другим проектам, менять его версию нельзя.
install_node() {
  local current arch base name tmp
  current="$("$NODE_BIN/node" -p 'process.versions.node.split(".")[0]' 2>/dev/null || true)"
  [ "$current" != "$NODE_MAJOR" ] || return 0
  case "$(uname -m)" in x86_64) arch=x64 ;; aarch64) arch=arm64 ;; *) die "Нет сборки Node.js для $(uname -m)" ;; esac
  base="https://nodejs.org/dist/latest-v$NODE_MAJOR.x"
  tmp="$(mktemp -d)"
  curl -fsSL "$base/SHASUMS256.txt" -o "$tmp/sums"
  name="$(awk '{print $2}' "$tmp/sums" | grep -E "^node-v[0-9.]+-linux-$arch\.tar\.xz$")"
  info "скачиваю $name"
  curl -fsSL "$base/$name" -o "$tmp/$name"
  (cd "$tmp" && grep "  $name\$" sums | sha256sum -c --quiet -) || die "Node.js скачался с ошибкой: не сошлась контрольная сумма."
  install -d "$NODE_ROOT"
  rm -rf "${NODE_ROOT:?}/${name%.tar.xz}"
  tar -xJf "$tmp/$name" -C "$NODE_ROOT" --no-same-owner
  ln -sfn "${name%.tar.xz}" "$NODE_ROOT/node"
  rm -rf "$tmp"
  ok "Node.js $("$NODE_BIN/node" -v) — отдельно от системного"
}

install_modules() {
  local app="$ROOT_DIR/saturnadmin" stamp sum
  stamp="$app/node_modules/.artifact-lock"
  sum="$(sha256sum "$app/package-lock.json" | cut -d' ' -f1)-$("$NODE_BIN/node" -v)"
  [ "$(cat "$stamp" 2>/dev/null || true)" != "$sum" ] || return 0
  info "ставлю зависимости"
  as_owner env PATH="$NODE_BIN:$PATH" npm --prefix "$app" ci --omit=dev --no-audit --no-fund --loglevel=error
  printf '%s' "$sum" | as_owner tee "$stamp" >/dev/null
}

# nginx не читает домашний каталог пользователя, поэтому статика копируется. Подмена каталога целиком — без полуобновлённых страниц.
publish_static() {
  local pair src dst
  install -d "$WWW_DIR" "$WWW_DIR/download"
  for pair in saturnweb:app saturnsite:site; do
    src="$ROOT_DIR/${pair%%:*}"; dst="$WWW_DIR/${pair##*:}"
    rm -rf "$dst.new" "$dst.old"
    cp -r "$src" "$dst.new"
    rm -f "$dst.new/README.md"
    chmod -R u=rwX,go=rX "$dst.new"
    [ ! -d "$dst" ] || mv "$dst" "$dst.old"
    mv "$dst.new" "$dst"
    rm -rf "$dst.old"
  done
}

# ── Служба ───────────────────────────────────────────────────────

write_units() {
  install -d "$UNIT_DIR"
  cat >"$UNIT_DIR/$SERVICE.service" <<UNIT
[Unit]
Description=Artifact: сервер
After=network-online.target
Wants=network-online.target

[Service]
User=$OWNER
WorkingDirectory=$ROOT_DIR/saturnadmin
Environment=NODE_ENV=production HOST=127.0.0.1 TRUST_PROXY=1 DATA_DIR=$DATA_DIR UPDATE_STATE_DIR=$STATE_DIR
EnvironmentFile=$ENV_FILE
ExecStart=$NODE_BIN/node src/server.ts
Restart=always
RestartSec=5
# Открытые вкладки держат поток уведомлений — дольше ждать их незачем.
TimeoutStopSec=10
NoNewPrivileges=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
UNIT

  # Кнопка «Обновить» в админке: сервер прав root не имеет и только кладёт файл-запрос.
  cat >"$UNIT_DIR/$SERVICE-update-web.service" <<UNIT
[Unit]
Description=Artifact: обновление по кнопке в админке
After=network-online.target

[Service]
Type=oneshot
ExecStart=$ROOT_DIR/update.sh --web
TimeoutStartSec=1h
UNIT
  cat >"$UNIT_DIR/$SERVICE-update-web.path" <<UNIT
[Unit]
Description=Artifact: ожидание запроса обновления

[Path]
PathExists=$DATA_DIR/update-request
Unit=$SERVICE-update-web.service

[Install]
WantedBy=multi-user.target
UNIT
  systemctl daemon-reload
  systemctl enable -q "$SERVICE.service"
  systemctl enable -q --now "$SERVICE-update-web.path"
}

wait_healthy() {
  for _ in $(seq 1 30); do
    curl -fs -o /dev/null "http://127.0.0.1:$BACKEND_PORT/healthz" && return 0
    sleep 1
  done
  journalctl -u "$SERVICE" -n 30 --no-pager >&2 || true
  die "Сервер не ответил за 30 секунд. Журнал выше; полностью: journalctl -u $SERVICE -n 200 --no-pager"
}

# ── nginx ────────────────────────────────────────────────────────

site_config() {
  if [ -n "$CERT" ]; then
    cat <<SITE
server {
    listen 80;
    server_name $DOMAIN;
    return 301 https://\$host\$request_uri;
}

SITE
  fi
  echo "server {"
  if [ -n "$CERT" ]; then
    printf '    listen 443 ssl;\n    server_name %s;\n    ssl_certificate "%s";\n    ssl_certificate_key "%s";\n' "$DOMAIN" "$CERT" "$KEY"
  else
    printf '    listen %s;\n    server_name %s;\n' "$HTTP_PORT" "${DOMAIN:-_}"
  fi
  cat <<SITE

    absolute_redirect off;
    gzip on;
    gzip_types text/css application/javascript text/javascript application/json image/svg+xml;
    gzip_min_length 1024;

    # Размер файлов проверяет сам сервер.
    client_max_body_size 0;

    location ~ ^/(v1/|admin(/|\$)|healthz\$) {
        proxy_pass http://127.0.0.1:$BACKEND_PORT;
        proxy_http_version 1.1;
        proxy_set_header Connection "";
        proxy_set_header Host \$http_host;
        # Именно \$remote_addr: по этому адресу считаются попытки входа, присланный клиентом заголовок брать нельзя.
        proxy_set_header X-Forwarded-For \$remote_addr;
        proxy_set_header X-Forwarded-Proto \$scheme;
        # Живые уведомления (/v1/w/events) и долгие ответы моделей идут потоком.
        proxy_buffering off;
        proxy_request_buffering off;
        proxy_read_timeout 1h;
        proxy_send_timeout 1h;
    }

    location = /app { return 308 /app/; }
    location /app/ {
        root $WWW_DIR;
        index index.html;
        add_header Cache-Control "no-cache" always;
        add_header X-Content-Type-Options nosniff always;
        add_header Referrer-Policy same-origin always;
    }
    location /download/ {
        root $WWW_DIR;
        add_header Content-Disposition attachment;
    }
    location / {
        root $WWW_DIR/site;
        index index.html;
        add_header Cache-Control "no-cache" always;
    }

    error_page 404 /404.html;
    location = /404.html { internal; root $WWW_DIR/app; }
}
SITE
}

write_site() {
  local dir="$PREFIX/etc/nginx/conf.d" file link="" backup=""
  [ ! -d "$PREFIX/etc/nginx/sites-available" ] || dir="$PREFIX/etc/nginx/sites-available"
  file="$dir/artifact.conf"
  if [ -f "$file" ]; then backup="$(mktemp)"; cp "$file" "$backup"; fi
  site_config >"$file"
  if [ -d "$PREFIX/etc/nginx/sites-enabled" ]; then
    link="$PREFIX/etc/nginx/sites-enabled/artifact.conf"
    ln -sfn "$file" "$link"
  fi
  local err
  if ! err="$(nginx -t 2>&1)"; then
    printf '%s\n' "$err" >&2
    # Оставить сломанный конфиг нельзя: при следующем перезапуске nginx упали бы и соседние сайты.
    if [ -n "$backup" ]; then mv -f "$backup" "$file"; else rm -f "$file" ${link:+"$link"}; fi
    die "nginx не принял настройку сайта. Вернул как было, другие сайты не затронуты."
  fi
  [ -z "$backup" ] || rm -f "$backup"
}

enable_site() {
  systemctl enable -q nginx
  systemctl reload-or-restart nginx
  if have ufw && ufw status | grep -q "Status: active"; then
    ufw allow "$HTTP_PORT/tcp" >/dev/null
    [ -z "$CERT" ] || ufw allow 443/tcp >/dev/null
  fi
}

# ── Ход установки ────────────────────────────────────────────────

if [ "$UPDATE" = 1 ]; then
  BACKEND_PORT="$(get_env PORT)"
else
  read_settings
  install_packages
  install -d -m 700 -o "$OWNER" "$DATA_DIR"
  install -d -m 755 "$STATE_DIR"
fi

install_node
install_modules
ok "зависимости"
publish_static
if [ "$UPDATE" = 0 ]; then
  # Сначала проверка nginx: с негодным сертификатом не меняется ничего.
  write_site
  write_settings
fi
ok "веб-версия и сайт: $WWW_DIR"
write_units
systemctl restart "$SERVICE"
wait_healthy
ok "сервер работает (служба $SERVICE)"
as_owner git -C "$ROOT_DIR" log -1 --format='%h · %cd · %s' --date=format:'%d.%m.%Y %H:%M' >"$STATE_DIR/version" 2>/dev/null || true

[ "$UPDATE" = 0 ] || exit 0

enable_site
ok "сайт nginx"
URL="$(get_env PUBLIC_URL)"
cat <<DONE

  Artifact установлен.

  Админка:       $URL/admin
  Веб-версия:    $URL/app/
  Вход:          $(get_env ADMIN_EMAILS)
  Пароль:        $(get_env ADMIN_PASSWORD)

  Настройки и LDAP: sudo nano $ENV_FILE, затем sudo systemctl restart $SERVICE
  Обновление:       sudo ./update.sh  (каждую ночь само: sudo ./update.sh --enable-auto)
  Данные:           $DATA_DIR — включите в резервное копирование
DONE
[ -n "$CERT" ] || warn "Без HTTPS пароли идут по сети открыто, а браузер не даёт запись встреч и копирование в буфер. Сертификат: --domain … --cert … --key …"
