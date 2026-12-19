// Сервер уведомлений внутри Supabase (Edge Function «push»): вместо отдельного VPS.
// База сама вызывает функцию при каждом новом сообщении или звонке (db/push-edge.sql),
// функция шлёт Web Push на телефоны и компьютеры. Работает и при закрытом кабинете.
// Включить: Edge Functions → push → Details → ВЫКЛЮЧИТЬ «Verify JWT»
// (вызывает база по секрету из таблицы push_hook, а не по входу пользователя).
import webpush from "npm:web-push@3.6.7";

const BASE = (Deno.env.get("SUPABASE_URL") ?? "").replace(/\/$/, "");
const KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const SITE = Deno.env.get("SITE_URL") ?? "https://de29.ru/cabinet/";

const headers: Record<string, string> = { apikey: KEY, "Content-Type": "application/json" };
if (KEY.startsWith("eyJ")) headers.Authorization = "Bearer " + KEY;

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "content-type, x-hook-secret, authorization, apikey",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

async function call(method: string, path: string, body?: unknown, extra?: Record<string, string>) {
  const r = await fetch(BASE + "/rest/v1/" + path, {
    method,
    headers: { ...headers, ...(extra ?? {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!r.ok) throw new Error(`${method} ${path} → ${r.status} ${(await r.text()).slice(0, 200)}`);
  return r.status === 204 ? null : await r.json().catch(() => null);
}
const get = (path: string) => call("GET", path);

// ключи VAPID создаются один раз и хранятся в базе (таблица доступна только серверу)
async function keys(): Promise<{ publicKey: string; privateKey: string }> {
  const rows = await get("push_config?select=public_key,private_key&id=eq.1");
  if (rows?.[0]?.private_key) return { publicKey: rows[0].public_key, privateKey: rows[0].private_key };
  const fresh = webpush.generateVAPIDKeys();
  await call("POST", "push_config", { id: 1, public_key: fresh.publicKey, private_key: fresh.privateKey },
    { Prefer: "resolution=merge-duplicates" });
  return fresh;
}

type Person = { id: string; name: string; role: string; active: boolean };
const staff = (list: Person[]) => list.filter((p) => p.active && (p.role === "admin" || p.role === "teacher"));

// кому показать: ученик пишет — всем сотрудникам; учитель пишет админу, админ учителю; сотрудник пишет ученику — ему
function recipients(list: Person[], owner: Person | undefined, fromOwner: boolean): Person[] {
  if (!owner) return [];
  if (fromOwner) return staff(list).filter((p) => p.id !== owner.id && (owner.role !== "teacher" || p.role === "admin"));
  return owner.active ? [owner] : [];
}

async function send(ids: string[], payload: { tag: string } & Record<string, unknown>) {
  if (!ids.length) return 0;
  const subs = await get("push_subs?select=endpoint,sub,user_id&user_id=in.(" + ids.join(",") + ")");
  let sent = 0;
  await Promise.all((subs ?? []).map(async (s: { endpoint: string; sub: never }) => {
    try {
      await webpush.sendNotification(s.sub, JSON.stringify(payload), {
        TTL: payload.tag === "call" ? 60 : 86400,
        urgency: "high",
      });
      sent++;
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode;
      if (code === 404 || code === 410) {
        await call("DELETE", "push_subs?endpoint=eq." + encodeURIComponent(s.endpoint)).catch(() => {});
      } else {
        console.error("push", code ?? "", String((e as Error).message ?? e).slice(0, 160));
      }
    }
  }));
  return sent;
}

const CALL_LOG = /^(📞|🎥) ((Аудио|Видео)звонок, |(Звонок|Видеозвонок) отклонён)/;

async function onMessage(m: { student_id: string; sender_id: string; body?: string; file_name?: string }) {
  if (CALL_LOG.test(m.body ?? "")) return 0;
  const list: Person[] = await get("profiles?select=id,name,role,active");
  const by = (id: string) => list.find((p) => p.id === id);
  const owner = by(m.student_id), sender = by(m.sender_id);
  const fromOwner = m.sender_id === m.student_id;
  const who = recipients(list, owner, fromOwner).filter((p) => p.id !== m.sender_id).map((p) => p.id);
  const title = fromOwner
    ? (owner?.name || "Ученик")
    : (sender?.role === "admin" && owner?.role === "teacher" ? "Администратор" : "Учитель");
  const body = m.file_name ? "📎 " + m.file_name : (m.body ?? "").slice(0, 120);
  return send(who, { title, body, tag: "message", url: SITE + "#chat" });
}

async function onCall(c: { student_id: string; from_student?: boolean }) {
  const list: Person[] = await get("profiles?select=id,name,role,active");
  const owner = list.find((p) => p.id === c.student_id);
  const who = recipients(list, owner, !!c.from_student).map((p) => p.id);
  const body = c.from_student
    ? "Звонит " + (owner ? owner.name : "ученик")
    : (owner?.role === "teacher" ? "Звонит администратор" : "Учитель звонит");
  return send(who, { title: "Входящий звонок", body, tag: "call", url: SITE + "#chat" });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  try {
    const k = await keys();
    webpush.setVapidDetails(Deno.env.get("VAPID_SUBJECT") ?? "mailto:admin@de29.ru", k.publicKey, k.privateKey);

    // публичный ключ нужен странице, чтобы подписать устройство; он не секретный
    if (req.method === "GET") return json({ publicKey: k.publicKey });

    // дальше только вызовы от самой базы
    const hook = await get("push_hook?select=secret&id=eq.1");
    if (!hook?.[0] || req.headers.get("x-hook-secret") !== hook[0].secret) return json({ error: "no access" }, 403);

    const { table, record } = await req.json();
    const sent = table === "messages" ? await onMessage(record)
      : table === "calls" ? await onCall(record) : 0;
    return json({ sent });
  } catch (e) {
    console.error((e as Error).message);
    return json({ error: (e as Error).message }, 500);
  }
});
