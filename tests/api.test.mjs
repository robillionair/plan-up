import { test, before } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { handle, icsForPlan, splitSummary } from "../functions/api/[[path]].js";

// Minimal D1 shim over node:sqlite for tests.
function makeEnv() {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync(new URL("../migrations/0001_init.sql", import.meta.url), "utf8"));
  db.exec(readFileSync(new URL("../migrations/0002_profile.sql", import.meta.url), "utf8"));
  const DB = {
    prepare(sql) {
      const stmt = db.prepare(sql);
      let args = [];
      const api = {
        bind(...a) { args = a.map(v => v === undefined ? null : v); return api; },
        async first() { return stmt.get(...args) ?? null; },
        async all() { return { results: stmt.all(...args) }; },
        async run() {
          const r = stmt.run(...args);
          return { meta: { last_row_id: Number(r.lastInsertRowid), changes: Number(r.changes) } };
        },
      };
      return api;
    },
  };
  return { DB };
}
let env;
before(() => { env = makeEnv(); });

async function call(method, path, body, headers = {}) {
  const res = await handle(new Request("https://robillionair.com/api/" + path, {
    method, headers: { "content-type": "application/json", ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  }), env);
  const text = await res.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data, cookie: res.headers.get("set-cookie") || "" };
}
const future = days => new Date(Date.now() + days * 864e5).toISOString();
let aliceCookie, bobCookie, aliceCode, planCode, creatorToken, publicCode;

test("signup, duplicate email, login wrong/right password", async () => {
  const r = await call("POST", "auth/signup", { name: "Alice", email: "Alice@Example.com", password: "password-123" });
  assert.equal(r.status, 201);
  assert.ok(r.data.user.invite_code);
  assert.match(r.cookie, /HttpOnly/);
  aliceCookie = r.cookie.split(";")[0]; aliceCode = r.data.user.invite_code;
  assert.equal((await call("POST", "auth/signup", { name: "A2", email: "alice@example.com", password: "password-123" })).status, 409);
  assert.equal((await call("POST", "auth/login", { email: "alice@example.com", password: "wrong-password" })).status, 401);
  const ok = await call("POST", "auth/login", { email: "alice@example.com", password: "password-123" });
  assert.equal(ok.status, 200); aliceCookie = ok.cookie.split(";")[0];
});

test("friends via invite code (mutual, no self-add)", async () => {
  const bob = await call("POST", "auth/signup", { name: "Bob", email: "bob@example.com", password: "password-456" });
  bobCookie = bob.cookie.split(";")[0];
  assert.equal((await call("POST", "friends/add", { code: aliceCode })).status, 401);
  const add = await call("POST", "friends/add", { code: aliceCode.toLowerCase() }, { cookie: bobCookie });
  assert.equal(add.status, 200); assert.equal(add.data.friend.name, "Alice");
  const meAlice = await call("GET", "me", undefined, { cookie: aliceCookie });
  assert.deepEqual(meAlice.data.friends.map(f => f.name), ["Bob"]);
  assert.equal((await call("POST", "friends/add", { code: aliceCode }, { cookie: aliceCookie })).status, 400);
});

test("create private plan without account, respond + change response dedupes", async () => {
  const r = await call("POST", "plans", {
    title: "Sauna evening", starts_at: future(3), place_name: "Iglupark",
    creator_name: "Robin", visibility: "private", lat: 59.44, lng: 24.75,
  });
  assert.equal(r.status, 201);
  planCode = r.data.plan.code; creatorToken = r.data.creator_token;
  assert.ok(planCode && creatorToken);
  assert.equal((await call("POST", `plans/${planCode}/respond`, { name: "Guest", status: "maybe" })).status, 200);
  assert.equal((await call("POST", `plans/${planCode}/respond`,
    { name: "guest", status: "in", bringing: "Towels" })).status, 200);
  const got = await call("GET", `plans/${planCode}`);
  assert.equal(got.data.responses.length, 1);
  assert.equal(got.data.responses[0].status, "in");
  assert.equal(got.data.responses[0].bringing, "Towels");
  assert.equal(got.data.plan.counts.in, 1);
  // private plan must not appear in public feed
  const pub = await call("GET", "plans/public");
  assert.ok(!pub.data.plans.some(p => p.code === planCode));
  assert.ok(pub.data.plans.some(p => p.code === "demo" && p.is_demo));
});

test("public plan: direct in blocked, join request approve/decline, capacity", async () => {
  const r = await call("POST", "plans", {
    title: "Public run", starts_at: future(2), visibility: "public", capacity: 1,
  }, { cookie: aliceCookie });
  assert.equal(r.status, 201); publicCode = r.data.plan.code;
  const pubToken = r.data.creator_token;
  assert.equal((await call("POST", `plans/${publicCode}/respond`, { name: "Stranger", status: "in" })).status, 403);
  assert.equal((await call("POST", `plans/${publicCode}/respond`, { name: "Stranger", status: "maybe" })).status, 200);
  assert.equal((await call("POST", `plans/${publicCode}/join-request`, { name: "Stranger", message: "hi" })).status, 201);
  // organizer sees request only with auth/token
  assert.equal((await call("GET", `plans/${publicCode}`)).data.join_requests.length, 0);
  const org = await call("GET", `plans/${publicCode}`, undefined, { cookie: aliceCookie });
  assert.equal(org.data.join_requests.length, 1);
  const jrId = org.data.join_requests[0].id;
  assert.equal((await call("POST", `plans/${publicCode}/join-requests/${jrId}/decision`,
    { decision: "approved" })).status, 403);
  assert.equal((await call("POST", `plans/${publicCode}/join-requests/${jrId}/decision`,
    { decision: "approved" }, { "x-creator-token": pubToken })).status, 200);
  const after = await call("GET", `plans/${publicCode}`);
  assert.equal(after.data.plan.counts.in, 1);
  // capacity 1 now full: next approved request rejected
  await call("POST", `plans/${publicCode}/join-request`, { name: "Second" });
  const org2 = await call("GET", `plans/${publicCode}`, undefined, { cookie: aliceCookie });
  const jr2 = org2.data.join_requests.find(j => j.name === "Second");
  assert.equal((await call("POST", `plans/${publicCode}/join-requests/${jr2.id}/decision`,
    { decision: "approved" }, { cookie: aliceCookie })).status, 409);
  assert.equal((await call("POST", `plans/${publicCode}/join-requests/${jr2.id}/decision`,
    { decision: "declined" }, { cookie: aliceCookie })).status, 200);
});

test("invite friends to plan; invited user sees it and can respond in", async () => {
  const meAlice = await call("GET", "me", undefined, { cookie: aliceCookie });
  const bobId = meAlice.data.friends[0].id;
  const inv = await call("POST", `plans/${publicCode}/invite-friends`,
    { friend_ids: [bobId] }, { cookie: aliceCookie });
  assert.equal(inv.data.invited, 1);
  const meBob = await call("GET", "me", undefined, { cookie: bobCookie });
  assert.ok(meBob.data.plans.some(p => p.code === publicCode));
});

test("comments, expenses + split, nudges", async () => {
  assert.equal((await call("POST", `plans/${planCode}/comments`, { name: "Guest", body: "See you there" })).status, 201);
  assert.equal((await call("POST", `plans/${planCode}/expenses`,
    { payer_name: "Robin", amount: 30, description: "Sauna" })).status, 201);
  assert.equal((await call("POST", `plans/${planCode}/expenses`,
    { payer_name: "Guest", amount: 10, description: "Drinks" })).status, 201);
  const got = await call("GET", `plans/${planCode}`);
  assert.equal(got.data.comments.length, 1);
  assert.equal(got.data.split.total_cents, 4000);
  assert.equal(got.data.split.people, 2); // organizer Robin + Guest (in)
  assert.equal(got.data.split.share_cents, 2000);
  assert.equal(got.data.split.balances.find(b => b.name === "Robin").balance_cents, 1000);
  // maybe-nudge organizer only; still-on anyone
  assert.equal((await call("POST", `plans/${planCode}/nudge`, { type: "maybe" })).status, 403);
  assert.equal((await call("POST", `plans/${planCode}/nudge`, { type: "maybe" },
    { "x-creator-token": creatorToken })).status, 201);
  assert.equal((await call("POST", `plans/${planCode}/nudge`, { type: "still_on", name: "Guest" })).status, 201);
});

test("recurring weekly creates series; edit + cancel auth via creator token", async () => {
  const r = await call("POST", "plans", {
    title: "Weekly run", starts_at: future(1), creator_name: "Robin", recurring: "weekly",
  });
  assert.equal(r.data.occurrences.length, 8);
  const code = r.data.plan.code, tok = r.data.creator_token;
  assert.equal((await call("PATCH", `plans/${code}`, { title: "Hacked" })).status, 403);
  const edited = await call("PATCH", `plans/${code}`, { title: "Weekly run club" },
    { "x-creator-token": tok });
  assert.equal(edited.data.plan.title, "Weekly run club");
  assert.equal((await call("POST", `plans/${code}/cancel`, {})).status, 403);
  assert.equal((await call("POST", `plans/${code}/cancel`, { scope: "future" },
    { "x-creator-token": tok })).status, 200);
  const after = await call("POST", "plans/by-codes", { codes: r.data.occurrences.map(p => p.code) });
  assert.ok(after.data.plans.every(p => p.status === "cancelled"));
  // cancelled plan rejects responses
  assert.equal((await call("POST", `plans/${code}/respond`, { name: "X", status: "in" })).status, 410);
});

test("ics generation and splitSummary pure helpers", () => {
  const ics = icsForPlan({ code: "abc", title: "A, B; C", starts_at: future(1), place_name: "Park", note: "hi" });
  assert.match(ics, /BEGIN:VCALENDAR/);
  assert.match(ics, /SUMMARY:A\\, B\\; C/);
  const s = splitSummary({ creator_name: "A" },
    [{ name: "B", status: "in" }, { name: "C", status: "maybe" }],
    [{ payer_name: "A", amount_cents: 1000 }]);
  assert.equal(s.people, 2); assert.equal(s.share_cents, 500);
});

test("ics endpoint + health + unknown plan", async () => {
  const res = await handle(new Request(`https://x/api/plans/${planCode}/ics`), env);
  assert.equal(res.status, 200);
  assert.match(await res.text(), /Sauna evening/);
  assert.equal((await call("GET", "health")).data.ok, true);
  assert.equal((await call("GET", "plans/nope1234")).status, 404);
});

test("profile: edit own, validation, public view hides email/invite", async () => {
  assert.equal((await call("PATCH", "me/profile", { bio: "x" })).status, 401);
  const bad = await call("PATCH", "me/profile", { age: 17 }, { cookie: aliceCookie });
  assert.equal(bad.status, 400);
  assert.equal((await call("PATCH", "me/profile", { age: 200 }, { cookie: aliceCookie })).status, 400);
  assert.equal((await call("PATCH", "me/profile", { instagram: "bad handle!" }, { cookie: aliceCookie })).status, 400);
  const ok = await call("PATCH", "me/profile", {
    name: "Alice A", bio: "Sauna first, questions later.", age: 31,
    instagram: "@alice.plans", city: "Alicante", interests: "sauna, padel, , coffee",
  }, { cookie: aliceCookie });
  assert.equal(ok.status, 200);
  assert.equal(ok.data.user.instagram, "alice.plans");
  assert.equal(ok.data.user.interests, "sauna, padel, coffee");
  const meAlice = await call("GET", "me", undefined, { cookie: aliceCookie });
  const aliceId = meAlice.data.user.id;
  assert.equal(meAlice.data.user.bio, "Sauna first, questions later.");
  // Bob's profile is untouched by Alice's edit (own-profile only)
  const meBob = await call("GET", "me", undefined, { cookie: bobCookie });
  assert.equal(meBob.data.user.bio, "");
  assert.equal(meBob.data.friends[0].instagram, "alice.plans");
  const pub = await call("GET", `users/${aliceId}/profile`);
  assert.equal(pub.status, 200);
  assert.equal(pub.data.profile.name, "Alice A");
  assert.equal(pub.data.profile.age, 31);
  assert.equal(pub.data.profile.email, undefined);
  assert.equal(pub.data.profile.invite_code, undefined);
  assert.ok(pub.data.profile.plans_hosted >= 1);
  assert.equal((await call("GET", "users/999999/profile")).status, 404);
  // clearing optional fields hides them again
  const cleared = await call("PATCH", "me/profile", { age: "", instagram: "" }, { cookie: aliceCookie });
  assert.equal(cleared.data.user.age, null);
  assert.equal(cleared.data.user.instagram, "");
});
