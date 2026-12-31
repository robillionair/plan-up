// Plan Up API — Cloudflare Pages Function (all /api/* routes).
// No dependencies. Data in D1 (binding DB).
// Auth: email+password, PBKDF2-SHA256 (100k iterations, per-user salt),
// opaque session token in an HttpOnly cookie; only its SHA-256 hash is stored.
// v1 limits: no email verification, no password reset (no mail service).

const SESSION_COOKIE = "planup_session";
const SESSION_DAYS = 30;

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...extraHeaders },
  });
}
const err = (msg, status = 400) => json({ error: msg }, status);

function clean(v, max) {
  return typeof v === "string" ? v.trim().slice(0, max) : "";
}
function validEmail(e) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) && e.length <= 254; }

const enc = new TextEncoder();
function hex(buf) { return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, "0")).join(""); }
function unhex(s) { const a = new Uint8Array(s.length / 2); for (let i = 0; i < a.length; i++) a[i] = parseInt(s.substr(i * 2, 2), 16); return a; }
async function sha256(s) { return hex(await crypto.subtle.digest("SHA-256", enc.encode(s))); }
function randomToken(bytes = 32) { return hex(crypto.getRandomValues(new Uint8Array(bytes)).buffer); }
function randomCode(len = 8) {
  const chars = "abcdefghjkmnpqrstuvwxyz23456789";
  const r = crypto.getRandomValues(new Uint8Array(len));
  return [...r].map(b => chars[b % chars.length]).join("");
}
async function hashPassword(password, saltHex) {
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: unhex(saltHex), iterations: 100000 }, key, 256);
  return hex(bits);
}
function timingSafeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

async function currentUser(request, env) {
  const cookie = request.headers.get("cookie") || "";
  const m = cookie.match(new RegExp(`(?:^|;\\s*)${SESSION_COOKIE}=([a-f0-9]{64})`));
  if (!m) return null;
  const row = await env.DB.prepare(
    `SELECT u.id,u.email,u.name,u.invite_code,u.bio,u.age,u.instagram,u.city,u.interests,u.avatar_preset,u.avatar_url,u.freetime_share FROM sessions s JOIN users u ON u.id=s.user_id
     WHERE s.token_hash=? AND s.expires_at > datetime('now')`
  ).bind(await sha256(m[1])).first();
  return row || null;
}
async function startSession(env, userId) {
  const token = randomToken();
  const expires = new Date(Date.now() + SESSION_DAYS * 864e5).toISOString().replace("T", " ").slice(0, 19);
  await env.DB.prepare("INSERT INTO sessions (token_hash,user_id,expires_at) VALUES (?,?,?)")
    .bind(await sha256(token), userId, expires).run();
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}`;
}
const profileFields = u => ({
  bio: u.bio || "", age: u.age ?? null, instagram: u.instagram || "",
  city: u.city || "", interests: u.interests || "",
  avatar_preset: u.avatar_preset || "", avatar_url: u.avatar_url || "",
});
const publicUser = u => u && ({ id: u.id, email: u.email, name: u.name, invite_code: u.invite_code, freetime_share: u.freetime_share || "friends", ...profileFields(u) });
// What other Plan Up users may see: no email, no invite code, optional
// fields only carry values the user chose to fill in.
const publicProfile = u => u && ({ id: u.id, name: u.name, ...profileFields(u) });
function cleanInstagram(v) {
  let h = clean(v, 60).replace(/^https?:\/\/(www\.)?instagram\.com\//i, "").replace(/^@/, "").replace(/\/$/, "");
  if (!h) return "";
  return /^[A-Za-z0-9](?:[A-Za-z0-9._]{0,28}[A-Za-z0-9])?$/.test(h) && !h.includes("..") ? h : null;
}

const CATEGORIES = ["dating","food-drink","free-time","nightlife","sport","travel","other",
  "sauna","food","party","games","beach","music","outdoors","film","meetup"];
// 18+ gated: dating + nightlife categories, alcohol subtypes anywhere.
const ADULT_CATEGORIES = ["dating", "nightlife"];
const ADULT_SUBTYPES = ["one-night-stand","beer","wine","cocktails","bar","lounge","nightclub","girls-night","boys-night"];
const isAdultPlan = (cat, sub) => ADULT_CATEGORIES.includes(cat) || ADULT_SUBTYPES.includes(sub);
const cleanSubcategory = v => String(v || "").toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 60);
const AVATAR_PRESETS = ["coral","violet","teal","lime","pink","blue","sunset","mint"];
const COVER_PRESETS = ["sunset","neon","beach","sauna","party","forest","city","food","sport","games","music","film"];
function cleanImageUrl(v) {
  const u = clean(v, 500);
  if (!u) return "";
  if (/^api\/images\/[a-z0-9]{16}$/.test(u)) return u;
  try { const x = new URL(u); return x.protocol === "https:" ? u : null; } catch { return null; }
}
const cleanCategory = v => CATEGORIES.includes(v) ? v : "";
async function notify(env, userId, type, plan, title, body) {
  if (!userId) return;
  try { await env.DB.prepare(
    "INSERT INTO notifications (user_id,type,plan_code,title,body) VALUES (?,?,?,?,?)")
    .bind(userId, type, plan ? plan.code : "", title, body || "").run(); } catch {}
}
async function deleteImage(env, url, ownerId) {
  const m = String(url || "").match(/^api\/images\/([a-z0-9]{16})$/);
  if (!m) return;
  const img = await env.DB.prepare("SELECT * FROM images WHERE id=?").bind(m[1]).first();
  if (!img || (ownerId && img.owner_user_id !== ownerId)) return;
  if (img.storage === "r2" && env.MEDIA) { try { await env.MEDIA.delete("img/" + img.id); } catch {} }
  await env.DB.prepare("DELETE FROM image_chunks WHERE image_id=?").bind(img.id).run();
  await env.DB.prepare("DELETE FROM images WHERE id=?").bind(img.id).run();
}
function planOut(p, counts) {
  return {
    code: p.code, title: p.title, note: p.note, category: p.category || "", subcategory: p.subcategory || "", starts_at: p.starts_at, ends_at: p.ends_at,
    place_name: p.place_name, lat: p.lat, lng: p.lng, creator_name: p.creator_name,
    visibility: p.visibility, capacity: p.capacity, status: p.status, creator_user_id: p.creator_user_id ?? null,
    cover_preset: p.cover_preset || "", cover_url: p.cover_url || "",
    creator_avatar_preset: p.creator_avatar_preset || "", creator_avatar_url: p.creator_avatar_url || "",
    recurring: p.recurring, series_id: p.series_id, is_demo: !!p.is_demo,
    duration_hours: p.duration_hours ?? 2, group_id: p.group_id ?? null,
    counts: counts || undefined,
  };
}
async function getPlan(env, code) {
  return env.DB.prepare("SELECT * FROM plans WHERE code=?").bind(code).first();
}
async function isOrganizer(request, env, plan, user) {
  if (user && plan.creator_user_id === user.id) return true;
  const t = request.headers.get("x-creator-token") || "";
  if (t && timingSafeEqual(await sha256(t), plan.creator_token_hash)) return true;
  return false;
}
async function isInvited(env, plan, user) {
  if (!user) return false;
  const r = await env.DB.prepare("SELECT 1 AS x FROM plan_invites WHERE plan_id=? AND user_id=?")
    .bind(plan.id, user.id).first();
  return !!r;
}
const planEnd = p => new Date(new Date(p.starts_at).getTime() + (p.duration_hours ?? 2) * 3600e3);
const planFinished = p => planEnd(p) < new Date();
async function planMember(env, plan, user, organizer) {
  if (!user) return false;
  if (organizer || plan.creator_user_id === user.id) return true;
  if (await isInvited(env, plan, user)) return true;
  const r = await env.DB.prepare(
    "SELECT 1 AS x FROM responses WHERE plan_id=? AND user_id=? AND status='in'").bind(plan.id, user.id).first();
  return !!r;
}
async function groupRow(env, id) {
  return env.DB.prepare("SELECT * FROM groups WHERE id=?").bind(Number(id)).first();
}
async function groupMembership(env, groupId, user) {
  if (!user) return null;
  return env.DB.prepare("SELECT * FROM group_members WHERE group_id=? AND user_id=?")
    .bind(Number(groupId), user.id).first();
}
async function areFriends(env, a, b) {
  const r = await env.DB.prepare("SELECT 1 AS x FROM friends WHERE user_id=? AND friend_id=?")
    .bind(a, b).first();
  return !!r;
}
async function shareGroupMate(env, a, b) {
  const r = await env.DB.prepare(
    `SELECT 1 AS x FROM group_members g1 JOIN group_members g2 ON g2.group_id=g1.group_id
     WHERE g1.user_id=? AND g2.user_id=?`).bind(a, b).first();
  return !!r;
}
async function inCount(env, planId) {
  const r = await env.DB.prepare("SELECT COUNT(*) AS n FROM responses WHERE plan_id=? AND status='in'")
    .bind(planId).first();
  return r.n;
}
function addOccurrence(date, recurring, i) {
  const d = new Date(date);
  if (recurring === "weekly") d.setDate(d.getDate() + 7 * i);
  else if (recurring === "monthly") d.setMonth(d.getMonth() + i);
  return d.toISOString();
}

export function icsForPlan(p) {
  const fmt = iso => new Date(iso).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const esc = s => String(s || "").replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\n/g, "\\n");
  const end = p.ends_at || new Date(new Date(p.starts_at).getTime() + 2 * 3600e3).toISOString();
  return ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Plan Up//EN", "BEGIN:VEVENT",
    `UID:${p.code}@planup`, `DTSTAMP:${fmt(new Date().toISOString())}`,
    `DTSTART:${fmt(p.starts_at)}`, `DTEND:${fmt(end)}`,
    `SUMMARY:${esc(p.title)}`, `LOCATION:${esc(p.place_name)}`,
    `DESCRIPTION:${esc(p.note)}`, "END:VEVENT", "END:VCALENDAR"].join("\r\n");
}

export function splitSummary(plan, responses, expenses) {
  const people = [];
  const seen = new Set();
  const add = n => { const k = n.trim().toLowerCase(); if (k && !seen.has(k)) { seen.add(k); people.push(n.trim()); } };
  add(plan.creator_name);
  responses.filter(r => r.status === "in").forEach(r => add(r.name));
  const total = expenses.reduce((s, e) => s + e.amount_cents, 0);
  const share = people.length ? Math.round(total / people.length) : 0;
  const balances = people.map(name => {
    const paid = expenses.filter(e => e.payer_name.trim().toLowerCase() === name.toLowerCase())
      .reduce((s, e) => s + e.amount_cents, 0);
    return { name, paid_cents: paid, share_cents: share, balance_cents: paid - share };
  });
  return { total_cents: total, people: people.length, share_cents: share, balances };
}

async function readBody(request) {
  const text = await request.text();
  if (text.length > 300000) throw new Error("too large");
  return text ? JSON.parse(text) : {};
}

export async function handle(request, env) {
  const url = new URL(request.url);
  const parts = url.pathname.replace(/^\/api\/?/, "").split("/").filter(Boolean).map(decodeURIComponent);
  const method = request.method;
  const user = await currentUser(request, env);
  let body = {};
  if (["POST", "PATCH", "PUT"].includes(method)) {
    try { body = await readBody(request); } catch { return err("Invalid or too-large JSON body"); }
  }

  // ---- health ----
  if (parts[0] === "health") return json({ ok: true, app: "planup" });

  // ---- auth ----
  if (parts[0] === "auth" && parts[1] === "signup" && method === "POST") {
    const name = clean(body.name, 60), email = clean(body.email, 254).toLowerCase(), password = String(body.password || "");
    if (!name) return err("Name is required");
    if (!validEmail(email)) return err("Valid email is required");
    if (password.length < 8 || password.length > 200) return err("Password must be at least 8 characters");
    if (await env.DB.prepare("SELECT id FROM users WHERE email=?").bind(email).first())
      return err("An account with that email already exists — log in instead", 409);
    const salt = randomToken(16);
    const hash = await hashPassword(password, salt);
    let invite = randomCode(8).toUpperCase();
    const res = await env.DB.prepare(
      "INSERT INTO users (email,name,pass_hash,pass_salt,invite_code) VALUES (?,?,?,?,?)")
      .bind(email, name, hash, salt, invite).run();
    const u = await env.DB.prepare("SELECT * FROM users WHERE id=?").bind(res.meta.last_row_id).first();
    return json({ user: publicUser(u) }, 201, { "set-cookie": await startSession(env, u.id) });
  }
  if (parts[0] === "auth" && parts[1] === "login" && method === "POST") {
    const email = clean(body.email, 254).toLowerCase(), password = String(body.password || "");
    const u = await env.DB.prepare("SELECT * FROM users WHERE email=?").bind(email).first();
    // Hash even when user is missing, to avoid an obvious timing oracle.
    const hash = await hashPassword(password, u ? u.pass_salt : "00".repeat(16));
    if (!u || !timingSafeEqual(hash, u.pass_hash)) return err("Wrong email or password", 401);
    return json({ user: publicUser(u) }, 200, { "set-cookie": await startSession(env, u.id) });
  }
  if (parts[0] === "auth" && parts[1] === "logout" && method === "POST") {
    const cookie = request.headers.get("cookie") || "";
    const m = cookie.match(new RegExp(`${SESSION_COOKIE}=([a-f0-9]{64})`));
    if (m) await env.DB.prepare("DELETE FROM sessions WHERE token_hash=?").bind(await sha256(m[1])).run();
    return json({ ok: true }, 200, { "set-cookie": `${SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0` });
  }

  // ---- me / friends ----
  if (parts[0] === "me" && parts.length === 1 && method === "GET") {
    if (!user) return json({ user: null });
    const friends = (await env.DB.prepare(
      `SELECT u.id,u.name,u.invite_code,u.bio,u.age,u.instagram,u.city,u.interests,u.avatar_preset,u.avatar_url FROM friends f JOIN users u ON u.id=f.friend_id
       WHERE f.user_id=? ORDER BY u.name`).bind(user.id).all()).results;
    const mine = (await env.DB.prepare(
      `SELECT p.*, cu.avatar_preset AS creator_avatar_preset, cu.avatar_url AS creator_avatar_url,
              g.name AS group_name,
              (SELECT COUNT(*) FROM responses r WHERE r.plan_id=p.id AND r.status='in') AS in_n,
              (SELECT COUNT(*) FROM responses r WHERE r.plan_id=p.id AND r.status='maybe') AS maybe_n,
              (SELECT COUNT(*) FROM responses r WHERE r.plan_id=p.id AND r.status='out') AS out_n,
              (SELECT body FROM plan_messages m WHERE m.plan_id=p.id ORDER BY m.id DESC LIMIT 1) AS last_chat,
              (SELECT name FROM plan_messages m WHERE m.plan_id=p.id ORDER BY m.id DESC LIMIT 1) AS last_chat_name
       FROM plans p LEFT JOIN users cu ON cu.id=p.creator_user_id
       LEFT JOIN groups g ON g.id=p.group_id WHERE p.creator_user_id=?
       OR p.id IN (SELECT plan_id FROM plan_invites WHERE user_id=?)
       OR p.id IN (SELECT plan_id FROM responses WHERE user_id=?)
       ORDER BY p.starts_at`).bind(user.id, user.id, user.id).all()).results;
    const pending = (await env.DB.prepare(
      `SELECT jr.id,jr.name,jr.message,jr.created_at,p.code AS plan_code,p.title AS plan_title
       FROM join_requests jr JOIN plans p ON p.id=jr.plan_id
       WHERE p.creator_user_id=? AND jr.status='pending' ORDER BY jr.created_at`).bind(user.id).all()).results;
    let unread = 0;
    try { unread = (await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM notifications WHERE user_id=? AND read_at IS NULL").bind(user.id).first()).n; } catch {}
    return json({ user: publicUser(user), friends, plans: mine.map(p => ({ ...planOut(p, { in: p.in_n, maybe: p.maybe_n, out: p.out_n }), group_name: p.group_name || null, last_chat: p.last_chat || null, last_chat_name: p.last_chat_name || null })),
      pending_join_requests: pending, unread_notifications: unread });
  }
  if (parts[0] === "me" && parts[1] === "profile" && method === "PATCH") {
    if (!user) return err("Log in to edit your profile", 401);
    const name = body.name === undefined ? user.name : clean(body.name, 60);
    if (!name) return err("Display name is required");
    let age = user.age ?? null;
    if (body.age !== undefined) {
      if (body.age === null || body.age === "") age = null;
      else {
        age = Number(body.age);
        if (!Number.isInteger(age) || age < 18 || age > 120)
          return err("Age must be between 18 and 120, or left blank");
      }
    }
    let instagram = user.instagram || "";
    if (body.instagram !== undefined) {
      instagram = cleanInstagram(body.instagram);
      if (instagram === null) return err("Instagram handle looks invalid (letters, numbers, dots, underscores)");
    }
    const bio = body.bio === undefined ? (user.bio || "") : clean(body.bio, 500);
    const city = body.city === undefined ? (user.city || "") : clean(body.city, 80);
    const interests = body.interests === undefined ? (user.interests || "")
      : clean(body.interests, 200).split(",").map(t => t.trim()).filter(Boolean).slice(0, 12).join(", ");
    const avatarPreset = body.avatar_preset === undefined ? (user.avatar_preset || "")
      : (AVATAR_PRESETS.includes(body.avatar_preset) ? body.avatar_preset : "");
    let avatarUrl = user.avatar_url || "";
    if (body.avatar_url !== undefined) {
      avatarUrl = cleanImageUrl(body.avatar_url);
      if (avatarUrl === null) return err("Avatar image must be an https URL (or an uploaded Plan Up image)");
    }
    await env.DB.prepare("UPDATE users SET name=?,bio=?,age=?,instagram=?,city=?,interests=?,avatar_preset=?,avatar_url=? WHERE id=?")
      .bind(name, bio, age, instagram, city, interests, avatarPreset, avatarUrl, user.id).run();
    if (user.avatar_url && user.avatar_url !== avatarUrl)
      await deleteImage(env, user.avatar_url, user.id);
    const u = await env.DB.prepare("SELECT * FROM users WHERE id=?").bind(user.id).first();
    return json({ user: publicUser(u) });
  }
  if (parts[0] === "users" && parts[1] && parts[2] === "profile" && method === "GET") {
    const u = await env.DB.prepare("SELECT * FROM users WHERE id=?").bind(Number(parts[1])).first();
    if (!u) return err("Profile not found", 404);
    const hosted = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM plans WHERE creator_user_id=? AND status='active'").bind(u.id).first();
    const joined = await env.DB.prepare(
      "SELECT COUNT(DISTINCT plan_id) AS n FROM responses WHERE user_id=? AND status='in'").bind(u.id).first();
    return json({ profile: { ...publicProfile(u), plans_hosted: hosted.n, plans_joined: joined.n } });
  }
  if (parts[0] === "me" && parts[1] === "notifications" && method === "GET") {
    if (!user) return err("Log in to see notifications", 401);
    const rows = (await env.DB.prepare(
      "SELECT id,type,plan_code,title,body,read_at,created_at FROM notifications WHERE user_id=? ORDER BY created_at DESC, id DESC LIMIT 50")
      .bind(user.id).all()).results;
    return json({ notifications: rows, unread: rows.filter(r => !r.read_at).length });
  }
  if (parts[0] === "me" && parts[1] === "notifications" && parts[2] === "read" && method === "POST") {
    if (!user) return err("Log in to see notifications", 401);
    if (Array.isArray(body.ids) && body.ids.length) {
      for (const id of body.ids.slice(0, 100))
        await env.DB.prepare("UPDATE notifications SET read_at=datetime('now') WHERE id=? AND user_id=?")
          .bind(Number(id), user.id).run();
    } else {
      await env.DB.prepare("UPDATE notifications SET read_at=datetime('now') WHERE user_id=? AND read_at IS NULL")
        .bind(user.id).run();
    }
    return json({ ok: true });
  }
  if (parts[0] === "me" && parts[1] === "dismissed" && parts[2] === "reset" && method === "POST") {
    if (!user) return err("Log in first", 401);
    await env.DB.prepare("DELETE FROM dismissed_plans WHERE user_id=?").bind(user.id).run();
    return json({ ok: true });
  }
  if (parts[0] === "images" && parts.length === 1 && method === "POST") {
    // Real upload, bounded: auth required, client pre-resizes; server enforces
    // type (magic bytes) + <=180 KB decoded + per-user cap. Stored chunked in D1.
    if (!user) return err("Log in to upload an image", 401);
    const m = String(body.data_url || "").match(/^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/);
    if (!m) return err("Send a JPEG/PNG/WebP image (the app resizes it for you)");
    const b64 = m[2];
    const approxBytes = Math.floor(b64.length * 3 / 4);
    if (approxBytes > 180 * 1024) return err("Image too large after resizing (max 180 KB)", 413);
    let raw; try { raw = atob(b64); } catch { return err("Image data is corrupt"); }
    const magic = [...raw.slice(0, 12)].map(c => c.charCodeAt(0));
    const isJpeg = magic[0] === 0xff && magic[1] === 0xd8;
    const isPng = magic[0] === 0x89 && magic[1] === 0x50 && magic[2] === 0x4e && magic[3] === 0x47;
    const isWebp = raw.slice(0, 4) === "RIFF" && raw.slice(8, 12) === "WEBP";
    if (!isJpeg && !isPng && !isWebp) return err("That file is not really a JPEG/PNG/WebP image");
    const mime = isJpeg ? "image/jpeg" : isPng ? "image/png" : "image/webp";
    const count = (await env.DB.prepare("SELECT COUNT(*) AS n FROM images WHERE owner_user_id=?")
      .bind(user.id).first()).n;
    if (count >= 40) return err("Upload limit reached for this account (40 images)", 429);
    const id = randomCode(16);
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    let storage = "d1";
    if (env.MEDIA) { // R2 bucket binding (planup-media) once R2 is enabled
      await env.MEDIA.put("img/" + id, bytes, { httpMetadata: { contentType: mime } });
      storage = "r2";
    }
    await env.DB.prepare("INSERT INTO images (id,owner_user_id,mime,bytes,storage) VALUES (?,?,?,?,?)")
      .bind(id, user.id, mime, raw.length, storage).run();
    if (storage === "d1")
      for (let i = 0, idx = 0; i < b64.length; i += 60000, idx++)
        await env.DB.prepare("INSERT INTO image_chunks (image_id,idx,b64) VALUES (?,?,?)")
          .bind(id, idx, b64.slice(i, i + 60000)).run();
    return json({ ok: true, url: "api/images/" + id, bytes: raw.length, storage }, 201);
  }
  if (parts[0] === "images" && parts[1] && method === "GET") {
    const img = await env.DB.prepare("SELECT * FROM images WHERE id=?").bind(parts[1]).first();
    if (!img) return err("Image not found", 404);
    if (img.storage === "r2" && env.MEDIA) {
      const obj = await env.MEDIA.get("img/" + img.id);
      if (!obj) return err("Image not found", 404);
      return new Response(obj.body, { headers: { "content-type": img.mime,
        "cache-control": "public, max-age=31536000, immutable",
        "x-content-type-options": "nosniff" } });
    }
    const rows = (await env.DB.prepare("SELECT b64 FROM image_chunks WHERE image_id=? ORDER BY idx")
      .bind(parts[1]).all()).results;
    const raw = atob(rows.map(r => r.b64).join(""));
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    return new Response(bytes, { headers: { "content-type": img.mime,
      "cache-control": "public, max-age=31536000, immutable",
      "content-length": String(bytes.length), "x-content-type-options": "nosniff" } });
  }
  if (parts[0] === "friends" && parts[1] === "add" && method === "POST") {
    if (!user) return err("Log in to add friends", 401);
    const code = clean(body.code, 20).toUpperCase();
    const friend = await env.DB.prepare("SELECT * FROM users WHERE invite_code=?").bind(code).first();
    if (!friend) return err("No one with that invite code", 404);
    if (friend.id === user.id) return err("That's your own code");
    await env.DB.prepare("INSERT OR IGNORE INTO friends (user_id,friend_id) VALUES (?,?),(?,?)")
      .bind(user.id, friend.id, friend.id, user.id).run();
    return json({ friend: { id: friend.id, name: friend.name, invite_code: friend.invite_code, ...profileFields(friend) } });
  }

  if (parts[0] === "plans" && parts.length === 3 && parts[2] === "report" && method === "POST") {
    const plan = await getPlan(env, parts[1]);
    if (!plan) return err("Plan not found", 404);
    await env.DB.prepare(
      "INSERT INTO plan_reports (plan_id,reporter_user_id,reason,created_at) VALUES (?,?,?,datetime('now'))")
      .bind(plan.id, user ? user.id : null, clean(body.reason, 500)).run();
    return json({ ok: true, reported: true });
  }
  if (parts[0] === "users" && parts.length === 3 && parts[2] === "block" && method === "POST") {
    if (!user) return err("Log in to block", 401);
    const targetId = Number(parts[1]);
    if (!targetId || targetId === user.id) return err("Can't block yourself");
    await env.DB.prepare(
      "INSERT OR IGNORE INTO user_blocks (blocker_user_id,blocked_user_id,created_at) VALUES (?,?,datetime('now'))")
      .bind(user.id, targetId).run();
    await env.DB.prepare("DELETE FROM friends WHERE (user_id=? AND friend_id=?) OR (user_id=? AND friend_id=?)")
      .bind(user.id, targetId, targetId, user.id).run();
    return json({ ok: true, blocked: true });
  }

  // ---- friend requests (e.g. Add friend on a co-attendee in an event) ----
  if (parts[0] === "friends" && parts[1] === "request" && method === "POST") {
    if (!user) return err("Log in to send a friend request", 401);
    const toId = Number(body.user_id);
    if (!toId || toId === user.id) return err("You can't friend-request yourself");
    const target = await env.DB.prepare("SELECT id,name FROM users WHERE id=?").bind(toId).first();
    if (!target) return err("No such user", 404);
    if (await areFriends(env, user.id, toId))
      return json({ ok: true, status: "already_friends" });
    const blocked = await env.DB.prepare(
      `SELECT 1 AS x FROM user_blocks WHERE (blocker_user_id=? AND blocked_user_id=?)
        OR (blocker_user_id=? AND blocked_user_id=?)`).bind(user.id, toId, toId, user.id).first();
    if (blocked) return err("This person can't receive your friend request", 403);
    const existing = await env.DB.prepare(
      `SELECT * FROM friend_requests WHERE (from_user_id=? AND to_user_id=?)
        OR (from_user_id=? AND to_user_id=?) ORDER BY id DESC`)
      .bind(user.id, toId, toId, user.id).first();
    if (existing && existing.status === "pending")
      return json({ ok: true, status: "pending", request_id: existing.id,
        direction: existing.from_user_id === user.id ? "outgoing" : "incoming" });
    const planCode = clean(body.plan_code, 20) || null;
    let plan = null;
    if (planCode) plan = await env.DB.prepare("SELECT * FROM plans WHERE code=?").bind(planCode).first();
    if (existing) { // declined/cancelled before: re-request, no duplicate row
      await env.DB.prepare(
        `UPDATE friend_requests SET from_user_id=?, to_user_id=?, status='pending',
         plan_code=?, created_at=datetime('now'), responded_at=NULL WHERE id=?`)
        .bind(user.id, toId, planCode, existing.id).run();
      await notify(env, toId, "friend_request", plan,
        user.name + " sent you a friend request" + (plan ? " from \u201c" + plan.title + "\u201d" : ""), "");
      return json({ ok: true, status: "pending", request_id: existing.id, direction: "outgoing" }, 201);
    }
    const r = await env.DB.prepare(
      `INSERT INTO friend_requests (from_user_id,to_user_id,status,plan_code,created_at)
       VALUES (?,?, 'pending', ?, datetime('now'))`).bind(user.id, toId, planCode).run();
    await notify(env, toId, "friend_request", plan,
      user.name + " sent you a friend request" + (plan ? " from \u201c" + plan.title + "\u201d" : ""), "");
    return json({ ok: true, status: "pending", request_id: r.meta.last_row_id, direction: "outgoing" }, 201);
  }
  if (parts[0] === "friends" && parts[1] === "requests" && method === "GET" && parts.length === 2) {
    if (!user) return err("Log in to see friend requests", 401);
    const shape = r => ({ id: r.id, status: r.status, plan_code: r.plan_code,
      created_at: r.created_at,
      user: { id: r.other_id, name: r.other_name, avatar_preset: r.avatar_preset,
        avatar_url: r.avatar_url, bio: r.bio, city: r.city } });
    const incoming = (await env.DB.prepare(
      `SELECT fr.*, u.id AS other_id, u.name AS other_name, u.avatar_preset, u.avatar_url, u.bio, u.city
       FROM friend_requests fr JOIN users u ON u.id=fr.from_user_id
       WHERE fr.to_user_id=? AND fr.status='pending' ORDER BY fr.id DESC`).bind(user.id).all()).results;
    const outgoing = (await env.DB.prepare(
      `SELECT fr.*, u.id AS other_id, u.name AS other_name, u.avatar_preset, u.avatar_url, u.bio, u.city
       FROM friend_requests fr JOIN users u ON u.id=fr.to_user_id
       WHERE fr.from_user_id=? AND fr.status='pending' ORDER BY fr.id DESC`).bind(user.id).all()).results;
    return json({ incoming: incoming.map(shape), outgoing: outgoing.map(shape) });
  }
  if (parts[0] === "friends" && parts[1] === "requests" && parts.length === 4 && method === "POST") {
    if (!user) return err("Log in first", 401);
    const req = await env.DB.prepare("SELECT * FROM friend_requests WHERE id=?")
      .bind(Number(parts[2])).first();
    if (!req || req.status !== "pending") return err("No pending request with that id", 404);
    const act = parts[3];
    if (act === "accept" || act === "decline") {
      if (req.to_user_id !== user.id) return err("Only the recipient can answer this request", 403);
      if (act === "accept") {
        await env.DB.prepare("INSERT OR IGNORE INTO friends (user_id,friend_id) VALUES (?,?),(?,?)")
          .bind(req.from_user_id, req.to_user_id, req.to_user_id, req.from_user_id).run();
        await env.DB.prepare(
          "UPDATE friend_requests SET status='accepted', responded_at=datetime('now') WHERE id=?")
          .bind(req.id).run();
        await notify(env, req.from_user_id, "friend_request", null,
          user.name + " accepted your friend request", "");
        return json({ ok: true, status: "accepted" });
      }
      await env.DB.prepare(
        "UPDATE friend_requests SET status='declined', responded_at=datetime('now') WHERE id=?")
        .bind(req.id).run();
      return json({ ok: true, status: "declined" });
    }
    if (act === "cancel") {
      if (req.from_user_id !== user.id) return err("Only the sender can cancel this request", 403);
      await env.DB.prepare(
        "UPDATE friend_requests SET status='cancelled', responded_at=datetime('now') WHERE id=?")
        .bind(req.id).run();
      return json({ ok: true, status: "cancelled" });
    }
    return err("Unknown action", 404);
  }

  // ---- v5: calendar + free time ----
  if (parts[0] === "me" && parts[1] === "calendar" && method === "GET") {
    if (!user) return err("Log in to see your calendar", 401);
    const month = /^\d{4}-\d{2}$/.test(url.searchParams.get("month") || "")
      ? url.searchParams.get("month") : new Date().toISOString().slice(0, 7);
    const rows = (await env.DB.prepare(
      `SELECT p.*, cu.avatar_preset AS creator_avatar_preset, cu.avatar_url AS creator_avatar_url,
              (SELECT COUNT(*) FROM responses r WHERE r.plan_id=p.id AND r.status='in') AS in_n
       FROM plans p LEFT JOIN users cu ON cu.id=p.creator_user_id
       WHERE p.status='active' AND substr(p.starts_at,1,7)=?
         AND (p.visibility='public' OR p.creator_user_id=? 
              OR p.id IN (SELECT plan_id FROM plan_invites WHERE user_id=?)
              OR p.id IN (SELECT plan_id FROM responses WHERE user_id=?))
       ORDER BY p.starts_at LIMIT 300`).bind(month, user.id, user.id, user.id).all()).results;
    return json({ month, plans: rows.map(p => planOut(p, { in: p.in_n })) });
  }
  if (parts[0] === "me" && parts[1] === "freetime" && parts.length === 2 && method === "GET") {
    if (!user) return err("Log in to manage free time", 401);
    const blocks = (await env.DB.prepare(
      "SELECT * FROM free_blocks WHERE user_id=? ORDER BY starts_at").bind(user.id).all()).results;
    return json({ share: user.freetime_share || "friends", blocks });
  }
  if (parts[0] === "me" && parts[1] === "freetime" && parts[2] === "share" && method === "POST") {
    if (!user) return err("Log in first", 401);
    const share = ["none", "friends", "groups", "all"].includes(body.share) ? body.share : null;
    if (!share) return err("Share must be none, friends, groups or all");
    await env.DB.prepare("UPDATE users SET freetime_share=? WHERE id=?").bind(share, user.id).run();
    return json({ ok: true, share });
  }
  if (parts[0] === "me" && parts[1] === "freetime" && parts.length === 2 && method === "POST") {
    if (!user) return err("Log in to add free time", 401);
    const starts = new Date(body.starts_at), ends = new Date(body.ends_at);
    const kind = body.kind === "busy" ? "busy" : "free";
    if (isNaN(starts) || isNaN(ends) || ends <= starts || ends - starts > 31 * 864e5)
      return err("Pick a valid free/busy block (end after start, max 31 days)");
    const weekday = body.weekday === null || body.weekday === undefined || body.weekday === ""
      ? null : Math.floor(Number(body.weekday));
    if (weekday !== null && (weekday < 0 || weekday > 6)) return err("Weekday must be 0-6");
    const res = await env.DB.prepare(
      "INSERT INTO free_blocks (user_id,kind,starts_at,ends_at,label,weekday) VALUES (?,?,?,?,?,?)")
      .bind(user.id, kind, starts.toISOString(), ends.toISOString(), clean(body.label, 80), weekday).run();
    return json({ ok: true, id: res.meta.last_row_id }, 201);
  }
  if (parts[0] === "me" && parts[1] === "freetime" && parts[2] && parts[3] === "delete" && method === "POST") {
    if (!user) return err("Log in first", 401);
    await env.DB.prepare("DELETE FROM free_blocks WHERE id=? AND user_id=?")
      .bind(Number(parts[2]), user.id).run();
    return json({ ok: true });
  }
  if (parts[0] === "me" && parts[1] === "freetime" && parts[2] === "friends" && method === "GET") {
    if (!user) return err("Log in to see friends' free time", 401);
    const people = (await env.DB.prepare(
      `SELECT DISTINCT u.id,u.name,u.avatar_preset,u.avatar_url,u.freetime_share FROM users u
       WHERE u.id != ? AND (u.id IN (SELECT friend_id FROM friends WHERE user_id=?)
          OR u.id IN (SELECT g2.user_id FROM group_members g1 JOIN group_members g2
                      ON g2.group_id=g1.group_id WHERE g1.user_id=?))
       ORDER BY u.name`).bind(user.id, user.id, user.id).all()).results;
    const out = [];
    for (const person of people) {
      const share = person.freetime_share || "friends";
      let visible = share === "all";
      if (!visible && share === "friends") visible = await areFriends(env, user.id, person.id);
      if (!visible && share === "groups") visible = await shareGroupMate(env, user.id, person.id);
      if (!visible) continue;
      const blocks = (await env.DB.prepare(
        `SELECT * FROM free_blocks WHERE user_id=? AND ends_at >= datetime('now','-1 day')
         ORDER BY starts_at LIMIT 60`).bind(person.id).all()).results;
      out.push({ user: { id: person.id, name: person.name,
        avatar_preset: person.avatar_preset, avatar_url: person.avatar_url }, blocks });
    }
    const mine = (await env.DB.prepare(
      "SELECT * FROM free_blocks WHERE user_id=? AND kind='free'").bind(user.id).all()).results;
    const overlaps = [];
    for (const entry of out) for (const b of entry.blocks) {
      if (b.kind !== "free") continue;
      for (const m of mine) {
        const s = Math.max(new Date(b.starts_at), new Date(m.starts_at));
        const e = Math.min(new Date(b.ends_at), new Date(m.ends_at));
        if (e > s) overlaps.push({ user_id: entry.user.id, name: entry.user.name,
          starts_at: new Date(s).toISOString(), ends_at: new Date(e).toISOString() });
      }
    }
    return json({ people: out, overlaps: overlaps.sort((a, b) => a.starts_at.localeCompare(b.starts_at)).slice(0, 30) });
  }

  // ---- v5: groups + polls ----
  if (parts[0] === "groups" && parts.length === 1 && method === "GET") {
    if (!user) return err("Log in to see groups", 401);
    const rows = (await env.DB.prepare(
      `SELECT g.*, gm.role, (SELECT COUNT(*) FROM group_members x WHERE x.group_id=g.id) AS member_n
       FROM groups g JOIN group_members gm ON gm.group_id=g.id AND gm.user_id=?
       ORDER BY g.name`).bind(user.id).all()).results;
    return json({ groups: rows });
  }
  if (parts[0] === "groups" && parts.length === 1 && method === "POST") {
    if (!user) return err("Log in to create a group", 401);
    const name = clean(body.name, 80);
    if (!name) return err("Give the group a name");
    const coverUrl = cleanImageUrl(body.cover_url);
    if (coverUrl === null) return err("Cover must be an https URL or uploaded image");
    const res = await env.DB.prepare(
      "INSERT INTO groups (name,description,cover_preset,cover_url,created_by) VALUES (?,?,?,?,?)")
      .bind(name, clean(body.description, 500),
        COVER_PRESETS.includes(body.cover_preset) ? body.cover_preset : "", coverUrl || "", user.id).run();
    const gid = res.meta.last_row_id;
    await env.DB.prepare("INSERT INTO group_members (group_id,user_id,role) VALUES (?,?,'admin')")
      .bind(gid, user.id).run();
    if (Array.isArray(body.member_ids)) for (const fid of body.member_ids.slice(0, 100)) {
      if (await areFriends(env, user.id, Number(fid))) {
        await env.DB.prepare("INSERT OR IGNORE INTO group_members (group_id,user_id) VALUES (?,?)")
          .bind(gid, Number(fid)).run();
        await notify(env, Number(fid), "group", null, user.name + " added you to group " + name, "");
      }
    }
    return json({ group: await groupRow(env, gid) }, 201);
  }
  if (parts[0] === "groups" && parts[1]) {
    const group = await groupRow(env, parts[1]);
    if (!group) return err("Group not found", 404);
    const membership = await groupMembership(env, group.id, user);
    const action = parts[2] || "";
    if (!action && method === "GET") {
      if (!membership) return err("Only group members can see this group", 403);
      const members = (await env.DB.prepare(
        `SELECT u.id,u.name,u.avatar_preset,u.avatar_url,gm.role FROM group_members gm
         JOIN users u ON u.id=gm.user_id WHERE gm.group_id=? ORDER BY gm.role DESC,u.name`)
        .bind(group.id).all()).results;
      const messages = (await env.DB.prepare(
        `SELECT m.id,m.body,m.created_at,m.user_id,u.name,u.avatar_preset,u.avatar_url
         FROM group_messages m JOIN users u ON u.id=m.user_id WHERE m.group_id=?
         ORDER BY m.id DESC LIMIT 100`).bind(group.id).all()).results.reverse();
      const polls = (await env.DB.prepare(
        "SELECT * FROM polls WHERE group_id=? ORDER BY id DESC LIMIT 20").bind(group.id).all()).results;
      for (const poll of polls) {
        poll.options = (await env.DB.prepare(
          `SELECT o.*, (SELECT COUNT(*) FROM poll_votes v WHERE v.option_id=o.id) AS votes
           FROM poll_options o WHERE o.poll_id=? ORDER BY o.id`).bind(poll.id).all()).results;
        const myVote = await env.DB.prepare(
          "SELECT option_id FROM poll_votes WHERE poll_id=? AND user_id=?").bind(poll.id, user.id).first();
        poll.my_vote = myVote ? myVote.option_id : null;
      }
      const plans = (await env.DB.prepare(
        `SELECT p.*, (SELECT COUNT(*) FROM responses r WHERE r.plan_id=p.id AND r.status='in') AS in_n
         FROM plans p WHERE p.group_id=? AND p.status='active' ORDER BY p.starts_at LIMIT 30`)
        .bind(group.id).all()).results;
      return json({ group, role: membership.role, members, messages, polls,
        plans: plans.map(p => planOut(p, { in: p.in_n })) });
    }
    if (action === "members" && method === "POST") {
      if (!membership) return err("Only group members can invite", 403);
      let added = 0;
      const ids = Array.isArray(body.member_ids) ? body.member_ids.slice(0, 100) : [];
      for (const fid of ids) {
        if (await areFriends(env, user.id, Number(fid))) {
          const ins = await env.DB.prepare(
            "INSERT OR IGNORE INTO group_members (group_id,user_id) VALUES (?,?)")
            .bind(group.id, Number(fid)).run();
          if (ins.meta && ins.meta.changes) {
            added++;
            await notify(env, Number(fid), "group", null, user.name + " added you to group " + group.name, "");
          }
        }
      }
      return json({ ok: true, added });
    }
    if (action === "leave" && method === "POST") {
      if (!membership) return err("You are not in this group", 403);
      await env.DB.prepare("DELETE FROM group_members WHERE group_id=? AND user_id=?")
        .bind(group.id, user.id).run();
      return json({ ok: true, left: true });
    }
    if (action === "delete" && method === "POST") {
      if (!membership || membership.role !== "admin") return err("Only a group admin can delete the group", 403);
      await env.DB.prepare("DELETE FROM poll_votes WHERE poll_id IN (SELECT id FROM polls WHERE group_id=?)").bind(group.id).run();
      await env.DB.prepare("DELETE FROM poll_options WHERE poll_id IN (SELECT id FROM polls WHERE group_id=?)").bind(group.id).run();
      await env.DB.prepare("DELETE FROM polls WHERE group_id=?").bind(group.id).run();
      await env.DB.prepare("DELETE FROM group_messages WHERE group_id=?").bind(group.id).run();
      await env.DB.prepare("UPDATE plans SET group_id=NULL WHERE group_id=?").bind(group.id).run();
      await env.DB.prepare("DELETE FROM group_members WHERE group_id=?").bind(group.id).run();
      await env.DB.prepare("DELETE FROM groups WHERE id=?").bind(group.id).run();
      return json({ ok: true, deleted: true });
    }
    if (action === "messages" && method === "POST") {
      if (!membership) return err("Only group members can chat here", 403);
      const text = clean(body.body, 1000);
      if (!text) return err("Message is empty");
      const res = await env.DB.prepare(
        "INSERT INTO group_messages (group_id,user_id,body) VALUES (?,?,?)")
        .bind(group.id, user.id, text).run();
      return json({ ok: true, id: res.meta.last_row_id }, 201);
    }
    if (action === "polls" && !parts[3] && method === "POST") {
      if (!membership) return err("Only group members can make polls", 403);
      const question = clean(body.question, 160);
      const options = (Array.isArray(body.options) ? body.options : [])
        .map(o => typeof o === "string" ? { label: clean(o, 120), value: "" }
          : { label: clean(o && o.label, 120), value: clean(o && o.value, 80) })
        .filter(o => o.label).slice(0, 10);
      if (!question) return err("Poll needs a question");
      if (options.length < 2) return err("Poll needs at least two options");
      const kind = body.kind === "time" ? "time" : "activity";
      const res = await env.DB.prepare(
        "INSERT INTO polls (group_id,created_by,question,kind) VALUES (?,?,?,?)")
        .bind(group.id, user.id, question, kind).run();
      const pollId = res.meta.last_row_id;
      for (const o of options)
        await env.DB.prepare("INSERT INTO poll_options (poll_id,label,value) VALUES (?,?,?)")
          .bind(pollId, o.label, o.value).run();
      const members = (await env.DB.prepare(
        "SELECT user_id FROM group_members WHERE group_id=? AND user_id!=?").bind(group.id, user.id).all()).results;
      for (const m of members) await notify(env, m.user_id, "poll", null,
        "New poll in " + group.name + ": " + question, "");
      return json({ ok: true, poll_id: pollId }, 201);
    }
    if (action === "polls" && parts[3] && parts[4] === "vote" && method === "POST") {
      if (!membership) return err("Only group members can vote", 403);
      const poll = await env.DB.prepare("SELECT * FROM polls WHERE id=? AND group_id=?")
        .bind(Number(parts[3]), group.id).first();
      if (!poll) return err("Poll not found", 404);
      if (poll.status !== "open") return err("This poll is closed", 409);
      const opt = await env.DB.prepare("SELECT * FROM poll_options WHERE id=? AND poll_id=?")
        .bind(Number(body.option_id), poll.id).first();
      if (!opt) return err("Option not found", 404);
      await env.DB.prepare(
        `INSERT INTO poll_votes (poll_id,option_id,user_id) VALUES (?,?,?)
         ON CONFLICT(poll_id,user_id) DO UPDATE SET option_id=excluded.option_id`)
        .bind(poll.id, opt.id, user.id).run();
      return json({ ok: true, option_id: opt.id });
    }
    if (action === "polls" && parts[3] && parts[4] === "close" && method === "POST") {
      if (!membership) return err("Only group members can close polls", 403);
      const poll = await env.DB.prepare("SELECT * FROM polls WHERE id=? AND group_id=?")
        .bind(Number(parts[3]), group.id).first();
      if (!poll) return err("Poll not found", 404);
      if (poll.status !== "open") return err("This poll is already closed", 409);
      if (poll.created_by !== user.id && membership.role !== "admin")
        return err("Only the poll creator or a group admin can close it", 403);
      const options = (await env.DB.prepare(
        `SELECT o.*, (SELECT COUNT(*) FROM poll_votes v WHERE v.option_id=o.id) AS votes
         FROM poll_options o WHERE o.poll_id=? ORDER BY votes DESC,o.id`).bind(poll.id).all()).results;
      const winner = options[0];
      let planCode = "";
      if (body.create_plan !== false) {
        let starts = body.starts_at ? new Date(body.starts_at) : null;
        if (poll.kind === "time" && winner.value) {
          const parsed = new Date(winner.value);
          if (!isNaN(parsed)) starts = parsed;
        }
        if (!starts || isNaN(starts)) starts = new Date(Date.now() + 3 * 864e5);
        if (starts < new Date(Date.now() - 864e5)) starts = new Date(Date.now() + 864e5);
        const title = clean(body.title, 120) ||
          (poll.kind === "activity" ? winner.label : poll.question.replace(/\?$/, ""));
        let code = randomCode(8);
        while (await getPlan(env, code)) code = randomCode(8);
        await env.DB.prepare(
          `INSERT INTO plans (code,title,note,starts_at,place_name,creator_name,creator_user_id,
            creator_token_hash,visibility,category,group_id,duration_hours)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`)
          .bind(code, title, "Decided by poll in " + group.name + ": " + poll.question +
            " → " + winner.label, starts.toISOString(), clean(body.place_name, 160),
            user.name, user.id, await sha256(randomToken()), "private",
            cleanCategory(body.category), group.id,
            Math.min(72, Math.max(0.5, Number(body.duration_hours) || 2))).run();
        const plan = await getPlan(env, code);
        const members = (await env.DB.prepare(
          "SELECT user_id FROM group_members WHERE group_id=?").bind(group.id).all()).results;
        for (const m of members) if (m.user_id !== user.id) {
          await env.DB.prepare("INSERT OR IGNORE INTO plan_invites (plan_id,user_id,invited_by) VALUES (?,?,?)")
            .bind(plan.id, m.user_id, user.id).run();
          await notify(env, m.user_id, "poll", plan,
            "Poll decided: " + title, winner.label + " won in " + group.name);
        }
        planCode = code;
      }
      await env.DB.prepare(
        "UPDATE polls SET status='closed',winner_option_id=?,created_plan_code=?,closed_at=datetime('now') WHERE id=?")
        .bind(winner.id, planCode, poll.id).run();
      return json({ ok: true, winner: { id: winner.id, label: winner.label, votes: winner.votes },
        plan_code: planCode });
    }
    return err("Not found", 404);
  }

  // ---- v5: Recent + PlanGram ----
  if (parts[0] === "me" && parts[1] === "recent" && method === "GET") {
    if (!user) return err("Log in to see Recent", 401);
    const rows = (await env.DB.prepare(
      `SELECT p.*, (SELECT COUNT(*) FROM responses r WHERE r.plan_id=p.id AND r.status='in') AS in_n,
              (SELECT COUNT(*) FROM responses r WHERE r.plan_id=p.id AND r.checked_in_at IS NOT NULL) AS came_n,
              (SELECT COUNT(*) FROM plan_invites i WHERE i.plan_id=p.id AND i.seen_at IS NOT NULL) AS seen_n,
              (SELECT COUNT(*) FROM plan_invites i WHERE i.plan_id=p.id) AS invited_n,
              (SELECT COUNT(*) FROM plan_likes l WHERE l.plan_id=p.id) AS likes
       FROM plans p WHERE p.status='active'
         AND p.id NOT IN (SELECT plan_id FROM plan_hidden WHERE user_id=?)
         AND (p.creator_user_id=? OR p.id IN (SELECT plan_id FROM plan_invites WHERE user_id=?)
              OR p.id IN (SELECT plan_id FROM responses WHERE user_id=?))
       ORDER BY p.starts_at DESC LIMIT 100`).bind(user.id, user.id, user.id, user.id).all()).results;
    const now = Date.now();
    const recent = rows.filter(p => {
      const end = planEnd(p).getTime();
      return end < now && end >= now - 7 * 864e5;
    }).map(p => ({ ...planOut(p, { in: p.in_n }), came: p.came_n, seen: p.seen_n,
      invited: p.invited_n, likes: p.likes, finished_at: planEnd(p).toISOString() }));
    return json({ recent });
  }
  if (parts[0] === "plangram" && method === "GET") {
    const period = ["day", "week", "month", "all"].includes(url.searchParams.get("period"))
      ? url.searchParams.get("period") : "week";
    const visibility = url.searchParams.get("visibility") === "private" ? "private" : "public";
    const category = cleanCategory(url.searchParams.get("category") || "");
    const days = { day: 1, week: 7, month: 30, all: 3650 }[period];
    let sql = `SELECT p.*, cu.avatar_preset AS creator_avatar_preset, cu.avatar_url AS creator_avatar_url,
              (SELECT COUNT(*) FROM responses r WHERE r.plan_id=p.id AND r.status='in') AS in_n,
              (SELECT COUNT(*) FROM plan_likes l WHERE l.plan_id=p.id) AS likes,
              (SELECT COUNT(*) FROM plan_likes l WHERE l.plan_id=p.id
                 AND l.created_at >= datetime('now', ?)) AS period_likes
       FROM plans p LEFT JOIN users cu ON cu.id=p.creator_user_id
       WHERE p.status='active' AND p.starts_at < datetime('now')
         AND p.starts_at >= datetime('now', ?)`;
    const binds = ["-" + days + " days", "-" + (days + 7) + " days"];
    if (visibility === "public") sql += " AND p.visibility='public'";
    else {
      if (!user) return err("Log in for your private PlanGram", 401);
      sql += ` AND p.visibility='private' AND (p.creator_user_id=?
        OR p.id IN (SELECT plan_id FROM plan_invites WHERE user_id=?)
        OR p.id IN (SELECT plan_id FROM responses WHERE user_id=?))`;
      binds.push(user.id, user.id, user.id);
    }
    if (category) { sql += " AND p.category=?"; binds.push(category); }
    if (user) { sql += " AND p.id NOT IN (SELECT plan_id FROM plan_hidden WHERE user_id=?)"; binds.push(user.id); }
    sql += " ORDER BY period_likes DESC, likes DESC, p.starts_at DESC LIMIT 100";
    const rows = (await env.DB.prepare(sql).bind(...binds).all()).results;
    const finished = rows.filter(p => planFinished(p) &&
      planEnd(p).getTime() < Date.now() - 0); // Recent holds first 7 days in UI; feed shows all finished in period
    const posts = (await env.DB.prepare(
      `SELECT pp.*, u.name FROM plangram_posts pp JOIN users u ON u.id=pp.user_id
       ORDER BY pp.id DESC LIMIT 200`).all()).results;
    const liked = user ? new Set((await env.DB.prepare(
      "SELECT plan_id FROM plan_likes WHERE user_id=?").bind(user.id).all()).results.map(r => r.plan_id))
      : new Set();
    return json({ period, visibility, plans: finished.map(p => ({
      ...planOut(p, { in: p.in_n }), likes: p.likes, period_likes: p.period_likes,
      liked_by_me: liked.has(p.id),
      photos: posts.filter(x => x.plan_id === p.id)
        .map(x => ({ id: x.id, photo_url: x.photo_url, caption: x.caption, name: x.name })),
    })) });
  }

  // ---- plans collection ----
  if (parts[0] === "plans" && parts.length === 1 && method === "POST") {
    const title = clean(body.title, 120);
    const creator = user ? user.name : clean(body.creator_name, 60);
    const starts = clean(body.starts_at, 40);
    const startsDate = new Date(starts);
    const visibility = body.visibility === "public" ? "public" : "private";
    const recurring = ["weekly", "monthly"].includes(body.recurring) ? body.recurring : "none";
    const lat = body.lat === null || body.lat === undefined || body.lat === "" ? null : Number(body.lat);
    const lng = body.lng === null || body.lng === undefined || body.lng === "" ? null : Number(body.lng);
    const capacity = body.capacity ? Math.floor(Number(body.capacity)) : null;
    if (!title) return err("Give the plan a title");
    if (!creator) return err("Your name is required (no account needed)");
    if (isNaN(startsDate) || startsDate < new Date(Date.now() - 864e5) || startsDate > new Date(Date.now() + 730 * 864e5))
      return err("Pick a valid date/time (not in the past)");
    if ((lat === null) !== (lng === null) || (lat !== null && (Math.abs(lat) > 90 || Math.abs(lng) > 180)))
      return err("Map pin is invalid");
    if (capacity !== null && (capacity < 1 || capacity > 10000)) return err("Capacity is invalid");
    const durationHours = body.duration_hours === undefined || body.duration_hours === ""
      ? 2 : Number(body.duration_hours);
    if (!Number.isFinite(durationHours) || durationHours < 0.5 || durationHours > 72)
      return err("Duration must be 0.5 to 72 hours");
    const category = cleanCategory(body.category);
    const subcategory = cleanSubcategory(body.subcategory);
    if (isAdultPlan(category, subcategory) && !(user && user.age >= 18))
      return err("Dating, nightlife and alcohol plans are 18+. Log in and add your age (18+) in Profile first.", 403);
    let groupId = null;
    if (body.group_id) {
      if (!user) return err("Log in to make a group plan", 401);
      if (!await groupMembership(env, Number(body.group_id), user))
        return err("Only group members can make a plan for that group", 403);
      groupId = Number(body.group_id);
    }
    let effectiveCapacity = capacity;
    if (groupId && !effectiveCapacity) {
      const gc = await env.DB.prepare("SELECT COUNT(*) AS n FROM group_members WHERE group_id=?")
        .bind(groupId).first();
      effectiveCapacity = gc.n || null;
    }
    const creatorToken = randomToken();
    const tokenHash = await sha256(creatorToken);
    const seriesId = recurring === "none" ? null : randomCode(10);
    const occurrences = recurring === "weekly" ? 8 : recurring === "monthly" ? 6 : 1;
    const created = [];
    for (let i = 0; i < occurrences; i++) {
      let code = randomCode(8);
      while (await getPlan(env, code)) code = randomCode(8);
      await env.DB.prepare(
        `INSERT INTO plans (code,title,note,starts_at,place_name,lat,lng,creator_name,creator_user_id,
          creator_token_hash,visibility,capacity,recurring,series_id,category,subcategory,cover_preset,cover_url,duration_hours,group_id,ends_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
        .bind(code, title, clean(body.note, 1000), addOccurrence(startsDate.toISOString(), recurring, i),
          clean(body.place_name, 160), lat, lng, creator, user ? user.id : null, tokenHash,
          visibility, effectiveCapacity, recurring, seriesId, category, subcategory,
          COVER_PRESETS.includes(body.cover_preset) ? body.cover_preset : "",
          cleanImageUrl(body.cover_url) || "", durationHours, groupId,
          new Date(new Date(addOccurrence(startsDate.toISOString(), recurring, i)).getTime() + durationHours * 3600e3).toISOString()).run();
      created.push(await getPlan(env, code));
    }
    // Invite selected friends to the first occurrence (and series).
    if (user && Array.isArray(body.invite_friend_ids) && body.invite_friend_ids.length) {
      for (const p of created) for (const fid of body.invite_friend_ids.slice(0, 100)) {
        const ok = await env.DB.prepare("SELECT 1 AS x FROM friends WHERE user_id=? AND friend_id=?")
          .bind(user.id, Number(fid)).first();
        if (ok) await env.DB.prepare("INSERT OR IGNORE INTO plan_invites (plan_id,user_id,invited_by) VALUES (?,?,?)")
          .bind(p.id, Number(fid), user.id).run();
      }
    }
    if (groupId) {
      const members = (await env.DB.prepare(
        "SELECT user_id FROM group_members WHERE group_id=?").bind(groupId).all()).results;
      for (const p of created) for (const m of members) if (!user || m.user_id !== user.id) {
        await env.DB.prepare("INSERT OR IGNORE INTO plan_invites (plan_id,user_id,invited_by) VALUES (?,?,?)")
          .bind(p.id, m.user_id, user ? user.id : null).run();
        await notify(env, m.user_id, "invite", p, (user ? user.name : creator) + " made a group plan: " + title, "");
      }
    }
    if (user) for (const p of created) {
      p.creator_avatar_preset = user.avatar_preset || "";
      p.creator_avatar_url = user.avatar_url || "";
    }
    return json({ plan: planOut(created[0]), occurrences: created.map(p => planOut(p)), creator_token: creatorToken }, 201);
  }
  if (parts[0] === "plans" && parts[1] === "public" && method === "GET") {
    const rows = (await env.DB.prepare(
      `SELECT p.*, cu.avatar_preset AS creator_avatar_preset, cu.avatar_url AS creator_avatar_url, (SELECT COUNT(*) FROM responses r WHERE r.plan_id=p.id AND r.status='in') AS in_n,
              (SELECT COUNT(*) FROM responses r WHERE r.plan_id=p.id AND r.status='maybe') AS maybe_n
       FROM plans p LEFT JOIN users cu ON cu.id=p.creator_user_id WHERE p.visibility='public' AND p.status='active' AND p.starts_at >= datetime('now','-1 day')
       ORDER BY p.starts_at LIMIT 200`).all()).results;
    return json({ plans: rows.map(p => planOut(p, { in: p.in_n, maybe: p.maybe_n })) });
  }
  if (parts[0] === "plans" && parts[1] === "discover" && method === "GET") {
    // Swipe deck: public, active, upcoming only. For logged-in users exclude
    // own plans, dismissed (swiped left), already requested and already in.
    let sql = `SELECT p.*, cu.avatar_preset AS creator_avatar_preset, cu.avatar_url AS creator_avatar_url, (SELECT COUNT(*) FROM responses r WHERE r.plan_id=p.id AND r.status='in') AS in_n,
              (SELECT COUNT(*) FROM responses r WHERE r.plan_id=p.id AND r.status='maybe') AS maybe_n
       FROM plans p LEFT JOIN users cu ON cu.id=p.creator_user_id WHERE p.visibility='public' AND p.status='active' AND p.starts_at >= datetime('now','-1 day')`;
    const binds = [];
    if (user) {
      sql += ` AND (p.creator_user_id IS NULL OR p.creator_user_id != ?)
        AND p.id NOT IN (SELECT plan_id FROM dismissed_plans WHERE user_id=?)
        AND p.id NOT IN (SELECT plan_id FROM join_requests WHERE user_id=? AND status IN ('pending','approved'))
        AND p.id NOT IN (SELECT plan_id FROM responses WHERE user_id=? AND status='in')`;
      binds.push(user.id, user.id, user.id, user.id);
    }
    sql += " ORDER BY p.starts_at LIMIT 100";
    const rows = (await env.DB.prepare(sql).bind(...binds).all()).results;
    return json({ plans: rows.map(p => ({ ...planOut(p, { in: p.in_n, maybe: p.maybe_n }),
      full: !!(p.capacity && p.in_n >= p.capacity) })) });
  }
  if (parts[0] === "plans" && parts[1] === "by-codes" && method === "POST") {
    const codes = Array.isArray(body.codes) ? body.codes.slice(0, 100).map(c => clean(c, 20)) : [];
    const plans = [];
    for (const c of codes) { const p = await getPlan(env, c); if (p) plans.push(planOut(p)); }
    return json({ plans });
  }

  // ---- single plan ----
  if (parts[0] === "plans" && parts[1]) {
    const plan = await getPlan(env, parts[1]);
    if (!plan) return err("Plan not found", 404);
    const organizer = await isOrganizer(request, env, plan, user);
    const invited = await isInvited(env, plan, user);
    const action = parts[2] || "";

    if (!action && method === "GET") {
      const responses = (await env.DB.prepare(
        `SELECT r.name,r.status,r.bringing,r.user_id,r.created_at,r.checked_in_at,u.avatar_preset,u.avatar_url
         FROM responses r LEFT JOIN users u ON u.id=r.user_id WHERE r.plan_id=? ORDER BY r.created_at`).bind(plan.id).all()).results;
      const comments = (await env.DB.prepare(
        `SELECT c.id,c.name,c.body,c.user_id,c.created_at,u.avatar_preset,u.avatar_url
         FROM comments c LEFT JOIN users u ON u.id=c.user_id WHERE c.plan_id=? ORDER BY c.created_at`).bind(plan.id).all()).results;
      if (plan.creator_user_id) {
        const cu = await env.DB.prepare("SELECT avatar_preset,avatar_url FROM users WHERE id=?")
          .bind(plan.creator_user_id).first();
        if (cu) { plan.creator_avatar_preset = cu.avatar_preset; plan.creator_avatar_url = cu.avatar_url; }
      }
      const expenses = (await env.DB.prepare(
        "SELECT id,payer_name,amount_cents,description,created_at FROM expenses WHERE plan_id=? ORDER BY created_at").bind(plan.id).all()).results;
      const nudges = (await env.DB.prepare(
        "SELECT type,name,created_at FROM nudges WHERE plan_id=? ORDER BY created_at DESC LIMIT 10").bind(plan.id).all()).results;
      const joinRequests = organizer ? (await env.DB.prepare(
        "SELECT id,name,message,status,user_id,created_at FROM join_requests WHERE plan_id=? ORDER BY created_at").bind(plan.id).all()).results : [];
      if (user) await env.DB.prepare(
        "UPDATE plan_invites SET seen_at=COALESCE(seen_at,datetime('now')) WHERE plan_id=? AND user_id=?")
        .bind(plan.id, user.id).run();
      const invites = organizer ? (await env.DB.prepare(
        `SELECT i.user_id,i.seen_at,i.created_at,u.name FROM plan_invites i
         JOIN users u ON u.id=i.user_id WHERE i.plan_id=? ORDER BY u.name`).bind(plan.id).all()).results : [];
      const member = await planMember(env, plan, user, organizer);
      const likes = (await env.DB.prepare("SELECT COUNT(*) AS n FROM plan_likes WHERE plan_id=?")
        .bind(plan.id).first()).n;
      const likedByMe = user ? !!(await env.DB.prepare(
        "SELECT 1 AS x FROM plan_likes WHERE plan_id=? AND user_id=?").bind(plan.id, user.id).first()) : false;
      const photos = (await env.DB.prepare(
        `SELECT pp.id,pp.photo_url,pp.caption,pp.created_at,u.name FROM plangram_posts pp
         JOIN users u ON u.id=pp.user_id WHERE pp.plan_id=? ORDER BY pp.id DESC`).bind(plan.id).all()).results;
      let friendIds = [], friendReqOut = [], friendReqIn = [];
      if (user) {
        friendIds = (await env.DB.prepare("SELECT friend_id FROM friends WHERE user_id=?")
          .bind(user.id).all()).results.map(r => r.friend_id);
        const frs = (await env.DB.prepare(
          `SELECT from_user_id,to_user_id FROM friend_requests WHERE status='pending'
           AND (from_user_id=? OR to_user_id=?)`).bind(user.id, user.id).all()).results;
        friendReqOut = frs.filter(r => r.from_user_id === user.id).map(r => r.to_user_id);
        friendReqIn = frs.filter(r => r.to_user_id === user.id).map(r => r.from_user_id);
      }
      const counts = { in: 0, maybe: 0, out: 0 };
      responses.forEach(r => counts[r.status]++);
      return json({
        plan: planOut(plan, counts), responses, comments, expenses,
        split: splitSummary(plan, responses, expenses), nudges, join_requests: joinRequests,
        invites, likes, liked_by_me: likedByMe, photos,
        finished: planFinished(plan), ends_at: planEnd(plan).toISOString(),
        viewer: { is_organizer: organizer, is_invited: invited, is_member: member, logged_in: !!user,
          my_id: user ? user.id : null, friend_ids: friendIds,
          friend_request_out: friendReqOut, friend_request_in: friendReqIn },
      });
    }
    if (action === "ics" && method === "GET") {
      return new Response(icsForPlan(plan), {
        headers: { "content-type": "text/calendar; charset=utf-8",
          "content-disposition": `attachment; filename="planup-${plan.code}.ics"` },
      });
    }
    // ---- v5 plan actions (chat / recent / plangram / location) ----
    if (action === "seen" && method === "POST") {
      if (!user) return json({ ok: true, tracked: false });
      await env.DB.prepare(
        "UPDATE plan_invites SET seen_at=COALESCE(seen_at,datetime('now')) WHERE plan_id=? AND user_id=?")
        .bind(plan.id, user.id).run();
      return json({ ok: true, tracked: true });
    }
    if (action === "chat" && method === "GET") {
      if (!await planMember(env, plan, user, organizer))
        return err("Plan chat is for the organizer, invited friends and people who are in. Log in and join first.", 403);
      const messages = (await env.DB.prepare(
        `SELECT m.id,m.name,m.body,m.reply_to_id,m.created_at,m.user_id,u.avatar_preset,u.avatar_url
         FROM plan_messages m LEFT JOIN users u ON u.id=m.user_id WHERE m.plan_id=?
         ORDER BY m.id DESC LIMIT 100`).bind(plan.id).all()).results.reverse();
      const reactions = (await env.DB.prepare(
        `SELECT r.message_id,r.emoji,COUNT(*) AS n FROM plan_message_reactions r
         JOIN plan_messages m ON m.id=r.message_id WHERE m.plan_id=?
         GROUP BY r.message_id,r.emoji`).bind(plan.id).all()).results;
      const seenRows = (await env.DB.prepare(
        `SELECT s.user_id,s.last_seen_message_id,u.name FROM plan_chat_seen s
         JOIN users u ON u.id=s.user_id WHERE s.plan_id=?`).bind(plan.id).all()).results;
      for (const m of messages) {
        m.reactions = reactions.filter(r => r.message_id === m.id)
          .map(r => ({ emoji: r.emoji, count: r.n }));
        m.seen_by = seenRows.filter(s => s.last_seen_message_id >= m.id && s.user_id !== m.user_id)
          .map(s => s.name);
      }
      const maxId = messages.length ? messages[messages.length - 1].id : 0;
      await env.DB.prepare(
        `INSERT INTO plan_chat_seen (plan_id,user_id,last_seen_message_id) VALUES (?,?,?)
         ON CONFLICT(plan_id,user_id) DO UPDATE SET
           last_seen_message_id=MAX(last_seen_message_id,excluded.last_seen_message_id),
           seen_at=datetime('now')`).bind(plan.id, user.id, maxId).run();
      return json({ messages });
    }
    if (action === "chat" && !parts[3] && method === "POST") {
      if (!await planMember(env, plan, user, organizer))
        return err("Plan chat is for the organizer, invited friends and people who are in. Log in and join first.", 403);
      const text = clean(body.body, 1000);
      if (!text) return err("Message is empty");
      let replyTo = null;
      if (body.reply_to_id) {
        const parent = await env.DB.prepare(
          "SELECT id FROM plan_messages WHERE id=? AND plan_id=?")
          .bind(Number(body.reply_to_id), plan.id).first();
        if (!parent) return err("Reply target not found", 404);
        replyTo = parent.id;
      }
      const res = await env.DB.prepare(
        "INSERT INTO plan_messages (plan_id,user_id,name,body,reply_to_id) VALUES (?,?,?,?,?)")
        .bind(plan.id, user.id, user.name, text, replyTo).run();
      await env.DB.prepare(
        `INSERT INTO plan_chat_seen (plan_id,user_id,last_seen_message_id) VALUES (?,?,?)
         ON CONFLICT(plan_id,user_id) DO UPDATE SET last_seen_message_id=excluded.last_seen_message_id,seen_at=datetime('now')`)
        .bind(plan.id, user.id, res.meta.last_row_id).run();
      return json({ ok: true, id: res.meta.last_row_id }, 201);
    }
    if (action === "chat" && parts[3] && parts[4] === "react" && method === "POST") {
      if (!await planMember(env, plan, user, organizer))
        return err("Only plan members can react", 403);
      const emoji = ["❤️", "😂", "👍", "🔥", "🎉"].includes(body.emoji) ? body.emoji : null;
      if (!emoji) return err("Pick a reaction");
      const msg = await env.DB.prepare("SELECT id FROM plan_messages WHERE id=? AND plan_id=?")
        .bind(Number(parts[3]), plan.id).first();
      if (!msg) return err("Message not found", 404);
      const existing = await env.DB.prepare(
        "SELECT 1 AS x FROM plan_message_reactions WHERE message_id=? AND user_id=? AND emoji=?")
        .bind(msg.id, user.id, emoji).first();
      if (existing) await env.DB.prepare(
        "DELETE FROM plan_message_reactions WHERE message_id=? AND user_id=? AND emoji=?")
        .bind(msg.id, user.id, emoji).run();
      else await env.DB.prepare(
        "INSERT INTO plan_message_reactions (message_id,user_id,emoji) VALUES (?,?,?)")
        .bind(msg.id, user.id, emoji).run();
      return json({ ok: true, reacted: !existing, emoji });
    }
    if (action === "checkin" && method === "POST") {
      const name = user ? user.name : clean(body.name, 60);
      if (!name) return err("Your name is required");
      const resp = await env.DB.prepare(
        "SELECT * FROM responses WHERE plan_id=? AND name_key=? AND status='in'")
        .bind(plan.id, name.toLowerCase()).first();
      if (!resp && !organizer) return err("Only people who are in can check in as 'I was there'", 403);
      if (resp) await env.DB.prepare(
        "UPDATE responses SET checked_in_at=COALESCE(checked_in_at,datetime('now')) WHERE id=?")
        .bind(resp.id).run();
      else await env.DB.prepare(
        `INSERT INTO responses (plan_id,name,name_key,status,user_id,checked_in_at)
         VALUES (?,?,?,'in',?,datetime('now'))`)
        .bind(plan.id, name, name.toLowerCase(), user ? user.id : null).run();
      return json({ ok: true, checked_in: true });
    }
    if (action === "repeat" && method === "POST") {
      if (!user && !organizer) return err("Log in or use the organizer link to repeat this plan", 403);
      if (user && !organizer && !await planMember(env, plan, user, organizer))
        return err("Only the organizer or plan members can repeat this plan", 403);
      let starts = body.starts_at ? new Date(body.starts_at)
        : new Date(Date.now() + 7 * 864e5);
      if (isNaN(starts) || starts < new Date(Date.now() - 864e5))
        return err("Pick a future date for the repeat");
      let code = randomCode(8);
      while (await getPlan(env, code)) code = randomCode(8);
      const token = randomToken();
      await env.DB.prepare(
        `INSERT INTO plans (code,title,note,starts_at,ends_at,place_name,lat,lng,creator_name,
          creator_user_id,creator_token_hash,visibility,capacity,category,subcategory,cover_preset,cover_url,
          duration_hours,group_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
        .bind(code, plan.title, plan.note, starts.toISOString(),
          new Date(starts.getTime() + (plan.duration_hours ?? 2) * 3600e3).toISOString(),
          plan.place_name, plan.lat, plan.lng, user ? user.name : plan.creator_name,
          user ? user.id : plan.creator_user_id, await sha256(token), plan.visibility,
          plan.capacity, plan.category || "", plan.subcategory || "", plan.cover_preset || "", plan.cover_url || "",
          plan.duration_hours ?? 2, plan.group_id ?? null).run();
      return json({ ok: true, plan: planOut(await getPlan(env, code)), creator_token: token }, 201);
    }
    if (action === "hide" && method === "POST") {
      if (!user) return err("Log in to remove this from your Recent", 401);
      await env.DB.prepare("INSERT OR IGNORE INTO plan_hidden (plan_id,user_id) VALUES (?,?)")
        .bind(plan.id, user.id).run();
      return json({ ok: true, hidden: true });
    }
    if (action === "like" && method === "POST") {
      if (!user) return err("Log in to like PlanGram posts", 401);
      if (plan.visibility === "private" && !await planMember(env, plan, user, organizer))
        return err("This is a private plan", 403);
      const existing = await env.DB.prepare(
        "SELECT 1 AS x FROM plan_likes WHERE plan_id=? AND user_id=?").bind(plan.id, user.id).first();
      if (existing) await env.DB.prepare(
        "DELETE FROM plan_likes WHERE plan_id=? AND user_id=?").bind(plan.id, user.id).run();
      else await env.DB.prepare(
        "INSERT INTO plan_likes (plan_id,user_id) VALUES (?,?)").bind(plan.id, user.id).run();
      const n = (await env.DB.prepare("SELECT COUNT(*) AS n FROM plan_likes WHERE plan_id=?")
        .bind(plan.id).first()).n;
      return json({ ok: true, liked: !existing, likes: n });
    }
    if (action === "plangram-photo" && method === "POST") {
      if (!user) return err("Log in to post a PlanGram photo", 401);
      if (!await planMember(env, plan, user, organizer))
        return err("Only the organizer and people who were in can post photos for this plan", 403);
      const photoUrl = cleanImageUrl(body.photo_url);
      if (!photoUrl) return err("Add a photo (upload or https URL)");
      const res = await env.DB.prepare(
        "INSERT INTO plangram_posts (plan_id,user_id,photo_url,caption) VALUES (?,?,?,?)")
        .bind(plan.id, user.id, photoUrl, clean(body.caption, 300)).run();
      return json({ ok: true, id: res.meta.last_row_id }, 201);
    }
    if (action === "location" && method === "GET") {
      if (!await planMember(env, plan, user, organizer))
        return err("Live location is only visible to plan members who opted in", 403);
      await env.DB.prepare("DELETE FROM location_shares WHERE expires_at <= datetime('now')").run();
      const shares = (await env.DB.prepare(
        `SELECT s.user_id,s.lat,s.lng,s.label,s.updated_at,s.expires_at,u.name,u.avatar_preset,u.avatar_url
         FROM location_shares s JOIN users u ON u.id=s.user_id WHERE s.plan_id=?`)
        .bind(plan.id).all()).results;
      return json({ shares, sharing: shares.some(s => s.user_id === user.id),
        window: { starts_at: plan.starts_at, ends_at: planEnd(plan).toISOString() } });
    }
    if (action === "location" && !parts[3] && method === "POST") {
      // Explicit opt-in only: the client sends a position only after the user
      // taps "Share my live location" for this plan. Auto-expires at plan end.
      if (!await planMember(env, plan, user, organizer))
        return err("Only plan members can share location here", 403);
      const lat = Number(body.lat), lng = Number(body.lng);
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180)
        return err("Location is invalid");
      const end = planEnd(plan);
      const opens = new Date(new Date(plan.starts_at).getTime() - 2 * 3600e3);
      if (new Date() < opens || new Date() > end)
        return err("Location sharing opens 2 hours before the plan and closes when it ends", 409);
      await env.DB.prepare(
        `INSERT INTO location_shares (plan_id,user_id,lat,lng,label,updated_at,expires_at)
         VALUES (?,?,?,?,?,datetime('now'),?)
         ON CONFLICT(plan_id,user_id) DO UPDATE SET lat=excluded.lat,lng=excluded.lng,
           label=excluded.label,updated_at=datetime('now'),expires_at=excluded.expires_at`)
        .bind(plan.id, user.id, lat, lng, clean(body.label, 80),
          end.toISOString().replace("T", " ").slice(0, 19)).run();
      return json({ ok: true, sharing: true, expires_at: end.toISOString() });
    }
    if (action === "location" && parts[3] === "stop" && method === "POST") {
      if (!user) return err("Log in first", 401);
      await env.DB.prepare("DELETE FROM location_shares WHERE plan_id=? AND user_id=?")
        .bind(plan.id, user.id).run();
      return json({ ok: true, sharing: false });
    }
    if (plan.status === "cancelled" && method !== "GET") return err("This plan is cancelled", 410);

    if (action === "respond" && method === "POST") {
      const name = user ? user.name : clean(body.name, 60);
      const status = ["in", "maybe", "out"].includes(body.status) ? body.status : null;
      if (!name) return err("Your name is required (no account needed)");
      if (!status) return err("Status must be in, maybe or out");
      if (plan.visibility === "public" && status === "in" && !organizer && !invited && !plan.auto_accept)
        return err("This is a public plan — request to join and the organizer approves you", 403);
      if (status === "in" && plan.capacity) {
        const existing = await env.DB.prepare("SELECT status FROM responses WHERE plan_id=? AND name_key=?")
          .bind(plan.id, name.toLowerCase()).first();
        if ((!existing || existing.status !== "in") && (await inCount(env, plan.id)) >= plan.capacity)
          return err("This plan is full", 409);
      }
      await env.DB.prepare(
        `INSERT INTO responses (plan_id,name,name_key,status,bringing,user_id) VALUES (?,?,?,?,?,?)
         ON CONFLICT(plan_id,name_key) DO UPDATE SET name=excluded.name,status=excluded.status,
           bringing=excluded.bringing,user_id=COALESCE(excluded.user_id,responses.user_id),
           updated_at=datetime('now')`)
        .bind(plan.id, name, name.toLowerCase(), status, clean(body.bringing, 120), user ? user.id : null).run();
      if (plan.creator_user_id && (!user || plan.creator_user_id !== user.id))
        await notify(env, plan.creator_user_id, "response", plan,
          name + " is " + status + " — " + plan.title, "");
      return json({ ok: true, name, status });
    }
    if (action === "join-request" && !parts[3] && method === "POST") {
      if (plan.visibility !== "public") return err("Private plans are joined via the invite link");
      const name = user ? user.name : clean(body.name, 60);
      if (!name) return err("Your name is required (no account needed)");
      if (plan.auto_accept) {
        // Seeded/instant events: accepted immediately, lands in My plans.
        if (plan.capacity && (await inCount(env, plan.id)) >= plan.capacity)
          return err("This plan is full", 409);
        await env.DB.prepare(
          `INSERT INTO join_requests (plan_id,name,name_key,message,user_id,status) VALUES (?,?,?,?,?,'approved')
           ON CONFLICT(plan_id,name_key) DO UPDATE SET status='approved'`)
          .bind(plan.id, name, name.toLowerCase(), clean(body.message, 500), user ? user.id : null).run();
        await env.DB.prepare(
          `INSERT INTO responses (plan_id,name,name_key,status,user_id) VALUES (?,?,?,'in',?)
           ON CONFLICT(plan_id,name_key) DO UPDATE SET status='in',user_id=COALESCE(excluded.user_id,responses.user_id)`)
          .bind(plan.id, name, name.toLowerCase(), user ? user.id : null).run();
        if (user) await env.DB.prepare("INSERT OR IGNORE INTO plan_invites (plan_id,user_id) VALUES (?,?)")
          .bind(plan.id, user.id).run();
        return json({ ok: true, status: "approved", accepted: true }, 201);
      }
      await env.DB.prepare(
        `INSERT INTO join_requests (plan_id,name,name_key,message,user_id) VALUES (?,?,?,?,?)
         ON CONFLICT(plan_id,name_key) DO UPDATE SET message=excluded.message,
           status=CASE WHEN join_requests.status='approved' THEN 'approved' ELSE 'pending' END`)
        .bind(plan.id, name, name.toLowerCase(), clean(body.message, 500), user ? user.id : null).run();
      if (plan.creator_user_id && (!user || plan.creator_user_id !== user.id))
        await notify(env, plan.creator_user_id, "join_request", plan,
          name + " wants to join " + plan.title, clean(body.message, 500));
      return json({ ok: true, status: "pending" }, 201);
    }
    if (action === "join-request" && parts[3] === "cancel" && method === "POST") {
      // Undo a swipe-right: withdraw own pending request.
      const name = user ? user.name : clean(body.name, 60);
      if (!name) return err("Your name is required");
      const jr = await env.DB.prepare(
        "SELECT * FROM join_requests WHERE plan_id=? AND name_key=? AND status IN ('pending','approved')")
        .bind(plan.id, name.toLowerCase()).first();
      if (!jr) return err("No request to withdraw", 404);
      if (jr.status === "approved" && !plan.auto_accept)
        return err("Already accepted by the organizer — tap Out on the plan instead", 409);
      if (jr.user_id && (!user || jr.user_id !== user.id)) return err("That request belongs to an account", 403);
      await env.DB.prepare("DELETE FROM join_requests WHERE id=?").bind(jr.id).run();
      if (jr.status === "approved") {
        await env.DB.prepare("DELETE FROM responses WHERE plan_id=? AND name_key=?")
          .bind(plan.id, name.toLowerCase()).run();
        if (jr.user_id) await env.DB.prepare("DELETE FROM plan_invites WHERE plan_id=? AND user_id=?")
          .bind(plan.id, jr.user_id).run();
      }
      return json({ ok: true, withdrawn: true });
    }
    if (action === "dismiss" && method === "POST") {
      // Swipe left. Logged-in: persisted. Anonymous clients keep it locally.
      if (!user) return json({ ok: true, persisted: false });
      if (body.dismissed === false)
        await env.DB.prepare("DELETE FROM dismissed_plans WHERE user_id=? AND plan_id=?").bind(user.id, plan.id).run();
      else
        await env.DB.prepare("INSERT OR IGNORE INTO dismissed_plans (user_id,plan_id) VALUES (?,?)").bind(user.id, plan.id).run();
      return json({ ok: true, persisted: true, dismissed: body.dismissed !== false });
    }
    if (action === "join-requests" && parts[3] && parts[4] === "decision" && method === "POST") {
      if (!organizer) return err("Only the organizer can decide join requests", 403);
      const jr = await env.DB.prepare("SELECT * FROM join_requests WHERE id=? AND plan_id=?")
        .bind(Number(parts[3]), plan.id).first();
      if (!jr) return err("Join request not found", 404);
      const decision = body.decision === "approved" ? "approved" : body.decision === "declined" ? "declined" : null;
      if (!decision) return err("Decision must be approved or declined");
      if (decision === "approved" && plan.capacity && (await inCount(env, plan.id)) >= plan.capacity)
        return err("This plan is full", 409);
      await env.DB.prepare("UPDATE join_requests SET status=? WHERE id=?").bind(decision, jr.id).run();
      if (decision === "approved") {
        await env.DB.prepare(
          `INSERT INTO responses (plan_id,name,name_key,status,user_id) VALUES (?,?,?,'in',?)
           ON CONFLICT(plan_id,name_key) DO UPDATE SET status='in'`)
          .bind(plan.id, jr.name, jr.name_key, jr.user_id).run();
        if (jr.user_id) await env.DB.prepare("INSERT OR IGNORE INTO plan_invites (plan_id,user_id) VALUES (?,?)")
          .bind(plan.id, jr.user_id).run();
      }
      if (jr.user_id) await notify(env, jr.user_id, "join_decision", plan,
        decision === "approved" ? "You're in! " + plan.title : "Not this time — " + plan.title,
        decision === "approved" ? "The organizer approved your request." : "The organizer declined your request.");
      return json({ ok: true, decision });
    }
    if (action === "comments" && method === "POST") {
      const name = user ? user.name : clean(body.name, 60);
      const text = clean(body.body, 1000);
      if (!name) return err("Your name is required (no account needed)");
      if (!text) return err("Comment is empty");
      const res = await env.DB.prepare("INSERT INTO comments (plan_id,name,body,user_id) VALUES (?,?,?,?)")
        .bind(plan.id, name, text, user ? user.id : null).run();
      if (plan.creator_user_id && (!user || plan.creator_user_id !== user.id))
        await notify(env, plan.creator_user_id, "comment", plan,
          name + " commented on " + plan.title, text.slice(0, 200));
      return json({ ok: true, id: res.meta.last_row_id }, 201);
    }
    if (action === "expenses" && !parts[3] && method === "POST") {
      const payer = clean(body.payer_name, 60) || (user ? user.name : "");
      const cents = Math.round(Number(body.amount) * 100);
      if (!payer) return err("Who paid?");
      if (!Number.isFinite(cents) || cents <= 0 || cents > 100000000) return err("Amount is invalid");
      const res = await env.DB.prepare(
        "INSERT INTO expenses (plan_id,payer_name,amount_cents,description) VALUES (?,?,?,?)")
        .bind(plan.id, payer, cents, clean(body.description, 160)).run();
      return json({ ok: true, id: res.meta.last_row_id }, 201);
    }
    if (action === "expenses" && parts[3] && parts[4] === "delete" && method === "POST") {
      if (!organizer) return err("Only the organizer can delete expenses", 403);
      await env.DB.prepare("DELETE FROM expenses WHERE id=? AND plan_id=?").bind(Number(parts[3]), plan.id).run();
      return json({ ok: true });
    }
    if (action === "nudge" && method === "POST") {
      const type = body.type === "maybe" ? "maybe" : body.type === "still_on" ? "still_on" : null;
      if (!type) return err("Nudge type must be maybe or still_on");
      if (type === "maybe" && !organizer) return err("Only the organizer can nudge the maybes", 403);
      const name = user ? user.name : clean(body.name, 60);
      await env.DB.prepare("INSERT INTO nudges (plan_id,type,name) VALUES (?,?,?)").bind(plan.id, type, name).run();
      return json({ ok: true, type, note: "Nudge is shown on the plan page. Plan Up v1 has no push/email notifications." }, 201);
    }
    if (action === "invite-friends" && method === "POST") {
      if (!user) return err("Log in to add people", 403);
      const memberAdd = organizer || await planMember(env, plan, user, organizer);
      if (!memberAdd) return err("Only people in this plan can add others", 403);
      const ids = Array.isArray(body.friend_ids) ? body.friend_ids.slice(0, 100) : [];
      let invitedCount = 0;
      for (const fid of ids) {
        const ok = await env.DB.prepare("SELECT 1 AS x FROM friends WHERE user_id=? AND friend_id=?")
          .bind(user.id, Number(fid)).first();
        if (ok) {
          const ins = await env.DB.prepare("INSERT OR IGNORE INTO plan_invites (plan_id,user_id,invited_by) VALUES (?,?,?)")
            .bind(plan.id, Number(fid), user.id).run();
          if (ins.meta && ins.meta.changes)
            await notify(env, Number(fid), "invite", plan,
              user.name + " invited you to " + plan.title, "");
          invitedCount++;
        }
      }
      if (!organizer && invitedCount && plan.creator_user_id)
        await notify(env, plan.creator_user_id, "invite", plan,
          user.name + " added " + invitedCount + " person(s) to " + plan.title,
          "You're the organizer — remove anyone from the plan page if needed.");
      return json({ ok: true, invited: invitedCount });
    }
    if (!action && method === "PATCH") {
      if (!organizer) return err("Only the organizer can edit this plan", 403);
      const title = clean(body.title, 120) || plan.title;
      const starts = body.starts_at ? new Date(body.starts_at) : new Date(plan.starts_at);
      if (isNaN(starts)) return err("Invalid date/time");
      const lat = body.lat === undefined ? plan.lat : (body.lat === null || body.lat === "" ? null : Number(body.lat));
      const lng = body.lng === undefined ? plan.lng : (body.lng === null || body.lng === "" ? null : Number(body.lng));
      if ((lat === null) !== (lng === null)) return err("Map pin is invalid");
      const durationHours = body.duration_hours === undefined ? (plan.duration_hours ?? 2)
        : Math.min(72, Math.max(0.5, Number(body.duration_hours) || 2));
      await env.DB.prepare(
        `UPDATE plans SET title=?,note=?,starts_at=?,ends_at=?,place_name=?,lat=?,lng=?,visibility=?,capacity=?,category=?,cover_preset=?,cover_url=?,duration_hours=? WHERE id=?`)
        .bind(title, body.note === undefined ? plan.note : clean(body.note, 1000), starts.toISOString(),
          new Date(starts.getTime() + durationHours * 3600e3).toISOString(),
          body.place_name === undefined ? plan.place_name : clean(body.place_name, 160), lat, lng,
          body.visibility === "public" ? "public" : body.visibility === "private" ? "private" : plan.visibility,
          body.capacity === undefined ? plan.capacity : (body.capacity ? Math.floor(Number(body.capacity)) : null),
          body.category === undefined ? (plan.category || "") : cleanCategory(body.category),
          body.cover_preset === undefined ? (plan.cover_preset || "")
            : (COVER_PRESETS.includes(body.cover_preset) ? body.cover_preset : ""),
          body.cover_url === undefined ? (plan.cover_url || "") : (cleanImageUrl(body.cover_url) || ""),
          durationHours, plan.id).run();
      return json({ plan: planOut(await getPlan(env, plan.code)) });
    }
    if (action === "cancel" && method === "POST") {
      if (!organizer) return err("Only the organizer can cancel this plan", 403);
      if (body.scope === "future" && plan.series_id) {
        await env.DB.prepare("UPDATE plans SET status='cancelled' WHERE series_id=? AND starts_at>=?")
          .bind(plan.series_id, plan.starts_at).run();
      } else {
        await env.DB.prepare("UPDATE plans SET status='cancelled' WHERE id=?").bind(plan.id).run();
      }
      return json({ ok: true, status: "cancelled" });
    }
  }
  return err("Not found", 404);
}

export async function onRequest(context) {
  try {
    return await handle(context.request, context.env);
  } catch (e) {
    return err("Server error: " + (e && e.message ? e.message : "unknown"), 500);
  }
}
