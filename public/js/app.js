"use strict";
const $ = s => document.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem("planup_" + k)) ?? d; } catch { return d; } },
  set(k, v) { localStorage.setItem("planup_" + k, JSON.stringify(v)); },
};
let me = null, friends = [], pin = null, pickMap = null, pickMarker = null,
    publicMap = null, publicPlans = [], myPos = null, currentPlan = null, catFilter = "all";
let myPlans = [], pendingReqs = [], unreadNotifs = 0, searchQuery = "", sortMode = "soon";
let selectedCat = "", selectedCover = "", currentView = "home";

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
  ["sauna", "sauna|spa|bath", "🧖", "Sauna & spa", "linear-gradient(120deg,#ff8a3c,#ff2e7e)"],
  ["sport", "run|gym|sport|football|tennis|padel|climb|yoga|workout|bike|cycling|yoga|climb", "🏃", "Sport", "linear-gradient(120deg,#16a34a,#0d9488)"],
  ["food", "coffee|breakfast|brunch|lunch|dinner|food|restaurant|pizza|bbq|grill|cook|tapas|picnic", "☕", "Food & coffee", "linear-gradient(120deg,#f59e0b,#ff5a3c)"],
  ["party", "party|drinks|bar|beer|wine|birthday|club|salsa|cocktail", "🥂", "Party", "linear-gradient(120deg,#7c3aed,#ff2e7e)"],
  ["games", "game|board|chess|cards|quiz|poker|gaming", "🎲", "Games", "linear-gradient(120deg,#2563eb,#7c3aed)"],
  ["beach", "beach|swim|sea|surf|pool|boat", "🏖️", "Beach & swim", "linear-gradient(120deg,#0891b2,#2563eb)"],
  ["music", "music|gig|concert|dj|karaoke|jazz|vinyl", "🎵", "Music", "linear-gradient(120deg,#db2777,#7c3aed)"],
  ["outdoors", "walk|hike|sunset|park|nature|stargazing|forest|cleanup", "🌅", "Outdoors", "linear-gradient(120deg,#ff5a3c,#f59e0b)"],
  ["film", "movie|film|cinema", "🎬", "Film", "linear-gradient(120deg,#1b1035,#7c3aed)"],
  ["meetup", "work|study|code|meetup|talk|book|language|founders", "💡", "Meetup", "linear-gradient(120deg,#0d9488,#2563eb)"],
  ["other", "", "✨", "Other", "linear-gradient(120deg,#ff5a3c,#ff2e7e 55%,#7c3aed)"],
];
function catById(id) {
  const c = CATS.find(x => x[0] === id);
  return c ? { id: c[0], emoji: c[2], label: c[3], grad: c[4] } : null;
}
function catOf(title) {
  const t = String(title || "").toLowerCase();
  for (const [id, re, emoji, label, grad] of CATS)
    if (re && new RegExp(re).test(t)) return { id, emoji, label, grad };
  return { id: "other", emoji: "✨", label: "Plan", grad: "linear-gradient(120deg,#ff5a3c,#ff2e7e 55%,#7c3aed)" };
}
function catOfPlan(p) { return catById(p && p.category) || catOf(p && p.title); }
const COVERS = {
  sunset: ["🌅", "Sunset", "linear-gradient(150deg,#2b1055,#ff2e88 60%,#ff8a3c)"],
  neon: ["🌴", "Neon Vice", "linear-gradient(150deg,#150833,#7c3aed 45%,#19e3ff)"],
  beach: ["🏖️", "Beach", "linear-gradient(150deg,#0891b2,#2dd4bf 55%,#fde68a)"],
  sauna: ["🧖", "Sauna heat", "linear-gradient(150deg,#7c2d12,#ff5a3c 55%,#ffb03c)"],
  party: ["🥂", "Party", "linear-gradient(150deg,#4c1170,#ff2e88 55%,#ffb03c)"],
  forest: ["🌲", "Forest", "linear-gradient(150deg,#052e22,#16a34a 55%,#a3e635)"],
  city: ["🌃", "City night", "linear-gradient(150deg,#111827,#4338ca 55%,#ff2e88)"],
  food: ["🍕", "Foodie", "linear-gradient(150deg,#92400e,#f59e0b 55%,#ff5a3c)"],
  sport: ["🏃", "Sport", "linear-gradient(150deg,#064e3b,#0d9488 55%,#19e3ff)"],
  games: ["🎲", "Games", "linear-gradient(150deg,#1e3a8a,#7c3aed 55%,#ff2e88)"],
  music: ["🎵", "Music", "linear-gradient(150deg,#500724,#db2777 55%,#7c3aed)"],
  film: ["🎬", "Cinema", "linear-gradient(150deg,#09090b,#3b0764 55%,#b45309)"],
};
function coverOf(p) {
  const c = COVERS[p && p.cover_preset];
  if (c) return { emoji: c[0], label: c[1], grad: c[2] };
  const cat = catOfPlan(p);
  return { emoji: cat.emoji, label: cat.label, grad: cat.grad };
}
const imgSrc = u => !u ? "" : (u.startsWith("api/images/") ? u : u);
const AV_COLORS = ["#ff5a3c","#7c3aed","#0d9488","#2563eb","#db2777","#d97706","#16a34a","#0891b2"];
const BLOB_COLORS = { coral: ["#ffb59d", "#ff2e7e"], violet: ["#c4b5fd", "#7c3aed"],
  teal: ["#99f6e4", "#0d9488"], lime: ["#ecfccb", "#65a30d"], pink: ["#fbcfe8", "#db2777"],
  blue: ["#bae6fd", "#2563eb"], sunset: ["#fde68a", "#ff5a3c"], mint: ["#bbf7d0", "#059669"] };
function blobSVG(size, preset) {
  const [a, b] = BLOB_COLORS[preset] || BLOB_COLORS.coral;
  const id = "bg" + Math.random().toString(36).slice(2, 8);
  return `<svg width="${size}" height="${size}" viewBox="0 0 100 100" aria-hidden="true">
    <defs><radialGradient id="${id}" cx=".35" cy=".28" r=".95">
      <stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></radialGradient></defs>
    <path d="M50 8c20 0 36 17 36 39 0 23-16 38-36 38S14 70 14 47C14 25 30 8 50 8z" fill="url(#${id})"/>
    <ellipse cx="37" cy="28" rx="10" ry="6" fill="#fff" opacity=".55" transform="rotate(-24 37 28)"/>
    <circle cx="40" cy="48" r="4.6" fill="#241038"/><circle cx="60" cy="48" r="4.6" fill="#241038"/>
    <circle cx="41.6" cy="46.4" r="1.6" fill="#fff"/><circle cx="61.6" cy="46.4" r="1.6" fill="#fff"/>
    <path d="M41 60q9 8 18 0" stroke="#241038" stroke-width="4" fill="none" stroke-linecap="round"/>
    <circle cx="30" cy="58" r="5" fill="#ff9eb5" opacity=".75"/><circle cx="70" cy="58" r="5" fill="#ff9eb5" opacity=".75"/>
    <ellipse cx="38" cy="88" rx="9" ry="5" fill="${b}"/><ellipse cx="62" cy="88" rx="9" ry="5" fill="${b}"/>
  </svg>`;
}
function avatar(name, extra = "", opts = {}) {
  const n = String(name || "?").trim();
  if (opts && opts.avatar_url)
    return `<span class="avatar ${extra}" title="${esc(n)}"><img src="${esc(imgSrc(opts.avatar_url))}" alt="" loading="lazy"></span>`;
  if (opts && opts.avatar_preset && BLOB_COLORS[opts.avatar_preset])
    return `<span class="avatar ${extra}" style="background:transparent;border:0" title="${esc(n)}">${blobSVG(30, opts.avatar_preset)}</span>`;
  const initials = n.split(/\s+/).slice(0, 2).map(w => w[0]).join("").toUpperCase() || "?";
  let h = 0; for (const c of n) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return `<span class="avatar ${extra}" style="background:${AV_COLORS[h % AV_COLORS.length]}" title="${esc(n)}">${esc(initials)}</span>`;
}
function dateBadge(iso) {
  const d = new Date(iso);
  return `<span class="date-badge"><b>${d.getDate()}</b><span>${d.toLocaleString(undefined,{month:"short"})}</span></span>`;
}
function planCard(p) {
  const c = coverOf(p), cat = catOfPlan(p), inN = p.counts?.in ?? 0, maybeN = p.counts?.maybe ?? 0;
  return `<a class="plan-card" href="?p=${esc(p.code)}">
    <div class="card-art" style="background:${c.grad}">
      ${p.cover_url ? `<img class="cover-img" src="${esc(imgSrc(p.cover_url))}" alt="" loading="lazy">` : ""}
      <span class="cat-emoji" aria-hidden="true">${c.emoji}</span>${dateBadge(p.starts_at)}
    </div>
    <div class="card-body">
      <div><span class="badge ${p.visibility}">${esc(p.visibility)}</span>
      <span class="badge">${esc(cat.label)}</span>
      ${p.status === "cancelled" ? ' <span class="badge cancelled">Cancelled</span>' : ""}</div>
      <h3>${esc(p.title)}</h3>
      <div class="card-meta">🕖 ${esc(fmtDate(p.starts_at))}${p.place_name ? `<br>📍 ${esc(p.place_name)}` : ""}
      ${myPos && p.lat != null ? `<br>◎ ${distKm(myPos, p).toFixed(1)} km away` : ""}</div>
      <div class="card-foot">
        <span class="avatars">${avatar(p.creator_name, "", p.creator_avatar_url || p.creator_avatar_preset ? { avatar_url: p.creator_avatar_url, avatar_preset: p.creator_avatar_preset } : {})}${inN > 1 ? `<span class="avatar more">+${inN - 1}</span>` : ""}</span>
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
  if (view === "home" && me) view = "app";       // logged in = app shell, not landing
  if (view === "landing") view = "home";          // explicit landing/map access
  currentView = view;
  for (const v of ["home","app","discover","create","plan","mine","friends","auth"])
    $("#view-" + v).hidden = v !== view;
  const navFor = { app: "home", home: "home", plan: "home", friends: "auth" }[view] || view;
  document.querySelectorAll(".bottom-nav [data-nav]").forEach(b =>
    b.classList.toggle("active", b.dataset.nav === navFor));
  if (view === "home") loadPublic();
  if (view === "app") renderApp();
  if (view === "discover") loadDiscover();
  if (view === "create") setTimeout(initPickMap, 50);
  if (view === "mine") loadMine();
  if (view === "friends") renderFriends();
  if (view === "auth") renderProfile();
  window.scrollTo({ top: 0 });
}
document.addEventListener("click", e => {
  const b = e.target.closest("[data-nav]");
  if (!b) return;
  history.pushState(null, "", location.pathname);
  show(b.dataset.nav);
});
$("#backHome").onclick = () => { history.pushState(null, "", location.pathname); show(me ? "app" : "landing"); };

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
  const list = $("#publicList");
  if (list && !list.childElementCount) list.innerHTML = '<div class="skel"></div><div class="skel"></div><div class="skel"></div>';
  try {
    const data = await api("plans/public");
    publicPlans = data.plans;
    if (sortMode === "near" && myPos) publicPlans.sort((a, b) =>
      (a.lat == null ? 1e9 : distKm(myPos, a)) - (b.lat == null ? 1e9 : distKm(myPos, b)));
    else publicPlans.sort((a, b) => new Date(a.starts_at) - new Date(b.starts_at));
    renderChips();
    let shown = catFilter === "all" ? publicPlans
      : publicPlans.filter(p => catOfPlan(p).label === catFilter);
    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      shown = shown.filter(p => [p.title, p.place_name, p.creator_name, catOfPlan(p).label]
        .join(" ").toLowerCase().includes(q));
    }
    if (typeof L !== "undefined") {
      if (!publicMap) publicMap = baseMap("publicMap", myPos && [myPos.lat, myPos.lng], myPos ? 13 : 12);
      publicMap.eachLayer(l => { if (l instanceof L.Marker) publicMap.removeLayer(l); });
      const pts = [];
      for (const p of shown) if (p.lat != null) {
        pts.push([p.lat, p.lng]);
        const c = coverOf(p);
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
      : `<div class="empty"><span class="mascot-slot" data-mascot="64"></span><b>Nothing here yet</b>
         ${searchQuery ? "No plans match that search. Try fewer words, or start the plan yourself."
           : catFilter === "all" ? "No public plans yet. Make the first one — set it to Public and it lands on this map."
                               : "No plans in this category yet. Try another, or start one."}
         <br><br><button class="primary" type="button" data-nav="create">＋ New plan</button></div>`;
    paintMascots();
    const ap = $("#appPublic");
    if (ap) ap.innerHTML = publicPlans.slice(0, 6).map(planCard).join("");
  } catch (e) { flash(e.message, true); }
}
function renderChips() {
  const labels = [...new Set(publicPlans.map(p => catOfPlan(p).label))];
  const all = ["all", ...labels];
  $("#catChips").innerHTML = all.map(l =>
    `<button type="button" role="tab" class="chip ${catFilter === l ? "active" : ""}" data-cat="${esc(l)}">${l === "all" ? "✨ All plans" : esc(l)}</button>`).join("");
  document.querySelectorAll("#catChips .chip").forEach(b => b.onclick = () => { catFilter = b.dataset.cat; loadPublic(); });
}
const nearMeGo = () => geolocate(p => { myPos = p; sortMode = "near";
  const sel = $("#publicSort"); if (sel) sel.value = "near";
  show("landing"); flash("Showing public plans nearest to you first."); });
$("#nearMe").onclick = nearMeGo;
$("#nearMeTop").onclick = nearMeGo;

/* ---------- auth ---------- */
async function refreshMe() {
  try {
    const data = await api("me");
    me = data.user; friends = data.friends || [];
    myPlans = data.plans || []; pendingReqs = data.pending_join_requests || [];
    unreadNotifs = data.unread_notifications || 0;
  } catch { me = null; friends = []; myPlans = []; pendingReqs = []; unreadNotifs = 0; }
  paintBell();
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
  box.innerHTML = `<div class="card"><div class="profile-hero">${avatar(me.name, "", me)}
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
      <label class="field"><span>Avatar — pick a blob, paste a photo URL, or upload</span></label>
      <div class="avatar-preset-picker" id="avatarPresets">
        ${Object.keys(BLOB_COLORS).map(k =>
          `<button type="button" class="preset-pick ${me.avatar_preset === k && !me.avatar_url ? "active" : ""}" data-preset="${k}" aria-label="${k} blob avatar">${blobSVG(46, k)}</button>`).join("")}
        <button type="button" class="preset-pick ${!me.avatar_preset && !me.avatar_url ? "active" : ""}" data-preset="" aria-label="Initials avatar">${avatar(me.name)}</button>
      </div>
      <label class="field"><span>Photo URL (optional, https)</span>
        <input name="avatar_url" maxlength="500" value="${esc(me.avatar_url || "")}" placeholder="https://…"></label>
      <div class="row"><label class="ghost file-btn">📷 Upload profile photo
        <input type="file" id="avatarUpload" accept="image/*" hidden></label>
        <span class="muted small" id="avatarUploadState">Resized on your device to a small JPEG (max 180 KB).</span></div>
      <div class="row"><button class="ghost" id="profInstall" type="button">📲 Install Plan Up app</button></div>
      <button class="primary big" type="submit">Save profile</button>
    </form></div>`;
  let chosenPreset = me.avatar_preset || "";
  document.querySelectorAll("#avatarPresets .preset-pick").forEach(b => b.onclick = () => {
    chosenPreset = b.dataset.preset;
    document.querySelectorAll("#avatarPresets .preset-pick").forEach(x =>
      x.classList.toggle("active", x === b));
    const urlInput = document.querySelector('[name="avatar_url"]');
    if (urlInput && chosenPreset) urlInput.value = "";
  });
  $("#profInstall").onclick = () => startInstall();
  const avUp = $("#avatarUpload");
  if (avUp) avUp.onchange = async () => {
    if (!avUp.files[0]) return;
    $("#avatarUploadState").textContent = "Resizing + uploading…";
    try {
      const url = await uploadImage(avUp.files[0]);
      document.querySelector('[name="avatar_url"]').value = url;
      chosenPreset = "";
      $("#avatarUploadState").textContent = "Photo uploaded — hit Save profile.";
    } catch (e) { $("#avatarUploadState").textContent = e.message; }
  };
  $("#profMine").onclick = () => show("mine");
  $("#profFriends").onclick = () => show("friends");
  $("#profView").onclick = () => openProfile(me.id);
  $("#profJingle").onclick = () => showJingle("auth");
  $("#profTheme").onclick = () => { $("#themeToggle").click(); renderProfile(); };
  $("#profLogout").onclick = async () => {
    await api("auth/logout", { method: "POST", body: "{}" });
    flash("Logged out."); await refreshMe(); show("landing");
  };
  $("#profileForm").onsubmit = async e => {
    e.preventDefault();
    const f = new FormData(e.target);
    try {
      const r = await api("me/profile", { method: "PATCH", body: JSON.stringify({
        name: f.get("name"), bio: f.get("bio"), age: f.get("age"),
        instagram: f.get("instagram"), city: f.get("city"), interests: f.get("interests"),
        avatar_preset: chosenPreset, avatar_url: f.get("avatar_url"),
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
        ${u.avatar_url ? `<span class="avatar" style="width:84px;height:84px"><img src="${esc(imgSrc(u.avatar_url))}" alt=""></span>`
          : u.avatar_preset ? blobSVG(84, u.avatar_preset) : avatar(u.name)}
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
    flash("Welcome back, " + r.user.name + "."); await refreshMe(); show("app"); maybeShowJingle("app");
  } catch (err) { flash(err.message, true); }
};
$("#signupForm").onsubmit = async e => {
  e.preventDefault();
  const f = new FormData(e.target);
  try {
    const r = await api("auth/signup", { method: "POST",
      body: JSON.stringify({ name: f.get("name"), email: f.get("email"), password: f.get("password") }) });
    flash("Account created. Your friend invite code: " + r.user.invite_code);
    await refreshMe(); show("app"); showJingle("app", true); /* PUSH ME right after registering */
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
    visibility: f.get("visibility"), category: selectedCat, cover_preset: selectedCover,
    cover_url: f.get("cover_url") || "",
    lat: pin?.lat ?? null, lng: pin?.lng ?? null,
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
    `<div class="person"><span class="who">${avatar(r.name, "", r)}<span>${personLink(r.name, r.user_id)}${r.bringing ? `<br><span class="muted small">bringing: ${esc(r.bringing)}</span>` : ""}</span></span></div>`).join("")}</div>`
    : `<p class="muted small">Nobody yet — be the first.</p>`;
  const url = planUrl(code);
  const euros = c => (c / 100).toFixed(2) + " €";
  const pending = d.join_requests.filter(j => j.status === "pending");
  const cat = coverOf(p);
  $("#planDetail").innerHTML = `
  <div class="plan-hero">
    <div class="plan-art" style="background:${cat.grad}">
      ${p.cover_url ? `<img class="cover-img" src="${esc(imgSrc(p.cover_url))}" alt="">` : ""}
      <span class="cat-emoji" aria-hidden="true">${cat.emoji}</span>
      <div>
        <span class="badge ${p.visibility}">${esc(p.visibility)}</span>
        ${p.status === "cancelled" ? ' <span class="badge cancelled">Cancelled</span>' : ""}
        ${p.recurring !== "none" ? ` <span class="badge">Repeats ${esc(p.recurring)}</span>` : ""}</div>
      <h2>${esc(p.title)}</h2>
      <div class="when">🕖 ${esc(fmtDate(p.starts_at))}${p.place_name ? " · 📍 " + esc(p.place_name) : ""}</div>
    </div>
    <div class="plan-main">
    <p style="margin-top:0"><span class="avatars">${avatar(p.creator_name, "", { avatar_url: p.creator_avatar_url, avatar_preset: p.creator_avatar_preset })}</span>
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
      `<div class="comment">${avatar(c.name, "", c)}<div>${personLink(c.name, c.user_id)}<span class="muted small">${esc(fmtDate(c.created_at))}</span><div>${esc(c.body)}</div></div></div>`).join("")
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
  const codes = [...new Set([...Object.keys(store.get("tokens", {})), ...store.get("answered", [])])];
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
      `<div class="person"><span class="who">${avatar(f.name, "", f)}<span>${personLink(f.name, f.id)}${profileSummaryLine(f) ? `<br><span class="muted small">${esc(profileSummaryLine(f))}</span>` : ""}</span></span><span class="muted">${esc(f.invite_code)}</span></div>`).join("")}</div>`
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


/* ================= v4: app shell, swipe, mascot, PWA, uploads ================= */
function paintMascots() {
  document.querySelectorAll(".mascot-slot").forEach(el => {
    if (!el.childElementCount) el.innerHTML = blobSVG(Number(el.dataset.mascot || 48), "coral");
  });
}
function paintBell() {
  const bell = $("#bellBtn"), badge = $("#bellBadge");
  if (!bell) return;
  bell.hidden = !me;
  if (badge) { badge.hidden = !unreadNotifs; badge.textContent = unreadNotifs > 9 ? "9+" : unreadNotifs; }
}
$("#bellBtn").onclick = () => { show("app"); setTimeout(() =>
  $("#appNotifs")?.scrollIntoView({ behavior: "smooth" }), 80); };

const TIPS = {
  app: ["Swipe mode is here 🃏", "Tap Swipe plans: right asks to join, left passes. Organizers accept you — no awkward group-chat begging."],
  discover: ["How swiping works", "Right ♥ = request to join (the organizer accepts). Left ✕ = not for me, it won't show again. ↩ undoes your last swipe."],
  install: ["Put Plan Up on your home screen", "Install it like an app — full screen, one tap, your plans right there. Tap Install app above."],
};
function renderTip(elId, key) {
  const el = document.getElementById(elId); if (!el) return;
  const dismissed = store.get("tips_dismissed", []);
  if (dismissed.includes(key) || !TIPS[key]) { el.innerHTML = ""; return; }
  el.innerHTML = `<div class="mascot-tip"><span class="mascot-slot" data-mascot="54"></span>
    <div class="bubble"><b>${esc(TIPS[key][0])}</b><p>${esc(TIPS[key][1])}</p>
    <button class="tip-x" type="button" aria-label="Dismiss tip">✕</button></div></div>`;
  paintMascots();
  el.querySelector(".tip-x").onclick = () => {
    store.set("tips_dismissed", [...dismissed, key]); el.innerHTML = "";
  };
}

/* ---- logged-in app home ---- */
async function renderApp() {
  if (!me) { show("landing"); return; }
  const h = new Date().getHours();
  $("#appGreeting").textContent = (h < 5 ? "Still up, " : h < 12 ? "Morning, " :
    h < 18 ? "Hey, " : "Evening, ") + me.name.split(" ")[0] + " 🌴";
  $("#appDate").textContent = new Date().toLocaleDateString(undefined,
    { weekday: "long", day: "numeric", month: "long" });
  paintMascots(); renderTip("mascotTip", "app");
  const upcoming = myPlans.filter(p => p.status === "active" &&
    new Date(p.starts_at) > new Date(Date.now() - 864e5))
    .sort((a, b) => new Date(a.starts_at) - new Date(b.starts_at));
  $("#appSub").textContent = upcoming.length
    ? upcoming.length + (upcoming.length === 1 ? " plan" : " plans") + " coming up. Don't fuck up your night."
    : "Nothing booked yet. The dots are getting nervous — swipe something.";
  $("#appStats").innerHTML = `
    <div class="stat"><b>${upcoming.length}</b><span>Upcoming</span></div>
    <div class="stat"><b>${pendingReqs.length}</b><span>Join requests</span></div>
    <div class="stat"><b>${friends.length}</b><span>Friends</span></div>`;
  $("#appNext").innerHTML = upcoming.length ? upcoming.slice(0, 4).map(planCard).join("")
    : `<div class="empty"><span class="mascot-slot" data-mascot="64"></span><b>No plans yet</b>
       Swipe public plans or make your own — under 30 seconds.
       <br><br><button class="primary" type="button" data-nav="discover">🃏 Swipe plans</button>
       <button class="ghost" type="button" data-nav="create">＋ New plan</button></div>`;
  paintMascots();
  loadNotifications();
  if (!publicPlans.length) loadPublic();
  else $("#appPublic").innerHTML = publicPlans.slice(0, 6).map(planCard).join("");
}
const NOTIF_ICONS = { join_request: "🙋", join_decision: "🎉", comment: "💬", invite: "💌", response: "✅" };
async function loadNotifications() {
  const box = $("#appNotifs"); if (!box || !me) return;
  try {
    const data = await api("me/notifications");
    unreadNotifs = data.unread; paintBell();
    box.innerHTML = data.notifications.length ? data.notifications.map(n => `
      <a class="notif ${n.read_at ? "" : "unread"}" href="${n.plan_code ? "?p=" + esc(n.plan_code) : "#"}">
        <span class="n-ico">${NOTIF_ICONS[n.type] || "🔔"}</span>
        <span><b>${esc(n.title)}</b>${n.body ? `<span class="n-body">${esc(n.body)}</span>` : ""}</span>
        <time>${esc(fmtDate(n.created_at))}</time></a>`).join("")
      : `<div class="empty"><span class="mascot-slot" data-mascot="54"></span><b>All quiet</b>
         Join requests, approvals, invites and comments on your plans land here.</div>`;
    paintMascots();
  } catch (e) { box.innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
}
$("#notifReadAll").onclick = async () => {
  try { await api("me/notifications/read", { method: "POST", body: "{}" });
    unreadNotifs = 0; paintBell(); loadNotifications();
  } catch (e) { flash(e.message, true); }
};

/* ---- swipe / discover ---- */
let deck = [], swipeHistory = [], swipeBusy = false;
async function loadDiscover() {
  renderTip("swipeTip", "discover"); paintMascots();
  const deckEl = $("#swipeDeck");
  deckEl.innerHTML = '<div class="skel" style="height:100%"></div>';
  try {
    const data = await api("plans/discover");
    const dismissed = new Set(store.get("dismissed", []));
    const requested = new Set(store.get("requested", []));
    deck = data.plans.filter(p => !dismissed.has(p.code) && !requested.has(p.code));
    if (myPos) deck.sort((a, b) =>
      (a.lat == null ? 1e9 : distKm(myPos, a)) - (b.lat == null ? 1e9 : distKm(myPos, b)));
    swipeHistory = [];
    renderDeck();
  } catch (e) { deckEl.innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
}
function swipeCardHTML(p, behind) {
  const c = coverOf(p), cat = catOfPlan(p), inN = p.counts?.in ?? 0;
  const spots = p.capacity ? Math.max(0, p.capacity - inN) : null;
  return `<article class="swipe-card ${behind ? "behind" : ""}" data-code="${esc(p.code)}">
    <span class="stamp yes">Join ♥</span><span class="stamp no">Nope</span>
    <div class="swipe-art" style="background:${c.grad}">
      ${p.cover_url ? `<img class="cover-img" src="${esc(imgSrc(p.cover_url))}" alt="">` : ""}
      <span class="cat-emoji" aria-hidden="true">${c.emoji}</span>${dateBadge(p.starts_at)}
      <div><span class="badge">${esc(cat.label)}</span>
      ${p.full ? ' <span class="badge cancelled">Full</span>' : ""}</div>
      <h3>${esc(p.title)}</h3>
    </div>
    <div class="swipe-body">
      <div class="swipe-meta">🕖 ${esc(fmtDate(p.starts_at))}
        ${p.place_name ? `<br>📍 ${esc(p.place_name)}` : ""}
        ${myPos && p.lat != null ? `<br>◎ ${distKm(myPos, p).toFixed(1)} km away` : ""}</div>
      ${p.note ? `<p class="swipe-note">${esc(p.note)}</p>` : ""}
      <div class="swipe-foot">
        <span class="avatars">${avatar(p.creator_name, "", { avatar_url: p.creator_avatar_url, avatar_preset: p.creator_avatar_preset })}
        ${inN > 1 ? `<span class="avatar more">+${inN - 1}</span>` : ""}</span>
        <span class="in-count">${personLink(p.creator_name, p.creator_user_id)} · ${inN} in${spots !== null ? ` · ${spots} spots left` : ""}</span>
      </div>
    </div></article>`;
}
function renderDeck() {
  const deckEl = $("#swipeDeck");
  $("#swipeUndo").disabled = !swipeHistory.length;
  $("#swipeYes").disabled = $("#swipeNo").disabled = !deck.length;
  if (!deck.length) {
    deckEl.innerHTML = `<div class="swipe-card swipe-empty">
      <span class="mascot-slot" data-mascot="84"></span>
      <h3 style="margin:6px 0">That's the whole deck</h3>
      <p class="muted">You've seen every public plan. Make your own, or bring back the ones you passed on.</p>
      <div class="row" style="justify-content:center">
        <button class="primary" type="button" data-nav="create">＋ New plan</button>
        <button class="ghost" type="button" id="resetDismissed">↩ Bring back passed plans</button>
      </div></div>`;
    paintMascots();
    $("#resetDismissed").onclick = async () => {
      store.set("dismissed", []);
      if (me) { try { await api("me/dismissed/reset", { method: "POST", body: "{}" }); } catch {} }
      loadDiscover();
    };
    return;
  }
  deckEl.innerHTML = (deck[1] ? swipeCardHTML(deck[1], true) : "") + swipeCardHTML(deck[0], false);
  attachSwipe(deckEl.querySelector(".swipe-card:not(.behind)"));
}
function attachSwipe(card) {
  if (!card) return;
  let startX = 0, dx = 0, dragging = false;
  card.addEventListener("pointerdown", e => {
    if (e.target.closest("button,a")) return;
    dragging = true; startX = e.clientX; dx = 0;
    card.setPointerCapture(e.pointerId);
  });
  card.addEventListener("pointermove", e => {
    if (!dragging) return;
    dx = e.clientX - startX;
    card.style.transform = `translateX(${dx}px) rotate(${dx / 18}deg)`;
    card.querySelector(".stamp.yes").style.opacity = Math.min(1, Math.max(0, dx / 90));
    card.querySelector(".stamp.no").style.opacity = Math.min(1, Math.max(0, -dx / 90));
  });
  const end = () => {
    if (!dragging) return; dragging = false;
    if (dx > 90) doSwipe("right");
    else if (dx < -90) doSwipe("left");
    else { card.style.transition = "transform .25s"; card.style.transform = "";
      card.querySelectorAll(".stamp").forEach(s => s.style.opacity = 0);
      setTimeout(() => card.style.transition = "", 260); }
  };
  card.addEventListener("pointerup", end);
  card.addEventListener("pointercancel", end);
}
async function doSwipe(dir) {
  if (swipeBusy || !deck.length) return;
  const p = deck[0];
  if (dir === "right" && p.full) { flash("That plan is full — swipe left or check back later.", true); renderDeck(); return; }
  swipeBusy = true;
  const card = $("#swipeDeck .swipe-card:not(.behind)");
  if (card) { card.classList.add("fly");
    card.style.transform = `translateX(${dir === "right" ? 130 : -130}%) rotate(${dir === "right" ? 14 : -14}deg)`;
    card.style.opacity = "0"; }
  try {
    if (dir === "left") {
      const dismissed = store.get("dismissed", []);
      if (!dismissed.includes(p.code)) store.set("dismissed", [...dismissed, p.code]);
      if (me) api(`plans/${p.code}/dismiss`, { method: "POST", body: JSON.stringify({ dismissed: true }) }).catch(() => {});
      swipeHistory.push({ plan: p, dir });
      deck.shift();
      setTimeout(renderDeck, 240);
    } else {
      let name = me ? me.name : store.get("name", "");
      if (!name) {
        name = (prompt("Your name for the join request (no account needed):") || "").trim();
        if (!name) { swipeBusy = false; renderDeck(); return; }
        store.set("name", name);
      }
      const r = await api(`plans/${p.code}/join-request`, { method: "POST",
        body: JSON.stringify({ name }) });
      const requested = store.get("requested", []);
      if (!requested.includes(p.code)) store.set("requested", [...requested, p.code]);
      const answered = store.get("answered", []);
      if (r.accepted && !answered.includes(p.code)) store.set("answered", [...answered, p.code]);
      swipeHistory.push({ plan: p, dir, accepted: !!r.accepted, name });
      deck.shift();
      setTimeout(renderDeck, 240);
      if (r.accepted) { showAccepted(p); refreshMe(); }
      else flash("Request sent to " + p.creator_name + " — they accept you on the plan page. 🎉");
    }
  } catch (e) { flash(e.message, true); renderDeck(); }
  swipeBusy = false;
}
async function undoSwipe() {
  const last = swipeHistory.pop();
  if (!last || swipeBusy) return;
  swipeBusy = true;
  const p = last.plan;
  try {
    if (last.dir === "left") {
      store.set("dismissed", store.get("dismissed", []).filter(c => c !== p.code));
      if (me) await api(`plans/${p.code}/dismiss`, { method: "POST", body: JSON.stringify({ dismissed: false }) });
    } else {
      await api(`plans/${p.code}/join-request/cancel`, { method: "POST",
        body: JSON.stringify({ name: last.name || (me ? me.name : store.get("name", "")) }) });
      store.set("requested", store.get("requested", []).filter(c => c !== p.code));
      store.set("answered", store.get("answered", []).filter(c => c !== p.code));
      refreshMe();
    }
    deck.unshift(p);
    flash("Undone — card's back.");
  } catch (e) { flash(e.message, true); swipeHistory.push(last); }
  swipeBusy = false;
  renderDeck();
}
$("#swipeYes").onclick = () => doSwipe("right");
$("#swipeNo").onclick = () => doSwipe("left");
$("#swipeUndo").onclick = undoSwipe;
document.addEventListener("keydown", e => {
  if (currentView !== "discover") return;
  if (e.key === "ArrowRight") doSwipe("right");
  if (e.key === "ArrowLeft") doSwipe("left");
});

/* full-screen match moment (original Plan Up design) */
function showAccepted(p) {
  let ov = $("#acceptedOverlay");
  if (!ov) {
    ov = document.createElement("div");
    ov.id = "acceptedOverlay"; ov.className = "accepted-overlay";
    ov.setAttribute("role", "dialog"); ov.setAttribute("aria-modal", "true");
    ov.setAttribute("aria-label", "It's a plan — you are accepted");
    document.body.appendChild(ov);
  }
  const c = coverOf(p);
  const confetti = Array.from({length: 42}, (_, i) =>
    `<i style="left:${(i * 37) % 100}%;animation-delay:${(i % 14) * 0.14}s;background:${["#4ade80","#ff2e88","#19e3ff","#ffb03c","#c8f169","#7c3aed"][i % 6]};${i % 3 ? "" : "border-radius:50%"}"></i>`).join("");
  ov.innerHTML = `<div class="match-bg" style="background:${c.grad}">
      ${p.cover_url ? `<img class="cover-img" src="${esc(imgSrc(p.cover_url))}" alt="">` : ""}
      <div class="match-shade"></div><div class="match-confetti" aria-hidden="true">${confetti}</div>
      <div class="match-content">
        <p class="match-eyebrow">✓ Accepted — you're in</p>
        <h2 class="match-title">It's a plan!</h2>
        <div class="match-pair">
          <span class="match-orb cover-orb" style="background:${c.grad}">${c.emoji}</span>
          <span class="match-heart" aria-hidden="true">♥</span>
          <span class="match-orb mascot-orb">${blobSVG(92, "coral")}</span>
        </div>
        <h3 class="match-plan">${esc(p.title)}</h3>
        <p class="match-meta">🕖 ${esc(fmtDate(p.starts_at))}${p.place_name ? `<br>📍 ${esc(p.place_name)}` : ""}
          <br>with ${esc(p.creator_name)} · saved to My plans</p>
        <div class="match-actions">
          <a class="match-primary" href="?p=${esc(p.code)}">See plan</a>
          <button class="match-ghost" id="acceptedKeep" type="button">Keep swiping</button>
        </div>
        <button class="match-mine" id="acceptedMine" type="button">Go to My plans →</button>
      </div></div>`;
  ov.hidden = false;
  document.body.style.overflow = "hidden";
  const close = () => { ov.hidden = true; document.body.style.overflow = ""; };
  $("#acceptedKeep").onclick = close;
  $("#acceptedMine").onclick = () => { close(); show("mine"); };
}
/* ---- category + cover pickers (create form) ---- */
function renderPickers() {
  const cp = $("#catPicker");
  if (cp) {
    cp.innerHTML = `<button type="button" class="cat-pick ${!selectedCat ? "active" : ""}" data-cat="">✨ Auto</button>` +
      CATS.map(([id, , emoji, label]) =>
        `<button type="button" class="cat-pick ${selectedCat === id ? "active" : ""}" data-cat="${id}">${emoji} ${label}</button>`).join("");
    cp.querySelectorAll(".cat-pick").forEach(b => b.onclick = () => {
      selectedCat = b.dataset.cat; renderPickers();
    });
  }
  const vp = $("#coverPicker");
  if (vp) {
    vp.innerHTML = `<button type="button" class="cover-pick ${!selectedCover ? "active" : ""}" data-cover=""
        style="background:linear-gradient(150deg,#374151,#111827)"><span>✨</span>Auto</button>` +
      Object.entries(COVERS).map(([id, [emoji, label, grad]]) =>
        `<button type="button" class="cover-pick ${selectedCover === id ? "active" : ""}" data-cover="${id}"
          style="background:${grad}"><span>${emoji}</span>${label}</button>`).join("");
    vp.querySelectorAll(".cover-pick").forEach(b => b.onclick = () => {
      selectedCover = b.dataset.cover; renderPickers();
    });
  }
}
renderPickers();

/* ---- image upload: client-side resize/compress, then POST ---- */
async function uploadImage(file) {
  if (!me) throw new Error("Log in to upload a photo (or paste an image URL).");
  const bmp = await createImageBitmap(file).catch(() => null);
  if (!bmp) throw new Error("That image could not be read.");
  const maxDim = 900;
  const scale = Math.min(1, maxDim / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bmp.width * scale);
  canvas.height = Math.round(bmp.height * scale);
  canvas.getContext("2d").drawImage(bmp, 0, 0, canvas.width, canvas.height);
  let quality = 0.82, dataUrl = canvas.toDataURL("image/jpeg", quality);
  while (dataUrl.length > 240000 && quality > 0.4) {  // ~180 KB decoded cap
    quality -= 0.12;
    dataUrl = canvas.toDataURL("image/jpeg", quality);
  }
  if (dataUrl.length > 245000) throw new Error("Image still too large after compression.");
  const r = await api("images", { method: "POST", body: JSON.stringify({ data_url: dataUrl }) });
  return r.url;
}
const coverUp = $("#coverUpload");
if (coverUp) coverUp.onchange = async () => {
  if (!coverUp.files[0]) return;
  $("#coverUploadState").textContent = "Resizing + uploading…";
  try {
    const url = await uploadImage(coverUp.files[0]);
    document.querySelector('[name="cover_url"]').value = url;
    $("#coverUploadState").textContent = "Cover photo uploaded ✓";
  } catch (e) { $("#coverUploadState").textContent = e.message; }
};

/* ---- search / sort ---- */
let searchTimer = null;
const searchInput = $("#publicSearch");
if (searchInput) searchInput.addEventListener("input", () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => { searchQuery = searchInput.value.trim(); loadPublic(); }, 250);
});
const sortSel = $("#publicSort");
if (sortSel) sortSel.onchange = () => {
  sortMode = sortSel.value;
  if (sortMode === "near" && !myPos) geolocate(p => { myPos = p; loadPublic(); });
  else loadPublic();
};

/* ---- PWA install ---- */
let deferredInstall = null;
const isStandalone = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) ||
  (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
window.addEventListener("beforeinstallprompt", e => {
  e.preventDefault(); deferredInstall = e; maybeShowInstallBanner();
});
window.addEventListener("appinstalled", () => {
  deferredInstall = null; $("#installBanner").hidden = true;
  flash("Plan Up installed. See you on the home screen 🌴");
});
function installDismissedRecently() {
  const t = store.get("install_dismissed_at", 0);
  return t && Date.now() - t < 14 * 864e5;
}
function maybeShowInstallBanner() {
  if (isStandalone() || installDismissedRecently()) return;
  if (!deferredInstall && !isIOS()) return;
  $("#installSub").textContent = isIOS()
    ? "iPhone: Share → Add to Home Screen. Full screen, one tap."
    : "Home-screen app, full screen, one tap to your plans.";
  $("#installBanner").hidden = false; paintMascots();
}
async function startInstall() {
  if (isStandalone()) { flash("Plan Up is already installed on this device 🌴"); return; }
  if (deferredInstall) {
    deferredInstall.prompt();
    const choice = await deferredInstall.userChoice.catch(() => null);
    if (choice && choice.outcome === "accepted") $("#installBanner").hidden = true;
    deferredInstall = null;
    return;
  }
  const body = $("#installSheetBody");
  body.innerHTML = isIOS()
    ? `<p class="muted">iPhone/iPad has no install button in the browser — Apple hides it in the Share menu. Two taps:</p>
       <ol class="install-steps">
         <li><span class="n">1</span><span>Tap <b>Share</b> ⬆️ at the bottom of Safari</span></li>
         <li><span class="n">2</span><span>Tap <b>Add to Home Screen</b>, then <b>Add</b></span></li>
       </ol>
       <p class="muted small">Plan Up then opens full screen like a real app, blob icon and all.</p>`
    : `<p class="muted">Your browser hasn't offered the install prompt yet. In Chrome/Edge:</p>
       <ol class="install-steps">
         <li><span class="n">1</span><span>Open the browser menu <b>⋮</b></span></li>
         <li><span class="n">2</span><span>Tap <b>Install app</b> / <b>Add to Home screen</b></span></li>
       </ol>
       <p class="muted small">On Android Chrome the Install button here usually works directly after a few seconds on the page.</p>`;
  $("#installSheet").hidden = false; paintMascots();
}
$("#installGo").onclick = startInstall;
$("#installDismiss").onclick = () => {
  store.set("install_dismissed_at", Date.now());
  $("#installBanner").hidden = true;
};
$("#installSheetClose").onclick = () => $("#installSheet").hidden = true;
$("#installSheet").addEventListener("click", e => {
  if (e.target.id === "installSheet") e.currentTarget.hidden = true;
});
const qaInstall = $("#qaInstall"); if (qaInstall) qaInstall.onclick = startInstall;
setTimeout(maybeShowInstallBanner, 2500); // iOS path (no prompt event)
if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost"))
  navigator.serviceWorker.register("sw.js").catch(() => {});
paintMascots();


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
  else show(me ? "app" : "landing");
})();
