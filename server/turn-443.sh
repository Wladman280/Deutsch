#!/bin/sh
# Добавляет к работающему TURN-серверу (coturn) порт 443, чтобы звонок проходил в строгих сетях
# (офисы, школы, часть мобильных операторов), где разрешён только веб-трафик.
# Запускать от root на сервере звонков:
#   sh turn-443.sh                         порт 443 без шифрования (перенаправление на 3478)
#   sh turn-443.sh turn.example.ru почта   порт 443 с шифрованием (TURNS), нужен домен, указывающий на этот сервер
# Скрипт можно запускать повторно. Перед изменениями копия настроек: /etc/turnserver.conf.bak
set -eu
DOMAIN="${1:-}"
EMAIL="${2:-}"
CONF=/etc/turnserver.conf

[ "$(id -u)" = 0 ] || { echo "Запустите от root."; exit 1; }
[ -f "$CONF" ] || { echo "Не найден $CONF: coturn здесь не установлен."; exit 1; }

# 1. что уже слушает 443
if ss -ltnp 2>/dev/null | grep -q ':443 '; then
  if ss -ltnp | grep ':443 ' | grep -q turnserver; then
    echo "Порт 443 уже слушает coturn. Ничего менять не нужно."
    exit 0
  fi
  echo "Порт 443 занят другой программой:"
  ss -ltnp | grep ':443 '
  echo "На одном IP веб-сервер и TURN на 443 вместе не работают. Остановитесь здесь и напишите, что это за сервер."
  exit 1
fi

cp -n "$CONF" "$CONF.bak"

if [ -z "$DOMAIN" ]; then
  # 2a. без шифрования: входящий TCP на 443 перенаправляем на 3478
  apt-get install -y iptables iptables-persistent >/dev/null
  iptables -t nat -C PREROUTING -p tcp --dport 443 -j REDIRECT --to-ports 3478 2>/dev/null \
    || iptables -t nat -A PREROUTING -p tcp --dport 443 -j REDIRECT --to-ports 3478
  netfilter-persistent save >/dev/null
  command -v ufw >/dev/null && ufw status | grep -q "Status: active" && ufw allow 443/tcp
  echo "Готово: TCP 443 перенаправлен на coturn (без шифрования)."
else
  # 2b. с шифрованием: сертификат Let's Encrypt и TURNS на 443
  [ -n "$EMAIL" ] || { echo "Укажите почту: sh turn-443.sh $DOMAIN вы@почта.ru"; exit 1; }
  apt-get install -y certbot >/dev/null
  command -v ufw >/dev/null && ufw status | grep -q "Status: active" && { ufw allow 80/tcp; ufw allow 443/tcp; }
  certbot certonly --standalone -d "$DOMAIN" -m "$EMAIL" --agree-tos --non-interactive
  CERTS=/etc/coturn/certs
  mkdir -p "$CERTS"
  cat > /etc/letsencrypt/renewal-hooks/deploy/coturn.sh <<HOOK
#!/bin/sh
cp /etc/letsencrypt/live/$DOMAIN/fullchain.pem $CERTS/fullchain.pem
cp /etc/letsencrypt/live/$DOMAIN/privkey.pem $CERTS/privkey.pem
chgrp turnserver $CERTS/*.pem && chmod 640 $CERTS/*.pem
systemctl restart coturn
HOOK
  chmod +x /etc/letsencrypt/renewal-hooks/deploy/coturn.sh
  RENEWED_LINEAGE=x /etc/letsencrypt/renewal-hooks/deploy/coturn.sh
  chgrp turnserver "$CERTS" && chmod 750 "$CERTS"
  sed -i '/^no-tls$/d;/^tls-listening-port=/d;/^cert=/d;/^pkey=/d' "$CONF"
  printf 'tls-listening-port=443\ncert=%s/fullchain.pem\npkey=%s/privkey.pem\n' "$CERTS" "$CERTS" >> "$CONF"
  echo "Готово: TURNS на $DOMAIN:443 (шифрование включено)."
fi

systemctl restart coturn
sleep 1
systemctl is-active coturn
echo "Проверка: ss -ltn | grep ':443 '  (при шифровании) или звонок с ?relay=1 в адресе кабинета."
