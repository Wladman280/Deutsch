// Сервер уведомлений: следит за новыми сообщениями и звонками в базе и шлёт Web Push на телефоны и компьютеры.
// Ключ service_role лежит только в /etc/deutsch-push.env на сервере и нигде больше.
'use strict';
const fs = require('fs');
const webpush = require('web-push');

const URL = (process.env.SUPABASE_URL || '').replace(/\/$/, '');
const KEY = process.env.SERVICE_KEY || '';
const VAPID_FILE = process.env.VAPID_FILE || '/etc/deutsch-push/vapid.json';
const SITE = process.env.SITE_URL || 'https://wladman280.github.io/Deutsch/cabinet/';
if (!URL || !KEY) { console.error('Нужны SUPABASE_URL и SERVICE_KEY'); process.exit(1); }

const headers = { apikey: KEY, 'Content-Type': 'application/json' };
if (KEY.startsWith('eyJ')) headers.Authorization = 'Bearer ' + KEY;

async function call(method, path, body, extra) {
    const r = await fetch(URL + '/rest/v1/' + path, { method, headers: Object.assign({}, headers, extra || {}), body: body ? JSON.stringify(body) : undefined });
    if (!r.ok) throw new Error(method + ' ' + path + ' → ' + r.status + ' ' + (await r.text()).slice(0, 200));
    return r.status === 204 ? null : r.json().catch(() => null);
}
const get = (path) => call('GET', path);

// ключи VAPID создаются один раз и хранятся в файле
function vapid() {
    try { return JSON.parse(fs.readFileSync(VAPID_FILE, 'utf8')); } catch (e) { /* первый запуск */ }
    const keys = webpush.generateVAPIDKeys();
    fs.mkdirSync(require('path').dirname(VAPID_FILE), { recursive: true, mode: 0o700 });
    fs.writeFileSync(VAPID_FILE, JSON.stringify(keys), { mode: 0o600 });
    return keys;
}

let profiles = {}, loadedAt = 0;
async function people() {
    if (Date.now() - loadedAt < 60000) return profiles;
    const rows = await get('profiles?select=id,name,role,active');
    profiles = {};
    rows.forEach((p) => { profiles[p.id] = p; });
    loadedAt = Date.now();
    return profiles;
}
const staff = (list) => Object.values(list).filter((p) => p.active && (p.role === 'admin' || p.role === 'teacher'));

// кому показать: ученик пишет — всем сотрудникам; учитель пишет админу, админ учителю; сотрудник пишет ученику — ему
function recipients(list, owner, fromOwner) {
    if (!owner) return [];
    if (fromOwner) return staff(list).filter((p) => p.id !== owner.id && (owner.role !== 'teacher' || p.role === 'admin'));
    return owner.active ? [owner] : [];
}

// не дублируем: если человек сейчас в кабинете (страница сама покажет уведомление), пуш не нужен
async function away(ids) {
    if (!ids.length) return [];
    const rows = await get('presence?select=user_id,seen_at,online&user_id=in.(' + ids.join(',') + ')');
    const here = new Set(rows.filter((r) => r.online && Date.now() - Date.parse(r.seen_at) < 60000).map((r) => r.user_id));
    return ids.filter((id) => !here.has(id));
}

async function send(ids, payload, always) {
    const need = always ? ids : await away(ids);
    if (!need.length) return;
    const subs = await get('push_subs?select=endpoint,sub,user_id&user_id=in.(' + need.join(',') + ')');
    await Promise.all(subs.map(async (s) => {
        try {
            await webpush.sendNotification(s.sub, JSON.stringify(payload), { TTL: payload.tag === 'call' ? 60 : 86400, urgency: 'high' });
        } catch (e) {
            if (e.statusCode === 404 || e.statusCode === 410) await call('DELETE', 'push_subs?endpoint=eq.' + encodeURIComponent(s.endpoint)).catch(() => {});
            else console.error('push', e.statusCode || '', (e.body || e.message || '').toString().slice(0, 120));
        }
    }));
}

const CALL_LOG = /^(📞|🎥) ((Аудио|Видео)звонок, |(Звонок|Видеозвонок) отклонён)/;
let lastMessage = null;
async function messages(list) {
    if (lastMessage === null) {
        const first = await get('messages?select=id&order=id.desc&limit=1');
        lastMessage = first[0] ? first[0].id : 0;
        return;
    }
    const rows = await get('messages?select=id,student_id,sender_id,body,file_name&id=gt.' + lastMessage + '&order=id.asc&limit=100');
    for (const m of rows) {
        lastMessage = m.id;
        if (CALL_LOG.test(m.body)) continue;
        const owner = list[m.student_id], sender = list[m.sender_id];
        const fromOwner = m.sender_id === m.student_id;
        const who = recipients(list, owner, fromOwner).filter((p) => p.id !== m.sender_id).map((p) => p.id);
        const title = fromOwner ? (owner.role === 'teacher' ? owner.name : owner.name || 'Ученик')
            : (sender && sender.role === 'admin' && owner && owner.role === 'teacher' ? 'Администратор' : 'Учитель');
        await send(who, { title, body: m.file_name ? '📎 ' + m.file_name : m.body.slice(0, 120), tag: 'message', url: SITE + '#chat' });
    }
}

const rung = new Set();
async function calls(list) {
    const since = new Date(Date.now() - 2 * 60000).toISOString();
    const rows = await get('calls?select=call_id,student_id,from_student,created_at&answer=is.null&created_at=gt.' + since);
    for (const c of rows) {
        if (rung.has(c.call_id)) continue;
        rung.add(c.call_id);
        if (rung.size > 500) rung.delete(rung.values().next().value);
        if (firstCalls) continue; // звонки, найденные при запуске, уже идут
        const owner = list[c.student_id];
        const who = recipients(list, owner, c.from_student).map((p) => p.id);
        const body = c.from_student ? 'Звонит ' + (owner ? owner.name : 'ученик')
            : (owner && owner.role === 'teacher' ? 'Звонит администратор' : 'Учитель звонит');
        await send(who, { title: 'Входящий звонок', body, tag: 'call', url: SITE + '#chat' });
    }
}
let firstCalls = true;

// ученик вошёл в кабинет: сотрудникам приходит уведомление, даже если они сами сейчас в кабинете
const state = {}; // id → { on: был ли в сети, last: когда последний раз был в сети }
let firstSeen = true;
const GAP = 3 * 60000; // короткий обрыв связи или фоновая вкладка не считаются новым входом
async function arrivals(list) {
    const rows = await get('presence?select=user_id,seen_at,online');
    const now = Date.now();
    for (const r of rows) {
        const on = r.online && now - Date.parse(r.seen_at) < 90000;
        const old = state[r.user_id];
        const person = list[r.user_id];
        if (!firstSeen && person && person.role === 'student' && person.active && on && (!old || (!old.on && now - old.last > GAP))) {
            await send(recipients(list, person, true).map((p) => p.id),
                { title: person.name || 'Ученик', body: 'зашёл(а) в кабинет', tag: 'arrival-' + person.id, url: SITE + '#chat' }, true);
        }
        state[r.user_id] = { on, last: on ? now : (old ? old.last : Date.parse(r.seen_at)) };
    }
    firstSeen = false;
}

async function main() {
    const keys = vapid();
    webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'mailto:admin@de29.ru', keys.publicKey, keys.privateKey);
    await call('POST', 'push_config', { id: 1, public_key: keys.publicKey }, { Prefer: 'resolution=merge-duplicates' });
    console.log('Сервер уведомлений запущен.');
    for (;;) {
        try {
            const list = await people();
            await messages(list);
            await calls(list);
            await arrivals(list);
            firstCalls = false;
        } catch (e) { console.error(new Date().toISOString(), e.message); }
        await new Promise((r) => setTimeout(r, 2000));
    }
}
main().catch((e) => { console.error(e.message); process.exit(1); });
