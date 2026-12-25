#!/usr/bin/env bash
#
#  Artifact · обновление с GitHub: копия базы → git pull → install.sh --update → проверка.
#
#      sudo ./update.sh                       обновить, если в main есть новая версия
#      sudo ./update.sh --check               только проверить
#      sudo ./update.sh --status              версия, автообновление, журнал
#      sudo ./update.sh --enable-auto [ЧЧ:ММ] обновляться каждую ночь (03:15 МСК)
#      sudo ./update.sh --disable-auto        выключить
#      sudo ./update.sh --force               развернуть текущую версию заново
#
#  Данные, настройки (/etc/artifact) и сайт nginx не меняются.

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PREFIX="${ARTIFACT_PREFIX:-}"
BRANCH="${UPDATE_BRANCH:-main}"
DATA_DIR="$PREFIX/var/lib/artifact"
STATE_DIR="$PREFIX/var/lib/artifact-update"
BACKUP_DIR="$PREFIX/var/backups/artifact"
UNIT_DIR="$PREFIX/etc/systemd/system"
NODE="$PREFIX/opt/artifact/node/bin/node"
KEEP_BACKUPS=3
MIN_FREE_MB=1024
TIMER=artifact-update
AUTO_TIME="03:15"      # oracle-tender на том же сервере обновляется в 02:30 и убирает диск в 03:45

ACTION=update; YES=0; FORCE=0; WEB=0; AUTO=0
BACKUP=""; RESULT=updated

ok()   { printf '  ✔ %s\n' "$*"; }
info() { printf '  › %s\n' "$*"; }
die()  { printf '\n  ✖ %s\n\n' "$*" >&2; exit 1; }
log()  { printf '[%s] %s\n' "$(date '+%F %T')" "$*" >>"$STATE_DIR/update.log"; }

git_() { sudo -u "$OWNER" -H env GIT_TERMINAL_PROMPT=0 GIT_SSH_COMMAND="ssh -o BatchMode=yes -o ConnectTimeout=20" git -C "$ROOT_DIR" "$@"; }
describe() { git_ log -1 --format='%h · %cd · %s' --date=format:'%d.%m.%Y %H:%M' "$1"; }
free_mb() { df -Pm "$1" | awk 'NR == 2 { print $4 }'; }

# 0 — есть что ставить, 1 — новой версии нет.
check() {
  local err
  if ! err="$(git_ fetch --quiet origin "$BRANCH" 2>&1)"; then
    printf '%s\n' "$err" >&2
    case "$err" in
      *"Host key verification failed"*) die "Сервер ещё не знает GitHub. Один раз от $OWNER: ssh -T git@github-artifact — и ответьте yes." ;;
      *"Permission denied"*|*"not found"*|*"could not read Username"*) die "GitHub не пускает к репозиторию $(git_ remote get-url origin). Проверьте deploy key: saturnadmin/deploy/CORPORATE.md." ;;
      *) die "Не удалось связаться с GitHub." ;;
    esac
  fi
  LOCAL="$(git_ rev-parse HEAD)"; REMOTE="$(git_ rev-parse "origin/$BRANCH")"
  info "установлена: $(describe "$LOCAL")"
  if [ "$LOCAL" = "$REMOTE" ]; then ok "это последняя версия"; return 1; fi
  if git_ merge-base --is-ancestor "$REMOTE" "$LOCAL"; then ok "она новее, чем в $BRANCH на GitHub"; return 1; fi
  info "на GitHub:   $(describe "$REMOTE")"
  git_ log --no-merges --format='      %h  %s' "$LOCAL..$REMOTE"
}

# Копия базы средствами SQLite: сервер при этом работает. Рядом — ключи, без которых база бесполезна.
backup() {
  local need size=0 dir
  [ -f "$DATA_DIR/saturn.sqlite" ] || return 0
  install -d -m 700 -o "$OWNER" "$BACKUP_DIR"
  find "$BACKUP_DIR" -mindepth 1 -maxdepth 1 -name '*.part' -exec rm -rf {} +
  size="$(du -m "$DATA_DIR/saturn.sqlite" | cut -f1)"
  need=$((size + MIN_FREE_MB))
  [ "$(free_mb "$BACKUP_DIR")" -ge "$need" ] || die "Мало места: свободно $(free_mb "$BACKUP_DIR") МБ, нужно $need МБ. Обновление не начато."
  dir="$BACKUP_DIR/$(date +%Y%m%d-%H%M%S)-${LOCAL:0:7}"
  sudo -u "$OWNER" mkdir -m 700 "$dir.part"
  # shellcheck disable=SC2016
  sudo -u "$OWNER" "$NODE" --no-warnings -e '
    const { DatabaseSync } = require("node:sqlite");
    const [from, to] = process.argv.slice(1);
    const db = new DatabaseSync(from);
    db.exec("PRAGMA busy_timeout = 10000");
    db.prepare("VACUUM INTO ?").run(to);
  ' "$DATA_DIR/saturn.sqlite" "$dir.part/saturn.sqlite"
  local f
  for f in license-ed25519.pem vault-key secret; do
    [ ! -f "$DATA_DIR/$f" ] || cp -p "$DATA_DIR/$f" "$dir.part/"
  done
  mv "$dir.part" "$dir"
  BACKUP="$dir"
  # Имена начинаются с даты, поэтому порядок имён — порядок времени.
  find "$BACKUP_DIR" -mindepth 1 -maxdepth 1 -type d | sort | head -n "-$KEEP_BACKUPS" | xargs -r rm -rf --
  ok "копия базы: $BACKUP"
}

update() {
  exec 9>"$STATE_DIR/lock"
  flock -n 9 || die "Обновление уже идёт."
  local dirty previous rc=0
  if ! check && [ "$FORCE" = 0 ]; then RESULT=uptodate; return 0; fi
  # После отката ночью ту же неудачную версию не ставим — ждём следующую; вручную и кнопкой можно.
  if [ "$AUTO" = 1 ] && [ "$(cat "$STATE_DIR/failed" 2>/dev/null || true)" = "$REMOTE" ]; then
    info "эта версия уже не запустилась — жду следующую"; return 0
  fi
  if [ "$LOCAL" != "$REMOTE" ] && [ "$FORCE" = 0 ]; then
    dirty="$(git_ status --porcelain --untracked-files=no)"
    [ -z "$dirty" ] || { printf '%s\n' "$dirty" >&2; die "На сервере изменены файлы проекта — обновление остановлено, чтобы их не затереть."; }
    git_ merge-base --is-ancestor "$LOCAL" "$REMOTE" || die "Версия на сервере разошлась с GitHub: есть свои коммиты."
  fi
  if [ "$YES" = 0 ] && [ -t 0 ]; then
    read -r -p "  Установить? [Y/n] " answer
    case "$answer" in n*|N*|н*|Н*) die "Отменено." ;; esac
  fi
  previous="$LOCAL"
  backup
  if [ "$FORCE" = 0 ]; then
    git_ checkout -q "$BRANCH"
    git_ merge -q --ff-only "origin/$BRANCH"
  fi
  "$ROOT_DIR/install.sh" --update || rc=$?
  if [ "$rc" != 0 ]; then
    git_ rev-parse HEAD >"$STATE_DIR/failed"
    log "ОШИБКА: ${previous:0:7} → $(git_ rev-parse --short HEAD), код $rc"
    cat >&2 <<BACK

  ✖ Новая версия не запустилась. Вернуть прежнюю:
      sudo systemctl stop artifact
      sudo -u $OWNER git -C $ROOT_DIR checkout -q $previous
      sudo rm -f $DATA_DIR/saturn.sqlite-wal $DATA_DIR/saturn.sqlite-shm
      sudo cp --preserve=mode,ownership $BACKUP/saturn.sqlite $DATA_DIR/saturn.sqlite
      sudo $ROOT_DIR/install.sh --update

BACK
    exit "$rc"
  fi
  rm -f "$STATE_DIR/failed"
  log "готово: ${previous:0:7} → $(git_ rev-parse --short HEAD)"
  ok "работает версия $(describe HEAD)"
}

enable_auto() {
  cat >"$UNIT_DIR/$TIMER.service" <<UNIT
[Unit]
Description=Artifact: обновление с GitHub
After=network-online.target
Wants=network-online.target

[Service]
Type=oneshot
ExecStart=$ROOT_DIR/update.sh --auto
TimeoutStartSec=1h
UNIT
  cat >"$UNIT_DIR/$TIMER.timer" <<UNIT
[Unit]
Description=Artifact: ежедневное обновление

[Timer]
OnCalendar=*-*-* $AUTO_TIME:00 Europe/Moscow
Persistent=true

[Install]
WantedBy=timers.target
UNIT
  systemctl daemon-reload
  systemctl enable -q --now "$TIMER.timer"
  ok "автообновление: каждый день в $AUTO_TIME МСК"
}

disable_auto() {
  systemctl disable -q --now "$TIMER.timer" 2>/dev/null || true
  rm -f "$UNIT_DIR/$TIMER.timer" "$UNIT_DIR/$TIMER.service"
  systemctl daemon-reload
  ok "автообновление выключено"
}

status() {
  check || true
  if systemctl is-enabled -q "$TIMER.timer" 2>/dev/null; then ok "автообновление включено"; else info "автообновление выключено: sudo ./update.sh --enable-auto"; fi
  [ ! -f "$STATE_DIR/update.log" ] || tail -n 5 "$STATE_DIR/update.log" | sed 's/^/      /'
}

# ── Кнопка в админке ─────────────────────────────────────────────

web_state() {
  printf '%s\n' "$@" >"$STATE_DIR/state.tmp"
  chmod 644 "$STATE_DIR/state.tmp"
  mv -f "$STATE_DIR/state.tmp" "$STATE_DIR/state"
}

web_begin() {
  # Запрос удаляем сразу: пока файл лежит, systemd запускал бы обновление снова.
  rm -f "$DATA_DIR/update-request"
  STARTED="$(date +%s)"
  : >"$STATE_DIR/web.log"
  chmod 644 "$STATE_DIR/web.log"
  exec >>"$STATE_DIR/web.log" 2>&1
  web_state state=running "started=$STARTED"
  trap 'rc=$?; [ "$rc" = 0 ] || RESULT=failed; web_state "state=$RESULT" "started=$STARTED" "finished=$(date +%s)"' EXIT
}

main() {
  while [ $# -gt 0 ]; do
    case "$1" in
      --check) ACTION=check ;;
      --status) ACTION=status ;;
      --enable-auto) ACTION=enable_auto; if [[ "${2:-}" =~ ^([01][0-9]|2[0-3]):[0-5][0-9]$ ]]; then AUTO_TIME="$2"; shift; fi ;;
      --disable-auto) ACTION=disable_auto ;;
      --force) FORCE=1 ;;
      -y|--yes) YES=1 ;;
      --auto) AUTO=1; YES=1 ;;
      --web) WEB=1; YES=1 ;;
      -h|--help) sed -n '3,13s/^# \{0,2\}//p' "$0"; exit 0 ;;
      *) die "Неизвестный ключ: $1 (см. --help)" ;;
    esac
    shift
  done
  [ "$(id -u)" = 0 ] || die "Нужны права root: sudo ./update.sh"
  [ -d "$STATE_DIR" ] || die "Artifact ещё не установлен. Сначала: sudo ./install.sh --admin почта"
  [ "$WEB" = 0 ] || web_begin
  [ -d "$ROOT_DIR/.git" ] || die "Каталог $ROOT_DIR — не клон репозитория."
  OWNER="$(stat -c %U "$ROOT_DIR")"
  if [ "$ACTION" = check ]; then check || true; else "$ACTION"; fi
}

# exit на той же строке: git во время обновления заменяет и этот файл, дочитывать новую версию bash не должен.
main "$@"; exit $?
