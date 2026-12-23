// المتجر، تغيير الاسم، ونجوم الإعلانات
const ADSENSE_CLIENT = ""; // ضع هنا معرّف ca-pub بعد قبولك في H5 Games Ads
const RENAME_COST = 100;
const PACKS = [[1, 50], [3, 130], [10, 400]];

if (ADSENSE_CLIENT) {
  window.adsbygoogle = window.adsbygoogle || [];
  window.adBreak = window.adConfig = (o) => window.adsbygoogle.push(o);
  const s = document.createElement("script");
  s.async = true; s.crossOrigin = "anonymous";
  s.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${ADSENSE_CLIENT}`;
  document.head.appendChild(s);
}

// النجوم تُضاف فقط إذا شوهد الإعلان كاملاً
function watchAd() {
  if (!window.adBreak) { el("shopMsg").textContent = "الإعلانات غير مفعّلة بعد."; return; }
  window.adBreak({
    type: "reward", name: "stars",
    beforeReward: (show) => show(),
    adViewed: () => { playerProfile.sparks += SPARK_REWARD_PER_AD; savePlayerProfile(); refreshShop(`ربحت ${SPARK_REWARD_PER_AD} نجمة!`); },
    adDismissed: () => refreshShop("لم يكتمل الإعلان."),
    adBreakDone: (info) => { if (info?.breakStatus === "notReady" || info?.breakStatus === "other") refreshShop("لا يوجد إعلان الآن، حاول لاحقاً."); }
  });
}

function refreshShop(msg = "") {
  el("shopBalance").textContent = `★ ${playerProfile.sparks} نجمة · عندك ${playerProfile.hints || 0} تلميح`;
  el("shopMsg").textContent = msg;
}

function buyHints(count, cost) {
  if (playerProfile.sparks < cost) return refreshShop("نجومك لا تكفي.");
  playerProfile.sparks -= cost;
  playerProfile.hints = (playerProfile.hints || 0) + count;
  savePlayerProfile();
  refreshShop("تم الشراء!");
}

async function renamePlayer() {
  const msg = el("renameMsg"), old = playerProfile.name;
  const name = el("renameInput").value.trim().replace(/[<>]/g, "").slice(0, 16);
  const key = nameKey(name), oldKey = nameKey(old);
  if (key.length < 2 || name === old) { msg.textContent = "اكتب اسماً جديداً من حرفين على الأقل."; return; }
  if (playerProfile.sparks < RENAME_COST) { msg.textContent = `تحتاج ${RENAME_COST} نجمة.`; return; }
  if (!confirm(`تغيير الاسم إلى "${name}" مقابل ${RENAME_COST} نجمة؟`)) return;
  const btn = el("renameBtn");
  btn.disabled = true;
  try {
    const path = `names/${encodeURIComponent(key)}`;
    const owner = await db(path);
    if (owner && owner !== clientId) { msg.textContent = "هذا الاسم مأخوذ."; return; }
    if (!owner) await db(path, "PUT", clientId);
    const me = (await db(`players/${clientId}`)) || { points: playerProfile.points, wins: 0, games: 0 };
    // القواعد تمنع تعديل الاسم مباشرة، لذلك يُعاد إنشاء السجل بنفس الإحصائيات
    await db(`players/${clientId}`, "DELETE");
    await db(`players/${clientId}`, "PUT", { ...me, name });
    if (key !== oldKey) await db(`names/${encodeURIComponent(oldKey)}`, "DELETE").catch(() => {});
    playerProfile.name = name;
    playerProfile.sparks -= RENAME_COST;
    savePlayerProfile();
    el("playerNameInput").value = name;
    el("renameInput").value = "";
    msg.textContent = "تم تغيير الاسم!";
    el("profileName").textContent = name;
    el("profileAvatar").textContent = name[0];
    loadLeaderboard();
  } catch (_) {
    msg.textContent = "تعذر التغيير، حاول مرة أخرى.";
  } finally { btn.disabled = false; }
}

(function () {
  const make = (html) => { const t = document.createElement("template"); t.innerHTML = html.trim(); return t.content.firstChild; };
  const shop = make(`<div id="shopBox" class="box hidden-screen fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"><div class="w-full max-w-sm p-4 flex flex-col gap-3 text-center">
    <h2 class="text-2xl font-black">المتجر</h2><p id="shopBalance" class="font-bold"></p><div id="packs" class="flex flex-col gap-2"></div>
    <button type="button" id="adBtn" class="pill">📺 شاهد إعلاناً واربح ${SPARK_REWARD_PER_AD} نجمة</button>
    <p id="shopMsg" class="text-sm font-bold min-h-5"></p><button type="button" class="shut underline font-bold">رجوع</button></div></div>`);
  PACKS.forEach(([count, cost]) => {
    const b = make(`<button type="button" class="pill">💡 ${count} تلميح — ${cost} ★</button>`);
    b.onclick = () => buyHints(count, cost);
    shop.querySelector("#packs").appendChild(b);
  });
  shop.querySelector(".shut").onclick = () => shop.classList.add("hidden-screen");
  shop.querySelector("#adBtn").onclick = watchAd;
  document.body.appendChild(shop);

  const rename = make(`<div class="flex flex-col gap-2 w-full"><input id="renameInput" maxlength="16" placeholder="الاسم الجديد" class="field">
    <button type="button" id="renameBtn" class="pill">غيّر الاسم — ${RENAME_COST} ★</button><p id="renameMsg" class="text-sm font-bold"></p></div>`);
  el("profileStats").after(rename);
  el("renameBtn").onclick = renamePlayer;

  // الشريط السفلي
  const nav = make(`<nav id="bottomNav"></nav>`);
  const closeAll = () => document.querySelectorAll(".box").forEach((b) => b.classList.add("hidden-screen"));
  const home = make(`<button type="button"><b>🏠</b>الرئيسية</button>`);
  const store = make(`<button type="button"><b>🛒</b>المتجر</button>`);
  home.onclick = closeAll;
  store.onclick = () => { closeAll(); refreshShop(); shop.classList.remove("hidden-screen"); };
  nav.append(home, store);
  ["boardBtn", "wheelBtn", "profileBtn"].forEach((id) => {
    const b = el(id), open = b.onclick;
    b.className = "";
    b.onclick = () => { closeAll(); open.call(b); };
    nav.appendChild(b);
  });
  document.body.appendChild(nav);
  el("tiles").remove();

  // زر البحث في الصفحة الرئيسية
  const find = make(`<button type="button" class="pill alt">ابحث عن لاعب</button>`);
  find.onclick = () => { el("goOnline").click(); el("findPlayerBtn").click(); };
  el("goOnline").after(find);
})();
