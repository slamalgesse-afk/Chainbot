// ترتيب الصفحة الرئيسية. يعيد استخدام العناصر نفسها فلا يتغير منطق اللعبة.
(function () {
  const home = el("startScreen");
  const make = (html) => { const t = document.createElement("template"); t.innerHTML = html.trim(); return t.content.firstChild; };
  const cls = (id, name) => { el(id).className = name; return el(id); };
  const keep = (id, name) => { const hidden = el(id).classList.contains("hidden-screen"); cls(id, name).classList.toggle("hidden-screen", hidden); return el(id); };

  const main = make(`<div class="flex flex-col gap-4">
    <div id="playerCard"><div id="cardAvatar">؟</div>
      <div class="flex-1 min-w-0"><div id="cardName" class="font-black text-lg truncate"></div><div id="cardStats" class="text-xs text-slate-300"></div></div>
      <div id="cardStars" class="rounded-full bg-black/40 px-4 py-2 font-black text-amber-300">★ </div></div>
    <div class="flex justify-center items-center gap-4 mt-2" aria-hidden="true">
      <span class="badge" style="background:#ffd23f">💡</span>
      <span class="badge bell" style="background:#ff5f52">🔔</span>
      <span class="badge" style="background:#2a313c;color:#fff">؟</span></div>
    <h1 class="text-4xl font-black text-white drop-shadow">من يخمن أولاً؟</h1>
    <p class="font-bold">ثلاث تلميحات، اضغط الجرس قبل غيرك واكتب الكلمة.</p>
    <button type="button" id="goOnline" class="pill dark">العب أونلاين</button>
    <div id="tiles" class="grid grid-cols-3 gap-3">
      <button type="button" id="boardBtn" class="tile"><b>🏆</b>التصنيف</button></div></div>`);
  const online = make(`<div class="hidden-screen flex flex-col gap-3"><h2 class="text-4xl font-black text-white">أونلاين</h2></div>`);
  const board = make(`<div id="boardBox" class="box hidden-screen fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"><div class="board w-full max-w-sm p-4 flex flex-col gap-3 text-center"><button type="button" class="shut text-sm font-bold underline cursor-pointer">رجوع</button></div></div>`);

  // لوحة الصدارة داخل نافذة
  const boardCard = el("leaderboardList").parentElement;
  boardCard.className = "text-right";
  board.firstChild.prepend(boardCard);
  boardCard.querySelector("ol").style.maxHeight = "60vh";
  board.querySelector(".shut").onclick = () => board.classList.add("hidden-screen");
  document.body.appendChild(board);

  const tile = (id, icon, label) => { const b = cls(id, "tile"); b.innerHTML = `<b>${icon}</b>${label}`; return b; };
  main.querySelector("#tiles").append(tile("wheelBtn", "🎡", "عجلة الحظ"), tile("profileBtn", "👤", "بطاقتي"));
  main.querySelector("#cardStars").appendChild(el("sparkBalance"));

  const back = make(`<button type="button" class="font-black underline cursor-pointer mt-2">رجوع</button>`);
  cls("playerNameInput", "field");
  el("playerNameInput").placeholder = "اسمك داخل اللعبة";
  keep("deleteNameBtn", "font-bold underline text-sm cursor-pointer");
  cls("findPlayerBtn", "pill dark").textContent = "ابحث عن لاعب";
  cls("sizeSelect", "field");
  cls("categorySelect", "field");
  const rounds = document.querySelector(".round-choice").parentElement;
  rounds.className = "flex gap-1 rounded-full bg-slate-800 p-1";
  cls("createRoomBtn", "pill red").textContent = "أنشئ غرفة لأصدقائك";
  cls("roomCodeInput", "field uppercase").placeholder = "الكود";
  cls("startGameBtn", "pill blue").textContent = "انضم";
  cls("lobbyError", "font-black text-red-900 min-h-6");
  const join = make(`<div class="flex gap-2"></div>`);
  const joinBtn = el("startGameBtn");
  joinBtn.style.width = "8rem";
  join.append(el("roomCodeInput"), joinBtn);
  online.append(el("playerNameInput"), el("deleteNameBtn"), el("findPlayerBtn"), el("lobbyError"), el("sizeSelect"), el("categorySelect"),
    make(`<div class="font-black text-sm">عدد الجولات</div>`), rounds, el("createRoomBtn"), join, back);

  home.replaceChildren(main, online);
  const show = (isOnline) => { main.classList.toggle("hidden-screen", isOnline); online.classList.toggle("hidden-screen", !isOnline); };
  el("goOnline").onclick = () => show(true);
  back.onclick = () => show(false);
  el("boardBtn").onclick = () => { loadLeaderboard(); board.classList.remove("hidden-screen"); };
  el("profileBtn").onclick = () => (playerProfile.registered ? openProfile() : show(true));
  if (el("roomCodeInput").value) show(true);

  async function refreshCard() {
    const named = playerProfile.registered;
    el("cardName").textContent = named ? playerProfile.name : "لاعب جديد";
    el("cardAvatar").textContent = named ? playerProfile.name[0] : "؟";
    let me = null;
    if (named) { try { me = await db(`players/${clientId}`); } catch (_) {} }
    el("cardStats").textContent = named ? `فزت ${me?.wins || 0} من ${me?.games || 0} مباراة` : "سجل اسمك من «العب أونلاين»";
  }
  const original = loadLeaderboard;
  loadLeaderboard = async function () { refreshCard(); return original(); };
  refreshCard();
})();
