// غرف من 2 إلى 4 لاعبين. صاحب الغرفة وحده يغير حالة المباراة، والباقون يرسلون الجرس والجواب.
let R = null;
let pendingSize = 2;

const poolFor = (c) => (c && c !== "مختلط" ? wordBank.filter((w) => w.category === c) : wordBank);
const lobbyMsg = (m) => { el("lobbyError").textContent = m; };

async function createRoom(size) {
  initAudio();
  if (R || !(await registerPlayer())) return false;
  const category = el("categorySelect").value || "مختلط";
  if (!poolFor(category).length) { lobbyMsg("لا توجد أسئلة في هذا التصنيف."); return false; }
  const code = "CH" + Math.random().toString(36).slice(2, 7).toUpperCase();
  const rounds = Number(document.querySelector(".round-choice.bg-violet-600")?.dataset.rounds) || 5;
  try {
    await db(`rooms/${code}`, "PUT", { hostId: clientId, size, category, rounds,
      players: { [clientId]: { name: playerProfile.name, joined: Date.now(), t: Date.now() } } });
  } catch (_) { lobbyMsg("تعذر إنشاء الغرفة."); return false; }
  enterRoom(code, true);
  return true;
}

async function joinRoom(code) {
  initAudio();
  code = code.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (R || !code || !(await registerPlayer())) return false;
  try {
    const room = await db(`rooms/${code}`);
    if (!room?.hostId) { lobbyMsg("لم نعثر على غرفة بهذا الرمز."); return false; }
    if (room.g) { lobbyMsg("المباراة بدأت في هذه الغرفة."); return false; }
    if (Object.keys(room.players || {}).length >= room.size) { lobbyMsg("الغرفة ممتلئة."); return false; }
    await db(`rooms/${code}/players/${clientId}`, "PUT", { name: playerProfile.name, joined: Date.now(), t: Date.now() });
  } catch (_) { lobbyMsg("تعذر دخول الغرفة."); return false; }
  enterRoom(code, false);
  return true;
}

function enterRoom(code, isHost) {
  lobbyMsg("");
  R = { code, isHost, beats: {}, g: null, shown: "" };
  el("waitRoomCode").textContent = code;
  el("inviteStatusText").textContent = "";
  showScreen("waitingScreen");
  R.loop = setInterval(step, 800);
  // تحديث فوري من Firebase عند أي تغيير، والمؤقت أعلاه احتياط
  if (window.EventSource) {
    R.stream = new EventSource(`${FIREBASE_DB_URL}/rooms/${code}.json`);
    R.stream.addEventListener("put", step);
    R.stream.addEventListener("patch", step);
  }
  R.beat = setInterval(() => db(`rooms/${code}/players/${clientId}/t`, "PUT", Date.now()).catch(() => {}), 5000);
  R.clock = setInterval(countdown, 200);
}

function leaveRoom(msg = "") {
  if (!R) return;
  const { code, isHost } = R;
  clearInterval(R.loop); clearInterval(R.beat); clearInterval(R.clock);
  R.stream?.close();
  R = null;
  db(isHost ? `rooms/${code}` : `rooms/${code}/players/${clientId}`, "DELETE").catch(() => {});
  showScreen("startScreen");
  lobbyMsg(msg);
}

// اللاعب متصل ما دام نبضه يتغير (لا نعتمد على ساعة جهازه)
function alive(id, p) {
  if (id === clientId) return true;
  if (!p) return false;
  if (R.beats[id]?.t !== p.t) R.beats[id] = { t: p.t, at: Date.now() };
  return Date.now() - R.beats[id].at < 25000;
}

async function step() {
  const me = R;
  if (!me) return;
  if (me.busy) { me.again = true; return; }
  me.busy = true;
  try {
    const room = await db(`rooms/${me.code}`);
    if (R !== me) return;
    if (me.isHost) await hostStep(room);
    else if (!room?.hostId || !alive(room.hostId, room.players?.[room.hostId])) return leaveRoom("صاحب الغرفة غادر.");
    if (R !== me || !room) return;
    const g = me.isHost ? me.g : room.g;
    if (g) render(g); else renderWaiting(room);
  } catch (_) {
  } finally {
    me.busy = false;
    if (me.again && R === me) { me.again = false; setTimeout(step, 0); }
  }
}

function activePlayers(room) {
  return Object.entries(room?.players || {})
    .filter(([id, p]) => p.name && alive(id, p))
    .sort((a, b) => a[1].joined - b[1].joined);
}

async function startMatch() {
  if (!R?.isHost || R.starting) return;
  R.starting = true;
  try {
    const room = await db(`rooms/${R.code}`);
    const list = activePlayers(room).slice(0, room.size);
    if (list.length < 2) { el("winnerSubtitle").textContent = "لا يوجد خصوم في الغرفة."; return; }
    const ids = list.map(([id]) => id);
    const queue = await pickQuestions(poolFor(room.category), room.rounds, ids.filter((id) => id !== clientId));
    await db(`rooms/${R.code}/in`, "DELETE");
    R.g = { matchId: `${R.code}_${Date.now()}`, queue, ids, turn: 0, round: 1,
      names: Object.fromEntries(list.map(([id, p]) => [id, p.name])),
      scores: Object.fromEntries(ids.map((id) => [id, 0])) };
    await next("hint", { hints: 1, locked: {}, buzz: null, winner: null, msg: "" }, HINT_DURATION_MS);
  } finally { if (R) R.starting = false; }
}

async function next(phase, patch, ms) {
  Object.assign(R.g, patch, { phase, ms, turn: R.g.turn + 1 });
  R.deadline = Date.now() + ms + (phase === "answer" ? 1500 : 0);
  R.dirty = true;
  await pushGame();
}

async function pushGame() {
  await db(`rooms/${R.code}/g`, "PUT", R.g);
  if (R) R.dirty = false;
}

async function hostStep(room) {
  if (!room?.hostId) return leaveRoom("انتهت الغرفة.");
  for (const [id, p] of Object.entries(room.players || {})) {
    if (!alive(id, p)) await db(`rooms/${R.code}/players/${id}`, "DELETE");
  }
  const g = R.g;
  if (!g) { if (activePlayers(room).length >= room.size) await startMatch(); return; }
  if (R.dirty) await pushGame();
  if (g.phase === "done") return;
  const ids = g.ids.filter((id) => alive(id, room.players?.[id]));
  if (ids.length < 2) return next("done", { msg: "غادر الخصوم." }, 0);
  const expired = Date.now() >= R.deadline;
  const fresh = (id) => { const i = room.in?.[id]; return i && i.matchId === g.matchId && i.turn === g.turn ? i : null; };
  const word = g.queue[g.round - 1];
  if (g.phase === "hint") {
    const buzz = ids.find((id) => !g.locked[id] && fresh(id)?.type === "buzz");
    if (buzz) {
      R.hintEnd = R.deadline; // عداد التلميح يستمر أثناء الإجابة
      return next("answer", { buzz, msg: "" }, ANSWER_DURATION_MS);
    }
    if (!expired) return;
    if (g.hints < 3) return next("hint", { hints: g.hints + 1, msg: "" }, HINT_DURATION_MS);
    return next("reveal", { winner: null, msg: `انتهى الوقت! الإجابة: "${word.word}"` }, 3500);
  }
  if (g.phase === "answer") {
    const a = fresh(g.buzz);
    const answer = a?.type === "answer" ? a.text : null;
    if (answer === null && !expired && ids.includes(g.buzz)) return;
    if (answer !== null && isCorrectGuess(answer, word)) {
      const pts = HINT_POINTS[g.hints - 1];
      g.scores[g.buzz] += pts;
      return next("reveal", { winner: g.buzz, msg: `إجابة صحيحة من ${g.names[g.buzz]}! (+${pts})` }, 3500);
    }
    g.locked[g.buzz] = true;
    if (ids.every((id) => g.locked[id])) return next("reveal", { winner: null, msg: `لم يصب أحد! الإجابة: "${word.word}"` }, 3500);
    const wrong = { buzz: null, msg: `${g.names[g.buzz]} أخطأ!` };
    const left = R.hintEnd - Date.now();
    if (left > 0 && g.hints >= 3) return next("hint", wrong, Math.max(left, 5000));
    if (left > 0) return next("hint", wrong, left);
    // انتهى وقت التلميح أثناء الإجابة: ننتقل للتالي، وفي الأخير مهلة قصيرة للباقين
    if (g.hints < 3) return next("hint", { ...wrong, hints: g.hints + 1 }, HINT_DURATION_MS);
    return next("hint", wrong, 5000);
  }
  if (!expired) return;
  if (g.round >= g.queue.length) return next("done", {}, 0);
  return next("hint", { round: g.round + 1, hints: 1, locked: {}, buzz: null, winner: null, msg: "" }, HINT_DURATION_MS);
}

function renderWaiting(room) {
  const list = activePlayers(room);
  el("waitList").textContent = "";
  for (let i = 0; i < room.size; i++) {
    const li = document.createElement("li");
    li.className = "rounded-xl bg-slate-800/70 py-2 font-bold";
    li.textContent = list[i] ? `✅ ${list[i][1].name}` : "بانتظار لاعب...";
    el("waitList").appendChild(li);
  }
  el("hostStartMatchBtn").classList.toggle("hidden-screen", !R.isHost);
  el("hostStartMatchBtn").disabled = list.length < 2;
}

function scoreRows(box, g, ranked) {
  box.textContent = "";
  const ids = ranked ? [...g.ids].sort((a, b) => g.scores[b] - g.scores[a]) : g.ids;
  ids.forEach((id, i) => {
    const d = document.createElement("div");
    d.className = `flex justify-between gap-2 rounded-xl px-3 py-2 font-bold ${id === clientId ? "bg-violet-600/50" : "bg-slate-800/70"}`;
    const n = document.createElement("span");
    n.textContent = `${ranked ? `${i + 1}. ` : g.locked?.[id] ? "🔒 " : g.buzz === id ? "🔔 " : ""}${g.names[id]}`;
    const s = document.createElement("span");
    s.textContent = g.scores[id];
    d.append(n, s);
    box.appendChild(d);
  });
}

function render(g) {
  const key = `${g.matchId}:${g.turn}`;
  if (R.shown === key) return;
  R.shown = key;
  R.view = g;
  if (!g.ids.includes(clientId)) return leaveRoom("الغرفة ممتلئة.");
  if (g.phase === "done") return showResult(g);
  const word = g.queue[g.round - 1];
  const mine = g.buzz === clientId;
  // إعادة الرسم (مثل التلميح الإضافي) لا تعيد المؤقت من أوله
  if (R.endKey !== key) { R.end = Date.now() + g.ms; R.endKey = key; }
  showScreen("gameScreen");
  el("activeRoomLabel").textContent = R.code;
  el("currentRoundText").textContent = g.round;
  el("totalRoundsText").textContent = g.queue.length;
  el("categoryBadge").textContent = word.category || "عام";
  markSeen(`${g.matchId}:${g.round}`, word);
  scoreRows(el("scoreBoard"), g);

  el("hintsContainer").textContent = "";
  const hints = word.hints.slice(0, g.hints).map((h, i) => `تلميح ${i + 1} (${HINT_POINTS[i]} نقطة): ${h}`);
  if (R.extra?.key === `${g.matchId}:${g.round}`) hints.push(R.extra.text);
  hints.forEach((h) => {
    const d = document.createElement("div");
    d.className = "rounded-2xl border border-amber-500/40 bg-amber-500/10 p-3 font-bold";
    d.textContent = h;
    el("hintsContainer").appendChild(d);
  });

  el("botStateText").textContent = g.phase === "answer" ? `${g.names[g.buzz]} يجاوب الآن...` : g.msg || "";
  el("buzzerBtn").disabled = g.phase !== "hint" || Boolean(g.locked?.[clientId]);
  el("answerForm").classList.toggle("hidden-screen", !(g.phase === "answer" && mine));
  if (g.phase === "answer") {
    // لا نمسح ما كتبه اللاعب منذ ضغط الجرس
    if (R.typing !== `${g.matchId}:${g.turn - 1}`) el("answerInput").value = "";
    if (mine) el("answerInput").focus();
    sfx.buzzer();
    if (mine && R.pending === `${g.matchId}:${g.turn - 1}`) { R.pending = null; el("answerForm").requestSubmit(); }
  }
  else if (g.phase === "reveal") (g.winner ? sfx.correct : sfx.wrong)();
  else if (g.msg) sfx.wrong();
  else sfx.hint();
}

function countdown() {
  if (!R?.view || R.view.phase === "done") return;
  const left = Math.max(0, R.end - Date.now());
  const sec = Math.ceil(left / 1000);
  el("hintTimerSeconds").textContent = sec + "ث";
  el("hintProgressBar").style.width = `${(left / ((R.view.phase === "hint" ? HINT_DURATION_MS : R.view.ms) || 1)) * 100}%`;
  if (R.view.phase !== "reveal" && sec > 0 && sec <= (R.view.phase === "answer" ? 3 : 5) && sec !== R.tick) sfx.tick();
  R.tick = sec;
}

function showResult(g) {
  showScreen("resultScreen");
  const mine = g.scores[clientId] || 0;
  const best = Math.max(...g.ids.map((id) => g.scores[id]));
  const winners = g.ids.filter((id) => g.scores[id] === best);
  el("winnerTitle").textContent = winners.length === 1 ? `الفائز: ${g.names[winners[0]]}!` : "تعادل مثير!";
  el("winnerSubtitle").textContent = g.msg && g.round < g.queue.length ? g.msg : "";
  scoreRows(el("finalBoard"), g, true);
  const won = winners.length === 1 && winners[0] === clientId;
  if (won) { sfx.win(); celebrate(); } else sfx.hint();
  playerProfile.points += mine;
  savePlayerProfile();
  syncMyStats(won, mine);
}

async function buzz() {
  const g = R?.view;
  if (!g || g.phase !== "hint" || g.locked?.[clientId]) return;
  el("buzzerBtn").disabled = true;
  // خانة الجواب تظهر فوراً، وتُخفى إذا سبقنا لاعب آخر
  R.typing = `${g.matchId}:${g.turn}`;
  el("answerInput").value = "";
  el("answerForm").classList.remove("hidden-screen");
  el("answerInput").focus();
  try {
    // أول ضغطة تحجز الدور، وقواعد Firebase ترفض ما بعدها
    await db(`claims/${R.code}_${g.matchId}_${g.turn}`, "PUT", clientId);
    await db(`rooms/${R.code}/in/${clientId}`, "PUT", { matchId: g.matchId, turn: g.turn, type: "buzz" });
  } catch (_) {
    el("answerForm").classList.add("hidden-screen");
    el("botStateText").textContent = "سبقك لاعب آخر!";
  }
}

el("buzzerBtn").addEventListener("click", buzz);
el("answerForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const g = R?.view;
  if (!g) return;
  // ضغط إرسال قبل وصول التحديث: نحفظ الجواب ونرسله عند وصوله
  if (g.phase === "hint" && R.typing === `${g.matchId}:${g.turn}`) { R.pending = R.typing; el("botStateText").textContent = "جاري الإرسال..."; return; }
  if (g.phase !== "answer" || g.buzz !== clientId) return;
  el("answerForm").classList.add("hidden-screen");
  db(`rooms/${R.code}/in/${clientId}`, "PUT", { matchId: g.matchId, turn: g.turn, type: "answer", text: el("answerInput").value.slice(0, 40) })
    .catch(() => el("answerForm").classList.remove("hidden-screen"));
});
el("extraHintBtn").addEventListener("click", () => {
  const g = R?.view;
  if (!g || g.phase === "done") return;
  const key = `${g.matchId}:${g.round}`;
  if (R.extra?.key === key) return;
  if (playerProfile.hints > 0) playerProfile.hints--;
  else if (playerProfile.sparks >= EXTRA_HINT_COST) playerProfile.sparks -= EXTRA_HINT_COST;
  else { el("botStateText").textContent = `تحتاج ${EXTRA_HINT_COST} نجمة.`; return; }
  savePlayerProfile();
  const w = g.queue[g.round - 1].word;
  R.extra = { key, text: `أول حرف: "${w[0]}" — عدد الحروف: ${w.length}` };
  R.shown = "";
});
el("createRoomBtn").addEventListener("click", () => createRoom(Number(el("sizeSelect").value) || 2));
el("startGameBtn").addEventListener("click", () => joinRoom(el("roomCodeInput").value));
el("hostStartMatchBtn").addEventListener("click", startMatch);
el("leaveRoomBtn").addEventListener("click", () => leaveRoom());
el("changeNamesBtn").addEventListener("click", () => leaveRoom());
el("playAgainBtn").addEventListener("click", () => {
  if (R?.isHost) startMatch();
  else el("winnerSubtitle").textContent = "بانتظار صاحب الغرفة حتى يعيد اللعب...";
});
el("copyInviteBtn").addEventListener("click", async () => {
  const link = getInviteLink(R.code);
  try { await navigator.clipboard.writeText(link); el("inviteStatusText").textContent = "تم نسخ الرابط!"; }
  catch (_) { el("inviteStatusText").textContent = link; }
});
window.addEventListener("beforeunload", () => {
  if (R) fetch(`${FIREBASE_DB_URL}/rooms/${R.code}${R.isHost ? "" : `/players/${clientId}`}.json`, { method: "DELETE", keepalive: true });
});
