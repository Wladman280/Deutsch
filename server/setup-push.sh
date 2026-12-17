#!/bin/sh
# Установка сервера уведомлений на тот же VPS, где стоит TURN. Запускать от root:
#   sh setup-push.sh
# Ключ service_role (secret) из Studio → Project Settings → API Keys спросит сам скрипт;
# он сохраняется только в /etc/deutsch-push.env (доступ у root) и нигде больше.
set -eu
URL_DEFAULT="https://b9a2523710f7c1f5caa443037e56b143.supa.tatcloud.ru"
DIR=/opt/deutsch-push
HERE=$(cd "$(dirname "$0")" && pwd)

if ! command -v node >/dev/null 2>&1 || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 18 ]; then
  apt-get update
  apt-get install -y curl ca-certificates
  curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
  apt-get install -y nodejs
fi

mkdir -p "$DIR"
cp "$HERE/push/push.js" "$DIR/push.js"
cd "$DIR"
[ -f package.json ] || echo '{"name":"deutsch-push","private":true}' > package.json
npm install --omit=dev web-push

if [ ! -f /etc/deutsch-push.env ]; then
  printf 'Адрес базы [%s]: ' "$URL_DEFAULT"; read -r URL; URL=${URL:-$URL_DEFAULT}
  printf 'Ключ service_role (ввод не виден): '; stty -echo; read -r KEY; stty echo; echo
  umask 077
  printf 'SUPABASE_URL=%s\nSERVICE_KEY=%s\n' "$URL" "$KEY" > /etc/deutsch-push.env
fi
chmod 600 /etc/deutsch-push.env

cat > /etc/systemd/system/deutsch-push.service <<UNIT
[Unit]
Description=Deutsch cabinet web push
After=network-online.target
Wants=network-online.target

[Service]
EnvironmentFile=/etc/deutsch-push.env
WorkingDirectory=$DIR
ExecStart=/usr/bin/env node $DIR/push.js
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable --now deutsch-push
sleep 3
systemctl --no-pager --lines=5 status deutsch-push || true
echo "Готово. Смотреть журнал: journalctl -u deutsch-push -f"
