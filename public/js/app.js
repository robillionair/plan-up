"use strict";
const $ = s => document.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem("planup_" + k)) ?? d; } catch { return d; } },
  set(k, v) { localStorage.setItem("planup_" + k, JSON.stringify(v)); },
};
let me = null, friends = [], pin = null, pickMap = null, pickMarker = null,
    publicMap = null, publicPlans = [], myPos = null, currentPlan = null, catFilter = "all";

/* theme: system by default, manual toggle persists */
function effectiveTheme() {
  const t = document.documentElement.dataset.theme;
  if (t === "dark" || t === "light") return t;
  return matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}
function paintThemeBtn() {
  const b = $("#themeToggle"); if (!b) return;
  b.textContent = effectiveTheme() === "dark" ? "☀️" : "🌙";
  b.title = "Theme: " + effectiveTheme() + " (tap to switch; follows system until you choose)";
}
$("#themeToggle").onclick = () => {
  const next = effectiveTheme() === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = next;
  try { localStorage.setItem("planup_theme", next); } catch {}
  paintThemeBtn();
  flash(next === "dark" ? "Dark theme on — saved on this device." : "Light theme on — saved on this device.");
};
matchMedia("(prefers-color-scheme: dark)").addEventListener?.("change", paintThemeBtn);
paintThemeBtn();

/* category art from title keywords (original, client-side only) */
const CATS = [
  ["sauna|spa|bath", "🧖", "Sauna & spa", "linear-gradient(120deg,#ff8a3c,#ff2e7e)"],
  ["run|gym|sport|football|tennis|padel|climb|yoga|workout|bike|cycling", "🏃", "Sport", "linear-gradient(120deg,#16a34a,#0d9488)"],
  ["coffee|breakfast|brunch|lunch|dinner|food|restaurant|pizza|bbq|grill|cook", "☕", "Food & coffee", "linear-gradient(120deg,#f59e0b,#ff5a3c)"],
  ["party|drinks|bar|beer|wine|birthday|club", "🥂", "Party", "linear-gradient(120deg,#7c3aed,#ff2e7e)"],
  ["game|board|chess|cards|quiz|poker", "🎲", "Games", "linear-gradient(120deg,#2563eb,#7c3aed)"],
  ["beach|swim|sea|surf|pool", "🏖️", "Beach & swim", "linear-gradient(120deg,#0891b2,#2563eb)"],
  ["music|gig|concert|dj|karaoke", "🎵", "Music", "linear-gradient(120deg,#db2777,#7c3aed)"],
  ["walk|hike|sunset|picnic|park|nature", "🌅", "Outdoors", "linear-gradient(120deg,#ff5a3c,#f59e0b)"],
  ["movie|film|cinema", "🎬", "Film", "linear-gradient(120deg,#1b1035,#7c3aed)"],
  ["work|study|code|meetup|talk", "💡", "Meetup", "linear-gradient(120deg,#0d9488,#2563eb)"],
];
function catOf(title) {
  const t = String(title || "").toLowerCase();
  for (const [re, emoji, label, grad] of CATS)
    if (new RegExp(re).test(t)) return { emoji, label, grad };
  return { emoji: "✨", label: "Plan", grad: "linear-gradient(120deg,#ff5a3c,#ff2e7e 55%,#7c3aed)" };
}
const AV_COLORS = ["#ff5a3c","#7c3aed","#0d9488","#2563eb","#db2777","#d97706","#16a34a","#0891b2"];
function avatar(name, extra = "") {
  const n = String(name || "?").trim();
  const initials = n.split(/\s+/).slice(0, 2).map(w => w[0]).join("").toUpperCase() || "?";
  let h = 0; for (const c of n) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return `<span class="avatar ${extra}" style="background:${AV_COLORS[h % AV_COLORS.length]}" title="${esc(n)}">${esc(initials)}</span>`;
}
function dateBadge(iso) {
  const d = new Date(iso);
  return `<span class="date-badge"><b>${d.getDate()}</b><span>${d.toLocaleString(undefined,{month:"short"})}</span></span>`;
}
function planCard(p) {
  const c = catOf(p.title), inN = p.counts?.in ?? 0, maybeN = p.counts?.maybe ?? 0;
  return `<a class="plan-card" href="?p=${esc(p.code)}">
    <div class="card-art" style="background:${c.grad}">
      <span class="cat-emoji" aria-hidden="true">${c.emoji}</span>${dateBadge(p.starts_at)}
    </div>
    <div class="card-body">
      <div>${p.is_demo ? '<span class="badge demo">Demo</span> ' : ""}<span class="badge ${p.visibility}">${esc(p.visibility)}</span>
      ${p.status === "cancelled" ? ' <span class="badge cancelled">Cancelled</span>' : ""}</div>
      <h3>${esc(p.title)}</h3>
      <div class="card-meta">🕖 ${esc(fmtDate(p.starts_at))}${p.place_name ? `<br>📍 ${esc(p.place_name)}` : ""}
      ${myPos && p.lat != null ? `<br>◎ ${distKm(myPos, p).toFixed(1)} km away` : ""}</div>
      <div class="card-foot">
        <span class="avatars">${avatar(p.creator_name)}${inN > 1 ? `<span class="avatar more">+${inN - 1}</span>` : ""}</span>
        <span class="in-count">${inN} in${maybeN ? ` · ${maybeN} maybe` : ""}${p.capacity ? ` · max ${p.capacity}` : ""}</span>
      </div>
    </div></a>`;
}

function flash(msg, isError) {
  const f = $("#flash"); f.textContent = msg; f.className = "flash" + (isError ? " error" : "");
  f.hidden = false; f.scrollIntoView({ behavior: "smooth", block: "nearest" });
  clearTimeout(flash._t); flash._t = setTimeout(() => f.hidden = true, 7000);
}
async function api(path, opts = {}) {
  const headers = { "content-type": "application/json", ...(opts.headers || {}) };
  const res = await fetch("api/" + path, { ...opts, headers, credentials: "same-origin" });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || ("Request failed (" + res.status + ")"));
  return data;
}
const creatorHeaders = code => {
  const t = store.get("tokens", {})[code];
  return t ? { "x-creator-token": t } : {};
};
function fmtDate(iso) {
  return new Date(iso).toLocaleString(undefined,
    { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}
function planUrl(code) { return location.origin + location.pathname + "?p=" + encodeURIComponent(code); }
function distKm(a, b) {
  const R = 6371, dLat = (b.lat - a.lat) * Math.PI / 180, dLng = (b.lng - a.lng) * Math.PI / 180;
  const h = Math.sin(dLat/2)**2 + Math.cos(a.lat*Math.PI/180) * Math.cos(b.lat*Math.PI/180) * Math.sin(dLng/2)**2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
function show(view) {
  for (const v of ["home","create","plan","mine","friends","auth"])
    $("#view-" + v).hidden = v !== view;
  document.querySelectorAll(".bottom-nav [data-nav]").forEach(b =>
    b.classList.toggle("active", b.dataset.nav === view || (view === "plan" && b.dataset.nav === "home")));
  if (view === "home") loadPublic();
  if (view === "create") setTimeout(initPickMap, 50);
  if (view === "mine") loadMine();
  if (view === "friends") renderFriends();
  if (view === "auth") renderProfile();
  window.scrollTo({ top: 0 });
}
document.querySelectorAll("[data-nav]").forEach(b => b.onclick = () => {
  history.pushState(null, "", location.pathname);
  show(b.dataset.nav);
});
$("#backHome").onclick = () => { history.pushState(null, "", location.pathname); show("home"); };

/* ---------- maps ---------- */
function baseMap(id, center, zoom) {
  const m = L.map(id).setView(center || [38.3452, -0.4810], zoom || 12);
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png",
    { maxZoom: 19, attribution: "© OpenStreetMap contributors" }).addTo(m);
  return m;
}
function initPickMap() {
  if (pickMap || typeof L === "undefined") { if (pickMap) pickMap.invalidateSize(); return; }
  pickMap = baseMap("pickMap");
  pickMap.on("click", e => setPin(e.latlng.lat, e.latlng.lng));
}
function setPin(lat, lng) {
  pin = { lat, lng };
  if (pickMarker) pickMarker.remove();
  pickMarker = L.marker([lat, lng], { icon: L.divIcon({ className: "", iconSize: [34,34], iconAnchor: [17,32],
    html: '<div class="pin-dot" style="background:linear-gradient(120deg,#ff5a3c,#7c3aed)"><span>📍</span></div>' }) }).addTo(pickMap);
  pickMap.setView([lat, lng], Math.max(pickMap.getZoom(), 14));
  $("#pinState").textContent = "Pin set: " + lat.toFixed(5) + ", " + lng.toFixed(5);
}
$("#clearPin").onclick = () => { pin = null; if (pickMarker) pickMarker.remove();
  $("#pinState").textContent = "Tap the map to drop a pin (optional)."; };
function geolocate(cb) {
  if (!navigator.geolocation) return flash("This browser has no location support.", true);
  navigator.geolocation.getCurrentPosition(
    p => cb({ lat: p.coords.latitude, lng: p.coords.longitude }),
    () => flash("Location permission denied — that’s fine, the map still works.", true),
    { timeout: 10000 });
}
$("#pinHere").onclick = () => { initPickMap(); geolocate(p => setPin(p.lat, p.lng)); };

async function loadPublic() {
  try {
    const data = await api("plans/public");
    publicPlans = data.plans;
    if (myPos) publicPlans.sort((a, b) =>
      (a.lat == null ? 1e9 : distKm(myPos, a)) - (b.lat == null ? 1e9 : distKm(myPos, b)));
    renderChips();
    const shown = catFilter === "all" ? publicPlans
      : publicPlans.filter(p => catOf(p.title).label === catFilter);
    if (typeof L !== "undefined") {
      if (!publicMap) publicMap = baseMap("publicMap", myPos && [myPos.lat, myPos.lng], myPos ? 13 : 12);
      publicMap.eachLayer(l => { if (l instanceof L.Marker) publicMap.removeLayer(l); });
      const pts = [];
      for (const p of shown) if (p.lat != null) {
        pts.push([p.lat, p.lng]);
        const c = catOf(p.title);
        const icon = L.divIcon({ className: "", iconSize: [34, 34], iconAnchor: [17, 32],
          html: `<div class="pin-dot" style="background:${c.grad}"><span>${c.emoji}</span></div>` });
        L.marker([p.lat, p.lng], { icon }).addTo(publicMap)
          .bindPopup(`<b>${esc(p.title)}</b><br>${esc(fmtDate(p.starts_at))}${p.place_name ? "<br>📍 " + esc(p.place_name) : ""}<br><a href="?p=${esc(p.code)}"><b>Open plan →</b></a>`);
      }
      if (myPos) L.marker([myPos.lat, myPos.lng]).addTo(publicMap).bindPopup("You are here");
      if (pts.length && !myPos) publicMap.fitBounds(pts, { padding: [40, 40], maxZoom: 14 });
      setTimeout(() => publicMap.invalidateSize(), 60);
    }
    $("#publicCount").textContent = shown.length
      ? shown.length + (shown.length === 1 ? " public plan" : " public plans") : "";
    $("#publicList").innerHTML = shown.length ? shown.map(planCard).join("")
      : `<div class="empty"><span class="big-emoji">🗺️</span><b>Nothing here yet</b>
         ${catFilter === "all" ? "No public plans yet. Make the first one — set it to Public and it lands on this map."
                               : "No plans in this category yet. Try another, or start one."}
         <br><br><button class="primary" type="button" onclick="document.querySelector('.bottom-nav .fab').click()">＋ New plan</button></div>`;
  } catch (e) { flash(e.message, true); }
}
function renderChips() {
  const labels = [...new Set(publicPlans.map(p => catOf(p.title).label))];
  const all = ["all", ...labels];
  $("#catChips").innerHTML = all.map(l =>
    `<button type="button" role="tab" class="chip ${catFilter === l ? "active" : ""}" data-cat="${esc(l)}">${l === "all" ? "✨ All plans" : esc(l)}</button>`).join("");
  document.querySelectorAll("#catChips .chip").forEach(b => b.onclick = () => { catFilter = b.dataset.cat; loadPublic(); });
}
const nearMeGo = () => geolocate(p => { myPos = p; show("home"); flash("Showing public plans nearest to you first."); });
$("#nearMe").onclick = nearMeGo;
$("#nearMeTop").onclick = nearMeGo;

/* ---------- auth ---------- */
async function refreshMe() {
  try {
    const data = await api("me");
    me = data.user; friends = data.friends || [];
  } catch { me = null; friends = []; }
  $("#authBtn").textContent = me ? "◉ " + me.name : "Log in";
  const hm = $("#heroMine"); if (hm) hm.hidden = !me;
  const cn = document.querySelector('[name="creator_name"]');
  if (me) { cn.value = me.name; cn.disabled = true; $("#creatorNameHint").textContent = "(your account)"; }
  else { cn.disabled = false; cn.value = store.get("name", ""); $("#creatorNameHint").textContent = "*"; }
  const box = $("#inviteFriendsBox");
  if (me && friends.length) {
    box.hidden = false;
    $("#inviteFriendsList").innerHTML = friends.map(f =>
      `<label><input type="checkbox" name="invite_friend" value="${f.id}"> ${esc(f.name)}</label>`).join("");
  } else box.hidden = true;
  const pendingFriend = store.get("pending_friend", "");
  if (me && pendingFriend) {
    store.set("pending_friend", "");
    try { const r = await api("friends/add", { method: "POST", body: JSON.stringify({ code: pendingFriend }) });
      flash(r.friend.name + " added as your friend."); await refreshMe();
    } catch (e) { flash(e.message, true); }
  }
}
$("#authBtn").onclick = () => show("auth");
const heroMineBtn = $("#heroMine"); if (heroMineBtn) heroMineBtn.onclick = () => show("mine");
const landingJingleBtn = $("#landingJingle"); if (landingJingleBtn) landingJingleBtn.onclick = () => showJingle("home");
function profileSummaryLine(u) {
  const bits = [];
  if (u.age) bits.push(u.age);
  if (u.city) bits.push("📍 " + u.city);
  if (u.instagram) bits.push("@" + u.instagram);
  return bits.join(" · ");
}
function renderProfile() {
  const box = $("#profileBox"), forms = $("#authForms");
  if (!me) { box.innerHTML = ""; forms.hidden = false; $("#authTitle").textContent = "Your account"; return; }
  forms.hidden = true; $("#authTitle").textContent = "Profile";
  const tags = (me.interests || "").split(",").map(t => t.trim()).filter(Boolean);
  box.innerHTML = `<div class="card"><div class="profile-hero">${avatar(me.name)}
    <div><h2 style="margin:0">${esc(me.name)}</h2><div class="muted">${esc(me.email || "")}</div>
    ${profileSummaryLine(me) ? `<div class="muted small">${esc(profileSummaryLine(me))}</div>` : ""}
    ${me.bio ? `<div style="margin-top:6px">${esc(me.bio)}</div>` : `<div class="muted small" style="margin-top:6px">No bio yet — tell people what kind of person you are below.</div>`}
    ${tags.length ? `<div class="tag-row" style="justify-content:flex-start">${tags.map(t => `<span class="tag">${esc(t)}</span>`).join("")}</div>` : ""}
    <div class="muted small">Friend invite code <b>${esc(me.invite_code)}</b></div></div></div>
    <div class="row"><button class="primary" id="profMine" type="button">My plans</button>
    <button class="ghost" id="profFriends" type="button">Friends</button>
    <button class="ghost" id="profView" type="button">👀 View my public profile</button>
    <button class="ghost" id="profTheme" type="button">${effectiveTheme() === "dark" ? "☀️ Light theme" : "🌙 Dark theme"}</button>
    <button class="ghost" id="profJingle" type="button">🎵 Replay welcome song</button>
    <button class="danger" id="profLogout" type="button">Log out</button></div>
    <form id="profileForm" class="profile-edit">
      <h3>Your public profile</h3>
      <p class="privacy-note">This is your Plan Up card — other Plan Up users see it when they tap your name
      on a plan or in friends. <b>Everything is optional:</b> age, Instagram, city and bio are only shown
      if you fill them in. Your email and invite code are never shown.</p>
      <label class="field"><span>Display name</span>
        <input name="name" required maxlength="60" value="${esc(me.name)}" autocomplete="name"></label>
      <label class="field"><span>Bio — what kind of person are you?</span>
        <textarea name="bio" rows="3" maxlength="500" placeholder="Sauna first, questions later. Always up for padel and terrible karaoke…">${esc(me.bio || "")}</textarea></label>
      <div class="grid2">
        <label class="field"><span>Age (optional, 18+)</span>
          <input name="age" type="number" min="18" max="120" value="${me.age ?? ""}" placeholder="Hidden if blank"></label>
        <label class="field"><span>Instagram (optional)</span>
          <input name="instagram" maxlength="60" value="${esc(me.instagram || "")}" placeholder="@your.handle" autocomplete="off"></label>
      </div>
      <div class="grid2">
        <label class="field"><span>City (optional)</span>
          <input name="city" maxlength="80" value="${esc(me.city || "")}" placeholder="Alicante"></label>
        <label class="field"><span>Interests (comma separated)</span>
          <input name="interests" maxlength="200" value="${esc(me.interests || "")}" placeholder="sauna, padel, coffee"></label>
      </div>
      <button class="primary big" type="submit">Save profile</button>
    </form></div>`;
  $("#profMine").onclick = () => show("mine");
  $("#profFriends").onclick = () => show("friends");
  $("#profView").onclick = () => openProfile(me.id);
  $("#profJingle").onclick = () => showJingle("auth");
  $("#profTheme").onclick = () => { $("#themeToggle").click(); renderProfile(); };
  $("#profLogout").onclick = async () => {
    await api("auth/logout", { method: "POST", body: "{}" });
    flash("Logged out."); await refreshMe(); show("home");
  };
  $("#profileForm").onsubmit = async e => {
    e.preventDefault();
    const f = new FormData(e.target);
    try {
      const r = await api("me/profile", { method: "PATCH", body: JSON.stringify({
        name: f.get("name"), bio: f.get("bio"), age: f.get("age"),
        instagram: f.get("instagram"), city: f.get("city"), interests: f.get("interests"),
      }) });
      me = r.user;
      flash("Profile saved. That’s the card people see.");
      await refreshMe(); renderProfile();
    } catch (err) { flash(err.message, true); }
  };
}

/* public profile card (tap a name anywhere) */
async function openProfile(userId) {
  if (!userId) return;
  const ov = $("#profileOverlay"), card = $("#profileCard");
  card.innerHTML = `<div class="profile-body" style="padding-top:34px"><p class="muted">Loading profile…</p></div>`;
  ov.hidden = false;
  try {
    const { profile: u } = await api("users/" + encodeURIComponent(userId) + "/profile");
    const tags = (u.interests || "").split(",").map(t => t.trim()).filter(Boolean);
    card.innerHTML = `
      <button class="profile-close" id="profileClose" type="button" aria-label="Close profile">✕</button>
      <div class="profile-banner"><svg class="palms" viewBox="0 0 600 220" preserveAspectRatio="xMidYMax slice" aria-hidden="true"><g fill="currentColor"><path d="M52 220c2-52 8-96 22-132l7 3c-12 38-16 80-15 129z"/><path d="M78 92C58 66 34 58 8 66c22-18 52-14 72 14z"/><path d="M82 90c-4-32 8-54 30-68-8 26-16 48-22 70z"/><path d="M540 220c-2-58-9-104-24-142l-7 3c13 40 17 86 16 139z"/><path d="M514 80c20-27 45-35 72-27-23-19-54-15-74 15z"/><path d="M510 78c4-33-9-56-31-70 8 27 17 50 23 72z"/></g></svg></div>
      <div class="profile-body">
        ${avatar(u.name)}
        <h2 id="pubProfileName">${esc(u.name)}${u.age ? `, ${u.age}` : ""}</h2>
        ${u.city ? `<p class="profile-meta">📍 ${esc(u.city)}</p>` : ""}
        ${u.bio ? `<p class="profile-bio">${esc(u.bio)}</p>` : `<p class="profile-bio muted">No bio yet. Mysterious.</p>`}
        ${tags.length ? `<div class="tag-row">${tags.map(t => `<span class="tag">${esc(t)}</span>`).join("")}</div>` : ""}
        <div class="profile-stats">
          <div><b>${u.plans_hosted}</b><span>Plans hosted</span></div>
          <div><b>${u.plans_joined}</b><span>Plans joined</span></div>
        </div>
        ${u.instagram ? `<a class="insta-btn" target="_blank" rel="noopener" href="https://instagram.com/${encodeURIComponent(u.instagram)}">📸 @${esc(u.instagram)}</a>` : ""}
      </div>`;
    $("#profileClose").onclick = () => ov.hidden = true;
  } catch (e) {
    card.innerHTML = `<div class="profile-body" style="padding-top:34px"><p>${esc(e.message)}</p>
      <button class="ghost" onclick="document.querySelector('#profileOverlay').hidden=true" type="button">Close</button></div>`;
  }
}
$("#profileOverlay").addEventListener("click", e => { if (e.target.id === "profileOverlay") e.currentTarget.hidden = true; });
document.addEventListener("keydown", e => {
  if (e.key === "Escape" && !$("#profileOverlay").hidden) $("#profileOverlay").hidden = true;
});
window.__planupOpenProfile = openProfile;
const personLink = (name, userId) => userId
  ? `<button class="person-link" type="button" onclick="window.__planupOpenProfile(${Number(userId)})"><b>${esc(name)}</b></button>`
  : `<b>${esc(name)}</b>`;

$("#loginForm").onsubmit = async e => {
  e.preventDefault();
  const f = new FormData(e.target);
  try {
    const r = await api("auth/login", { method: "POST",
      body: JSON.stringify({ email: f.get("email"), password: f.get("password") }) });
    flash("Welcome back, " + r.user.name + "."); await refreshMe(); show("mine"); maybeShowJingle("mine");
  } catch (err) { flash(err.message, true); }
};
$("#signupForm").onsubmit = async e => {
  e.preventDefault();
  const f = new FormData(e.target);
  try {
    const r = await api("auth/signup", { method: "POST",
      body: JSON.stringify({ name: f.get("name"), email: f.get("email"), password: f.get("password") }) });
    flash("Account created. Your friend invite code: " + r.user.invite_code);
    await refreshMe(); show("home"); showJingle("home", true); /* PUSH ME right after registering */
  } catch (err) { flash(err.message, true); }
};

/* ---------- first-login welcome jingle (WebAudio, no audio files) ---------- */
let jingleCtx = null, jingleTimers = [], jinglePlaying = false, jingleReturn = "home";
function maybeShowJingle(returnTo) {
  if (store.get("jingle_seen", false)) return;
  showJingle(returnTo);
}
function showJingle(returnTo, force) {
  const ov = $("#jingleOverlay"); if (!ov) return;
  jingleReturn = returnTo || "home";
  store.set("jingle_seen", true); /* once per device, even if skipped; signup forces it */
  buildConfetti();
  setLyric(-1);
  stopJingle();
  $("#pushScreen").hidden = false;
  $("#jingleStage").hidden = true;
  ov.hidden = false;
  document.body.style.overflow = "hidden";
  $("#jinglePlay").focus({ preventScroll: true });
}
function hideJingle() {
  stopJingle();
  $("#jingleOverlay").hidden = true;
  document.body.style.overflow = "";
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  show(jingleReturn || "home");
}
async function enterFullscreen(el) {
  /* Fullscreen where supported; the overlay is already 100dvh, which is
     the fallback (iPhone Safari has no element fullscreen). */
  try {
    if (el.requestFullscreen) await el.requestFullscreen({ navigationUI: "hide" }).catch(() => el.requestFullscreen());
    else if (el.webkitRequestFullscreen) el.webkitRequestFullscreen();
  } catch {}
}
function buildConfetti() {
  const box = $("#jingleConfetti");
  if (!box || box.childElementCount) return;
  const colors = ["#ff5a3c", "#ff2e7e", "#7c3aed", "#c8f169", "#2dd4bf", "#ffb03c"];
  for (let i = 0; i < 36; i++) {
    const p = document.createElement("i");
    p.style.left = (2 + Math.random() * 96) + "%";
    p.style.background = colors[i % colors.length];
    p.style.animationDelay = (Math.random() * 1.9) + "s";
    if (i % 3 === 0) p.style.borderRadius = "50%";
    box.appendChild(p);
  }
}
function setLyric(n) {
  document.querySelectorAll(".jingle-lyrics p").forEach(p =>
    p.classList.toggle("on", Number(p.dataset.line) === n));
}
function stopJingle() {
  jingleTimers.forEach(clearTimeout); jingleTimers = [];
  jinglePlaying = false;
  $("#jingleStage")?.classList.remove("singing");
  const v = $("#jingleVideo");
  if (v) { v.pause(); try { v.currentTime = 0; } catch {} }
  $("#jingleStage")?.classList.remove("video-on");
  if (jingleCtx) { jingleCtx.close().catch(() => {}); jingleCtx = null; }
}
function showStage() {
  $("#pushScreen").hidden = true;
  $("#jingleStage").hidden = false;
}
const mf = m => 440 * Math.pow(2, (m - 69) / 12); /* midi -> Hz */
function playSynthJingle() {
  stopJingle();
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) { /* no WebAudio: still run the karaoke show silently */
    runKaraoke(0); return;
  }
  const ctx = new AC(); jingleCtx = ctx;
  const master = ctx.createGain(); master.gain.value = 0.9;
  const comp = ctx.createDynamicsCompressor();
  master.connect(comp); comp.connect(ctx.destination);
  const t0 = ctx.currentTime + 0.08, beat = 0.48; /* 125 BPM, 16 beats = 7.7s */

  const tone = (midi, at, dur, type, vol, glideTo) => {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(mf(midi), at);
    if (glideTo) o.frequency.exponentialRampToValueAtTime(mf(glideTo), at + dur);
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(vol, at + 0.02);
    g.gain.setValueAtTime(vol, at + Math.max(0.02, dur - 0.06));
    g.gain.linearRampToValueAtTime(0, at + dur);
    o.connect(g); g.connect(master); o.start(at); o.stop(at + dur + 0.05);
  };
  /* "voice": saw + square octave through a formant-ish bandpass, with vibrato */
  const sing = (midi, at, dur) => {
    const g = ctx.createGain(), bp = ctx.createBiquadFilter();
    bp.type = "bandpass"; bp.frequency.value = 900; bp.Q.value = 0.7;
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(0.30, at + 0.04);
    g.gain.setValueAtTime(0.30, at + Math.max(0.04, dur - 0.07));
    g.gain.linearRampToValueAtTime(0, at + dur);
    bp.connect(g); g.connect(master);
    for (const [type, det] of [["sawtooth", 0], ["square", 1204]]) {
      const o = ctx.createOscillator();
      o.type = type; o.frequency.value = mf(midi); o.detune.value = det;
      const vib = ctx.createOscillator(), vg = ctx.createGain();
      vib.frequency.value = 5.5; vg.gain.value = 6;
      vib.connect(vg); vg.connect(o.detune);
      o.connect(bp); o.start(at); o.stop(at + dur + 0.05);
      vib.start(at); vib.stop(at + dur + 0.05);
    }
  };
  const noise = (at, dur, vol, freq, type = "highpass") => {
    const len = Math.max(1, ctx.sampleRate * dur);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    const src = ctx.createBufferSource(); src.buffer = buf;
    const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq;
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, at);
    g.gain.exponentialRampToValueAtTime(0.001, at + dur);
    src.connect(f); f.connect(g); g.connect(master); src.start(at);
  };
  const kick = at => {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = "sine";
    o.frequency.setValueAtTime(150, at);
    o.frequency.exponentialRampToValueAtTime(48, at + 0.13);
    g.gain.setValueAtTime(0.55, at);
    g.gain.exponentialRampToValueAtTime(0.001, at + 0.16);
    o.connect(g); g.connect(master); o.start(at); o.stop(at + 0.2);
  };

  /* chords per bar: C  G  Am  F  (bass root midi, chord tones) */
  const bars = [[36, [60, 64, 67]], [43, [59, 62, 67]], [45, [57, 60, 64]], [41, [57, 60, 65]]];
  /* melody: [beat, midi, length in beats] — verse, verse, HOOK, chant */
  const melody = [
    [0, 76, .5], [.5, 79, .5], [1, 81, .5], [1.5, 79, .5], [2, 76, 1], [3, 74, 1],
    [4, 76, .5], [4.5, 74, .5], [5, 72, .5], [5.5, 74, .5], [6, 76, 1.5], [7.5, 79, .5],
    [8, 81, .5], [8.5, 81, .5], [9, 79, .5], [9.5, 76, .5], [10, 74, .5], [10.5, 76, .5], [11, 79, 1],
    [12, 84, .5], [12.5, 79, .5], [13, 84, .5], [13.5, 79, .5], [14, 81, .5], [14.5, 79, .5], [15, 84, 1],
  ];
  for (let b = 0; b < 16; b++) {
    const at = t0 + b * beat, [root, chord] = bars[Math.floor(b / 4)];
    kick(at);
    if (b % 4 === 1 || b % 4 === 3) { noise(at, 0.12, 0.20, 1600, "bandpass"); } /* clap */
    noise(at + beat / 2, 0.05, 0.07, 7000); /* offbeat hat */
    tone(root, at, beat * 0.9, "triangle", 0.34);
    tone(root + 12, at + beat / 2, beat * 0.4, "triangle", 0.14);
    if (b % 2 === 0) chord.forEach(m => tone(m, at, beat * 1.8, "triangle", 0.055));
  }
  melody.forEach(([b, m, len]) => sing(m, t0 + b * beat, len * beat * 0.96));
  /* sparkle arpeggio on the chant */
  [84, 88, 91, 96].forEach((m, i) => tone(m, t0 + (15 + i * 0.25) * beat, 0.3, "sine", 0.12));

  runKaraoke(beat);
}
/* Video first (welcome.mp4, 8s grey-to-party generated clip); WebAudio
   synth is the fallback if the file is absent or fails to load/play. */
let jingleVideoFailed = false;
function finishJingle() {
  jinglePlaying = false;
  $("#jingleStage").classList.remove("singing");
  hideJingle(); /* video ends -> home (or wherever you came from) */
}
async function playJingle() {
  showStage();
  await enterFullscreen($("#jingleOverlay"));
  if (jingleVideoFailed) { playSynthJingle(); return; }
  stopJingle();
  const v = $("#jingleVideo"), stage = $("#jingleStage");
  if (!v) { playSynthJingle(); return; }
  jinglePlaying = true;
  let settled = false;
  const fallback = () => {
    if (settled) return; settled = true;
    jingleVideoFailed = true;
    stage.classList.remove("video-on");
    playSynthJingle();
  };
  const timer = setTimeout(() => { if (v.readyState < 3) fallback(); }, 3000);
  jingleTimers.push(timer);
  v.onerror = fallback;
  v.oncanplay = () => {
    if (settled) return; settled = true; clearTimeout(timer);
    stage.classList.add("video-on", "singing");
    const dur = (isFinite(v.duration) && v.duration > 1) ? v.duration : 8;
    [0, .3, .55, .82].forEach((f, line) =>
      jingleTimers.push(setTimeout(() => setLyric(line), f * dur * 1000)));
  };
  v.onended = () => { stage.classList.remove("singing"); finishJingle(); };
  v.load();
  const pr = v.play();
  if (pr) pr.catch(fallback);
}

function runKaraoke(beat) {
  const step = beat || 0.48;
  jinglePlaying = true;
  $("#jingleStage").classList.add("singing");
  $("#jinglePlay").textContent = "🎵 Singing…";
  [0, 4, 8, 12].forEach((b, line) =>
    jingleTimers.push(setTimeout(() => setLyric(line), b * step * 1000)));
  jingleTimers.push(setTimeout(finishJingle, 16.4 * step * 1000));
}
$("#jinglePlay").onclick = () => playJingle();
$("#jingleSkip").onclick = hideJingle;
$("#jingleClose").onclick = hideJingle;
document.addEventListener("keydown", e => {
  if (e.key === "Escape" && !$("#jingleOverlay").hidden) hideJingle();
});
window.__planupShowJingle = showJingle; /* preview/testing hook */

/* ---------- create ---------- */
$("#createForm").onsubmit = async e => {
  e.preventDefault();
  const f = new FormData(e.target);
  const payload = {
    title: f.get("title"), starts_at: new Date(f.get("starts_at")).toISOString(),
    recurring: f.get("recurring"), place_name: f.get("place_name"), note: f.get("note"),
    creator_name: me ? me.name : f.get("creator_name"), capacity: f.get("capacity") || null,
    visibility: f.get("visibility"), lat: pin?.lat ?? null, lng: pin?.lng ?? null,
    invite_friend_ids: [...document.querySelectorAll('[name="invite_friend"]:checked')].map(x => Number(x.value)),
  };
  try {
    const r = await api("plans", { method: "POST", body: JSON.stringify(payload) });
    const tokens = store.get("tokens", {});
    for (const p of r.occurrences) tokens[p.code] = r.creator_token;
    store.set("tokens", tokens);
    if (!me) store.set("name", payload.creator_name);
    const url = planUrl(r.plan.code);
    const box = $("#createdBox"); box.hidden = false;
    box.innerHTML = `<h2>🎉 Plan created — send the link</h2>
      <p><b>${esc(r.plan.title)}</b> — ${esc(fmtDate(r.plan.starts_at))}
      ${r.occurrences.length > 1 ? `· repeats ${r.occurrences.length} times (each date has its own link)` : ""}</p>
      <p>Send this link to friends. They tap “I’m in” — no app, no account:</p>
      <div class="sharebox"><input readonly value="${esc(url)}" id="shareUrl">
        <button class="primary" id="copyShare" type="button">Copy link</button>
        ${navigator.share ? '<button class="ghost" id="nativeShare" type="button">Share…</button>' : ""}
        <a class="ghost" style="text-decoration:none" target="_blank" rel="noopener"
           href="https://wa.me/?text=${encodeURIComponent(r.plan.title + " — " + fmtDate(r.plan.starts_at) + ". I'm in? " + url)}">WhatsApp</a>
        <a class="primary" style="text-decoration:none" href="?p=${esc(r.plan.code)}">Open plan</a></div>`;
    $("#copyShare").onclick = async () => { await navigator.clipboard.writeText(url); flash("Link copied."); };
    const ns = $("#nativeShare");
    if (ns) ns.onclick = () => navigator.share({ title: r.plan.title, url });
    box.scrollIntoView({ behavior: "smooth" });
    e.target.reset(); pin = null; if (pickMarker) pickMarker.remove();
    document.querySelector('[name="visibility"][value="private"]').checked = true;
    await refreshMe();
  } catch (err) { flash(err.message, true); }
};

/* ---------- plan detail ---------- */
async function openPlan(code) {
  show("plan");
  $("#planDetail").innerHTML = `<div class="empty">Loading plan…</div>`;
  try {
    const data = await api("plans/" + encodeURIComponent(code), { headers: creatorHeaders(code) });
    currentPlan = data;
    renderPlan(code, data);
  } catch (e) {
    $("#planDetail").innerHTML = `<div class="empty">${esc(e.message)}</div>`;
  }
}
function renderPlan(code, d) {
  const p = d.plan, v = d.viewer;
  const myName = me ? me.name : store.get("name", "");
  const mine = d.responses.find(r => r.name.toLowerCase() === myName.toLowerCase());
  const byStatus = s => d.responses.filter(r => r.status === s);
  const people = s => byStatus(s).length ? `<div class="people">${byStatus(s).map(r =>
    `<div class="person"><span class="who">${avatar(r.name)}<span>${personLink(r.name, r.user_id)}${r.bringing ? `<br><span class="muted small">bringing: ${esc(r.bringing)}</span>` : ""}</span></span></div>`).join("")}</div>`
    : `<p class="muted small">Nobody yet — be the first.</p>`;
  const url = planUrl(code);
  const euros = c => (c / 100).toFixed(2) + " €";
  const pending = d.join_requests.filter(j => j.status === "pending");
  const cat = catOf(p.title);
  $("#planDetail").innerHTML = `
  <div class="plan-hero">
    <div class="plan-art" style="background:${cat.grad}">
      <span class="cat-emoji" aria-hidden="true">${cat.emoji}</span>
      <div>${p.is_demo ? '<span class="badge demo">Demo</span> ' : ""}
        <span class="badge ${p.visibility}">${esc(p.visibility)}</span>
        ${p.status === "cancelled" ? ' <span class="badge cancelled">Cancelled</span>' : ""}
        ${p.recurring !== "none" ? ` <span class="badge">Repeats ${esc(p.recurring)}</span>` : ""}</div>
      <h2>${esc(p.title)}</h2>
      <div class="when">🕖 ${esc(fmtDate(p.starts_at))}${p.place_name ? " · 📍 " + esc(p.place_name) : ""}</div>
    </div>
    <div class="plan-main">
    <p style="margin-top:0"><span class="avatars">${avatar(p.creator_name)}</span>
      ${personLink(p.creator_name, p.creator_user_id)} is organizing${p.capacity ? ` · ${p.counts.in}/${p.capacity} spots taken` : ""}</p>
    ${p.note ? `<p>${esc(p.note)}</p>` : ""}
    ${p.lat != null ? `<div id="planMap" class="map small"></div>
      <p class="small"><a target="_blank" rel="noopener" href="https://www.openstreetmap.org/?mlat=${p.lat}&mlon=${p.lng}#map=16/${p.lat}/${p.lng}">Open in maps / directions</a></p>` : ""}
    <div class="counts"><span class="count-pill in">✅ ${p.counts.in} in</span><span class="count-pill maybe">🤔 ${p.counts.maybe} maybe</span><span class="count-pill out">✖ ${p.counts.out} out</span></div>
    ${d.nudges.length ? `<p class="muted small">${d.nudges.map(n => n.type === "still_on"
      ? `“Still on?” asked by ${esc(n.name || "someone")} · ${esc(fmtDate(n.created_at))}`
      : `Organizer nudged the maybes · ${esc(fmtDate(n.created_at))}`).join("<br>")}</p>` : ""}

    ${p.status !== "cancelled" ? `
    <label class="field"><span>Your name ${me ? "(your account)" : "* — no account needed"}</span>
      <input id="respName" maxlength="60" value="${esc(myName)}" ${me ? "disabled" : ""} placeholder="Your name"></label>
    <label class="field"><span>I’m bringing (optional)</span>
      <input id="respBringing" maxlength="120" value="${esc(mine?.bringing || "")}" placeholder="Drinks, snacks, speaker…"></label>
    ${p.visibility === "public" && !v.is_organizer && !v.is_invited && !p.is_demo ? `
      <p class="muted">This is a public plan: request to join and ${esc(p.creator_name)} approves you. You can still tap Maybe / Out.</p>
      <label class="field"><span>Message to organizer (optional)</span><input id="joinMsg" maxlength="500" placeholder="Hi! I’d love to join…"></label>
      <button class="primary big" id="joinReqBtn" type="button">Request to join</button>` : ""}
    <div class="respond">
      <button class="in ${mine?.status === "in" ? "active" : ""}" data-status="in" type="button">I’m in</button>
      <button class="maybe ${mine?.status === "maybe" ? "active" : ""}" data-status="maybe" type="button">Maybe</button>
      <button class="out ${mine?.status === "out" ? "active" : ""}" data-status="out" type="button">Out</button>
    </div>
    <div class="row">
      <button class="ghost" id="stillOnBtn" type="button">Still on?</button>
      ${v.is_organizer ? `<button class="ghost" id="nudgeMaybeBtn" type="button">Nudge the maybes</button>` : ""}
      <a class="ghost" style="text-decoration:none" href="api/plans/${esc(code)}/ics">Add to calendar (.ics)</a>
    </div>
    <p class="muted small">Nudges appear on this page for everyone with the link. Plan Up v1 sends no push/email notifications — share the link again if it’s urgent.</p>` : ""}

    <h3>Who’s in</h3>${people("in")}
    <h3>Maybe</h3>${people("maybe")}
    <h3>Out</h3>${people("out")}

    <h3>Share this plan</h3>
    <div class="sharebox"><input readonly value="${esc(url)}">
      <button class="primary" id="copyPlan" type="button">Copy link</button>
      <a class="ghost" style="text-decoration:none" target="_blank" rel="noopener"
         href="https://wa.me/?text=${encodeURIComponent(p.title + " — " + fmtDate(p.starts_at) + ". I'm in? " + url)}">WhatsApp</a></div>
    </div>
  </div>

  ${v.is_organizer && p.status !== "cancelled" ? `<div class="card">
    <h2>Organizer</h2>
    ${pending.length ? `<h3>Join requests (${pending.length})</h3>` + pending.map(j => `
      <div class="person"><span class="who">${avatar(j.name)}<span>${personLink(j.name, j.user_id)}${j.message ? " — " + esc(j.message) : ""}</span></span>
      <span><button class="primary" data-decision="approved" data-jr="${j.id}" type="button">Approve</button>
      <button class="ghost" data-decision="declined" data-jr="${j.id}" type="button">Decline</button></span></div>`).join("")
      : `<p class="muted">No pending join requests.</p>`}
    ${me && friends.length ? `<h3>Invite friends</h3><div class="checks">${friends.map(f =>
      `<label><input type="checkbox" name="plan_invite" value="${f.id}"> ${esc(f.name)}</label>`).join("")}</div>
      <div class="row"><button class="primary" id="inviteBtn" type="button">Invite selected</button></div>` : ""}
    <details><summary><b>Edit plan</b></summary>
      <label class="field"><span>Title</span><input id="editTitle" value="${esc(p.title)}" maxlength="120"></label>
      <label class="field"><span>When</span><input id="editWhen" type="datetime-local" value="${esc(new Date(p.starts_at).toISOString().slice(0,16))}"></label>
      <label class="field"><span>Where</span><input id="editPlace" value="${esc(p.place_name)}" maxlength="160"></label>
      <label class="field"><span>Note</span><textarea id="editNote" rows="2" maxlength="1000">${esc(p.note)}</textarea></label>
      <label class="field"><span>Visibility</span><select id="editVis">
        <option value="private" ${p.visibility === "private" ? "selected" : ""}>Private (link / invited)</option>
        <option value="public" ${p.visibility === "public" ? "selected" : ""}>Public (map/feed, approve joins)</option></select></label>
      <label class="field"><span>Max people</span><input id="editCap" type="number" min="1" value="${p.capacity ?? ""}" placeholder="No limit"></label>
      <div class="row"><button class="primary" id="saveEdit" type="button">Save changes</button></div>
    </details>
    <div class="row">
      <button class="danger" id="cancelBtn" type="button">Cancel this plan</button>
      ${p.series_id ? `<button class="danger" id="cancelFutureBtn" type="button">Cancel this &amp; future repeats</button>` : ""}
    </div>
  </div>` : ""}

  <div class="card">
    <h2>Comments</h2>
    ${d.comments.length ? d.comments.map(c =>
      `<div class="comment">${avatar(c.name)}<div>${personLink(c.name, c.user_id)}<span class="muted small">${esc(fmtDate(c.created_at))}</span><div>${esc(c.body)}</div></div></div>`).join("")
      : `<p class="muted">No comments yet.</p>`}
    ${p.status !== "cancelled" ? `<label class="field"><span>Comment as ${me ? esc(me.name) : "…"}</span>
      ${me ? "" : `<input id="commentName" maxlength="60" value="${esc(myName)}" placeholder="Your name">`}
      <textarea id="commentBody" rows="2" maxlength="1000" placeholder="Write a comment"></textarea></label>
      <button class="primary" id="commentBtn" type="button">Post comment</button>` : ""}
  </div>

  <div class="card">
    <h2>Split costs</h2>
    ${d.expenses.length ? `<table><tr><th>Who paid</th><th>What</th><th class="num">Amount</th><th></th></tr>
      ${d.expenses.map(x => `<tr><td>${esc(x.payer_name)}</td><td>${esc(x.description)}</td>
        <td class="num">${euros(x.amount_cents)}</td>
        <td>${v.is_organizer ? `<button class="ghost" data-del-expense="${x.id}" type="button">Delete</button>` : ""}</td></tr>`).join("")}
      </table>
      <p><b>Total ${euros(d.split.total_cents)}</b> split between ${d.split.people} people
        (organizer + everyone “in”) = <b>${euros(d.split.share_cents)} each</b>.</p>
      <table><tr><th>Person</th><th class="num">Paid</th><th class="num">Balance</th></tr>
      ${d.split.balances.map(b => `<tr><td>${esc(b.name)}</td><td class="num">${euros(b.paid_cents)}</td>
        <td class="num">${b.balance_cents >= 0 ? "gets back " + euros(b.balance_cents) : "owes " + euros(-b.balance_cents)}</td></tr>`).join("")}
      </table>`
      : `<p class="muted">No expenses yet. Add what someone paid and Plan Up splits it between the organizer and everyone who’s in.</p>`}
    ${p.status !== "cancelled" ? `<div class="grid2">
      <label class="field"><span>Who paid</span><input id="expPayer" maxlength="60" value="${esc(myName)}"></label>
      <label class="field"><span>Amount (€)</span><input id="expAmount" type="number" step="0.01" min="0.01" placeholder="24.50"></label></div>
      <label class="field"><span>What for</span><input id="expDesc" maxlength="160" placeholder="Groceries, tickets, taxi…"></label>
      <button class="primary" id="expBtn" type="button">Add expense</button>` : ""}
  </div>`;

  if (p.lat != null && typeof L !== "undefined") {
    const m = baseMap("planMap", [p.lat, p.lng], 15);
    L.marker([p.lat, p.lng]).addTo(m).bindPopup(esc(p.place_name || p.title));
    setTimeout(() => m.invalidateSize(), 50);
  }
  const nameVal = () => me ? me.name : $("#respName").value.trim();
  document.querySelectorAll(".respond button").forEach(b => b.onclick = async () => {
    try {
      const name = nameVal();
      if (!name) return flash("Add your name first — no account needed.", true);
      if (!me) store.set("name", name);
      await api(`plans/${code}/respond`, { method: "POST",
        body: JSON.stringify({ name, status: b.dataset.status, bringing: $("#respBringing").value }) });
      flash(b.dataset.status === "in" ? "You’re in! 🎉" : "Saved: " + b.dataset.status);
      openPlan(code);
    } catch (e) { flash(e.message, true); }
  });
  const jr = $("#joinReqBtn");
  if (jr) jr.onclick = async () => {
    try {
      const name = nameVal();
      if (!name) return flash("Add your name first — no account needed.", true);
      if (!me) store.set("name", name);
      await api(`plans/${code}/join-request`, { method: "POST",
        body: JSON.stringify({ name, message: $("#joinMsg").value }) });
      flash("Request sent. The organizer approves you on this page — check back here.");
    } catch (e) { flash(e.message, true); }
  };
  $("#copyPlan").onclick = async () => { await navigator.clipboard.writeText(url); flash("Link copied."); };
  const so = $("#stillOnBtn");
  if (so) so.onclick = async () => {
    try { await api(`plans/${code}/nudge`, { method: "POST", body: JSON.stringify({ type: "still_on", name: nameVal() }) });
      flash("“Still on?” posted on the plan."); openPlan(code);
    } catch (e) { flash(e.message, true); } };
  const nm = $("#nudgeMaybeBtn");
  if (nm) nm.onclick = async () => {
    try { await api(`plans/${code}/nudge`, { method: "POST", headers: creatorHeaders(code),
        body: JSON.stringify({ type: "maybe" }) });
      flash("Maybes nudged — it shows on this page. Re-share the link to reach them."); openPlan(code);
    } catch (e) { flash(e.message, true); } };
  document.querySelectorAll("[data-jr]").forEach(b => b.onclick = async () => {
    try { await api(`plans/${code}/join-requests/${b.dataset.jr}/decision`, { method: "POST",
        headers: creatorHeaders(code), body: JSON.stringify({ decision: b.dataset.decision }) });
      flash("Join request " + b.dataset.decision + "."); openPlan(code);
    } catch (e) { flash(e.message, true); } });
  const inv = $("#inviteBtn");
  if (inv) inv.onclick = async () => {
    try {
      const ids = [...document.querySelectorAll('[name="plan_invite"]:checked')].map(x => Number(x.value));
      const r = await api(`plans/${code}/invite-friends`, { method: "POST", headers: creatorHeaders(code),
        body: JSON.stringify({ friend_ids: ids }) });
      flash(r.invited + " friend(s) invited — it’s in their My plans.");
    } catch (e) { flash(e.message, true); } };
  const save = $("#saveEdit");
  if (save) save.onclick = async () => {
    try {
      await api(`plans/${code}`, { method: "PATCH", headers: creatorHeaders(code), body: JSON.stringify({
        title: $("#editTitle").value, starts_at: new Date($("#editWhen").value).toISOString(),
        place_name: $("#editPlace").value, note: $("#editNote").value,
        visibility: $("#editVis").value, capacity: $("#editCap").value || null }) });
      flash("Plan updated."); openPlan(code);
    } catch (e) { flash(e.message, true); } };
  const cancel = async scope => {
    if (!confirm(scope === "future" ? "Cancel this and all future repeats?" : "Cancel this plan?")) return;
    try { await api(`plans/${code}/cancel`, { method: "POST", headers: creatorHeaders(code),
        body: JSON.stringify({ scope }) });
      flash("Plan cancelled."); openPlan(code);
    } catch (e) { flash(e.message, true); } };
  const cb = $("#cancelBtn"); if (cb) cb.onclick = () => cancel("this");
  const cfb = $("#cancelFutureBtn"); if (cfb) cfb.onclick = () => cancel("future");
  const commentBtn = $("#commentBtn");
  if (commentBtn) commentBtn.onclick = async () => {
    try {
      const name = me ? me.name : $("#commentName").value.trim();
      if (!me && name) store.set("name", name);
      await api(`plans/${code}/comments`, { method: "POST",
        body: JSON.stringify({ name, body: $("#commentBody").value }) });
      openPlan(code);
    } catch (e) { flash(e.message, true); } };
  const expBtn = $("#expBtn");
  if (expBtn) expBtn.onclick = async () => {
    try {
      await api(`plans/${code}/expenses`, { method: "POST", body: JSON.stringify({
        payer_name: $("#expPayer").value, amount: Number($("#expAmount").value),
        description: $("#expDesc").value }) });
      flash("Expense added."); openPlan(code);
    } catch (e) { flash(e.message, true); } };
  document.querySelectorAll("[data-del-expense]").forEach(b => b.onclick = async () => {
    try { await api(`plans/${code}/expenses/${b.dataset.delExpense}/delete`,
        { method: "POST", headers: creatorHeaders(code), body: "{}" });
      openPlan(code);
    } catch (e) { flash(e.message, true); } });
}

/* ---------- mine & friends ---------- */
async function loadMine() {
  const codes = Object.keys(store.get("tokens", {}));
  let plans = [];
  try {
    if (codes.length) plans = (await api("plans/by-codes", { method: "POST", body: JSON.stringify({ codes }) })).plans;
    if (me) {
      const data = await api("me");
      const seen = new Set(plans.map(p => p.code));
      for (const p of data.plans) if (!seen.has(p.code)) plans.push(p);
      if (data.pending_join_requests?.length)
        flash(data.pending_join_requests.length + " join request(s) waiting for your approval — open the plan to decide.");
    }
  } catch (e) { flash(e.message, true); }
  plans.sort((a, b) => new Date(a.starts_at) - new Date(b.starts_at));
  $("#mineList").innerHTML = plans.length ? plans.map(planCard).join("")
    : `<div class="empty"><span class="big-emoji">🎟️</span><b>No plans yet</b>
       Your lineup is empty. Create one — it takes under 30 seconds, then send the link.
       <br><br><button class="primary" type="button" onclick="document.querySelector('.bottom-nav .fab').click()">＋ New plan</button></div>`;
}
function renderFriends() {
  const box = $("#friendsBox");
  if (!me) {
    box.innerHTML = `<div class="empty"><span class="big-emoji">👥</span><b>Friends need an account</b><p> — answering a plan link never does.</p>
      <button class="primary" id="goAuth" type="button">Log in / sign up</button></div>`;
    $("#goAuth").onclick = () => show("auth");
    return;
  }
  const inviteUrl = location.origin + location.pathname + "?friend=" + me.invite_code;
  box.innerHTML = `<div class="card">
    <p class="muted small" style="margin:0">Your invite code</p><div class="invite-code">${esc(me.invite_code)}</div>
    <p class="muted">Send this link — when they sign up / log in, you become friends automatically. Then you can invite them to plans.</p>
    <div class="sharebox"><input readonly value="${esc(inviteUrl)}">
      <button class="primary" id="copyInvite" type="button">Copy invite link</button></div>
    <label class="field"><span>Add a friend by code</span><input id="friendCode" maxlength="20" placeholder="e.g. ABCD2345" style="text-transform:uppercase"></label>
    <button class="primary" id="addFriend" type="button">Add friend</button>
    <h3>Your friends (${friends.length})</h3>
    ${friends.length ? `<div class="people">${friends.map(f =>
      `<div class="person"><span class="who">${avatar(f.name)}<span>${personLink(f.name, f.id)}${profileSummaryLine(f) ? `<br><span class="muted small">${esc(profileSummaryLine(f))}</span>` : ""}</span></span><span class="muted">${esc(f.invite_code)}</span></div>`).join("")}</div>`
      : `<p class="muted">No friends yet. Send your invite link.</p>`}
  </div>`;
  $("#copyInvite").onclick = async () => { await navigator.clipboard.writeText(inviteUrl); flash("Invite link copied."); };
  $("#addFriend").onclick = async () => {
    try {
      const r = await api("friends/add", { method: "POST",
        body: JSON.stringify({ code: $("#friendCode").value }) });
      flash(r.friend.name + " added."); await refreshMe(); renderFriends();
    } catch (e) { flash(e.message, true); } };
}

/* ---------- boot ---------- */
(async function boot() {
  const q = new URLSearchParams(location.search);
  if (q.get("friend")) store.set("pending_friend", q.get("friend").toUpperCase());
  const when = document.querySelector('[name="starts_at"]');
  const d = new Date(Date.now() + 864e5); d.setHours(19, 0, 0, 0);
  when.value = new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  await refreshMe();
  if (q.get("p")) openPlan(q.get("p"));
  else if (q.get("friend")) { show(me ? "friends" : "auth");
    if (!me) flash("Sign up or log in and you’ll be added as friends automatically."); }
  else show("home");
})();
