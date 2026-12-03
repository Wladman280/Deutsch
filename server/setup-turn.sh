#!/bin/sh
# Установка TURN-сервера (coturn) на чистый VPS с Ubuntu. Запускать от root:
#   sh setup-turn.sh ПУБЛИЧНЫЙ_IP
set -eu
IP="${1:?Укажите публичный IP сервера: sh setup-turn.sh 1.2.3.4}"
apt-get update
apt-get install -y coturn openssl
SECRET=$(openssl rand -hex 32)
LOCAL=$(ip -4 route get 1.1.1.1 | sed -n 's/.* src \([0-9.]*\).*/\1/p')
EXTERNAL="$IP"
[ "$LOCAL" = "$IP" ] || EXTERNAL="$IP/$LOCAL"   # сервер за NAT провайдера

umask 027
cat > /etc/turnserver.conf <<CONF
listening-port=3478
external-ip=$EXTERNAL
realm=deutsch
fingerprint
use-auth-secret
static-auth-secret=$SECRET
min-port=49160
max-port=49360
user-quota=12
total-quota=100
no-cli
no-tls
no-dtls
no-multicast-peers
# не пускать через сервер во внутренние сети
denied-peer-ip=0.0.0.0-0.255.255.255
denied-peer-ip=10.0.0.0-10.255.255.255
denied-peer-ip=100.64.0.0-100.127.255.255
denied-peer-ip=127.0.0.0-127.255.255.255
denied-peer-ip=169.254.0.0-169.254.255.255
denied-peer-ip=172.16.0.0-172.31.255.255
denied-peer-ip=192.168.0.0-192.168.255.255
denied-peer-ip=::1
denied-peer-ip=fc00::-fdff:ffff:ffff:ffff:ffff:ffff:ffff:ffff
denied-peer-ip=fe80::-febf:ffff:ffff:ffff:ffff:ffff:ffff:ffff
CONF
chgrp turnserver /etc/turnserver.conf
[ -f /etc/default/coturn ] && echo "TURNSERVER_ENABLED=1" > /etc/default/coturn
if command -v ufw >/dev/null && ufw status | grep -q "Status: active"; then
  ufw allow 3478/tcp; ufw allow 3478/udp; ufw allow 49160:49360/udp
fi
systemctl enable coturn
systemctl restart coturn
systemctl is-active coturn
echo
echo "Готово. Вставьте в db/turn.sql:"
echo "  IP_СЕРВЕРА          -> $IP"
echo "  СЕКРЕТ_ИЗ_УСТАНОВКИ -> $SECRET"
