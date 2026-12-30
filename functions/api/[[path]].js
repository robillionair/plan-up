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
    `SELECT u.id,u.email,u.name,u.invite_code,u.bio,u.age,u.instagram,u.city,u.interests FROM sessions s JOIN users u ON u.id=s.user_id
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
});
const publicUser = u => u && ({ id: u.id, email: u.email, name: u.name, invite_code: u.invite_code, ...profileFields(u) });
// What other Plan Up users may see: no email, no invite code, optional
// fields only carry values the user chose to fill in.
const publicProfile = u => u && ({ id: u.id, name: u.name, ...profileFields(u) });
function cleanInstagram(v) {
  let h = clean(v, 60).replace(/^https?:\/\/(www\.)?instagram\.com\//i, "").replace(/^@/, "").replace(/\/$/, "");
  if (!h) return "";
  return /^[A-Za-z0-9](?:[A-Za-z0-9._]{0,28}[A-Za-z0-9])?$/.test(h) && !h.includes("..") ? h : null;
}

function planOut(p, counts) {
  return {
    code: p.code, title: p.title, note: p.note, starts_at: p.starts_at, ends_at: p.ends_at,
    place_name: p.place_name, lat: p.lat, lng: p.lng, creator_name: p.creator_name,
    visibility: p.visibility, capacity: p.capacity, status: p.status, creator_user_id: p.creator_user_id ?? null,
    recurring: p.recurring, series_id: p.series_id, is_demo: !!p.is_demo,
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
  if (text.length > 16384) throw new Error("too large");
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
  if (parts[0] === "me" && method === "GET") {
    if (!user) return json({ user: null });
    const friends = (await env.DB.prepare(
      `SELECT u.id,u.name,u.invite_code,u.bio,u.age,u.instagram,u.city,u.interests FROM friends f JOIN users u ON u.id=f.friend_id
       WHERE f.user_id=? ORDER BY u.name`).bind(user.id).all()).results;
    const mine = (await env.DB.prepare(
      `SELECT p.* FROM plans p WHERE p.creator_user_id=?
       OR p.id IN (SELECT plan_id FROM plan_invites WHERE user_id=?)
       OR p.id IN (SELECT plan_id FROM responses WHERE user_id=?)
       ORDER BY p.starts_at`).bind(user.id, user.id, user.id).all()).results;
    const pending = (await env.DB.prepare(
      `SELECT jr.id,jr.name,jr.message,jr.created_at,p.code AS plan_code,p.title AS plan_title
       FROM join_requests jr JOIN plans p ON p.id=jr.plan_id
       WHERE p.creator_user_id=? AND jr.status='pending' ORDER BY jr.created_at`).bind(user.id).all()).results;
    return json({ user: publicUser(user), friends, plans: mine.map(p => planOut(p)), pending_join_requests: pending });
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
    await env.DB.prepare("UPDATE users SET name=?,bio=?,age=?,instagram=?,city=?,interests=? WHERE id=?")
      .bind(name, bio, age, instagram, city, interests, user.id).run();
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
          creator_token_hash,visibility,capacity,recurring,series_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
        .bind(code, title, clean(body.note, 1000), addOccurrence(startsDate.toISOString(), recurring, i),
          clean(body.place_name, 160), lat, lng, creator, user ? user.id : null, tokenHash,
          visibility, capacity, recurring, seriesId).run();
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
    return json({ plan: planOut(created[0]), occurrences: created.map(p => planOut(p)), creator_token: creatorToken }, 201);
  }
  if (parts[0] === "plans" && parts[1] === "public" && method === "GET") {
    const rows = (await env.DB.prepare(
      `SELECT p.*, (SELECT COUNT(*) FROM responses r WHERE r.plan_id=p.id AND r.status='in') AS in_n,
              (SELECT COUNT(*) FROM responses r WHERE r.plan_id=p.id AND r.status='maybe') AS maybe_n
       FROM plans p WHERE p.visibility='public' AND p.status='active' AND p.starts_at >= datetime('now','-1 day')
       ORDER BY p.starts_at LIMIT 200`).all()).results;
    return json({ plans: rows.map(p => planOut(p, { in: p.in_n, maybe: p.maybe_n })) });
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
        "SELECT name,status,bringing,user_id,created_at FROM responses WHERE plan_id=? ORDER BY created_at").bind(plan.id).all()).results;
      const comments = (await env.DB.prepare(
        "SELECT id,name,body,user_id,created_at FROM comments WHERE plan_id=? ORDER BY created_at").bind(plan.id).all()).results;
      const expenses = (await env.DB.prepare(
        "SELECT id,payer_name,amount_cents,description,created_at FROM expenses WHERE plan_id=? ORDER BY created_at").bind(plan.id).all()).results;
      const nudges = (await env.DB.prepare(
        "SELECT type,name,created_at FROM nudges WHERE plan_id=? ORDER BY created_at DESC LIMIT 10").bind(plan.id).all()).results;
      const joinRequests = organizer ? (await env.DB.prepare(
        "SELECT id,name,message,status,user_id,created_at FROM join_requests WHERE plan_id=? ORDER BY created_at").bind(plan.id).all()).results : [];
      const counts = { in: 0, maybe: 0, out: 0 };
      responses.forEach(r => counts[r.status]++);
      return json({
        plan: planOut(plan, counts), responses, comments, expenses,
        split: splitSummary(plan, responses, expenses), nudges, join_requests: joinRequests,
        viewer: { is_organizer: organizer, is_invited: invited, logged_in: !!user },
      });
    }
    if (action === "ics" && method === "GET") {
      return new Response(icsForPlan(plan), {
        headers: { "content-type": "text/calendar; charset=utf-8",
          "content-disposition": `attachment; filename="planup-${plan.code}.ics"` },
      });
    }
    if (plan.status === "cancelled" && method !== "GET") return err("This plan is cancelled", 410);

    if (action === "respond" && method === "POST") {
      const name = user ? user.name : clean(body.name, 60);
      const status = ["in", "maybe", "out"].includes(body.status) ? body.status : null;
      if (!name) return err("Your name is required (no account needed)");
      if (!status) return err("Status must be in, maybe or out");
      if (plan.visibility === "public" && status === "in" && !organizer && !invited && !plan.is_demo)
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
      return json({ ok: true, name, status });
    }
    if (action === "join-request" && method === "POST") {
      if (plan.visibility !== "public") return err("Private plans are joined via the invite link");
      const name = user ? user.name : clean(body.name, 60);
      if (!name) return err("Your name is required (no account needed)");
      await env.DB.prepare(
        `INSERT INTO join_requests (plan_id,name,name_key,message,user_id) VALUES (?,?,?,?,?)
         ON CONFLICT(plan_id,name_key) DO UPDATE SET message=excluded.message,
           status=CASE WHEN join_requests.status='approved' THEN 'approved' ELSE 'pending' END`)
        .bind(plan.id, name, name.toLowerCase(), clean(body.message, 500), user ? user.id : null).run();
      return json({ ok: true, status: "pending" }, 201);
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
      return json({ ok: true, decision });
    }
    if (action === "comments" && method === "POST") {
      const name = user ? user.name : clean(body.name, 60);
      const text = clean(body.body, 1000);
      if (!name) return err("Your name is required (no account needed)");
      if (!text) return err("Comment is empty");
      const res = await env.DB.prepare("INSERT INTO comments (plan_id,name,body,user_id) VALUES (?,?,?,?)")
        .bind(plan.id, name, text, user ? user.id : null).run();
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
      if (!user || !organizer) return err("Log in as the organizer to invite friends", 403);
      const ids = Array.isArray(body.friend_ids) ? body.friend_ids.slice(0, 100) : [];
      let invitedCount = 0;
      for (const fid of ids) {
        const ok = await env.DB.prepare("SELECT 1 AS x FROM friends WHERE user_id=? AND friend_id=?")
          .bind(user.id, Number(fid)).first();
        if (ok) {
          await env.DB.prepare("INSERT OR IGNORE INTO plan_invites (plan_id,user_id,invited_by) VALUES (?,?,?)")
            .bind(plan.id, Number(fid), user.id).run();
          invitedCount++;
        }
      }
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
      await env.DB.prepare(
        `UPDATE plans SET title=?,note=?,starts_at=?,place_name=?,lat=?,lng=?,visibility=?,capacity=? WHERE id=?`)
        .bind(title, body.note === undefined ? plan.note : clean(body.note, 1000), starts.toISOString(),
          body.place_name === undefined ? plan.place_name : clean(body.place_name, 160), lat, lng,
          body.visibility === "public" ? "public" : body.visibility === "private" ? "private" : plan.visibility,
          body.capacity === undefined ? plan.capacity : (body.capacity ? Math.floor(Number(body.capacity)) : null),
          plan.id).run();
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
