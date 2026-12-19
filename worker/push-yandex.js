// Сервер уведомлений в Yandex Cloud Functions (вместо отдельного VPS и платных Edge Functions).
// Кабинет сообщает функции о новом сообщении или звонке, функция шлёт Web Push на телефоны получателей,
// даже когда кабинет закрыт. Библиотек нет: только встроенная криптография Node.js.
// Среда: Node.js 18 или новее, точка входа index.handler, функция публичная.
// Переменные окружения функции:
//   SUPABASE_URL  адрес базы, как в cabinet/config.js
//   SERVICE_KEY   ключ service_role (secret) из Studio → Project Settings → API Keys
//   SITE_URL      необязательно, по умолчанию https://de29.ru/cabinet/
'use strict';
const { webcrypto: crypto } = require('node:crypto');

const enc = new TextEncoder();
const b64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64 = (text) => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((text.length + 3) % 4)), (c) => c.charCodeAt(0));
const join = (...parts) => {
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    parts.forEach((p) => { out.set(p, at); at += p.length; });
    return out;
};

// ---- Web Push: ключи VAPID, подпись и шифрование (RFC 8292, RFC 8291, RFC 8188) ----
async function newVapidKeys() {
    const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign']);
    const jwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
    return { publicKey: b64(join(new Uint8Array([4]), unb64(jwk.x), unb64(jwk.y))), privateKey: jwk.d };
}

async function vapidHeader(endpoint, keys, subject) {
    const pub = unb64(keys.publicKey);
    const key = await crypto.subtle.importKey('jwk',
        { kty: 'EC', crv: 'P-256', x: b64(pub.slice(1, 33)), y: b64(pub.slice(33, 65)), d: keys.privateKey },
        { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
    const head = b64(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
    const claims = b64(enc.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: subject })));
    const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(head + '.' + claims));
    return 'vapid t=' + head + '.' + claims + '.' + b64(sig) + ', k=' + keys.publicKey;
}

async function hkdf(salt, ikm, info, length) {
    const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
    return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, length * 8));
}

async function encrypt(sub, text) {
    const device = unb64(sub.keys.p256dh), auth = unb64(sub.keys.auth);
    const mine = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
    const minePublic = new Uint8Array(await crypto.subtle.exportKey('raw', mine.publicKey));
    const theirs = await crypto.subtle.importKey('raw', device, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
    const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: theirs }, mine.privateKey, 256));
    const ikm = await hkdf(auth, shared, join(enc.encode('WebPush: info\0'), device, minePublic), 32);
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
    const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
    const aes = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
    const record = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aes, join(enc.encode(text), new Uint8Array([2]))));
    return join(salt, new Uint8Array([0, 0, 16, 0, 65]), minePublic, record); // размер записи 4096, длина ключа 65
}

async function push(sub, payload, keys, subject, ttl) {
    return fetch(sub.endpoint, {
        method: 'POST',
        headers: {
            Authorization: await vapidHeader(sub.endpoint, keys, subject),
            'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream',
            TTL: String(ttl), Urgency: 'high'
        },
        body: await encrypt(sub, JSON.stringify(payload))
    });
}

// ---- база ----
function database(env) {
    const base = env.SUPABASE_URL.replace(/\/$/, '');
    const headers = { apikey: env.SERVICE_KEY, 'Content-Type': 'application/json' };
    if (env.SERVICE_KEY.startsWith('eyJ')) headers.Authorization = 'Bearer ' + env.SERVICE_KEY;
    async function call(method, path, body, extra) {
        const r = await fetch(base + '/rest/v1/' + path, { method, headers: Object.assign({}, headers, extra || {}), body: body ? JSON.stringify(body) : undefined });
        if (!r.ok) throw new Error(method + ' ' + path + ' → ' + r.status + ' ' + (await r.text()).slice(0, 200));
        return r.status === 204 ? null : r.json().catch(() => null);
    }
    return { base, headers, call, get: (path) => call('GET', path) };
}

async function vapidKeys(db) {
    const rows = await db.get('push_config?select=public_key,private_key&id=eq.1');
    if (rows && rows[0] && rows[0].private_key) return { publicKey: rows[0].public_key, privateKey: rows[0].private_key };
    const fresh = await newVapidKeys();
    await db.call('POST', 'push_config', { id: 1, public_key: fresh.publicKey, private_key: fresh.privateKey }, { Prefer: 'resolution=merge-duplicates' });
    return fresh;
}

const staff = (list) => list.filter((p) => p.active && (p.role === 'admin' || p.role === 'teacher'));
// кому показать: ученик пишет — всем сотрудникам; учитель пишет админу, админ учителю; сотрудник пишет ученику — ему
function recipients(list, owner, fromOwner) {
    if (!owner) return [];
    if (fromOwner) return staff(list).filter((p) => p.id !== owner.id && (owner.role !== 'teacher' || p.role === 'admin'));
    return owner.active ? [owner] : [];
}

async function send(db, keys, env, ids, payload) {
    if (!ids.length) return 0;
    const subs = await db.get('push_subs?select=endpoint,sub&user_id=in.(' + ids.join(',') + ')');
    let sent = 0;
    await Promise.all((subs || []).map(async (s) => {
        try {
            const r = await push(s.sub, payload, keys, env.VAPID_SUBJECT || 'mailto:admin@de29.ru', payload.tag === 'call' ? 60 : 86400);
            if (r.status === 404 || r.status === 410) await db.call('DELETE', 'push_subs?endpoint=eq.' + encodeURIComponent(s.endpoint)).catch(() => {});
            else if (r.ok) sent++;
            else console.error('push', r.status, (await r.text()).slice(0, 120));
        } catch (e) { console.error('push', e.message); }
    }));
    return sent;
}

const CALL_LOG = /^(📞|🎥) ((Аудио|Видео)звонок, |(Звонок|Видеозвонок) отклонён)/;
const recent = (iso) => Date.now() - Date.parse(iso) < 5 * 60000;

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'content-type, authorization, apikey', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' };
const json = (body, status) => ({ statusCode: status || 200, headers: Object.assign({ 'Content-Type': 'application/json' }, cors), body: JSON.stringify(body) });

async function handle(event, env) {
    const method = (event.httpMethod || 'GET').toUpperCase();
    const header = (name) => {
        const all = event.headers || {};
        const key = Object.keys(all).find((k) => k.toLowerCase() === name);
        return key ? [].concat(all[key])[0] : '';
    };
    if (method === 'OPTIONS') return { statusCode: 204, headers: cors, body: '' };
    if (!env.SUPABASE_URL || !env.SERVICE_KEY) return json({ error: 'не заданы SUPABASE_URL и SERVICE_KEY' }, 500);
    const db = database(env);
    const keys = await vapidKeys(db);
    const site = env.SITE_URL || 'https://de29.ru/cabinet/';

    // публичный ключ нужен странице, чтобы подписать устройство; он не секретный
    if (method === 'GET') return json({ publicKey: keys.publicKey });

    // дальше только вошедшие в кабинет: узнаём, кто вызывает
    const token = header('authorization').replace(/^Bearer /i, '');
    const who = token && await fetch(db.base + '/auth/v1/user', { headers: { apikey: env.SERVICE_KEY, Authorization: 'Bearer ' + token } });
    if (!who || !who.ok) return json({ error: 'нет доступа' }, 401);
    const user = await who.json();
    const raw = event.isBase64Encoded ? Buffer.from(event.body || '', 'base64').toString('utf8') : (event.body || '');
    const body = raw ? JSON.parse(raw) : {};

    if (body.kind === 'message') {
        const rows = await db.get('messages?select=id,student_id,sender_id,body,file_name,created_at&id=eq.' + Number(body.id));
        const m = rows && rows[0];
        // уведомление только о собственном свежем сообщении
        if (!m || m.sender_id !== user.id || !recent(m.created_at) || CALL_LOG.test(m.body || '')) return json({ sent: 0 });
        const list = await db.get('profiles?select=id,name,role,active');
        const by = (id) => list.find((p) => p.id === id);
        const owner = by(m.student_id), sender = by(m.sender_id);
        const fromOwner = m.sender_id === m.student_id;
        const ids = recipients(list, owner, fromOwner).filter((p) => p.id !== m.sender_id).map((p) => p.id);
        const title = fromOwner ? ((owner && owner.name) || 'Ученик')
            : (sender && sender.role === 'admin' && owner && owner.role === 'teacher' ? 'Администратор' : 'Учитель');
        const text = m.file_name ? '📎 ' + m.file_name : (m.body || '').slice(0, 120);
        return json({ sent: await send(db, keys, env, ids, { title, body: text, tag: 'message', url: site + '#chat' }) });
    }
    if (body.kind === 'call') {
        const rows = await db.get('calls?select=student_id,from_student,answer,created_at&student_id=eq.' + encodeURIComponent(String(body.student_id)));
        const c = rows && rows[0];
        if (!c || c.answer !== null || !recent(c.created_at)) return json({ sent: 0 });
        const list = await db.get('profiles?select=id,name,role,active');
        const me = list.find((p) => p.id === user.id);
        if (c.student_id !== user.id && !(me && me.active && (me.role === 'admin' || me.role === 'teacher'))) return json({ error: 'нет доступа' }, 403);
        const owner = list.find((p) => p.id === c.student_id);
        const ids = recipients(list, owner, !!c.from_student).map((p) => p.id);
        const text = c.from_student ? 'Звонит ' + (owner ? owner.name : 'ученик')
            : (owner && owner.role === 'teacher' ? 'Звонит администратор' : 'Учитель звонит');
        return json({ sent: await send(db, keys, env, ids, { title: 'Входящий звонок', body: text, tag: 'call', url: site + '#chat' }) });
    }
    return json({ sent: 0 });
}

exports.handler = async (event) => {
    try { return await handle(event, process.env); }
    catch (e) { console.error(e.message); return json({ error: e.message }, 500); }
};
