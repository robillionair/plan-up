"use strict";
const $ = s => document.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem("planup_" + k)) ?? d; } catch { return d; } },
  set(k, v) { localStorage.setItem("planup_" + k, JSON.stringify(v)); },
};
/* permanent per-device prefs: X means gone until Settings turns it back on */
const showInstallPromptPref = () => store.get("show_install_prompt",
  !store.get("install_dismissed", false) && !store.get("install_dismissed_at", 0));
const showMascotTipsPref = () => store.get("show_mascot_tips", true);
function settingsCardHTML() {
  return `<div class="card settings-card"><h3>Settings</h3>
    <label class="switch-line"><span><b>Show install prompt</b>
      <small>Off = the install banner never comes back on this device.</small></span>
      <input type="checkbox" id="setInstallPrompt" ${showInstallPromptPref() ? "checked" : ""}></label>
    <label class="switch-line"><span><b>Show mascot tips</b>
      <small>The little blob's instruction bubbles. Off = gone until you turn this back on.</small></span>
      <input type="checkbox" id="setMascotTips" ${showMascotTipsPref() ? "checked" : ""}></label>
    <div class="row">
      <button class="ghost" type="button" data-nav="groups">👨‍👩‍👧 Groups</button>
      <button class="ghost" type="button" data-nav="plangram">📸 PlanGram</button>
      <button class="ghost" type="button" data-nav="mine">🗂 My plans</button>
      <button class="ghost" type="button" data-nav="discover">♥ Join plans</button>
    </div>
  </div>`;
}
function wireSettingsCard() {
  const ip = $("#setInstallPrompt"), mt = $("#setMascotTips");
  if (ip) ip.onchange = async () => {
    store.set("show_install_prompt", ip.checked);
    if (ip.checked) {
      store.set("install_dismissed", false); store.set("install_dismissed_at", 0);
      if (!await refreshInstalledState()) {
        document.querySelectorAll(".install-ui").forEach(el => {
          if (el.id !== "installBanner") el.hidden = false;
        });
        maybeShowInstallBanner();
      }
      flash("Install prompt on.");
    } else {
      store.set("install_dismissed", true);
      document.querySelectorAll(".install-ui").forEach(el => el.hidden = true);
      flash("Install prompt off — it won't come back. Turn it on here anytime.");
    }
  };
  if (mt) mt.onchange = () => {
    store.set("show_mascot_tips", mt.checked);
    if (!mt.checked) document.querySelectorAll(".mascot-tip").forEach(el => el.remove());
    flash(mt.checked ? "Mascot tips on — the blob returns." : "Mascot tips off — blob silenced.");
    if (mt.checked && currentView === "app") renderTip("mascotTip", "app");
    if (mt.checked && currentView === "discover") renderTip("swipeTip", "discover");
  };
}
let me = null, friends = [], pin = null, pickMap = null, pickMarker = null,
    publicMap = null, publicPlans = [], myPos = null, currentPlan = null, catFilter = "all";
let myPlans = [], pendingReqs = [], unreadNotifs = 0, searchQuery = "", sortMode = "soon";
let selectedCat = "", selectedSub = "", selectedCover = "", currentView = "home";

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
  ["dating", "date|blind date", "💘", "Dating", "linear-gradient(120deg,#db2777,#ff5a3c)"],
  ["food-drink", "breakfast|brunch|lunch|dinner|coffee|beer|wine|cocktail", "🍽️", "Food & Drink", "linear-gradient(120deg,#f59e0b,#ff5a3c)"],
  ["free-time", "sauna|cinema|concert|festival|bowling|karaoke|beach|picnic", "🎉", "Free Time", "linear-gradient(120deg,#7c3aed,#ff2e7e)"],
  ["nightlife", "nightclub|bar|lounge|dancing", "🌙", "Nightlife", "linear-gradient(120deg,#1b1035,#db2777)"],
  ["travel", "trip|travel|getaway|backpacking|hiking", "✈️", "Travel", "linear-gradient(120deg,#0891b2,#16a34a)"],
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
      <span class="badge">${esc(cat.label)}${p.subcategory ? " · " + esc(subLabel(p.subcategory)) : ""}</span>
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
  document.body.classList.toggle("swipe-mode", view === "discover");
  for (const v of ["home","app","discover","create","plan","mine","friends","auth","calendar","groups","plangram","more"])
    $("#view-" + v).hidden = v !== view;
  const navFor = { app: "home", home: "home", plan: "home", discover: "home", create: "create", mine: "home", friends: "friends", auth: "auth", groups: "friends", plangram: "auth", more: "auth" }[view] || view;
  document.querySelectorAll(".bottom-nav [data-nav]").forEach(b =>
    b.classList.toggle("active", b.dataset.nav === navFor));
  if (view === "home") loadPublic();
  if (view === "app") renderApp();
  if (view === "discover") loadDiscover();
  if (view === "create") setTimeout(initPickMap, 50);
  if (view === "mine") loadMine();
  if (view === "friends") renderFriends();
  if (view === "auth") renderProfile();
  if (view === "calendar") loadCalendar();
  if (view === "groups") loadGroups();
  if (view === "plangram") loadPlangram();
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
  if (me) { try { myGroups = (await api("groups")).groups || []; paintGroupSelect(); } catch {} }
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
  if (!me) { box.innerHTML = settingsCardHTML(); wireSettingsCard();
    forms.hidden = false; $("#authTitle").textContent = "Your account"; return; }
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
      <div class="row"><button class="ghost install-ui" id="profInstall" type="button">📲 Install Plan Up app</button></div>
      <button class="primary big" type="submit">Save profile</button>
    </form></div>` + settingsCardHTML();
  wireSettingsCard();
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
const durRange = $("#durationRange");
if (durRange) durRange.oninput = () => $("#durationOut").textContent =
  (Number(durRange.value) % 1 ? Number(durRange.value).toFixed(1) : durRange.value) + "h";
const capRange = $("#capacityRange"), capInput = $("#capacityInput");
if (capRange && capInput) {
  capRange.oninput = () => {
    capInput.value = Number(capRange.value) ? capRange.value : "";
    $("#capacityOut").textContent = Number(capRange.value) ? "max " + capRange.value : "no limit";
  };
  capInput.oninput = () => {
    capRange.value = Math.min(60, Number(capInput.value) || 0);
    $("#capacityOut").textContent = capInput.value ? "max " + capInput.value : "no limit";
  };
}
$("#createForm").onsubmit = async e => {
  e.preventDefault();
  const f = new FormData(e.target);
  const payload = {
    title: f.get("title"), starts_at: new Date(f.get("starts_at")).toISOString(),
    recurring: f.get("recurring"), place_name: f.get("place_name"), note: f.get("note"),
    creator_name: me ? me.name : f.get("creator_name"), capacity: f.get("capacity") || null,
    visibility: f.get("visibility"), category: selectedCat, subcategory: selectedSub, cover_preset: selectedCover,
    cover_url: f.get("cover_url") || "",
    lat: pin?.lat ?? null, lng: pin?.lng ?? null,
    invite_friend_ids: [...document.querySelectorAll('[name="invite_friend"]:checked')].map(x => Number(x.value)),
    duration_hours: Number(f.get("duration_hours")) || 2,
    group_id: f.get("group_id") ? Number(f.get("group_id")) : null,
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
  const friendBtn = uid => {
    if (!me || !uid || uid === v.my_id) return "";
    if ((v.friend_ids || []).includes(uid)) return `<span class="badge friend-badge">Friends ✓</span>`;
    if ((v.friend_request_out || []).includes(uid))
      return `<button class="ghost friend-btn" type="button" disabled>Request sent</button>`;
    if ((v.friend_request_in || []).includes(uid))
      return `<button class="primary friend-btn" type="button" data-nav="friends">Answer request</button>`;
    return `<button class="ghost friend-btn" type="button" data-add-friend="${uid}">＋ Add friend</button>`;
  };
  const people = s => byStatus(s).length ? `<div class="people">${byStatus(s).map(r =>
    `<div class="person"><span class="who">${avatar(r.name, "", r)}<span>${personLink(r.name, r.user_id)}${r.bringing ? `<br><span class="muted small">bringing: ${esc(r.bringing)}</span>` : ""}${r.checked_in_at ? `<br><span class="small">✅ was there</span>` : ""}</span></span>${friendBtn(r.user_id)}</div>`).join("")}</div>`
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
      <div class="when">🕖 ${esc(fmtDate(p.starts_at))}${p.duration_hours ? " · +" + p.duration_hours + "h" : ""}${p.place_name ? " · 📍 " + esc(p.place_name) : ""}</div>
    </div>
    <div class="plan-main">
    <p style="margin-top:0"><span class="avatars">${avatar(p.creator_name, "", { avatar_url: p.creator_avatar_url, avatar_preset: p.creator_avatar_preset })}</span>
      ${personLink(p.creator_name, p.creator_user_id)} is organizing ${friendBtn(p.creator_user_id)}${p.capacity ? ` · ${p.counts.in}/${p.capacity} spots taken` : ""}</p>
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
    ${d.invites?.length ? `<h3>Invited — who saw it</h3>` + d.invites.map(i =>
      `<div class="person"><span>${esc(i.name)}</span><span class="muted small">${i.seen_at ? "👀 seen " + esc(fmtDate(i.seen_at)) : "not seen yet"}</span></div>`).join("") : ""}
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

  <div class="row"><button class="ghost" id="reportPlan" type="button">🚩 Report plan</button>
  ${p.creator_user_id && me && p.creator_user_id !== me.id ?
    `<button class="ghost" id="blockOrganizer" type="button">🚫 Block organizer</button>` : ""}</div>
  <div class="card" id="planChatCard"></div>
  <div class="card" id="planLocCard"></div>
  <div class="card" id="planGramCard"></div>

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

  initPlanV5(code, d);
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
  let recentHtml = "";
  if (me) {
    try {
      const rec = await api("me/recent");
      if (rec.recent.length) recentHtml = `<div class="section-head" style="grid-column:1/-1">
        <h2>Recent — last 7 days</h2><button class="ghost small-btn" data-nav="plangram" type="button">PlanGram 📸</button></div>` +
        rec.recent.map(p => `<div class="recent-wrap">${planCard(p)}
          <div class="recent-meta">👀 ${p.seen}/${p.invited} saw it · ✅ ${p.came} were there · ❤️ ${p.likes}</div></div>`).join("");
    } catch {}
  }
  $("#mineList").innerHTML = recentHtml + (plans.length ? plans.map(planCard).join("")
    : `<div class="empty"><span class="big-emoji">🎟️</span><b>No plans yet</b>
       Your lineup is empty. Create one — it takes under 30 seconds, then send the link.
       <br><br><button class="primary" type="button" onclick="document.querySelector('.bottom-nav .fab').click()">＋ New plan</button></div>`);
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
    <div id="friendRequests"><p class="muted small">Loading friend requests…</p></div>
    <h3>Your friends (${friends.length})</h3>
    ${friends.length ? `<div class="people">${friends.map(f =>
      `<div class="person"><span class="who">${avatar(f.name, "", f)}<span>${personLink(f.name, f.id)}${profileSummaryLine(f) ? `<br><span class="muted small">${esc(profileSummaryLine(f))}</span>` : ""}</span></span><span class="muted">${esc(f.invite_code)}</span></div>`).join("")}</div>`
      : `<p class="muted">No friends yet. Send your invite link.</p>`}
  </div>`;
  loadFriendRequests();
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
  if (!showMascotTipsPref()) { el.innerHTML = ""; return; }
  const dismissed = store.get("tips_dismissed", []);
  if (dismissed.includes(key) || !TIPS[key]) { el.innerHTML = ""; return; }
  el.innerHTML = `<div class="mascot-tip"><span class="mascot-slot" data-mascot="54"></span>
    <div class="bubble"><b>${esc(TIPS[key][0])}</b><p>${esc(TIPS[key][1])}</p>
    <button class="tip-x" type="button" aria-label="Dismiss tip">✕</button></div></div>`;
  paintMascots();
  el.querySelector(".tip-x").onclick = () => {
    // X = mascot tips gone permanently, until Settings turns them back on.
    store.set("show_mascot_tips", false);
    store.set("tips_dismissed", [...new Set([...dismissed, key])]);
    document.querySelectorAll(".mascot-tip").forEach(x => x.remove());
    flash("Mascot tips off. Turn them back on in Profile → Settings.");
  };
}

/* ---- logged-in app home ---- */
let planVisFilter = "private";
function activeCard(p) {
  const c = coverOf(p), cat = catOfPlan(p);
  const noResp = Math.max(0, (p.capacity || 0) - (p.counts?.in || 0) - (p.counts?.maybe || 0) - (p.counts?.out || 0));
  return `<article class="active-card">
    <div class="active-meta">
      <span>${p.group_name ? "Group · " + esc(p.group_name) : esc(cat.label)}${p.subcategory ? " · " + esc(subLabel(p.subcategory)) : ""}</span>
      <span class="badge ${p.visibility}">${esc(p.visibility)}</span></div>
    <a class="active-title" href="?p=${esc(p.code)}">${esc(p.title)}</a>
    <div class="muted small">Planned by ${esc(p.creator_name)} · Starts ${esc(fmtDate(p.starts_at))}${p.place_name ? " · 📍 " + esc(p.place_name) : ""}</div>
    <div class="active-photo" style="background:${c.grad}">
      ${p.cover_url ? `<img src="${esc(imgSrc(p.cover_url))}" alt="">` : `<span>${c.emoji}</span>`}
    </div>
    <div class="active-counts">
      <span>Max <b>${p.capacity || "∞"}</b></span><span>Going <b>${p.counts?.in || 0}</b></span>
      <span>Maybe <b>${p.counts?.maybe || 0}</b></span><span>Can't <b>${p.counts?.out || 0}</b></span>
      <span>No response <b>${p.capacity ? noResp : "—"}</b></span></div>
    <button type="button" class="chat-preview" data-open-chat="${esc(p.code)}">
      💬 ${p.last_chat ? esc(p.last_chat_name + ": " + p.last_chat) : "Chat here…"}</button>
  </article>`;
}
async function renderApp() {
  if (!me) { show("landing"); return; }
  paintMascots(); renderTip("mascotTip", "app");
  const now = Date.now();
  const active = myPlans.filter(p => p.status === "active" &&
    new Date(p.ends_at || p.starts_at) > new Date(now - 3600e3) &&
    p.visibility === planVisFilter)
    .sort((a, b) => new Date(a.starts_at) - new Date(b.starts_at));
  const upcomingAll = myPlans.filter(p => p.status === "active" && new Date(p.starts_at) > new Date(now));
  $("#appSub").textContent = upcomingAll.length
    ? upcomingAll.length + " upcoming · next: " + upcomingAll[0].title + " " + fmtDate(upcomingAll[0].starts_at)
    : "No upcoming plans — tap New Activity +";
  $("#appNext").innerHTML =
    `<div class="vis-seg" role="tablist">
       <button type="button" data-vis="private" class="${planVisFilter === "private" ? "active priv" : ""}">PRIVATE</button>
       <button type="button" data-vis="public" class="${planVisFilter === "public" ? "active pub" : ""}">PUBLIC</button>
     </div>` +
    (active.length ? active.map(activeCard).join("")
      : `<div class="empty"><b>No ${planVisFilter} plans yet</b><br>
         <button class="primary" type="button" data-nav="create">＋ New Activity</button>
         <button class="ghost" type="button" data-nav="discover">Join a plan</button></div>`);
  document.querySelectorAll("[data-vis]").forEach(b => b.onclick = () => {
    planVisFilter = b.dataset.vis; renderApp();
  });
  document.querySelectorAll("[data-open-chat]").forEach(b => b.onclick = async () => {
    await openPlan(b.dataset.openChat);
    setTimeout(() => $("#planChatCard")?.scrollIntoView({ behavior: "smooth" }), 350);
  });
  // Recent: finished last 7 days, + restarts same plan editable
  try {
    const rec = await api("me/recent");
    $("#appRecent").innerHTML = rec.recent.length ? rec.recent.map(p =>
      `<div class="recent-row"><a href="?p=${esc(p.code)}"><b>${esc(p.title)}</b>
       <span class="muted small">${esc(fmtDate(p.starts_at))} · ${p.came} came</span></a>
       <button type="button" class="restart-btn" data-restart="${esc(p.code)}"
         aria-label="Plan this again">＋</button></div>`).join("")
      : `<p class="muted center">Finished plans land here for 7 days. Tap ＋ to plan it again.</p>`;
    document.querySelectorAll("[data-restart]").forEach(b => b.onclick = async () => {
      b.disabled = true;
      try {
        const r = await api(`plans/${b.dataset.restart}/repeat`, { method: "POST", body: "{}" });
        flash("Planned again — edit anything you like.");
        location.search = "?p=" + r.plan.code;
      } catch (e) { b.disabled = false; flash(e.message, true); }
    });
  } catch { $("#appRecent").innerHTML = ""; }
  loadNotifications();
}
const NOTIF_ICONS = { join_request: "🙋", join_decision: "🎉", comment: "💬", invite: "💌", response: "✅", friend_request: "👋", group: "👥", poll: "🗳️" };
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
    if (joinCatFilter !== "all") {
      const legacy = { "food-drink": ["food"], "free-time": ["sauna","games","beach","music","film","outdoors"],
        "nightlife": ["party"], "dating": [], "travel": ["outdoors"], "sport": ["sport"], "other": ["other","meetup"] };
      deck = deck.filter(p => p.category === joinCatFilter ||
        (legacy[joinCatFilter] || []).includes(p.category));
    }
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
      <div><span class="badge">${esc(cat.label)}${p.subcategory ? " · " + esc(subLabel(p.subcategory)) : ""}</span>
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
const buzz = pattern => { try { navigator.vibrate && navigator.vibrate(pattern); } catch {} };
function attachSwipe(card) {
  if (!card) return;
  let startX = 0, startY = 0, dx = 0, dy = 0, dragging = false, lastX = 0, lastT = 0, vx = 0, crossed = 0, raf = 0;
  const paint = () => {
    raf = 0;
    card.style.transform = `translate3d(${dx}px,${dy * 0.35}px,0) rotate(${dx / 16}deg)`;
    card.querySelector(".stamp.yes").style.opacity = Math.min(1, Math.max(0, dx / 80));
    card.querySelector(".stamp.no").style.opacity = Math.min(1, Math.max(0, -dx / 80));
    const zone = dx > 90 ? 1 : dx < -90 ? -1 : 0;
    if (zone && zone !== crossed) buzz(12); // haptic tick at decision threshold
    crossed = zone;
  };
  // Drag starts ANYWHERE on the card — art, title, text, badges, image,
  // even links. Real taps still click; a drag past a few px suppresses it.
  card.addEventListener("click", e => {
    if (Math.abs(dx) > 8 || Math.abs(dy) > 8) { e.preventDefault(); e.stopPropagation(); }
  }, true);
  card.addEventListener("pointerdown", e => {
    dragging = true; startX = lastX = e.clientX; startY = e.clientY; dx = dy = vx = crossed = 0;
    lastT = performance.now();
    card.style.transition = "none";
    try { card.setPointerCapture(e.pointerId); } catch {}
  });
  card.addEventListener("pointermove", e => {
    if (!dragging) return;
    const now = performance.now();
    if (now > lastT) vx = 0.7 * vx + 0.3 * ((e.clientX - lastX) / (now - lastT));
    lastX = e.clientX; lastT = now;
    dx = e.clientX - startX; dy = e.clientY - startY;
    if (!raf) raf = requestAnimationFrame(paint);
  });
  const end = () => {
    if (!dragging) return; dragging = false;
    if (raf) cancelAnimationFrame(raf);
    const flick = Math.abs(vx) > 0.55 && Math.abs(dx) > 28;
    if (dx > 90 || (flick && vx > 0)) { buzz([18, 30, 24]); doSwipe("right"); }
    else if (dx < -90 || (flick && vx < 0)) { buzz(18); doSwipe("left"); }
    else { // spring back with overshoot
      card.style.transition = "transform .45s cubic-bezier(.2,1.6,.35,1)";
      card.style.transform = "";
      card.querySelectorAll(".stamp").forEach(s => s.style.opacity = 0);
      setTimeout(() => card.style.transition = "", 470);
    }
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
$("#swipeYes").onclick = () => { buzz([18, 30, 24]); doSwipe("right"); };
$("#swipeNo").onclick = () => { buzz(18); doSwipe("left"); };
$("#swipeUndo").onclick = undoSwipe;
document.addEventListener("keydown", e => {
  if (currentView !== "discover") return;
  if (e.key === "ArrowRight") doSwipe("right");
  if (e.key === "ArrowLeft") doSwipe("left");
});

/* full-screen match moment (original Plan Up design) */
function showAccepted(p) {
  buzz([25, 40, 25, 40, 60]);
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
const isStandalone = () => matchMedia("(display-mode: standalone)").matches ||
  matchMedia("(display-mode: fullscreen)").matches ||
  matchMedia("(display-mode: minimal-ui)").matches || navigator.standalone === true;
function hideInstallUI() {
  document.querySelectorAll(".install-ui").forEach(el => el.hidden = true);
  const sheet = $("#installSheet"); if (sheet) sheet.hidden = true;
  document.documentElement.classList.add("installed-app");
}
async function refreshInstalledState() {
  // Installed = running standalone, previously confirmed appinstalled on this
  // device, or the browser reports our related app as installed.
  if (isStandalone() || store.get("app_installed", false)) { hideInstallUI(); return true; }
  if (!showInstallPromptPref())
    document.querySelectorAll(".install-ui").forEach(el => el.hidden = true);
  try {
    if (navigator.getInstalledRelatedApps) {
      const apps = await navigator.getInstalledRelatedApps();
      if (apps && apps.length) { store.set("app_installed", true); hideInstallUI(); return true; }
    }
  } catch {}
  return false;
}
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) ||
  (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
window.addEventListener("beforeinstallprompt", async e => {
  e.preventDefault();
  if (await refreshInstalledState()) return; // never prompt inside/after install
  deferredInstall = e; maybeShowInstallBanner();
});
matchMedia("(display-mode: standalone)").addEventListener?.("change", refreshInstalledState);
window.addEventListener("appinstalled", () => {
  deferredInstall = null;
  store.set("app_installed", true);
  hideInstallUI();
  flash("Plan Up installed. See you on the home screen 🌴");
});
function installDismissedRecently() {
  // Permanent: once X'd (or toggled off in Settings) it never reappears.
  return !showInstallPromptPref();
}
async function maybeShowInstallBanner() {
  if (await refreshInstalledState() || installDismissedRecently()) return;
  if (!deferredInstall && !isIOS()) return;
  $("#installSub").textContent = isIOS()
    ? "iPhone: Share → Add to Home Screen. Full screen, one tap."
    : "Home-screen app, full screen, one tap to your plans.";
  $("#installBanner").hidden = false; paintMascots();
}
async function startInstall() {
  if (await refreshInstalledState()) { flash("Plan Up is already installed on this device 🌴"); return; }
  if (deferredInstall) {
    deferredInstall.prompt();
    const choice = await deferredInstall.userChoice.catch(() => null);
    if (choice && choice.outcome === "accepted") { store.set("app_installed", true); hideInstallUI(); }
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
  store.set("show_install_prompt", false);
  store.set("install_dismissed", true);
  document.querySelectorAll(".install-ui").forEach(el => el.hidden = true);
  flash("Install prompt off — it won't come back. Re-enable in Profile → Settings.");
};
$("#installSheetClose").onclick = () => $("#installSheet").hidden = true;
$("#installSheet").addEventListener("click", e => {
  if (e.target.id === "installSheet") e.currentTarget.hidden = true;
});
const qaInstall = $("#qaInstall"); if (qaInstall) qaInstall.onclick = startInstall;
refreshInstalledState();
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

/* ================= v5: calendar, groups, polls, chat, PlanGram ================= */
let calMonth = new Date().toISOString().slice(0, 7), calTab = "all", calPlans = [], calSelected = "";
let gramPeriod = "week", gramVis = "public", gramCat = "";
let myGroups = [];

function loginGate(box, what) {
  box.innerHTML = `<div class="empty"><span class="mascot-slot" data-mascot="64"></span>
    <b>${esc(what)} needs an account</b>Answering a plan link never does.
    <br><br><button class="primary" type="button" data-nav="auth">Log in / sign up</button></div>`;
  paintMascots();
}

/* ---- calendar ---- */
async function loadCalendar() {
  const box = $("#calendarBox");
  if (!me) { loginGate(box, "Calendar"); $("#calendarDay").innerHTML = ""; return; }
  box.innerHTML = '<div class="skel"></div>';
  try {
    const data = await api("me/calendar?month=" + calMonth);
    calPlans = data.plans;
    renderCalendar();
    if (calTab === "freetime") loadFreetime();
  } catch (e) { flash(e.message, true); }
}
function renderCalendar() {
  const [y, m] = calMonth.split("-").map(Number);
  const first = new Date(y, m - 1, 1), days = new Date(y, m, 0).getDate();
  const lead = (first.getDay() + 6) % 7; // Monday first
  const byDay = {};
  for (const p of calPlans) {
    if (calTab === "private" && p.visibility !== "private") continue;
    if (calTab === "public" && p.visibility !== "public") continue;
    const d = new Date(p.starts_at);
    if (d.getFullYear() !== y || d.getMonth() !== m - 1) continue;
    (byDay[d.getDate()] ||= []).push(p);
  }
  const today = new Date();
  let cells = ["Mo","Tu","We","Th","Fr","Sa","Su"].map(d => `<span class="cal-dow">${d}</span>`).join("");
  for (let i = 0; i < lead; i++) cells += '<span class="cal-day blank"></span>';
  for (let d = 1; d <= days; d++) {
    const list = byDay[d] || [];
    const hasPriv = list.some(p => p.visibility === "private");
    const hasPub = list.some(p => p.visibility === "public");
    const cls = hasPriv && hasPub ? "both" : hasPriv ? "priv" : hasPub ? "pub" : "";
    const isToday = today.getFullYear() === y && today.getMonth() === m - 1 && today.getDate() === d;
    cells += `<button type="button" class="cal-day ${cls} ${isToday ? "today" : ""} ${calSelected === String(d) ? "sel" : ""}"
      data-cal-day="${d}" aria-label="${d} ${first.toLocaleString(undefined,{month:"long"})}${list.length ? ", " + list.length + " plans" : ""}">
      <b>${d}</b>${list.length ? `<span class="cal-dot ${cls}"></span>` : ""}</button>`;
  }
  $("#calendarBox").innerHTML = `<div class="card cal-card">
    <div class="cal-head"><button class="ghost" id="calPrev" type="button">←</button>
      <h3>${first.toLocaleString(undefined, { month: "long", year: "numeric" })}</h3>
      <button class="ghost" id="calNext" type="button">→</button></div>
    <div class="cal-grid">${cells}</div>
    <p class="muted small center">Orange day = private plan · green day = public plan · half/half = both. Tap a day.</p></div>`;
  const shift = n => { const d = new Date(y, m - 1 + n, 1);
    calMonth = d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0");
    calSelected = ""; loadCalendar(); };
  $("#calPrev").onclick = () => shift(-1);
  $("#calNext").onclick = () => shift(1);
  document.querySelectorAll("[data-cal-day]").forEach(b => b.onclick = () => {
    calSelected = b.dataset.calDay; renderCalendar(); renderCalDay(Number(b.dataset.calDay));
  });
  if (calSelected) renderCalDay(Number(calSelected));
  else $("#calendarDay").innerHTML = "";
}
function renderCalDay(d) {
  const [y, m] = calMonth.split("-").map(Number);
  const list = calPlans.filter(p => {
    const dt = new Date(p.starts_at);
    return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d &&
      (calTab === "all" || calTab === "freetime" || p.visibility === calTab);
  });
  $("#calendarDay").innerHTML = `<div class="section-head"><h2>${new Date(y, m - 1, d)
    .toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" })}</h2></div>` +
    (list.length ? `<div class="cards">${list.map(planCard).join("")}</div>`
      : `<div class="empty"><b>Nothing this day</b>Free day. Suspicious. Make a plan?
         <br><br><button class="primary" type="button" data-nav="create">＋ New plan</button></div>`);
}
document.querySelectorAll("[data-cal-tab]").forEach(b => b.onclick = () => {
  calTab = b.dataset.calTab;
  document.querySelectorAll("[data-cal-tab]").forEach(x => x.classList.toggle("active", x === b));
  $("#freetimeBox").hidden = calTab !== "freetime";
  if (calTab === "freetime") loadFreetime();
  renderCalendar();
});

/* ---- free time ---- */
const fmtBlock = b => `${b.kind === "free" ? "🟢 Free" : "🔴 Busy"} ${fmtDate(b.starts_at)} → ${
  new Date(b.ends_at).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}${b.label ? " · " + esc(b.label) : ""}${b.weekday !== null && b.weekday !== undefined ? " · weekly" : ""}`;
async function loadFreetime() {
  const box = $("#freetimeBox");
  if (!me) { loginGate(box, "Free Time"); return; }
  try {
    const [mine, friendsData] = await Promise.all([api("me/freetime"), api("me/freetime/friends")]);
    const tomorrow = new Date(Date.now() + 864e5); tomorrow.setHours(18, 0, 0, 0);
    const dtLocal = d => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    box.innerHTML = `<div class="card">
      <h2>🟢 Free Time</h2>
      <p class="muted">Tell your people when you're free (green) or busy (red), and see where your free time overlaps theirs. You control who sees it.</p>
      <label class="field"><span>Who can see my free time?</span>
        <select id="ftShare">
          ${[["friends","Friends"],["groups","Group mates"],["all","Everyone on Plan Up"],["none","Nobody (hidden)"]]
            .map(([v, l]) => `<option value="${v}" ${mine.share === v ? "selected" : ""}>${l}</option>`).join("")}
        </select></label>
      <div class="grid2">
        <label class="field"><span>From</span><input id="ftStart" type="datetime-local" value="${dtLocal(tomorrow)}"></label>
        <label class="field"><span>Until</span><input id="ftEnd" type="datetime-local" value="${dtLocal(new Date(tomorrow.getTime() + 4 * 3600e3))}"></label>
      </div>
      <div class="grid2">
        <label class="field"><span>Kind</span><select id="ftKind"><option value="free">🟢 Free</option><option value="busy">🔴 Busy</option></select></label>
        <label class="field"><span>Label (optional)</span><input id="ftLabel" maxlength="80" placeholder="Free evening, work, gym…"></label>
      </div>
      <label class="check-line"><input type="checkbox" id="ftWeekly"> Repeat weekly on this weekday</label>
      <button class="primary big" id="ftAdd" type="button">Add block</button>
      <h3>My blocks</h3>
      ${mine.blocks.length ? mine.blocks.map(b => `<div class="person"><span>${fmtBlock(b)}</span>
        <button class="ghost" data-ft-del="${b.id}" type="button">Delete</button></div>`).join("")
        : `<p class="muted">No blocks yet. Add a free evening and let friends plan around it.</p>`}
      <h3>✨ Overlaps with friends</h3>
      ${friendsData.overlaps.length ? friendsData.overlaps.map(o =>
        `<div class="person"><span>🟢 You + <b>${esc(o.name)}</b> both free<br>
         <span class="muted small">${esc(fmtDate(o.starts_at))} → ${esc(new Date(o.ends_at)
           .toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" }))}</span></span>
         <button class="primary" type="button" data-nav="create">Plan it</button></div>`).join("")
        : `<p class="muted">No overlaps yet — add your free blocks, and friends who share theirs will line up here.</p>`}
      <h3>Friends &amp; group mates</h3>
      ${friendsData.people.length ? friendsData.people.map(e => `<div class="ft-person">
        <b>${avatar(e.user.name, "", e.user)} ${personLink(e.user.name, e.user.id)}</b>
        ${e.blocks.length ? e.blocks.map(b => `<div class="small">${fmtBlock(b)}</div>`).join("")
          : `<div class="muted small">No upcoming blocks shared.</div>`}</div>`).join("")
        : `<p class="muted">No friends or group mates sharing free time yet.</p>`}
    </div>`;
    $("#ftShare").onchange = async e => {
      try { await api("me/freetime/share", { method: "POST", body: JSON.stringify({ share: e.target.value }) });
        flash("Free-time sharing updated."); } catch (err) { flash(err.message, true); }
    };
    $("#ftAdd").onclick = async () => {
      try {
        const starts = new Date($("#ftStart").value);
        await api("me/freetime", { method: "POST", body: JSON.stringify({
          kind: $("#ftKind").value, starts_at: starts.toISOString(),
          ends_at: new Date($("#ftEnd").value).toISOString(), label: $("#ftLabel").value,
          weekday: $("#ftWeekly").checked ? starts.getDay() : null }) });
        flash("Block added."); loadFreetime();
      } catch (e) { flash(e.message, true); }
    };
    box.querySelectorAll("[data-ft-del]").forEach(b => b.onclick = async () => {
      await api(`me/freetime/${b.dataset.ftDel}/delete`, { method: "POST", body: "{}" });
      loadFreetime();
    });
  } catch (e) { flash(e.message, true); }
}

/* ---- groups ---- */
async function loadGroups() {
  const box = $("#groupsBox");
  if (!me) { loginGate(box, "Groups"); $("#groupDetail").innerHTML = ""; return; }
  try {
    const data = await api("groups");
    myGroups = data.groups;
    paintGroupSelect();
    box.innerHTML = `<div class="cards">${myGroups.map(g => {
      const c = COVERS[g.cover_preset] || ["👨‍👩‍👧", "", "linear-gradient(120deg,#2563eb,#7c3aed)"];
      return `<button class="plan-card group-card" type="button" data-group="${g.id}">
        <div class="card-art" style="background:${c[2]}">
          ${g.cover_url ? `<img class="cover-img" src="${esc(imgSrc(g.cover_url))}" alt="">` : ""}
          <span class="cat-emoji">${c[0]}</span></div>
        <div class="card-body"><span class="badge">${esc(g.role)}</span>
          <h3>${esc(g.name)}</h3>
          <div class="card-meta">${g.member_n} members${g.description ? "<br>" + esc(g.description) : ""}</div>
        </div></button>`;
    }).join("")}</div>
    <form id="groupCreate" class="card form-card">
      <h2>＋ New group</h2>
      <label class="field"><span>Group name *</span><input name="name" required maxlength="80" placeholder="Best Friends, Sauna crew, Work lot…"></label>
      <label class="field"><span>About (optional)</span><input name="description" maxlength="500" placeholder="What is this crew for?"></label>
      <label class="field"><span>Cover</span><select name="cover_preset">
        ${Object.entries(COVERS).map(([k, v]) => `<option value="${k}">${v[0]} ${v[1]}</option>`).join("")}
      </select></label>
      ${friends.length ? `<label class="field"><span>Add friends</span></label>
        <div class="checks">${friends.map(f => `<label><input type="checkbox" name="group_member" value="${f.id}"> ${esc(f.name)}</label>`).join("")}</div>`
        : `<p class="muted small">Add friends first (Friends tab) to pull them into a group.</p>`}
      <button class="primary big" type="submit">Create group</button>
    </form>`;
    box.querySelectorAll("[data-group]").forEach(b => b.onclick = () => openGroup(Number(b.dataset.group)));
    $("#groupCreate").onsubmit = async e => {
      e.preventDefault();
      const f = new FormData(e.target);
      try {
        const r = await api("groups", { method: "POST", body: JSON.stringify({
          name: f.get("name"), description: f.get("description"), cover_preset: f.get("cover_preset"),
          member_ids: [...document.querySelectorAll('[name="group_member"]:checked')].map(x => Number(x.value)),
        }) });
        flash("Group created."); await loadGroups(); openGroup(r.group.id);
      } catch (err) { flash(err.message, true); }
    };
  } catch (e) { flash(e.message, true); }
}
function paintGroupSelect() {
  const sel = $("#groupSelect"), box = $("#groupPlanBox");
  if (!sel) return;
  sel.innerHTML = '<option value="">No group</option>' +
    myGroups.map(g => `<option value="${g.id}">${esc(g.name)}</option>`).join("");
  if (box) box.hidden = !myGroups.length;
}
async function openGroup(id) {
  const box = $("#groupDetail");
  box.innerHTML = '<div class="empty">Loading group…</div>';
  box.scrollIntoView({ behavior: "smooth" });
  try {
    const d = await api("groups/" + id);
    const g = d.group;
    const memberIds = new Set(d.members.map(m => m.id));
    const addable = friends.filter(f => !memberIds.has(f.id));
    box.innerHTML = `<div class="card">
      <div class="section-head"><h2>${esc(g.name)}</h2><span class="badge">${esc(d.role)}</span></div>
      ${g.description ? `<p>${esc(g.description)}</p>` : ""}
      <h3>Members (${d.members.length})</h3>
      <div class="people">${d.members.map(m => `<div class="person"><span class="who">
        ${avatar(m.name, "", m)}<span>${personLink(m.name, m.id)}</span></span>
        <span class="muted small">${esc(m.role)}</span></div>`).join("")}</div>
      ${addable.length ? `<div class="checks">${addable.map(f =>
        `<label><input type="checkbox" name="group_add" value="${f.id}"> ${esc(f.name)}</label>`).join("")}</div>
        <div class="row"><button class="primary" id="groupAddBtn" type="button">Add selected friends</button></div>` : ""}
      <div class="row">
        <button class="primary" id="groupPlanBtn" type="button">＋ Make a plan for this group</button>
        <button class="ghost" id="groupLeave" type="button">Leave group</button>
        ${d.role === "admin" ? `<button class="danger" id="groupDelete" type="button">Delete group</button>` : ""}
      </div>
      <h3>Group plans</h3>
      ${d.plans.length ? `<div class="cards">${d.plans.map(planCard).join("")}</div>`
        : `<p class="muted">No group plans yet. Poll it or just make one.</p>`}
      <h3>🗳️ Polls</h3>
      <div id="groupPolls">${d.polls.length ? d.polls.map(poll => `
        <div class="poll ${poll.status}">
          <b>${esc(poll.question)}</b> <span class="badge">${esc(poll.kind)}</span>
          ${poll.status === "closed" ? `<span class="badge pub-badge">decided</span>` : ""}
          ${poll.options.map(o => {
            const total = poll.options.reduce((s, x) => s + x.votes, 0) || 1;
            return `<button type="button" class="poll-opt ${poll.my_vote === o.id ? "mine" : ""} ${poll.winner_option_id === o.id ? "winner" : ""}"
              data-vote="${poll.id}:${o.id}" ${poll.status !== "open" ? "disabled" : ""}>
              <span>${esc(o.label)}${poll.winner_option_id === o.id ? " 🏆" : ""}</span>
              <span class="poll-bar"><i style="width:${Math.round(o.votes / total * 100)}%"></i></span>
              <b>${o.votes}</b></button>`;
          }).join("")}
          ${poll.status === "open" ? `<div class="row">
            <input type="datetime-local" id="pollWhen-${poll.id}" aria-label="Plan time if poll closes">
            <button class="primary" data-close-poll="${poll.id}" type="button">Close poll → make plan</button></div>`
            : poll.created_plan_code ? `<p><a href="?p=${esc(poll.created_plan_code)}"><b>Open the winning plan →</b></a></p>` : ""}
        </div>`).join("") : `<p class="muted">No polls yet. Activity or time — let the group decide.</p>`}</div>
      <form id="pollForm" class="poll-form">
        <label class="field"><span>New poll question</span>
          <input name="question" required maxlength="160" placeholder="What shall we do? / When?"></label>
        <div class="grid2">
          <label class="field"><span>Type</span><select name="kind">
            <option value="activity">Activity</option><option value="time">Time</option></select></label>
          <label class="field"><span>Options (one per line)</span>
            <textarea name="options" rows="3" required placeholder="Sauna&#10;Padel&#10;Cinema"></textarea></label>
        </div>
        <p class="muted small">Time poll? Write options like <b>Fri 19:00</b> — when you close it, pick the exact date/time and the winner becomes the plan.</p>
        <button class="primary" type="submit">Start poll</button>
      </form>
      <h3>Group chat</h3>
      <div class="chat-box" id="groupChat">${d.messages.length ? d.messages.map(m => `
        <div class="chat-msg ${me && m.user_id === me.id ? "mine" : ""}">${avatar(m.name, "", m)}
          <div><b>${personLink(m.name, m.user_id)}</b> <span class="muted small">${esc(fmtDate(m.created_at))}</span>
          <div>${esc(m.body)}</div></div></div>`).join("")
        : `<p class="muted">No messages yet. Say hei.</p>`}</div>
      <div class="chat-send"><input id="groupMsg" maxlength="1000" placeholder="Message the group…">
        <button class="primary" id="groupSend" type="button">Send</button></div>
    </div>`;
    const addBtn = $("#groupAddBtn");
    if (addBtn) addBtn.onclick = async () => {
      const ids = [...document.querySelectorAll('[name="group_add"]:checked')].map(x => Number(x.value));
      const r = await api(`groups/${id}/members`, { method: "POST", body: JSON.stringify({ member_ids: ids }) });
      flash(r.added + " added."); openGroup(id);
    };
    $("#groupPlanBtn").onclick = () => {
      show("create");
      setTimeout(() => { const sel = $("#groupSelect"); if (sel) sel.value = String(id); }, 80);
    };
    $("#groupLeave").onclick = async () => {
      if (!confirm("Leave " + g.name + "?")) return;
      await api(`groups/${id}/leave`, { method: "POST", body: "{}" });
      flash("Left the group."); $("#groupDetail").innerHTML = ""; loadGroups();
    };
    const del = $("#groupDelete");
    if (del) del.onclick = async () => {
      if (!confirm("Delete " + g.name + " for everyone? Plans stay, group chat/polls go.")) return;
      await api(`groups/${id}/delete`, { method: "POST", body: "{}" });
      flash("Group deleted."); $("#groupDetail").innerHTML = ""; loadGroups();
    };
    box.querySelectorAll("[data-vote]").forEach(b => b.onclick = async () => {
      const [pollId, optionId] = b.dataset.vote.split(":");
      try { await api(`groups/${id}/polls/${pollId}/vote`, { method: "POST",
          body: JSON.stringify({ option_id: Number(optionId) }) }); openGroup(id); }
      catch (e) { flash(e.message, true); }
    });
    box.querySelectorAll("[data-close-poll]").forEach(b => b.onclick = async () => {
      const when = document.getElementById("pollWhen-" + b.dataset.closePoll)?.value;
      try {
        const r = await api(`groups/${id}/polls/${b.dataset.closePoll}/close`, { method: "POST",
          body: JSON.stringify({ starts_at: when ? new Date(when).toISOString() : undefined }) });
        flash("🏆 " + r.winner.label + " won — plan created for the group.");
        openGroup(id);
      } catch (e) { flash(e.message, true); }
    });
    $("#pollForm").onsubmit = async e => {
      e.preventDefault();
      const f = new FormData(e.target);
      try {
        await api(`groups/${id}/polls`, { method: "POST", body: JSON.stringify({
          question: f.get("question"), kind: f.get("kind"),
          options: String(f.get("options")).split("\n").map(s => s.trim()).filter(Boolean) }) });
        flash("Poll started."); openGroup(id);
      } catch (err) { flash(err.message, true); }
    };
    const send = async () => {
      const input = $("#groupMsg");
      if (!input.value.trim()) return;
      try { await api(`groups/${id}/messages`, { method: "POST",
          body: JSON.stringify({ body: input.value }) }); openGroup(id); }
      catch (e) { flash(e.message, true); }
    };
    $("#groupSend").onclick = send;
    $("#groupMsg").onkeydown = e => { if (e.key === "Enter") send(); };
    const chat = $("#groupChat"); if (chat) chat.scrollTop = chat.scrollHeight;
  } catch (e) { box.innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
}

/* ---- PlanGram + Recent ---- */
async function loadPlangram() {
  const box = $("#plangramBox");
  box.innerHTML = '<div class="skel"></div>';
  try {
    const [gram, recent] = await Promise.all([
      api(`plangram?period=${gramPeriod}&visibility=${gramVis}${gramCat ? "&category=" + gramCat : ""}`),
      me ? api("me/recent").catch(() => ({ recent: [] })) : Promise.resolve({ recent: [] }),
    ]);
    const seg = (attr, cur, opts) => `<div class="seg">${opts.map(([v, l]) =>
      `<button type="button" data-${attr}="${v}" class="${cur === v ? "active" : ""}">${l}</button>`).join("")}</div>`;
    box.innerHTML = `
      ${recent.recent.length ? `<div class="section-head"><h2>Recent — last 7 days</h2></div>
        <div class="cards">${recent.recent.map(p => `<div class="recent-wrap">${planCard(p)}
          <div class="recent-meta">👀 ${p.seen}/${p.invited} saw it · ✅ ${p.came} were there · ❤️ ${p.likes}
            <span class="row">
              <button class="ghost" data-recent-checkin="${esc(p.code)}" type="button">I was there</button>
              <button class="ghost" data-recent-repeat="${esc(p.code)}" type="button">Repeat</button>
              <button class="ghost" data-recent-hide="${esc(p.code)}" type="button">Delete</button>
            </span></div></div>`).join("")}</div>` : ""}
      <div class="section-head"><h2>🏆 TOP</h2></div>
      ${seg("gram-period", gramPeriod, [["day","Day"],["week","Week"],["month","Month"],["all","All time"]])}
      ${seg("gram-vis", gramVis, [["public","🌍 Public"],["private","🔒 Private"]])}
      <div class="chips static">${["", ...CATS.map(c => c[0])].map(c =>
        `<button type="button" class="chip ${gramCat === c ? "active" : ""}" data-gram-cat="${c}">${c ? esc(catById(c).label) : "✨ All categories"}</button>`).join("")}</div>
      ${gram.plans.length ? `<div class="gram-grid">${gram.plans.map((p, i) => {
        const c = coverOf(p);
        const photo = p.photos?.[0]?.photo_url || p.cover_url;
        return `<article class="gram-card">
          <a href="?p=${esc(p.code)}" class="gram-art" style="background:${c.grad}">
            ${photo ? `<img class="cover-img" src="${esc(imgSrc(photo))}" alt="" loading="lazy">` : ""}
            <span class="cat-emoji">${c.emoji}</span>
            ${i < 3 && p.likes > 0 ? `<span class="gram-rank">#${i + 1}</span>` : ""}
          </a>
          <div class="gram-body">
            <b>${esc(p.title)}</b>
            <span class="muted small">${esc(fmtDate(p.starts_at))}${p.place_name ? " · 📍 " + esc(p.place_name) : ""}</span>
            <span class="muted small">by ${personLink(p.creator_name, p.creator_user_id)} · ${p.counts.in} were in</span>
            ${p.photos?.length ? `<span class="muted small">📸 ${p.photos.length} photo${p.photos.length > 1 ? "s" : ""}${p.photos[0].caption ? " — " + esc(p.photos[0].caption) : ""}</span>` : ""}
            <button class="like-btn ${p.liked_by_me ? "liked" : ""}" data-like="${esc(p.code)}" type="button">
              ${p.liked_by_me ? "❤️" : "🤍"} ${p.likes}</button>
          </div></article>`;
      }).join("")}</div>`
      : `<div class="empty"><span class="mascot-slot" data-mascot="64"></span><b>No finished plans here yet</b>
         ${gramVis === "private" && !me ? "Log in for your private PlanGram."
           : "Plans land here after they happen. Go make one happen, then come back for the glory."}
         <br><br><button class="primary" type="button" data-nav="create">＋ Make a plan</button></div>`}`;
    paintMascots();
    box.querySelectorAll("[data-gram-period]").forEach(b => b.onclick = () => { gramPeriod = b.dataset.gramPeriod; loadPlangram(); });
    box.querySelectorAll("[data-gram-vis]").forEach(b => b.onclick = () => {
      if (b.dataset.gramVis === "private" && !me) return flash("Log in for your private PlanGram.", true);
      gramVis = b.dataset.gramVis; loadPlangram();
    });
    box.querySelectorAll("[data-gram-cat]").forEach(b => b.onclick = () => { gramCat = b.dataset.gramCat; loadPlangram(); });
    box.querySelectorAll("[data-like]").forEach(b => b.onclick = async () => {
      if (!me) return flash("Log in to like PlanGram posts.", true);
      try { await api(`plans/${b.dataset.like}/like`, { method: "POST", body: "{}" }); loadPlangram(); }
      catch (e) { flash(e.message, true); }
    });
    box.querySelectorAll("[data-recent-checkin]").forEach(b => b.onclick = async () => {
      try { await api(`plans/${b.dataset.recentCheckin}/checkin`, { method: "POST", body: "{}" });
        flash("✅ Marked: you were there."); loadPlangram(); } catch (e) { flash(e.message, true); }
    });
    box.querySelectorAll("[data-recent-repeat]").forEach(b => b.onclick = async () => {
      try { const r = await api(`plans/${b.dataset.recentRepeat}/repeat`, { method: "POST", body: "{}" });
        flash("Repeated for next week — open it from My plans."); location.search = "?p=" + r.plan.code; }
      catch (e) { flash(e.message, true); }
    });
    box.querySelectorAll("[data-recent-hide]").forEach(b => b.onclick = async () => {
      if (!confirm("Remove this from your Recent and PlanGram? (Others still see theirs.)")) return;
      await api(`plans/${b.dataset.recentHide}/hide`, { method: "POST", body: "{}" });
      loadPlangram();
    });
  } catch (e) { box.innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
}

/* ---- plan detail v5: chat, location, recent actions ---- */
let chatReplyTo = null, locWatch = null;
async function initPlanV5(code, d) {
  document.querySelectorAll("[data-add-friend]").forEach(b => b.onclick = async () => {
    b.disabled = true; b.textContent = "Sending…";
    try {
      const r = await api("friends/request", { method: "POST",
        body: JSON.stringify({ user_id: Number(b.dataset.addFriend), plan_code: code }) });
      b.textContent = r.status === "already_friends" ? "Friends ✓" : "Request sent";
      flash(r.status === "already_friends" ? "Already friends." :
        "Friend request sent — they'll see it in notifications and Friends.");
      if (r.direction === "incoming") { b.disabled = false; b.textContent = "Answer request";
        b.onclick = () => show("friends"); }
    } catch (e) { b.disabled = false; b.textContent = "＋ Add friend"; flash(e.message, true); }
  });
  const p = d.plan;
  const chatCard = $("#planChatCard"), locCard = $("#planLocCard"), gramCard = $("#planGramCard");
  const rep = $("#reportPlan");
  if (rep) rep.onclick = async () => {
    const reason = prompt("Report this plan — what's wrong? (optional)") ?? null;
    if (reason === null) return;
    try { await api(`plans/${code}/report`, { method: "POST", body: JSON.stringify({ reason }) });
      flash("Reported. Thanks — we'll take a look."); }
    catch (e) { flash(e.message, true); }
  };
  const blk = $("#blockOrganizer");
  if (blk) blk.onclick = async () => {
    if (!confirm("Block the organizer? They can't friend-request you and you stop being friends.")) return;
    try { await api(`users/${d.plan.creator_user_id}/block`, { method: "POST", body: "{}" });
      flash("Blocked."); await refreshMe(); }
    catch (e) { flash(e.message, true); }
  };
  if (gramCard) {
    gramCard.innerHTML = `<h2>📸 PlanGram</h2>
      ${d.photos?.length ? `<div class="gram-photos">${d.photos.map(ph =>
        `<figure><img src="${esc(imgSrc(ph.photo_url))}" alt="" loading="lazy">
         <figcaption>${esc(ph.name)}${ph.caption ? " — " + esc(ph.caption) : ""}</figcaption></figure>`).join("")}</div>`
        : `<p class="muted">${d.finished ? "No photos yet. Add the proof it happened." : "After the plan, photos land here and on PlanGram."}</p>`}
      <div class="row">
        <button class="like-btn ${d.liked_by_me ? "liked" : ""}" id="planLike" type="button">${d.liked_by_me ? "❤️" : "🤍"} ${d.likes || 0}</button>
        ${d.finished ? `<button class="ghost" id="planCheckin" type="button">✅ I was there</button>
        <button class="ghost" id="planRepeat" type="button">🔁 Repeat plan</button>` : ""}
      </div>
      ${d.viewer.is_member ? `<label class="field"><span>Add a photo (URL or upload)</span>
        <input id="gramPhotoUrl" maxlength="500" placeholder="https://…"></label>
        <div class="row"><label class="ghost file-btn">📷 Upload photo
          <input type="file" id="gramPhotoUpload" accept="image/*" hidden></label>
          <input id="gramCaption" maxlength="300" placeholder="Caption (optional)" style="flex:1">
          <button class="primary" id="gramPhotoBtn" type="button">Post photo</button></div>` : ""}`;
    const like = $("#planLike");
    if (like) like.onclick = async () => {
      if (!me) return flash("Log in to like.", true);
      try { await api(`plans/${code}/like`, { method: "POST", body: "{}" }); openPlan(code); }
      catch (e) { flash(e.message, true); }
    };
    const ci = $("#planCheckin");
    if (ci) ci.onclick = async () => {
      try { await api(`plans/${code}/checkin`, { method: "POST",
          body: JSON.stringify({ name: me ? me.name : store.get("name", "") }) });
        flash("✅ You were there. History remembers."); openPlan(code); }
      catch (e) { flash(e.message, true); }
    };
    const rp = $("#planRepeat");
    if (rp) rp.onclick = async () => {
      try { const r = await api(`plans/${code}/repeat`, { method: "POST", headers: creatorHeaders(code), body: "{}" });
        const tokens = store.get("tokens", {}); tokens[r.plan.code] = r.creator_token; store.set("tokens", tokens);
        location.search = "?p=" + r.plan.code; }
      catch (e) { flash(e.message, true); }
    };
    const up = $("#gramPhotoUpload");
    if (up) up.onchange = async () => {
      if (!up.files[0]) return;
      try { const url = await uploadImage(up.files[0]); $("#gramPhotoUrl").value = url;
        flash("Photo uploaded — hit Post photo."); }
      catch (e) { flash(e.message, true); }
    };
    const pb = $("#gramPhotoBtn");
    if (pb) pb.onclick = async () => {
      try { await api(`plans/${code}/plangram-photo`, { method: "POST", body: JSON.stringify({
          photo_url: $("#gramPhotoUrl").value, caption: $("#gramCaption").value }) });
        flash("📸 On PlanGram."); openPlan(code); }
      catch (e) { flash(e.message, true); }
    };
  }
  if (chatCard) {
    if (!d.viewer.is_member) {
      chatCard.innerHTML = `<h2>💬 Plan chat</h2><p class="muted">Chat is for the organizer,
        invited friends and people who are <b>in</b>. ${me ? "Tap I'm in (or get approved) and the chat opens."
        : "Log in and join to chat — answering the link itself never needs an account."}</p>`;
    } else {
      chatCard.innerHTML = `<h2>💬 Plan chat</h2><div class="chat-box" id="planChatBox">
        <p class="muted">Loading…</p></div>
        <p class="muted small" id="chatReplyHint" hidden></p>
        <div class="chat-send"><input id="planChatInput" maxlength="1000" placeholder="Message the plan…">
        <button class="primary" id="planChatSend" type="button">Send</button></div>`;
      const renderChat = async () => {
        try {
          const data = await api(`plans/${code}/chat`, { headers: creatorHeaders(code) });
          const byId = Object.fromEntries(data.messages.map(m => [m.id, m]));
          $("#planChatBox").innerHTML = data.messages.length ? data.messages.map(m => `
            <div class="chat-msg ${me && m.user_id === me.id ? "mine" : ""}">${avatar(m.name, "", m)}
              <div><b>${personLink(m.name, m.user_id)}</b>
              <span class="muted small">${esc(fmtDate(m.created_at))}</span>
              ${m.reply_to_id && byId[m.reply_to_id] ? `<div class="chat-quote">↩ ${esc(byId[m.reply_to_id].name)}: ${esc(byId[m.reply_to_id].body.slice(0, 80))}</div>` : ""}
              <div>${esc(m.body)}</div>
              <div class="chat-meta">
                ${m.reactions.map(r => `<span class="reaction">${r.emoji} ${r.count}</span>`).join("")}
                ${["❤️","😂","👍","🔥"].map(e =>
                  `<button type="button" class="react-btn" data-react="${m.id}:${e}" aria-label="React ${e}">${e}</button>`).join("")}
                <button type="button" class="react-btn" data-reply="${m.id}">↩ Reply</button>
                ${m.seen_by.length ? `<span class="muted small">Seen by ${esc(m.seen_by.join(", "))}</span>` : ""}
              </div></div></div>`).join("")
            : `<p class="muted">No messages yet. “Hei, ok mulle sobib 14:10” energy, please.</p>`;
          const box = $("#planChatBox"); box.scrollTop = box.scrollHeight;
          box.querySelectorAll("[data-react]").forEach(b => b.onclick = async () => {
            const [mid, emoji] = b.dataset.react.split(":");
            await api(`plans/${code}/chat/${mid}/react`, { method: "POST",
              body: JSON.stringify({ emoji }) });
            renderChat();
          });
          box.querySelectorAll("[data-reply]").forEach(b => b.onclick = () => {
            chatReplyTo = Number(b.dataset.reply);
            const hint = $("#chatReplyHint");
            hint.hidden = false;
            hint.textContent = "Replying to " + (byId[chatReplyTo]?.name || "message") + " — tap Send. (Tap again to cancel)";
            hint.onclick = () => { chatReplyTo = null; hint.hidden = true; };
            $("#planChatInput").focus();
          });
        } catch (e) { $("#planChatBox").innerHTML = `<p class="muted">${esc(e.message)}</p>`; }
      };
      renderChat();
      const send = async () => {
        const input = $("#planChatInput");
        if (!input.value.trim()) return;
        try {
          await api(`plans/${code}/chat`, { method: "POST", headers: creatorHeaders(code),
            body: JSON.stringify({ body: input.value, reply_to_id: chatReplyTo }) });
          input.value = ""; chatReplyTo = null; $("#chatReplyHint").hidden = true;
          renderChat();
        } catch (e) { flash(e.message, true); }
      };
      $("#planChatSend").onclick = send;
      $("#planChatInput").onkeydown = e => { if (e.key === "Enter") send(); };
    }
  }
  if (locCard) {
    if (!d.viewer.is_member) {
      locCard.innerHTML = `<h2>📍 Live location</h2><p class="muted">Members who opt in can share
        their live pin during the plan. Join the plan to see or share — nobody is tracked by default, ever.</p>`;
    } else {
      locCard.innerHTML = `<h2>📍 Live location <span class="badge">opt-in</span></h2>
        <p class="muted small">Only if you tap share: plan members see your pin from 2h before the plan
        until it ends, then it auto-deletes. Stop anytime. No background tracking — your phone sends
        a pin only while this page is open and sharing is on.</p>
        <div id="locMap" class="map small" hidden></div>
        <div id="locList"><p class="muted">Checking who's sharing…</p></div>
        <div class="row">
          <button class="primary" id="locShare" type="button">📍 Share my live location</button>
          <button class="ghost" id="locStop" type="button" hidden>Stop sharing</button>
          <button class="ghost" id="locRefresh" type="button">Refresh pins</button>
        </div>`;
      let locMap = null;
      const renderLoc = async () => {
        try {
          const data = await api(`plans/${code}/location`, { headers: creatorHeaders(code) });
          $("#locStop").hidden = !data.sharing;
          $("#locShare").hidden = data.sharing;
          $("#locList").innerHTML = data.shares.length ? data.shares.map(s =>
            `<div class="person"><span class="who">${avatar(s.name, "", s)}<span>
              ${personLink(s.name, s.user_id)}${s.label ? " · " + esc(s.label) : ""}
              <br><span class="muted small">updated ${esc(fmtDate(s.updated_at))} · expires ${esc(fmtDate(s.expires_at))}</span>
              </span></span>
              <a class="ghost" target="_blank" rel="noopener"
                 href="https://www.openstreetmap.org/?mlat=${s.lat}&mlon=${s.lng}#map=16/${s.lat}/${s.lng}">Directions</a></div>`).join("")
            : `<p class="muted">Nobody is sharing right now.</p>`;
          if (data.shares.length && typeof L !== "undefined") {
            const el = $("#locMap"); el.hidden = false;
            if (!locMap) locMap = baseMap("locMap", [data.shares[0].lat, data.shares[0].lng], 14);
            locMap.eachLayer(l => { if (l instanceof L.Marker) locMap.removeLayer(l); });
            for (const s of data.shares)
              L.marker([s.lat, s.lng]).addTo(locMap).bindPopup(esc(s.name));
            locMap.fitBounds(data.shares.map(s => [s.lat, s.lng]), { padding: [30, 30], maxZoom: 15 });
            setTimeout(() => locMap.invalidateSize(), 60);
          }
        } catch (e) { $("#locList").innerHTML = `<p class="muted">${esc(e.message)}</p>`; }
      };
      renderLoc();
      $("#locRefresh").onclick = renderLoc;
      $("#locShare").onclick = () => {
        if (!navigator.geolocation) return flash("This browser has no location support.", true);
        const push = pos => api(`plans/${code}/location`, { method: "POST",
          headers: creatorHeaders(code),
          body: JSON.stringify({ lat: pos.coords.latitude, lng: pos.coords.longitude }) })
          .then(() => { flash("📍 Sharing with plan members until the plan ends."); renderLoc(); })
          .catch(e => flash(e.message, true));
        navigator.geolocation.getCurrentPosition(push,
          () => flash("Location permission denied — nothing shared.", true), { timeout: 10000 });
        if (locWatch) navigator.geolocation.clearWatch(locWatch);
        locWatch = navigator.geolocation.watchPosition(push, () => {},
          { enableHighAccuracy: false, maximumAge: 60000 });
      };
      $("#locStop").onclick = async () => {
        if (locWatch) { navigator.geolocation.clearWatch(locWatch); locWatch = null; }
        await api(`plans/${code}/location/stop`, { method: "POST", body: "{}" });
        flash("Location sharing stopped and pin deleted."); renderLoc();
      };
    }
  }
}

async function loadFriendRequests() {
  const box = $("#friendRequests"); if (!box || !me) return;
  try {
    const d = await api("friends/requests");
    const row = (r, actions) => `<div class="person"><span class="who">${avatar(r.user.name, "", r.user)}
      <span>${personLink(r.user.name, r.user.id)}${r.plan_code ? `<br><span class="muted small">from an event you were both in</span>` : ""}</span></span>
      <span class="row" style="margin:0">${actions}</span></div>`;
    box.innerHTML =
      (d.incoming.length ? `<h3>Friend requests (${d.incoming.length})</h3><div class="people">` +
        d.incoming.map(r => row(r,
          `<button class="primary friend-btn" type="button" data-fr-accept="${r.id}">Accept</button>
           <button class="ghost friend-btn" type="button" data-fr-decline="${r.id}">Decline</button>`)).join("") + "</div>" : "") +
      (d.outgoing.length ? `<h3>Sent requests</h3><div class="people">` +
        d.outgoing.map(r => row(r,
          `<span class="muted small">Pending</span>
           <button class="ghost friend-btn" type="button" data-fr-cancel="${r.id}">Cancel</button>`)).join("") + "</div>" : "");
    const act = async (id, action, msg) => {
      try { await api(`friends/requests/${id}/${action}`, { method: "POST", body: "{}" });
        flash(msg); await refreshMe(); renderFriends();
      } catch (e) { flash(e.message, true); }
    };
    box.querySelectorAll("[data-fr-accept]").forEach(b =>
      b.onclick = () => act(b.dataset.frAccept, "accept", "Friends now 🎉"));
    box.querySelectorAll("[data-fr-decline]").forEach(b =>
      b.onclick = () => act(b.dataset.frDecline, "decline", "Request declined."));
    box.querySelectorAll("[data-fr-cancel]").forEach(b =>
      b.onclick = () => act(b.dataset.frCancel, "cancel", "Request cancelled."));
  } catch (e) { box.innerHTML = ""; }
}

/* ================= plan-creation wizard: When -> Category -> Subtype -> Where+who -> Details ================= */
const TAXONOMY = [
  ["dating", "💘", "Dating", true, [
    ["coffee-date","☕","Coffee date",1],["dinner-date","🍽️","Dinner date",2],
    ["walk-date","🚶","Walk date",1.5],["activity-date","🎯","Activity date",2],
    ["blind-date","🙈","Blind date",2],["double-date","👫","Double date",2],
    ["speed-dating","⚡","Speed dating",2],["casual","😎","Casual",2],
    ["serious","💍","Serious",2],["one-night-stand","🌙","One-night stand",3]]],
  ["food-drink", "🍽️", "Food & Drink", false, [
    ["breakfast","🍳","Breakfast",1],["brunch","🥐","Brunch",1.5],["lunch","🥗","Lunch",1],
    ["dinner","🍝","Dinner",2],["coffee","☕","Coffee",1],["beer","🍺","Beer",2],
    ["wine","🍷","Wine",2],["cocktails","🍸","Cocktails",2],["dessert","🍰","Dessert",1],
    ["tasting","🧀","Tasting",2]]],
  ["free-time", "🎉", "Free Time", false, [
    ["sauna-spa","🧖","Sauna & Spa",3],["cinema","🎬","Cinema",2.5],["concert","🎵","Concert",3],
    ["festival","🎪","Festival",6],["theatre","🎭","Theatre",2.5],["museum","🏛️","Museum",2],
    ["bowling","🎳","Bowling",2],["pool","🎱","Pool / Billiards",2],
    ["board-games","🎲","Board games",3],["video-games","🎮","Video games",3],
    ["paintball","🔫","Paintball",3],["karaoke","🎤","Karaoke",3],["beach","🏖️","Beach",4],
    ["picnic-grill","🧺","Picnic & Grill",3],["shopping","🛍️","Shopping",2],
    ["movie-night","🍿","Movie night",3],["chill","😌","Chill",2]]],
  ["nightlife", "🌙", "Nightlife", true, [
    ["bar","🍺","Bar",3],["lounge","🛋️","Lounge",3],["nightclub","🪩","Nightclub",4],
    ["karaoke","🎤","Karaoke",3],["girls-night","💃","Girls night",4],
    ["boys-night","🕺","Boys night",4],["dancing","💃","Dancing",3]]],
  ["sport", "🏃", "Sport", false, [
    ["gym-weights","🏋️","Gym & Weights",1.5],["running","🏃","Running",1],
    ["walking","🚶","Walking",1.5],["cycling","🚴","Cycling",2],["swimming","🏊","Swimming",1.5],
    ["yoga-pilates","🧘","Yoga & Pilates",1],["crossfit","💪","CrossFit",1],
    ["boxing-kickboxing","🥊","Boxing & Kickboxing",1.5],["football","⚽","Football",2],
    ["basketball","🏀","Basketball",2],["volleyball","🏐","Volleyball",2],
    ["beach-volleyball","🏖️","Beach volleyball",2],["tennis-padel","🎾","Tennis & Padel",1.5],
    ["table-tennis","🏓","Table tennis",1.5],["golf","⛳","Golf",4],["disc-golf","🥏","Disc golf",2],
    ["ice-skating","⛸️","Ice skating",2],["skateboarding","🛹","Skateboarding",2],
    ["ski-snowboard","🎿","Ski & Snowboard",6],["surf-wake-wind","🏄","Surf / Wake / Wind",3],
    ["horse-riding","🐴","Horse riding",2],["motocross-motorcycling","🏍️","Motocross & Motorcycling",3],
    ["skydiving","🪂","Skydiving",4]]],
  ["travel", "✈️", "Travel", false, [
    ["day-trip","🚌","Day trip",8],["road-trip","🚗","Road trip",12],
    ["weekend-getaway","🧳","Weekend getaway",24],["hotel-spa","🏨","Hotel & Spa",24],
    ["backpacking","🎒","Backpacking",24],["hiking","🥾","Hiking",5],["beach-trip","🏖️","Beach trip",8]]],
  ["other", "✨", "Other / Custom", false, []],
];
const ADULT_SUBS = ["one-night-stand","beer","wine","cocktails","bar","lounge","nightclub","girls-night","boys-night"];
const subLabel = id => {
  for (const [, , , , subs] of TAXONOMY) { const s = subs.find(x => x[0] === id); if (s) return s[2]; }
  return String(id || "").replace(/-/g, " ");
};
const isAdult = () => !!(me && me.age >= 18);
let wizStep = 1, wizWhen = "", wizTime = 19, wizShowAllSubs = false, wizSubQuery = "";
const WIZ_TITLES = ["When?", "What kind of plan?", "Pick the exact thing", "Where & who?", "Details & create"];
function wizSetStart() {
  const d = new Date(); d.setSeconds(0, 0);
  if (wizWhen === "tonight") { d.setHours(Math.max(wizTime, 20), 0); if (d < new Date()) d.setDate(d.getDate() + 1); }
  else if (wizWhen === "tomorrow") { d.setDate(d.getDate() + 1); d.setHours(wizTime, 0); }
  else if (wizWhen === "weekend") {
    const add = ((6 - d.getDay()) + 7) % 7 || 7; d.setDate(d.getDate() + add); d.setHours(wizTime, 0);
  } else if (wizWhen === "flexible") { d.setDate(d.getDate() + 2); d.setHours(wizTime, 0); }
  else { d.setHours(wizTime, 0); if (d < new Date()) d.setHours(d.getHours() + 2); }
  const input = document.querySelector('[name="starts_at"]');
  if (input && wizWhen !== "pick")
    input.value = new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}
function wizCard(active, attrs, emoji, label, sub = "") {
  return `<button type="button" class="wiz-card ${active ? "active" : ""}" ${attrs}>
    <span class="wiz-emoji">${emoji}</span><b>${esc(label)}</b>${sub ? `<small>${esc(sub)}</small>` : ""}</button>`;
}
function renderWizard() {
  const body = $("#wizBody"); if (!body) return;
  $("#wizBar").style.width = (wizStep / 5 * 100) + "%";
  $("#wizStepLabel").textContent = `Step ${wizStep} of 5 — ${WIZ_TITLES[wizStep - 1]}`;
  $("#wizBack").disabled = wizStep === 1;
  $("#wizNext").textContent = wizStep === 5 ? "Review below ↓" : "Next →";
  $("#wizSkip").hidden = wizStep === 5;
  $("#createForm").hidden = wizStep !== 5;
  if (wizStep === 1) {
    const opts = [["today","☀️","Today"],["tonight","🌙","Tonight"],["tomorrow","🌅","Tomorrow"],
      ["weekend","🎉","Weekend"],["pick","📅","Pick a time"],["flexible","🤷","Flexible"]];
    body.innerHTML = `<h3 class="wiz-q">When?</h3><div class="wiz-grid">
      ${opts.map(([id, e, l]) => wizCard(wizWhen === id, `data-when="${id}"`, e, l)).join("")}</div>
      <h4>Time of day</h4><div class="row">
      ${[[10,"Morning 10:00"],[12,"Lunch 12:00"],[15,"Afternoon 15:00"],[19,"Evening 19:00"],[21,"Night 21:00"]]
        .map(([h, l]) => `<button type="button" class="chip-btn ${wizTime === h ? "active" : ""}" data-wiztime="${h}">${l}</button>`).join("")}
      </div>${wizWhen === "pick" ? `<label class="field"><span>Exact date & time</span>
        <input type="datetime-local" id="wizPick"></label>` : ""}
      ${wizWhen === "flexible" ? `<p class="muted small">We'll put a placeholder time — say "flexible" in the note and agree in chat.</p>` : ""}`;
    body.querySelectorAll("[data-when]").forEach(b => b.onclick = () => {
      wizWhen = b.dataset.when; wizSetStart(); renderWizard();
      if (wizWhen !== "pick") setTimeout(() => { wizStep = 2; renderWizard(); }, 180);
    });
    body.querySelectorAll("[data-wiztime]").forEach(b => b.onclick = () => {
      wizTime = Number(b.dataset.wiztime); wizSetStart(); renderWizard();
    });
    const pick = $("#wizPick");
    if (pick) pick.onchange = () => {
      document.querySelector('[name="starts_at"]').value = pick.value;
    };
  } else if (wizStep === 2) {
    body.innerHTML = `<h3 class="wiz-q">What kind of plan?</h3><div class="wiz-grid">
      ${TAXONOMY.map(([id, e, l, adult]) => wizCard(selectedCat === id, `data-wizcat="${id}"`, e, l,
        adult ? "18+" : "")).join("")}</div>
      <p class="muted small">Dating & nightlife are 18+ — you need an account with your age (18+) in Profile.</p>`;
    body.querySelectorAll("[data-wizcat]").forEach(b => b.onclick = () => {
      const cat = TAXONOMY.find(c => c[0] === b.dataset.wizcat);
      if (cat[3] && !isAdult()) {
        flash(me ? "18+ only: add your age (18+) in Profile → Your public profile first."
                 : "18+ only: log in and add your age (18+) in Profile first.", true);
        if (!me) show("auth");
        return;
      }
      selectedCat = cat[0]; selectedSub = ""; wizShowAllSubs = false; wizSubQuery = "";
      if (cat[0] === "dating")
        document.querySelector('[name="visibility"][value="private"]').checked = true;
      renderPickers(); wizStep = 3; renderWizard();
    });
  } else if (wizStep === 3) {
    const cat = TAXONOMY.find(c => c[0] === selectedCat) || TAXONOMY[6];
    const q = wizSubQuery.toLowerCase();
    let subs = cat[4].filter(s => !q || s[2].toLowerCase().includes(q));
    const shown = wizShowAllSubs || q ? subs : subs.slice(0, 8);
    body.innerHTML = `<h3 class="wiz-q">${cat[1]} ${esc(cat[2])} — pick the exact thing</h3>
      ${cat[4].length > 8 ? `<label class="field"><span>Search</span>
        <input id="wizSubSearch" placeholder="e.g. gym, sauna, blind…" value="${esc(wizSubQuery)}" autocomplete="off"></label>` : ""}
      <div class="wiz-grid">${shown.map(([id, e, l]) =>
        wizCard(selectedSub === id, `data-wizsub="${id}"`, e, l, ADULT_SUBS.includes(id) ? "18+" : "")).join("")}
      </div>
      ${!wizShowAllSubs && !q && subs.length > 8 ?
        `<button type="button" class="ghost" id="wizMoreSubs">Show all ${subs.length} ↓</button>` : ""}
      <label class="field"><span>…or write your own</span>
        <input id="wizCustomSub" placeholder="Custom idea" autocomplete="off"></label>`;
    const search = $("#wizSubSearch");
    if (search) search.oninput = () => { wizSubQuery = search.value; renderWizard();
      const s2 = $("#wizSubSearch"); s2.focus(); s2.setSelectionRange(s2.value.length, s2.value.length); };
    const more = $("#wizMoreSubs"); if (more) more.onclick = () => { wizShowAllSubs = true; renderWizard(); };
    body.querySelectorAll("[data-wizsub]").forEach(b => b.onclick = () => {
      const sub = cat[4].find(s => s[0] === b.dataset.wizsub);
      if (ADULT_SUBS.includes(sub[0]) && !isAdult()) {
        flash("18+ only: add your age (18+) in Profile first.", true); return;
      }
      selectedSub = sub[0];
      const title = document.querySelector('[name="title"]');
      if (title) title.value = sub[2];
      const dur = $("#durationRange");
      if (dur) { dur.value = Math.min(12, sub[3]); dur.dispatchEvent(new Event("input")); }
      wizStep = 4; renderWizard();
    });
    const custom = $("#wizCustomSub");
    if (custom) custom.onchange = () => {
      const v = custom.value.trim(); if (!v) return;
      selectedSub = v.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60);
      document.querySelector('[name="title"]').value = v;
      wizStep = 4; renderWizard();
    };
  } else if (wizStep === 4) {
    const vis = document.querySelector('[name="visibility"]:checked')?.value || "private";
    const cap = document.querySelector('[name="capacity"]')?.value || "";
    body.innerHTML = `<h3 class="wiz-q">Where & who?</h3>
      <label class="field"><span>Where? (optional — map pin in next step)</span>
        <input id="wizPlace" placeholder="Place name or area" autocomplete="off"
          value="${esc(document.querySelector('[name="place_name"]')?.value || "")}"></label>
      <h4>Who can see it?</h4><div class="wiz-grid two">
        ${wizCard(vis === "private", 'data-wizvis="private"', "🔒", "Private", "Link / invited only")}
        ${wizCard(vis === "public", 'data-wizvis="public"', "🌍", "Public", "On map, request to join")}
      </div>
      <h4>Max people</h4><div class="row">
        ${[["2","2"],["4","4"],["6","6"],["10","10"],["","No limit"]].map(([v, l]) =>
          `<button type="button" class="chip-btn ${String(cap) === v ? "active" : ""}" data-wizcap="${v}">${l}</button>`).join("")}
      </div>`;
    $("#wizPlace").oninput = e => document.querySelector('[name="place_name"]').value = e.target.value;
    body.querySelectorAll("[data-wizvis]").forEach(b => b.onclick = () => {
      document.querySelector(`[name="visibility"][value="${b.dataset.wizvis}"]`).checked = true;
      renderWizard();
    });
    body.querySelectorAll("[data-wizcap]").forEach(b => b.onclick = () => {
      const capInput = $("#capacityInput"); capInput.value = b.dataset.wizcap;
      capInput.dispatchEvent(new Event("input")); renderWizard();
    });
  } else {
    const title = document.querySelector('[name="title"]')?.value || "Your plan";
    const starts = document.querySelector('[name="starts_at"]')?.value;
    body.innerHTML = `<h3 class="wiz-q">Details & create</h3>
      <div class="wiz-summary">
        <span class="badge">${esc(subLabel(selectedSub) || selectedCat || "Plan")}</span>
        <b>${esc(title)}</b>
        <span class="muted">${starts ? esc(fmtDate(new Date(starts).toISOString())) : "Pick a time below"}</span>
      </div>
      <p class="muted small">Everything below is editable — title, exact time, pin, cover, note, invites. Then hit Create.</p>`;
  }
}
$("#wizBack").onclick = () => { if (wizStep > 1) { wizStep--; renderWizard(); } };
$("#wizSkip").onclick = () => { wizStep = Math.min(5, wizStep + 1); renderWizard(); };
$("#wizNext").onclick = () => {
  if (wizStep === 1 && !wizWhen) { wizWhen = "today"; wizSetStart(); }
  if (wizStep < 5) { wizStep++; renderWizard(); }
  else $("#createForm").scrollIntoView({ behavior: "smooth" });
};
renderWizard();

/* ---- Miro-simple Plan top: Make | Join | Active + category scroll row ---- */
let joinCatFilter = "all";
const PLAN_TOP_CATS = [["all","✨","All"],["dating","💘","Dating"],["food-drink","🍽️","Food & Drink"],
  ["free-time","🎉","Free Time"],["nightlife","🌙","Nightlife"],["sport","🏃","Sport & Fitness"],
  ["travel","✈️","Travel"],["other","✨","Other"]];
function renderPlanTop() {
  const mode = currentView === "create" ? "make" : currentView === "mine" ? "active" : "join";
  const activeCat = mode === "make" ? (selectedCat || "all") : joinCatFilter;
  document.querySelectorAll("[data-plan-top]").forEach(el => {
    el.innerHTML = `<div class="plan-seg" role="tablist">
        <button type="button" data-plan-mode="make" class="${mode === "make" ? "active" : ""}">Make a plan</button>
        <button type="button" data-plan-mode="join" class="${mode === "join" ? "active" : ""}">Join plans</button>
        <button type="button" data-plan-mode="active" class="${mode === "active" ? "active" : ""}">Active</button>
      </div>
      <div class="plan-cat-row" role="tablist" aria-label="Categories">
        ${PLAN_TOP_CATS.map(([id, e, l]) =>
          `<button type="button" class="plan-cat ${activeCat === id ? "active" : ""}" data-plan-cat="${id}">${e} ${l}</button>`).join("")}
      </div>`;
    el.querySelectorAll("[data-plan-mode]").forEach(b => b.onclick = () => {
      if (b.dataset.planMode === "make") { show("create"); }
      else if (b.dataset.planMode === "join") { show("discover"); }
      else show("mine");
      renderPlanTop();
    });
    el.querySelectorAll("[data-plan-cat]").forEach(b => b.onclick = () => {
      const cat = b.dataset.planCat;
      if (currentView === "create") {
        if (cat === "all") { wizStep = 2; renderWizard(); renderPlanTop(); return; }
        const tax = TAXONOMY.find(c => c[0] === cat);
        if (tax && tax[3] && !isAdult()) {
          flash(me ? "18+ only: add your age (18+) in Profile first."
                   : "18+ only: log in and add your age (18+) in Profile first.", true);
          if (!me) show("auth");
          return;
        }
        selectedCat = cat; selectedSub = ""; wizShowAllSubs = false; wizSubQuery = "";
        if (cat === "dating")
          document.querySelector('[name="visibility"][value="private"]').checked = true;
        renderPickers(); wizStep = 3; renderWizard(); renderPlanTop();
        window.scrollTo({ top: 0, behavior: "smooth" });
      } else {
        joinCatFilter = cat;
        if (currentView !== "discover") show("discover");
        loadDiscover(); renderPlanTop();
      }
    });
  });
}
const _showOrig = show;
show = function (view) { _showOrig(view); renderPlanTop(); };
renderPlanTop();
