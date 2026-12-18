// モヤモヤ信号 — アプリ本体
// config.js に Firebase の設定があれば二人で共有、なければこの端末だけの「デモモード」で動きます。

const C = window.MOYA_CONFIG || {};
const FB_VERSION = "10.12.2";
const str = v => (typeof v === "string" ? v.trim() : "");
const NM = { t: str(C.names?.t) || "たいが", n: str(C.names?.n) || "ななみ" };
const COL = { t: "var(--tai)", n: "var(--nana)" };
const DEF = { goal: 10, reward: "デートで好きなものをおごってもらえる" };
const DEFACT = { 1: "「大好きだよ」と一言伝える", 2: "好きなところを3つ言う", 3: "夜に5分通話して、次に会ったらぎゅー" };
const LVN = { 1: "ちょっとモヤ", 2: "けっこうモヤ", 3: "だいぶモヤ" };

const fbConf = C.firebase || {};
const useFB = !!(str(fbConf.apiKey) && str(fbConf.projectId) && !/ここ/.test(fbConf.apiKey));

const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const pad = n => String(n).padStart(2, "0");
const fmt = at => { const d = new Date(Number(at) || 0); return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const LS = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch {} },
  del(k) { try { localStorage.removeItem(k); } catch {} }
};

let ui = { who: "t", kind: "sig", lv: "1", show: 30, edit: false, actEdit: false };
let rows = [], cfg = { ...DEF }, acts = { ...DEFACT };
let api = null, ready = false;
let prev = { t: null, n: null }, toastT = null, lastUndo = null;
let room = LS.get("moya-room"), me = LS.get("moya-me"), pairMe = null;

for (const el of document.querySelectorAll("[data-name]")) el.textContent = NM[el.dataset.name];

/* ---------- 表示 ---------- */

function label(r) {
  const n = NM[r.who] || "";
  if (r.type === "sig") return `${n}が信号を出した（Lv${Number(r.lv) || 1}）`;
  if (r.type === "care") return `${n}が安心させた（Lv${Number(r.lv) || 1}）`;
  if (r.type === "use") return `${n}がごほうびを使った`;
  return n;
}
const ptsTxt = r => { const p = Number(r.pts) || 0; return p > 0 ? `+${p}` : `−${Math.abs(p)}`; };

function paintUI() {
  for (const [id, key] of [["who", "who"], ["kind", "kind"], ["lv", "lv"]])
    for (const b of $(id).querySelectorAll("button")) b.setAttribute("aria-pressed", String(b.dataset.v === ui[key]));
  $("hint").textContent = (ui.kind === "sig" ? "相手のおへんじ → " : "やったこと → ") + acts[ui.lv];
  $("go").textContent = `${NM[ui.who]}に +1 ポイント`;
  $("go").disabled = !ready;
  $("rwView").hidden = ui.edit; $("rwForm").hidden = !ui.edit;
  $("actView").hidden = ui.actEdit; $("actForm").hidden = !ui.actEdit;
}

function paintAll() {
  const s = { t: 0, n: 0 }; let sig = 0, care = 0;
  for (const r of rows) {
    if (r.who in s) s[r.who] += Number(r.pts) || 0;
    if (r.type === "sig") sig++;
    if (r.type === "care") care++;
  }
  const g = cfg.goal;
  for (const [p, K] of [["t", "T"], ["n", "N"]]) {
    const v = s[p], el = $("pt" + K);
    el.firstChild.textContent = String(v);
    if (prev[p] !== null && v > prev[p]) { el.classList.remove("pop"); void el.offsetWidth; el.classList.add("pop"); }
    prev[p] = v;
    $("bar" + K).style.width = Math.max(0, Math.min(100, v / g * 100)) + "%";
    $("left" + K).textContent = v >= g ? "ごほうびと交換できるよ！" : `ごほうびまで あと${g - v}pt`;
    $("use" + K).hidden = !(v >= g && ready);
  }
  $("actList").innerHTML = [1, 2, 3].map(k => `<li><b>Lv${k} ${LVN[k]}</b><span>${esc(acts[k])}</span></li>`).join("");
  $("rwText").textContent = cfg.reward;
  $("goalTxt").textContent = String(g);
  $("tot").textContent = rows.length ? `これまで：信号 ${sig}回 ・ 安心させた ${care}回` : "";
  const list = [...rows].sort((a, b) => (Number(b.at) || 0) - (Number(a.at) || 0));
  $("log").innerHTML = list.slice(0, ui.show).map(r =>
    `<li><span class="tm">${esc(fmt(r.at))}</span><span><span class="dot" style="background:${COL[r.who] || "var(--mut)"}"></span>${esc(label(r))}</span><span class="p">${esc(ptsTxt(r))}</span><button class="x" data-id="${esc(r.id)}" aria-label="このきろくを消す">×</button></li>`
  ).join("");
  $("empty").hidden = rows.length > 0;
  $("more").hidden = list.length <= ui.show;
  paintUI();
}

function say(t) { $("st").textContent = t; }

function errMsg(e) {
  const c = e && e.code;
  if (c === "permission-denied") return "保存できませんでした。Firestoreのルール設定を確認してね";
  if (c === "unavailable") return "通信できません。電波を確認してね";
  return "うまくいきませんでした。もう一度ためしてね";
}
function fail(e) { console.error(e); say(errMsg(e)); }

function showToast(msg, undo) {
  $("tMsg").textContent = msg; lastUndo = undo; $("tUndo").hidden = !undo; $("toast").hidden = false;
  clearTimeout(toastT); toastT = setTimeout(() => { $("toast").hidden = true; lastUndo = null; }, 6000);
}

const normCfg = v => { const g = Math.round(Number(v?.goal)); return { goal: g >= 3 && g <= 50 ? g : DEF.goal, reward: str(v?.reward).slice(0, 60) || DEF.reward }; };
const normActs = v => { const t = (x, k) => str(x).slice(0, 40) || DEFACT[k]; return { 1: t(v?.a1, 1), 2: t(v?.a2, 2), 3: t(v?.a3, 3) }; };

/* ---------- 保存先 ---------- */

function demoApi() {
  const K = "moya-demo";
  let d; try { d = JSON.parse(LS.get(K) || "{}"); } catch { d = {}; }
  if (!Array.isArray(d.rows)) d.rows = [];
  let h = null;
  const save = () => LS.set(K, JSON.stringify(d));
  const emit = () => { if (!h) return; h.rows(d.rows.slice()); if (d.cfg) h.cfg(d.cfg); if (d.acts) h.acts(d.acts); };
  return {
    listen(x) { h = x; emit(); },
    add(entry) {
      const id = "l" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      d.rows.push({ id, ...entry }); save(); emit();
      return { p: Promise.resolve(), undo: async () => { d.rows = d.rows.filter(r => r.id !== id); save(); emit(); } };
    },
    async remove(id) { d.rows = d.rows.filter(r => r.id !== id); save(); emit(); },
    async saveCfg(v) { d.cfg = v; save(); emit(); },
    async saveActs(v) { d.acts = v; save(); emit(); }
  };
}

async function fbApi() {
  const base = `https://www.gstatic.com/firebasejs/${FB_VERSION}/`;
  const [{ initializeApp }, fs] = await Promise.all([import(base + "firebase-app.js"), import(base + "firebase-firestore.js")]);
  const db = fs.getFirestore(initializeApp(fbConf));
  const logCol = fs.collection(db, "rooms", room, "log");
  const sdoc = id => fs.doc(db, "rooms", room, "settings", id);
  return {
    listen(h) {
      fs.onSnapshot(logCol, s => h.rows(s.docs.map(x => ({ id: x.id, ...x.data() }))), h.err);
      fs.onSnapshot(sdoc("main"), s => { if (s.exists()) h.cfg(s.data()); }, h.err);
      fs.onSnapshot(sdoc("acts"), s => { if (s.exists()) h.acts(s.data()); }, h.err);
    },
    add(entry) {
      const ref = fs.doc(logCol);
      return { p: fs.setDoc(ref, entry), undo: () => fs.deleteDoc(ref) };
    },
    remove(id) { return fs.deleteDoc(fs.doc(db, "rooms", room, "log", id)); },
    saveCfg(v) { return fs.setDoc(sdoc("main"), v); },
    saveActs(v) { return fs.setDoc(sdoc("acts"), v); }
  };
}

async function connect() {
  if (api) return;
  try { api = useFB ? await fbApi() : demoApi(); }
  catch (e) { console.error(e); say("Firebaseにつながりませんでした。config.js を確認してね"); return; }
  $("mode").textContent = useFB
    ? "きろくは、同じ合言葉を入れた相手と共有されます。"
    : "デモモード：この端末の中だけに保存されています。config.js にFirebaseの設定を入れると、二人で共有できます。";
  ready = true;
  say(useFB ? "読みこみ中…" : "デモモード（この端末だけに保存）");
  paintAll();
  let got = false;
  const timer = setTimeout(() => { if (!got) say("データにまだつながりません。電波を確認してね"); }, 10000);
  api.listen({
    rows(r) { got = true; clearTimeout(timer); rows = r; if (useFB) say("二人のきろくに保存されます"); paintAll(); },
    cfg(v) { cfg = normCfg(v); paintAll(); },
    acts(v) { acts = normActs(v); paintAll(); },
    err(e) { clearTimeout(timer); fail(e); }
  });
}

/* ---------- 操作 ---------- */

function add(entry) {
  if (!ready) return;
  entry.at = Date.now();
  try {
    const { p, undo } = api.add(entry);
    p.catch(fail);
    showToast(entry.type === "use" ? `${NM[entry.who]}がごほうびを使った` : `${NM[entry.who]}に +1`, () => undo().catch(fail));
  } catch (e) { fail(e); }
}

for (const [id, key] of [["who", "who"], ["kind", "kind"], ["lv", "lv"]])
  $(id).addEventListener("click", e => { const b = e.target.closest("button"); if (!b) return; ui[key] = b.dataset.v; paintUI(); });

$("go").addEventListener("click", () => add({ who: ui.who, type: ui.kind, lv: Number(ui.lv), pts: 1 }));
for (const K of ["T", "N"]) $("use" + K).addEventListener("click", e => add({ who: e.currentTarget.dataset.p, type: "use", lv: 0, pts: -cfg.goal }));

$("log").addEventListener("click", e => {
  const b = e.target.closest("button.x"); if (!b) return;
  if (b.dataset.arm !== "1") {
    b.dataset.arm = "1"; b.textContent = "消す？";
    setTimeout(() => { if (b.isConnected) { b.dataset.arm = ""; b.textContent = "×"; } }, 3000);
    return;
  }
  api.remove(b.dataset.id).catch(fail);
});
$("more").addEventListener("click", () => { ui.show += 30; paintAll(); });
$("tUndo").addEventListener("click", () => { const u = lastUndo; lastUndo = null; $("toast").hidden = true; if (u) u(); });

$("edit").addEventListener("click", () => { ui.edit = true; $("rwIn").value = cfg.reward; $("goalIn").value = String(cfg.goal); paintUI(); $("rwIn").focus(); });
$("cancel").addEventListener("click", () => { ui.edit = false; paintUI(); });
$("rwForm").addEventListener("submit", async e => {
  e.preventDefault();
  const goal = Math.round(Number($("goalIn").value));
  if (!(goal >= 3 && goal <= 50)) { $("goalIn").focus(); return; }
  const next = { goal, reward: $("rwIn").value.trim().slice(0, 60) || DEF.reward };
  try { await api.saveCfg(next); cfg = next; ui.edit = false; paintAll(); } catch (err) { fail(err); }
});

$("actEdit").addEventListener("click", () => { ui.actEdit = true; for (const k of [1, 2, 3]) $("a" + k).value = acts[k]; paintUI(); $("a1").focus(); });
$("actCancel").addEventListener("click", () => { ui.actEdit = false; paintUI(); });
$("actForm").addEventListener("submit", async e => {
  e.preventDefault();
  const v = k => $("a" + k).value.trim().slice(0, 40) || DEFACT[k];
  const next = { a1: v(1), a2: v(2), a3: v(3) };
  try { await api.saveActs(next); acts = normActs(next); ui.actEdit = false; paintAll(); } catch (err) { fail(err); }
});

/* ---------- 合言葉 ---------- */

async function sha(s) {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, "0")).join("");
}

$("me").addEventListener("click", e => {
  const b = e.target.closest("button"); if (!b) return;
  pairMe = b.dataset.v;
  for (const x of $("me").querySelectorAll("button")) x.setAttribute("aria-pressed", String(x === b));
});
$("pairForm").addEventListener("submit", async e => {
  e.preventDefault();
  const code = $("code").value.trim();
  if (code.length < 6) { $("pairErr").textContent = "合言葉は6文字以上にしてね"; return; }
  if (!pairMe) { $("pairErr").textContent = "どっちか選んでね"; return; }
  let h;
  try { h = await sha("moyamoya:" + code); }
  catch { $("pairErr").textContent = "この画面では合言葉を使えません（https のページで開いてね）"; return; }
  LS.set("moya-room", h); LS.set("moya-me", pairMe);
  room = h; me = pairMe; $("code").value = ""; $("pairErr").textContent = "";
  boot();
});

$("reset").addEventListener("click", e => {
  const b = e.currentTarget;
  if (b.dataset.arm !== "1") {
    b.dataset.arm = "1"; b.textContent = "もう一度押すと合言葉を入れなおします";
    setTimeout(() => { b.dataset.arm = ""; b.textContent = "この端末の合言葉を入れなおす"; }, 4000);
    return;
  }
  LS.del("moya-room"); LS.del("moya-me");
  location.reload();
});

function boot() {
  const paired = room && /^[0-9a-f]{64}$/.test(room) && (me in NM);
  $("pair").hidden = paired;
  $("appBody").hidden = !paired;
  if (!paired) return;
  ui.who = me;
  paintAll();
  connect();
}
boot();
