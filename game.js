const QUESTIONS_URL = "./data/questions.json";
const HINT_DURATION_MS = 40000;
const ANSWER_DURATION_MS = 10000;
const HINT_POINTS = [50, 30, 15];
const PRESENCE_TTL_MS = 45000;
const ROOM_CLEANUP_DELAY_MS = 6000;

const FIREBASE_DB_URL = "https://botq-1e13f-default-rtdb.asia-southeast1.firebasedatabase.app";

const clientId = (() => {
  let id = localStorage.getItem("chain_player_id_v1");
  if (!id) { id = "p_" + (crypto.randomUUID ? crypto.randomUUID().replace(/-/g, "") : Math.random().toString(36).slice(2) + Date.now().toString(36)); localStorage.setItem("chain_player_id_v1", id); }
  return id;
})();
const PLAYER_PROFILE_KEY = "chain_player_profile_v1";
const SPARK_REWARD_PER_AD = 25;
const EXTRA_HINT_COST = 50;
let roomEntryMode = "join";
let playerProfile = { name: "", sparks: 0, points: 0 };

async function showRewardedAd() {
  const admob = window.Capacitor?.Plugins?.AdMob;
  const adId = window.CHAIN_REWARDED_AD_UNIT_ID || "";
  if (!admob || !adId || adId.includes("XXXX")) {
    const status = el("adHomeStatus");
    if (status) status.textContent = "الإعلانات غير مهيأة بعد. يلزم إضافة معرّف AdMob الحقيقي وبناء التطبيق؛ لن نمنح نقاطاً وهمية.";
    return false;
  }
  try {
    await admob.prepareRewardVideoAd({ adId });
    const result = await admob.showRewardVideoAd();
    return Boolean(result?.type === "rewarded" || result?.reward || result?.isRewarded);
  } catch (error) {
    const status = el("adHomeStatus");
    if (status) status.textContent = "تعذر عرض الإعلان حالياً. حاول لاحقاً.";
    return false;
  }
}

function loadPlayerProfile() {
  try {
    const saved = JSON.parse(localStorage.getItem(PLAYER_PROFILE_KEY) || "{}");
    playerProfile = { name: String(saved.name || "").slice(0, 16), sparks: Math.max(0, Number(saved.sparks) || 0), points: Math.max(0, Number(saved.points) || 0), registered: Boolean(saved.registered), hints: Math.max(0, Number(saved.hints) || 0) };
  } catch (_) { playerProfile = { name: "", sparks: 0, points: 0 }; }
  if (el("playerNameInput")) el("playerNameInput").value = playerProfile.name;
  updateWalletUI();
}
function savePlayerProfile() {
  playerProfile.name = String(playerProfile.name || "").trim().slice(0, 16);
  playerProfile.sparks = Math.max(0, Math.floor(Number(playerProfile.sparks) || 0));
  try { localStorage.setItem(PLAYER_PROFILE_KEY, JSON.stringify(playerProfile)); } catch (_) {}
  updateWalletUI();
}
function updateWalletUI() {
  if (el("sparkBalance")) el("sparkBalance").textContent = String(playerProfile.sparks || 0);
  if (el("careerPoints")) el("careerPoints").textContent = String(playerProfile.points || 0);
}
let wordBank = [];
let soundEnabled = true;
let audioCtx = null;

function initAudio() {
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!audioCtx && AC) audioCtx = new AC();
  if (audioCtx?.state === "suspended") audioCtx.resume();
}

function playTone(freq, type, dur, delay = 0, gainVal = 0.14) {
  if (!soundEnabled || !audioCtx) return;
  const osc = audioCtx.createOscillator();
  const gain = audioCtx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, audioCtx.currentTime + delay);
  gain.gain.setValueAtTime(gainVal, audioCtx.currentTime + delay);
  gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + delay + dur);
  osc.connect(gain); gain.connect(audioCtx.destination);
  osc.start(audioCtx.currentTime + delay);
  osc.stop(audioCtx.currentTime + delay + dur);
}

const sfx = {
  buzzer: () => { initAudio(); playTone(520, "triangle", 0.12, 0, 0.2); playTone(740, "triangle", 0.18, 0.06, 0.2); },
  tick: () => { initAudio(); playTone(1000, "square", 0.05, 0, 0.05); },
  hint: () => { initAudio(); playTone(440, "sine", 0.12, 0, 0.09); },
  correct: () => { initAudio(); playTone(523.25, "triangle", 0.15, 0, 0.2); playTone(659.25, "triangle", 0.15, 0.11, 0.2); playTone(783.99, "triangle", 0.28, 0.22, 0.22); },
  wrong: () => { initAudio(); playTone(240, "sawtooth", 0.18, 0, 0.14); playTone(185, "sawtooth", 0.28, 0.14, 0.14); },
  win: () => { initAudio(); [523.25, 659.25, 783.99, 1046.5].forEach((n, i) => playTone(n, "triangle", 0.25, i * 0.12, 0.22)); }
};

function normalizeArabic(text) {
  if (!text) return "";
  return text.trim()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, "")
    .replace(/[أإآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي")
    .replace(/ؤ/g, "و").replace(/ئ/g, "ي")
    .replace(/[^\u0621-\u064A0-9a-zA-Z\s]/g, "").replace(/\s+/g, " ")
    .split(" ").map(w => (w.length > 3 && w.startsWith("ال") ? w.slice(2) : w)).join(" ").trim();
}

function isCorrectGuess(input, item) {
  const guess = normalizeArabic(input);
  if (guess.length < 2) return false;
  return [item.word, ...(item.aliases || [])].map(normalizeArabic).includes(guess);
}

const el = (id) => document.getElementById(id);
const showScreen = (s) => {
  ["startScreen", "waitingScreen", "gameScreen", "resultScreen"].forEach(id => {
    if (el(id)) el(id).classList.add("hidden-screen");
  });
  if (el(s)) el(s).classList.remove("hidden-screen");
  if (s === "startScreen") loadLeaderboard();
};

function shuffleArray(arr) {
  const c = [...arr];
  for (let i = c.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [c[i], c[j]] = [c[j], c[i]];
  }
  return c;
}

function applyInviteFromUrl() {
  const params = new URLSearchParams(window.location.search);
  const invitedRoom = (params.get("room") || "").trim().toUpperCase();
  if (invitedRoom && el("roomCodeInput")) {
    el("roomCodeInput").value = invitedRoom.slice(0, 12);
    el("lobbyError").textContent = `تم تعبئة رمز الغرفة ${invitedRoom} من الرابط — اضغط دخول الغرفة.`;
  }
}

function getInviteLink(roomCode) {
  const url = new URL(window.location.href);
  url.searchParams.set("room", roomCode);
  return url.toString();
}

async function loadBank() {
  const res = await fetch(QUESTIONS_URL, { cache: "no-store" });
  if (!res.ok) throw new Error("تعذر تحميل ملف data/questions.json");
  const data = await res.json();
  wordBank = Array.isArray(data) ? data : (data.words || []);
  // أسئلة إضافية: سطر لكل سؤال في data/extra.txt
  const extra = await fetch("./data/extra.txt", { cache: "no-store" });
  if (extra.ok) {
    const have = new Set(wordBank.map(w => normalizeArabic(w.word)));
    for (const line of (await extra.text()).split(/\r?\n/)) {
      const [word, category, aliases, ...hints] = line.split("|").map(p => p.trim());
      if (!word || word.startsWith("#") || hints.filter(Boolean).length < 3 || have.has(normalizeArabic(word))) continue;
      have.add(normalizeArabic(word));
      wordBank.push({ word, category, aliases: aliases.split(/[،,]/).map(s => s.trim()).filter(Boolean), hints: hints.slice(0, 3) });
    }
  }
  const cats = [...new Set(wordBank.map(w => w.category).filter(Boolean))];
  const sel = el("categorySelect");
  cats.forEach(c => {
    const opt = document.createElement("option");
    opt.value = c; opt.textContent = c;
    sel.appendChild(opt);
  });
}

function celebrate() {
  for (let i = 0; i < 60; i++) {
    const bit = document.createElement("div");
    bit.textContent = ["🎉", "🎊", "⭐", "🏆"][i % 4];
    bit.style.cssText = `position:fixed;top:-40px;left:${Math.random() * 95}vw;font-size:${16 + Math.random() * 20}px;pointer-events:none;z-index:100`;
    document.body.appendChild(bit);
    bit.animate([{ transform: "translateY(0) rotate(0)" }, { transform: `translateY(110vh) rotate(${Math.random() * 720}deg)` }],
      { duration: 2000 + Math.random() * 2000, delay: Math.random() * 800, fill: "forwards" }).onfinish = () => bit.remove();
  }
}

el("soundToggleBtn").addEventListener("click", () => {
  soundEnabled = !soundEnabled;
  el("soundIcon").textContent = soundEnabled ? "🔊" : "🔇";
  el("soundLabel").textContent = soundEnabled ? "الصوت: يعمل" : "الصوت: مكتوم";
});

document.querySelectorAll(".round-choice").forEach(btn => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".round-choice").forEach(b => b.className = "round-choice flex-1 py-2 rounded-lg text-sm font-bold text-slate-300 cursor-pointer");
    btn.className = "round-choice flex-1 py-2 rounded-lg text-sm font-bold bg-violet-600 text-white cursor-pointer";
  });
});

if (el("watchAdHomeBtn")) el("watchAdHomeBtn").addEventListener("click", async () => {
  const btn = el("watchAdHomeBtn"); btn.disabled = true;
  const rewarded = await showRewardedAd();
  if (rewarded) { playerProfile.sparks += SPARK_REWARD_PER_AD; savePlayerProfile(); el("adHomeStatus").textContent = `تمت إضافة ${SPARK_REWARD_PER_AD} شرارة إلى رصيدك.`; }
  btn.disabled = false;
});

applyInviteFromUrl();
loadPlayerProfile();
lockNameUI();
loadLeaderboard();
el("deleteNameBtn").addEventListener("click", deletePlayer);
loadBank().catch(err => { el("lobbyError").textContent = err.message; });
