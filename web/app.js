/* The ParLab - front end. Plain JavaScript, no build step. Talks to parlab_app.py on localhost. */
"use strict";

// =================================================================== tiny helpers
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[c]));
const clone = o => JSON.parse(JSON.stringify(o));
const fmt = (x, d = 2) => (x >= 0 ? "+" : "\u2212") + Math.abs(x).toFixed(d);
const pct = x => Math.round(100 * x) + "%";
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function api(path, opts = {}) {
  const o = {method: opts.method || (opts.body ? "POST" : "GET"), headers: {}};
  if (opts.body !== undefined) { o.body = JSON.stringify(opts.body); o.headers["Content-Type"] = "application/json"; }
  let r;
  try { r = await fetch("/api/" + path, o); }
  catch (e) { throw new Error("Can't reach The ParLab. Is the command prompt window with parlab_app.py still open?"); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new Error(j.error || ("Error " + r.status));
  return j;
}

function toast(msg, ms = 2600) {
  const t = $("#toast"); t.textContent = msg; t.hidden = false;
  clearTimeout(toast._t); toast._t = setTimeout(() => t.hidden = true, ms);
}
function openModal(html) { $("#modal-body").innerHTML = html; $("#modal").hidden = false; }
function closeModal() { $("#modal").hidden = true; $("#modal-body").innerHTML = ""; }
$("#modal").addEventListener("click", e => { if (e.target.id === "modal" || e.target.closest(".modal-x")) closeModal(); });
document.addEventListener("keydown", e => { if (e.key === "Escape" && !$("#modal").hidden) closeModal(); });

// ---- (?) help bubbles: tip("text") gives a small round "?" that explains a number on hover or tap
const tip = t => `<span class="tip" tabindex="0" role="button" aria-label="What is this?" data-tip="${esc(t)}">?</span>`;
function showTip(el) {
  const b = $("#tipbox"); b.innerHTML = el.dataset.tip.replace(/\*\*(.+?)\*\*/g, "<b>$1</b>"); b.hidden = false;
  const r = el.getBoundingClientRect(), w = b.offsetWidth, h = b.offsetHeight;
  let x = Math.min(Math.max(8, r.left + r.width / 2 - w / 2), innerWidth - w - 8), y = r.top - h - 8;
  if (y < 8) y = r.bottom + 8;
  b.style.left = x + "px"; b.style.top = y + "px";
}
const hideTip = () => { $("#tipbox").hidden = true; };
document.addEventListener("mouseover", e => { const t = e.target.closest(".tip"); if (t) showTip(t); });
document.addEventListener("mouseout", e => { if (e.target.closest(".tip")) hideTip(); });
document.addEventListener("focusin", e => { const t = e.target.closest(".tip"); if (t) showTip(t); });
document.addEventListener("focusout", e => { if (e.target.closest(".tip")) hideTip(); });
document.addEventListener("click", e => { const t = e.target.closest(".tip"); if (t) { e.preventDefault(); e.stopPropagation(); showTip(t); } else hideTip(); }, true);
window.addEventListener("scroll", hideTip, {passive: true});

function confirmBox(msg, yes = "Yes, delete", danger = true) {
  return new Promise(res => {
    openModal(`<h2 style="margin:0 0 10px">Are you sure?</h2><p style="font-size:17px">${msg}</p>
      <div class="chips" style="margin-top:16px"><button class="btn ${danger ? "go" : "dark"}" type="button" id="cb-yes">${esc(yes)}</button><button class="btn" type="button" id="cb-no">Cancel</button></div>`);
    $("#cb-yes").onclick = () => { closeModal(); res(true); };
    $("#cb-no").onclick = () => { closeModal(); res(false); };
    $("#modal").addEventListener("click", function h(e) { if (e.target.id === "modal" || e.target.closest(".modal-x")) { $("#modal").removeEventListener("click", h); res(false); } });
  });
}
function promptBox(title, value = "", label = "Name", ok = "Save") {
  return new Promise(res => {
    openModal(`<h2 style="margin:0 0 12px">${esc(title)}</h2><label class="f">${esc(label)}<input type="text" id="pb-in" value="${esc(value)}" maxlength="100"></label>
      <div class="chips" style="margin-top:16px"><button class="btn go" type="button" id="pb-ok">${esc(ok)}</button><button class="btn" type="button" id="pb-no">Cancel</button></div>`);
    const i = $("#pb-in"); i.focus(); i.select();
    const done = v => { closeModal(); res(v); };
    $("#pb-ok").onclick = () => done(i.value.trim() || null);
    $("#pb-no").onclick = () => done(null);
    i.onkeydown = e => { if (e.key === "Enter") done(i.value.trim() || null); };
  });
}

function download(name, text, type = "text/plain") {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], {type}));
  a.download = name; document.body.appendChild(a); a.click(); a.remove();
}
const fileSafe = s => String(s).replace(/\u2660/g, "S").replace(/\u2665/g, "H").replace(/\u2666/g, "D").replace(/\u2663/g, "C").replace(/[^A-Za-z0-9 _-]+/g, "").trim().replace(/\s+/g, "_").slice(0, 60) || "parlab";

// =================================================================== bridge basics
const SUITS = "SHDC", SYM = {S: "\u2660", H: "\u2665", D: "\u2666", C: "\u2663", N: "NT"};
const SEATS = "NESW", SEATNAME = {N: "North", E: "East", S: "South", W: "West"};
const ROLES = ["me", "partner", "lho", "rho"];
const ROLE_SEAT = {me: 2, partner: 0, lho: 3, rho: 1};
const SEAT_ROLE = {2: "me", 0: "partner", 3: "lho", 1: "rho"};
const ROLE_NAME = {me: "You", partner: "Partner", lho: "LHO", rho: "RHO"};
const ROLE_LONG = {me: "You (South)", partner: "Partner (North)", lho: "LHO (West)", rho: "RHO (East)"};
const VULS = [["none", "Nobody"], ["we", "We are"], ["they", "They are"], ["both", "Both"]];
const VULTXT = {none: "nobody vulnerable", we: "we are vulnerable", they: "they are vulnerable", both: "both vulnerable"};
const VULSHORT = {none: "None", we: "Us", they: "Them", both: "Both"};
const POSTXT = {1: "1st seat", 2: "2nd seat", 3: "3rd seat", 4: "4th seat"};
const ALLCALLS = ["PASS", "X", "XX"]; for (let l = 1; l <= 7; l++) for (const s of "CDHSN") ALLCALLS.push(l + s);

function normCall(c) {
  c = String(c).trim().toUpperCase().replace(/\s/g, "");
  if (["P", "PASS", "NB"].includes(c)) return "PASS";
  if (["D", "DBL", "DOUBLE"].includes(c)) return "X";
  if (["R", "RDBL", "REDOUBLE"].includes(c)) return "XX";
  return c.replace("NT", "N");
}
const bidRank = c => (+c[0] - 1) * 5 + "CDHSN".indexOf(c[1]);
function legal(au, call) {
  let lastBid = null, lastI = -1, dbl = null, dblI = -1;
  au.forEach((c, i) => { if (c === "PASS") return; if (c === "X" || c === "XX") { dbl = c; dblI = i; } else { lastBid = c; lastI = i; dbl = null; dblI = -1; } });
  const n = au.length;
  if (call === "PASS") return true;
  if (call === "X") return lastBid !== null && dbl === null && (n - lastI) % 2 === 1;
  if (call === "XX") return dbl === "X" && (n - dblI) % 2 === 1;
  if (call === "BEN") return true;
  return lastBid === null || bidRank(call) > bidRank(lastBid);
}
function auctionOver(au) {
  if (au.length >= 4 && au.slice(0, 4).every(c => c === "PASS")) return true;
  return au.length >= 4 && au.slice(-3).every(c => c === "PASS") && au.some(c => c !== "PASS");
}
function callText(c) {
  if (c === "PASS") return "Pass"; if (c === "BEN") return "Ben's choice";
  if (c === "X" || c === "XX") return c;
  return c[0] + (c[1] === "N" ? "NT" : SYM[c[1]]);
}
function callHtml(c) {
  if (!c) return "";
  if (c === "PASS") return "Pass"; if (c === "BEN") return "Ben\u2019s choice";
  if (c === "X" || c === "XX") return c;
  if (c[1] === "N") return c[0] + "NT";
  return c[0] + `<span class="sfx ${c[1] === "H" || c[1] === "D" ? "s-red" : ""}">${SYM[c[1]]}</span>`;
}
function handHtml(str, sep = " ") {
  const parts = String(str).split(".");
  return SUITS.split("").map((s, i) => `<span class="${s === "H" || s === "D" ? "s-red" : ""}">${SYM[s]}</span>${esc((parts[i] || "").replace(/T/g, "10").replace(/X/g, "x")) || "\u2014"}`).join(sep);
}
const IMPT = [10, 40, 80, 120, 160, 210, 260, 310, 360, 420, 490, 590, 740, 890, 1090, 1190, 1490, 1740, 1990, 2240, 2490, 2990, 3490, 3990];
function imp(d) { const n = IMPT.filter(x => Math.abs(d) > x).length; return d >= 0 ? n : -n; }
function stats(xs) {
  const n = xs.length; if (!n) return {n: 0, m: 0, lo: 0, hi: 0, se: 0};
  const m = xs.reduce((a, b) => a + b, 0) / n;
  const sd = n > 1 ? Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / (n - 1)) : 0;
  const se = sd / Math.sqrt(n);
  return {n, m, lo: m - 1.96 * se, hi: m + 1.96 * se, se};
}
const dealerFor = pos => (2 - (pos - 1) + 8) % 4;      // you are South (2)

function parseFixed(spec) {
  const s = String(spec || "").toUpperCase().replace(/10/g, "T").replace(/\s/g, "");
  if (!s) return {ok: false, err: ""};
  const parts = s.split(".");
  if (parts.length !== 4) return {ok: false, err: "Use four suits separated by dots: spades.hearts.diamonds.clubs"};
  let n = 0; const seen = new Set();
  for (let i = 0; i < 4; i++) for (const ch of parts[i].replace(/-/g, "")) {
    if (ch !== "X" && !"AKQJT98765432".includes(ch)) return {ok: false, err: `Unknown card "${ch}"`};
    if (ch !== "X") { if (seen.has(i + ch)) return {ok: false, err: "A card appears twice"}; seen.add(i + ch); }
    n++;
  }
  if (n !== 13) return {ok: false, err: `${n} cards - a hand needs 13`};
  return {ok: true, parts};
}

// =================================================================== hand conditions
const MAIN_FIELDS = [["hcp", "HCP", "e.g. 11-15"], ["spades", "\u2660 spades", "e.g. 5+"], ["hearts", "\u2665 hearts", ""], ["diamonds", "\u2666 diamonds", ""], ["clubs", "\u2663 clubs", ""]];
const MORE_FIELDS = [["longest", "Longest suit", "e.g. 7"], ["shortest", "Shortest suit", "e.g. 0-1"], ["ltc", "Losers (LTC)", "e.g. 6-7"], ["controls", "Controls (A=2, K=1)", "e.g. 3+"],
  ["long_hon", "AKQJT in long suit", "e.g. 2+"], ["long_top3", "AKQ in long suit", "e.g. 2+"], ["nb_hcp", "Not balanced with", "e.g. 15-17, 20-21"]];
let PATTERNS = [];
const RULE_HELP = "S H D C (suit lengths), HCP, BAL, LONGEST, SECOND, SHORTEST, LTC, CONTROLS, LONG_HON, LONG_TOP3, OUT_ACES, MAJ4, HCP_S, TOP3_H, HON_D ... with and / or / not and < > <= >= == + -";

const PRESETS = {
  "Anything": {},
  "Passed (no opening bid)": {hcp: "0-11", rule: "not (LONGEST >= 6 and HCP >= 5)"},
  "Opened 1\u2663": {hcp: "11-21", clubs: "3+", rule: "S < 5 and H < 5 and C >= D and not (C == 3 and D == 4)", nb_hcp: "15-17, 20-21"},
  "Opened 1\u2666": {hcp: "11-21", diamonds: "3+", rule: "S < 5 and H < 5 and (D > C or (D == 4 and C == 4) or (D == 4 and C == 3))", nb_hcp: "15-17, 20-21"},
  "Opened 1\u2665": {hcp: "11-21", hearts: "5+", rule: "H > S or (H == S and H >= 6)", nb_hcp: "15-17, 20-21"},
  "Opened 1\u2660": {hcp: "11-21", spades: "5+", rule: "S >= H", nb_hcp: "15-17, 20-21"},
  "Opened 1NT (15-17)": {hcp: "15-17", balanced: "yes"},
  "Opened 1NT (12-14)": {hcp: "12-14", balanced: "yes"},
  "Opened 2\u2663 (strong)": {hcp: "22+"},
  "Weak two \u2666": {hcp: "5-10", diamonds: "6", rule: "S < 4 and H < 4"},
  "Weak two \u2665": {hcp: "5-10", hearts: "6", rule: "S < 4"},
  "Weak two \u2660": {hcp: "5-10", spades: "6", rule: "H < 4"},
  "Preempt (7-card suit)": {hcp: "5-10", longest: "7"},
  "Simple overcall": {hcp: "8-16", longest: "5+"},
  "Weak jump overcall": {hcp: "5-10", longest: "6"},
  "1NT overcall (15-18)": {hcp: "15-18", balanced: "yes"},
  "Balanced, any strength": {balanced: "yes"},
};
function suggestFor(exp, i) {
  /* A starting description for the player who made call i of the auction (their first call only). */
  const au = exp.auction, c = au[i];
  const prior = au.slice(0, i), bids = prior.filter(x => !["PASS", "X", "XX"].includes(x));
  const dealer = dealerFor(exp.position);
  const seat = (dealer + i) % 4, side = seat % 2;
  const sideOf = k => ((dealer + k) % 4) % 2;
  const theirBids = prior.map((x, k) => [x, k]).filter(([x, k]) => !["PASS", "X", "XX"].includes(x) && sideOf(k) !== side);
  const ourBids = prior.map((x, k) => [x, k]).filter(([x, k]) => !["PASS", "X", "XX"].includes(x) && sideOf(k) === side);
  if (!bids.length) {
    if (c === "PASS") return ["Passed (no opening bid)", PRESETS["Passed (no opening bid)"]];
    const map = {"1C": "Opened 1\u2663", "1D": "Opened 1\u2666", "1H": "Opened 1\u2665", "1S": "Opened 1\u2660", "1N": "Opened 1NT (15-17)", "2C": "Opened 2\u2663 (strong)",
      "2D": "Weak two \u2666", "2H": "Weak two \u2665", "2S": "Weak two \u2660"};
    if (map[c]) return [map[c], PRESETS[map[c]]];
    if (/^[34][CDHS]$/.test(c)) { const w = {C: "clubs", D: "diamonds", H: "hearts", S: "spades"}[c[1]]; return [`Preempt ${callText(c)}`, {hcp: "5-10", [w]: c[0] === "3" ? "7" : "8+"}]; }
    return null;
  }
  if (theirBids.length && !ourBids.length) {         // the opponents opened, this side hasn't bid
    const [ob] = theirBids[theirBids.length - 1];
    const os = ob[1];
    if (c === "X" && os !== "N") { const w = {C: "clubs", D: "diamonds", H: "hearts", S: "spades"}[os]; return [`Takeout double of ${callText(ob)}`, {hcp: "12+", [w]: "0-2"}]; }
    if (c === "1N") return ["1NT overcall (15-18)", PRESETS["1NT overcall (15-18)"]];
    if (/^[1-4][CDHS]$/.test(c)) {
      const w = {C: "clubs", D: "diamonds", H: "hearts", S: "spades"}[c[1]];
      const last = bids[bids.length - 1];
      let lvl = 1; while (lvl < 7 && bidRank(lvl + c[1]) <= bidRank(last)) lvl++;
      if (+c[0] === lvl) return [`Overcalled ${callText(c)}`, {hcp: "8-16", [w]: "5+"}];
      return [`Jump overcall ${callText(c)}`, {hcp: "5-10", [w]: "6+"}];
    }
  }
  return null;
}
function condEmpty(c) { return !c || Object.values(c).every(v => v === "" || v == null || v === "any"); }
function describeCond(c) {
  if (condEmpty(c)) return "anything";
  const b = [];
  const lab = {hcp: "HCP", spades: "\u2660", hearts: "\u2665", diamonds: "\u2666", clubs: "\u2663", longest: "card longest suit", shortest: "card shortest suit", ltc: "losers", controls: "controls", long_hon: "of AKQJT in long suit", long_top3: "of AKQ in long suit"};
  for (const k of Object.keys(lab)) if (c[k]) b.push(k === "hcp" ? `${c[k]} HCP` : ["spades", "hearts", "diamonds", "clubs"].includes(k) ? `${c[k]}${lab[k]}` : `${c[k]} ${lab[k]}`);
  if (c.balanced === "yes") b.push("balanced"); if (c.balanced === "no") b.push("not balanced");
  if (c.nb_hcp) b.push(`not balanced with ${c.nb_hcp}`);
  if (c.max_shape) b.push(`no wilder than ${c.max_shape}`);
  if (c.shapes) b.push(`shape ${c.shapes}`);
  if (c.rule) b.push(`rule: ${c.rule}`);
  return b.join(", ");
}

// =================================================================== experiment templates
const DEFAULT_PASSED = {hcp: "0-11", rule: "not (LONGEST >= 6 and HCP >= 5)"};
function blankPlayers() { const p = {}; for (const r of ROLES) p[r] = {use_fixed: false, fixed: "", cond: {}}; return p; }
function newExperiment(kind) {
  const e = {name: "", notes: "", tags: "", kind, position: 1, vul: "none", auction: [], calls: [], ben_choice: true, ben_check: true,
    players: blankPlayers(), sweep: {positions: [], vuls: []}, passed: clone(DEFAULT_PASSED), contracts: [],
    run: {deals: 500, seed: 1, mode: "nn", samples: 100, threads: 1}};
  if (kind === "dd") { e.players.me.use_fixed = true; e.contracts = ["4S by us", "3NT by us"]; e.run.deals = 500; }
  if (kind === "duel") { e.players.me.use_fixed = true; e.run.deals = 500; }
  if (kind === "hunt") {
    e.players.me.cond = {hcp: "5-10", clubs: "7"}; e.calls = ["3C", "PASS"];
    e.sweep = {positions: [1, 2, 3], vuls: ["none", "we", "they", "both"]}; e.run.deals = 300;
  }
  return e;
}
const KIND = {
  dd: {name: "How good are these hands?", short: "What can we make", cls: "dd"},
  duel: {name: "Which call is better?", short: "Call duel", cls: "duel"},
  hunt: {name: "Which hands should make a call?", short: "Hand hunt", cls: "hunt"},
};

// =================================================================== global state, status, jobs
const S = {status: null, exp: null, dirty: false, route: "", lastHash: "", settings: {}, check: null};

async function refreshStatus() {
  const p = $("#benpill");
  try {
    S.status = await api("status");
    $("#ver").textContent = "v" + S.status.version.split(" ")[0];
    if (S.status.ben_state === "ready") { p.className = "pill"; p.textContent = "Ben is awake"; }
    else if (S.status.ben_state === "loading") { p.className = "pill warn"; p.textContent = "Ben is waking up"; }
    else if (S.status.ben_state === "error") { p.className = "pill bad"; p.textContent = "Ben has a problem"; }
    else if (S.status.ben_folder) { p.className = "pill"; p.textContent = "Ben is ready"; }
    else { p.className = "pill bad"; p.textContent = "Ben is offline"; }
    renderJobBar(S.status.busy);
  } catch (e) {
    S.status = null; p.className = "pill bad"; p.textContent = "App not running";
  }
}
$("#benpill").addEventListener("click", benHelp);
async function benHelp() {
  await refreshStatus();
  const st = S.status;
  if (!st) return openModal(`<h2>The ParLab isn't running</h2><div class="benhelp"><p>This page talks to a small program on your computer, and it has stopped.</p>
    <ol><li>Open the ParLab folder (e.g. <span class="code">D:\\ParLab</span>).</li><li>Double-click <b>Start ParLab.bat</b>, or in Command Prompt type <span class="code">cd /d D:\\ParLab</span> then <span class="code">py -3.12 parlab_app.py</span></li><li>Keep that black window open while you use the site.</li></ol></div>`);
  const head = {ready: "Ben is awake", loading: "Ben is waking up", error: "Ben has a problem"}[st.ben_state] || (st.ben_folder ? "Ben is ready" : "Ben is offline");
  let body;
  if (st.ben_state === "error") body = `<div class="errbox">${esc(st.ben_error)}</div><ol>
    <li>Open Command Prompt and type: <span class="code">cd /d ${esc(st.ben_folder || "D:\\ben")}</span></li>
    <li>Then: <span class="code">py -3.12 -m pip install -r requirements.txt</span> (takes a few minutes).</li>
    <li>Close the ParLab window and start it again, then run your experiment.</li></ol>`;
  else if (st.ben_folder) body = `<p>Ben was found at <span class="code">${esc(st.ben_folder)}</span>. ${st.ben_state === "ready" ? "He's loaded and bidding." : "He loads automatically the first time you run a bidding experiment (10-60 seconds), then stays awake until you close the app."}</p>`;
  else body = `<p>Ben is the robot that bids the hands. Without him, only <b>How good are these hands?</b> works. To bring him online:</p>
    <ol><li>Download Ben: <a href="https://github.com/lorserker/ben" target="_blank" rel="noopener">github.com/lorserker/ben</a> &rarr; green <b>Code</b> button &rarr; <b>Download ZIP</b> (over 1 GB).</li>
      <li>Unzip it to somewhere simple, e.g. <span class="code">D:\\ben</span> (rename <span class="code">ben-main</span> to <span class="code">ben</span>). Inside you should see <span class="code">src</span> and <span class="code">models</span>.</li>
      <li>In Command Prompt: <span class="code">cd /d D:\\ben</span> then <span class="code">py -3.12 -m pip install -r requirements.txt</span></li>
      <li>Tell me where you put him:</li></ol>
    <div class="row" style="gap:10px;align-items:flex-end"><label class="f" style="flex:1 1 260px">Ben folder<input type="text" id="bh-f" placeholder="D:\\ben"></label><button class="btn go" type="button" id="bh-save" style="flex:0 0 auto">Check again</button></div>
    <p id="bh-msg" class="small"></p>`;
  openModal(`<h2 style="margin-bottom:10px">${head}</h2><div class="benhelp">${body}</div>`);
  const sv = $("#bh-save");
  if (sv) sv.onclick = async () => {
    try { const r = await api("settings", {body: {ben_folder: $("#bh-f").value}});
      if (r.ben_folder) { closeModal(); toast("Found Ben - he's ready"); refreshStatus(); }
      else $("#bh-msg").innerHTML = `<span class="red"><b>Not there yet.</b> That folder needs to contain <span class="code">src</span> and <span class="code">models</span>.</span>`;
    } catch (e) { $("#bh-msg").textContent = e.message; }
  };
}
function renderJobBar(busy) {
  const el = $("#jobbar");
  if (!busy || !busy.length || location.hash.startsWith("#/job/")) { el.innerHTML = ""; return; }
  el.innerHTML = busy.map(j => {
    const f = j.total ? Math.min(1, (j.done_total || 0) / j.total) : 0;
    return `<div class="jobcard"><b>${esc(j.exp_name)}</b><span>${esc(j.status === "queued" ? "waiting" : j.phase || "")}</span>
      <div class="prog"><i style="width:${(100 * f).toFixed(1)}%"></i></div><a class="btn sm" href="#/job/${esc(j.id)}">Watch</a></div>`;
  }).join("");
}
setInterval(refreshStatus, 2500);

// =================================================================== router
const app = $("#app");
window.addEventListener("hashchange", route);
window.addEventListener("beforeunload", e => { if (S.dirty) { e.preventDefault(); e.returnValue = ""; } });
async function route() {
  const h = location.hash || "#/";
  if (S.dirty && S.lastHash.match(/^#\/(new|exp)\//) && h !== S.lastHash) {
    if (!confirm("You have unsaved changes to this experiment. Leave without saving?")) { history.replaceState(null, "", S.lastHash); return; }
    S.dirty = false;
  }
  S.lastHash = h;
  const sect = h.match(/^#\/(runs?|job)/) ? "runs" : h.startsWith("#/help") ? "help" : h.startsWith("#/about") ? "about" : h.startsWith("#/settings") ? "settings" : "lab";
  $$("nav a[data-nav]").forEach(a => a.classList.toggle("on", a.dataset.nav === sect));
  document.body.classList.toggle("noaction", !h.match(/^#\/(new|exp)\//));
  window.scrollTo(0, 0);
  const [, page, arg] = h.split("/");
  try {
    if (!page) return await pageHome();
    if (page === "new") return pageBuilder(newExperiment(arg || "duel"));
    if (page === "exp") return pageBuilder(await api("experiments/" + arg));
    if (page === "job") return pageJob(arg);
    if (page === "runs") return await pageRuns();
    if (page === "run") return await pageRun(arg);
    if (page === "help") return pageHelp(arg);
    if (page === "settings") return await pageSettings();
    if (page === "about") return await pageAbout(arg);
    app.innerHTML = `<p>Page not found. <a href="#/">Go to the lab</a></p>`;
  } catch (e) {
    app.innerHTML = `<div class="errbox">${esc(e.message)}</div><p><a class="btn" href="#/">Back to the lab</a></p>`;
  }
}

// =================================================================== HOME
async function pageHome() {
  const [exps, settings] = await Promise.all([api("experiments"), api("settings")]);
  S.settings = settings;
  const benMissing = S.status && !S.status.ben_folder;
  const korder = {dd: 0, duel: 1, hunt: 2};
  const mine = exps.filter(e => !e.example), examples = exps.filter(e => e.example).sort((a, b) => korder[a.kind] - korder[b.kind] || a.name.localeCompare(b.name));
  const tile = e => `<div class="tile">
      <div><span class="kind ${KIND[e.kind]?.cls}">${esc(KIND[e.kind]?.short || e.kind)}</span></div>
      <a class="ttl" href="#/exp/${esc(e.id)}">${esc(e.name.replace(/^Example:\s*/, "").replace(/^./, c => c.toUpperCase()))}</a>
      ${e.notes ? `<div class="nt">${esc(e.notes)}</div>` : ""}
      <div class="ft"><span class="muted">${e.runs ? `${e.runs} run${e.runs > 1 ? "s" : ""}` : "Not run yet"}</span>
        <span class="chips" style="gap:6px"><button type="button" class="btn sm" data-export="${esc(e.id)}" title="Save this experiment as a file you can send to someone">Export</button>${e.last_run ? `<a class="btn sm" href="#/run/${esc(e.last_run.id)}">Results</a>` : `<span class="btn sm" aria-hidden="true">Open</span>`}</span></div></div>`;
  app.innerHTML = `
  <section class="hero2">
    <h1>Deal. Bid.<br>Argue with maths.</h1>
    <p class="sub">Thousands of deals, a robot to bid them, and an honest answer to "which call is better?"</p>
  </section>
  ${benMissing ? `<div class="errbox" style="margin-top:22px">Ben is offline, so only "How good are these hands?" will run. <a href="#" id="benfix">Get Ben online &rarr;</a></div>` : ""}
  <section class="picks">
    <a class="pick lime" style="transform:rotate(-1.5deg)" href="#/new/dd"><span class="ico">&#9824;</span>
      <span class="t">How good are these hands?</span><span class="d">Game and slam odds. No bidding, so it's quick.</span><span class="go">Count the tricks &rarr;</span></a>
    <a class="pick pinkbg" style="transform:rotate(1deg)" href="#/new/duel"><span class="ico">&#9878;</span>
      <span class="t">Which call is better?</span><span class="d">Compare two or more calls on the same deals.</span><span class="go">Start a duel &rarr;</span></a>
    <a class="pick skybg" style="transform:rotate(-0.5deg)" href="#/new/hunt"><span class="ico">&#128269;</span>
      <span class="t">Which hands should make a call?</span><span class="d">Sweep seats and vulnerability; find the hands that gain. The longest runs.</span><span class="go">Hunt for patterns &rarr;</span></a>
  </section>
  <div class="shelfhead"><h2>Your experiments</h2><span class="chips" style="align-items:center"><span class="small muted">Got a .parlab.json file from someone?</span><label class="btn sm" style="cursor:pointer">Import an experiment<input type="file" accept=".json,application/json" id="importfile" hidden></label></span></div>
  ${mine.length ? `<div class="tiles">${mine.map(tile).join("")}</div>` : `<p class="muted" style="margin:8px 0 0">None yet. Pick a question above, or open an example below.</p>`}
  ${examples.length ? `<div class="shelfhead"><h2>Examples to try</h2><span class="hand">ready to run</span></div><div class="tiles">${examples.map(tile).join("")}</div>` : ""}`;
  $("#importfile").addEventListener("change", async ev => {
    const f = ev.target.files[0]; if (!f) return;
    try {
      const e = JSON.parse(await f.text());
      const saved = await api("import", {body: {experiment: e.experiment || e}});
      toast("Imported: " + saved.name); location.hash = "#/exp/" + saved.id;
    } catch (err) { toast("Couldn't import that file: " + err.message, 5000); }
  });
  $("#benfix")?.addEventListener("click", ev => { ev.preventDefault(); benHelp(); });
  $$("[data-export]").forEach(b => b.onclick = async ev => { ev.preventDefault(); ev.stopPropagation(); exportExperiment(await api("experiments/" + b.dataset.export)); });
}

// =================================================================== BUILDER
function pageBuilder(exp) {
  // fill gaps in older/imported experiments
  const base = newExperiment(exp.kind || "duel");
  for (const k of Object.keys(base)) if (exp[k] === undefined) exp[k] = clone(base[k]);
  for (const r of ROLES) { exp.players[r] = Object.assign({use_fixed: false, fixed: "", cond: {}}, exp.players[r] || {}); exp.players[r].cond = exp.players[r].cond || {}; }
  exp.sweep = Object.assign({positions: [], vuls: []}, exp.sweep || {});
  exp.auction = (exp.auction || []).map(normCall); exp.calls = (exp.calls || []).map(normCall);
  S.exp = exp; S.dirty = false; S.check = null; S.builderErr = "";
  renderBuilder();
  if (exp.id) loadPastRuns();
}

const sweepingPos = e => (e.sweep.positions || []).length > 0;
const sweepingVul = e => (e.sweep.vuls || []).length > 0;
function effAuction(e) { return sweepingPos(e) ? Array(Math.min(...e.sweep.positions) - 1).fill("PASS") : e.auction; }

function renderBuilder() {
  const e = S.exp, k = e.kind;
  const kd = KIND[k];
  app.innerHTML = `
  <div class="sec-head" style="margin-top:14px"><span class="kind ${kd.cls}" style="font-size:14px">${esc(kd.short)}</span><span class="hand">${esc(kd.name)}</span></div>
  <div class="card">
    <div class="row">
      <label class="f" style="flex:2 1 380px">Experiment name
        <input type="text" data-path="name" value="${esc(e.name)}" placeholder="e.g. Open 3\u2663 in 3rd seat with a broken suit?" maxlength="120"></label>
      <label class="f" style="flex:1 1 200px">Tags (optional)
        <input type="text" data-path="tags" value="${esc(e.tags)}" placeholder="preempts, club night"></label>
    </div>
    <label class="f" style="margin-top:10px">Notes (what are you trying to find out?)
      <textarea data-path="notes" placeholder="Anything you want to remember. It is saved with the experiment and shown with the results.">${esc(e.notes)}</textarea></label>
    <div class="row" style="margin-top:10px;align-items:center;gap:10px"><div class="small muted" style="flex:1 1 300px">Share it: <b>Export</b> saves this experiment as a small file in your Downloads folder. Send it to a friend; they click <b>Import an experiment</b> on the Lab page and get exactly the same deals.</div>
      <button type="button" class="btn sm" data-act="export" style="flex:0 0 auto">Export to a file</button></div>
    <div class="chips" style="margin-top:12px"><span class="small muted" style="align-self:center">Experiment type:</span>
      ${Object.entries(KIND).map(([kk, v]) => `<button type="button" class="chip ${kk === k ? "on" : ""}" data-act="kind" data-v="${kk}">${esc(v.name)}</button>`).join("")}</div>
  </div>

  <section class="sec"><div class="sec-head"><span class="num">1</span><h2>The table</h2></div>
    <div class="card"><div class="row">
      <div style="flex:2 1 420px">
        <div class="f" style="font-weight:800">Your seat</div>
        <div class="chips" style="margin-top:6px">${[1, 2, 3, 4].map(p => `<button type="button" class="chip ${!sweepingPos(e) && e.position === p ? "on" : ""}" data-act="pos" data-v="${p}" ${sweepingPos(e) ? "disabled" : ""}>${POSTXT[p]}</button>`).join("")}</div>
        <p class="hint">1st seat = you are the dealer. In 3rd seat, partner dealt and RHO called before you.</p>
        <div class="f" style="font-weight:800;margin-top:14px">Vulnerability</div>
        <div class="chips" style="margin-top:6px">${VULS.map(([v, t]) => `<button type="button" class="chip ${!sweepingVul(e) && e.vul === v ? "on" : ""}" data-act="vul" data-v="${v}" ${sweepingVul(e) ? "disabled" : ""}>${t}${v === "we" || v === "they" ? " vul" : ""}</button>`).join("")}</div>
        <details class="more" ${sweepingPos(e) || sweepingVul(e) ? "open" : ""}><summary>Sweep: run several seats and vulnerabilities in one go</summary>
          <p class="hint">Tick more than one and The ParLab runs every combination (max 16), then shows them side by side. When you sweep seats, everyone before you passes.</p>
          <div class="f" style="font-weight:800;margin-top:8px">Seats</div>
          <div class="chips" style="margin-top:4px">${[1, 2, 3, 4].map(p => `<button type="button" class="chip lime ${e.sweep.positions.includes(p) ? "on" : ""}" data-act="swpos" data-v="${p}">${POSTXT[p]}</button>`).join("")}</div>
          <div class="f" style="font-weight:800;margin-top:10px">Vulnerabilities</div>
          <div class="chips" style="margin-top:4px">${VULS.map(([v, t]) => `<button type="button" class="chip lime ${e.sweep.vuls.includes(v) ? "on" : ""}" data-act="swvul" data-v="${v}">${t}${v === "we" || v === "they" ? " vul" : ""}</button>`).join("")}</div>
          ${sweepingPos(e) ? `<div class="card flat cream" style="margin-top:12px;padding:12px 14px">
            <b>What a player who passed before you can hold</b> <span class="small muted">(added to that player's own conditions)</span>
            <div class="fields" style="margin-top:8px"><label class="f">HCP<input type="text" data-path="passed.hcp" value="${esc(e.passed.hcp || "")}"></label>
              <label class="f" style="grid-column:span 3">Rule<input type="text" data-path="passed.rule" value="${esc(e.passed.rule || "")}"></label></div>
            <p class="hint">Default: 0-11 HCP and not a 6-card suit with 5+ HCP (they would have preempted). With Ben's check switched on, Ben must also agree he'd have passed.</p></div>` : ""}
        </details>
      </div>
      <div style="flex:1 1 260px">${compassHtml(e)}</div>
    </div></div>
  </section>

  ${k === "dd" ? "" : `
  <section class="sec"><div class="sec-head"><span class="num">2</span><h2>The auction so far</h2></div>
    <div class="card">${auctionHtml(e)}</div>
  </section>
  <section class="sec"><div class="sec-head"><span class="num">3</span><h2>Your options</h2><span class="muted">pick the calls to compare at your turn</span></div>
    <div class="card"><div class="row">
      <div style="flex:0 1 380px">${bidBoxHtml(e)}</div>
      <div style="flex:1 1 300px">
        <div class="f" style="font-weight:800">Comparing</div>
        <div class="picked">${e.calls.length ? e.calls.map((c, i) => `<span class="call ${i === 0 ? "base" : ""}">${callHtml(c)}${i === 0 ? `<span class="small">&nbsp;baseline</span>` : `<span class="small">&nbsp;tested</span><button type="button" title="Make this the baseline" data-act="base" data-v="${c}">&#8679;</button>`}<button type="button" title="Remove" data-act="uncall" data-v="${c}">&times;</button></span>`).join("") : `<span class="muted">Click calls in the bid box.</span>`}</div>
        <p class="hint">The first call is the baseline: every other call is measured against it, as if the other table in a team match made the baseline call.</p>
        <label class="chk" style="margin-top:12px"><input type="checkbox" data-path="ben_choice" ${e.ben_choice ? "checked" : ""}><span>Also let Ben choose my call<span class="sub">Adds a line where Ben bids for you too: handy to see what the robot thinks.</span></span></label>
      </div>
    </div></div>
  </section>`}

  <section class="sec"><div class="sec-head"><span class="num">${k === "dd" ? 2 : 4}</span><h2>What everyone holds</h2>
      <span class="muted">${k === "dd" ? "your hand, and anything you know about the others" : "your hand, and what the others' calls (or passes) tell you"}</span></div>
    <div class="grid4">${ROLES.map(r => playerHtml(e, r)).join("")}</div>
    ${k !== "dd" && effAuction(e).length ? `<div class="card flat cream" style="margin-top:18px"><label class="chk"><input type="checkbox" data-path="ben_check" ${e.ben_check ? "checked" : ""}><span>Ben must agree with the earlier calls (recommended)
      <span class="sub">Each deal is kept only if Ben, holding those cards, would have made the same calls as in the auction. Your descriptions above narrow the deals down first (so it's fast); Ben's check then removes hands that wouldn't really have bid that way. ${e.players.me.use_fixed ? "Your own fixed hand isn't checked." : ""}</span></span></label></div>` : ""}
  </section>

  ${k === "dd" ? `<section class="sec"><div class="sec-head"><span class="num">3</span><h2>Contracts to score</h2><span class="muted">optional</span></div>
    <div class="card"><label class="f">Contracts, separated by commas
      <input type="text" data-path="contracts_txt" value="${esc((e.contracts || []).join(", "))}" placeholder="4S by us, 3NT by partner, 5Cx by them"></label>
      <p class="hint">For each one you'll see how often it makes and its average score. "by us" (or no declarer) = whichever of you and partner takes more tricks. You can also write by me, by partner, by LHO, by RHO, by them. Add x for doubled.</p></div></section>` : ""}

  <section class="sec"><div class="sec-head"><span class="num">${k === "dd" ? 4 : 5}</span><h2>Run settings</h2></div>
    <div class="card"><div class="row">
      <div><label class="f">Number of deals${sweepingPos(e) || sweepingVul(e) ? " (for each combination)" : ""}<input type="number" min="1" max="20000" data-path="run.deals" value="${e.run.deals}"></label>
        <div class="chips" style="margin-top:6px">${[50, 200, 500, 1000, 2000].map(n => `<button type="button" class="chip sm ${+e.run.deals === n ? "on" : ""}" data-act="deals" data-v="${n}">${n}</button>`).join("")}</div>
        <p class="hint" id="estimate">${estimateText(e)}</p></div>
      <div><label class="f">Seed<input type="number" data-path="run.seed" value="${e.run.seed}"></label>
        <p class="hint">Same seed = the same deals every time, so a friend can reproduce your run. Change it for a fresh batch.</p></div>
      ${k === "dd" ? "" : `<div><label class="f">How Ben bids<select data-path="run.mode"><option value="nn" ${e.run.mode === "nn" ? "selected" : ""}>Fast (neural net only)</option><option value="full" ${e.run.mode === "full" ? "selected" : ""}>Full (simulates before each bid; very slow)</option></select></label>
        ${e.run.mode === "full" ? `<label class="f" style="margin-top:8px">Hands Ben simulates per bid<input type="number" min="10" max="1000" data-path="run.samples" value="${e.run.samples}"></label>` : ""}
        <p class="hint">Fast is fine for most questions. Full is closer to how Ben plays online but takes 20-50 times longer.</p></div>`}
    </div></div>
  </section>

  <section class="sec" id="pastruns"></section>
  <section class="sec noprint"><div class="sec-head"><h2>Check before you run</h2><span class="muted">shows example deals that fit, without Ben (takes a second)</span></div><div id="checkout"></div></section>

  <div class="actionbar">
    <input type="text" id="runname" placeholder="Name this run (optional)" maxlength="100">
    <button type="button" class="btn" data-act="check">Check deals</button>
    <button type="button" class="btn" data-act="save">Save</button>
    <button type="button" class="btn go" data-act="run">Run &#9654;</button>
    <span class="spacer"></span>
    <button type="button" class="btn sm" data-act="dup">Duplicate</button>
    <button type="button" class="btn sm" data-act="export">Export to a file</button>
    ${e.id ? `<button type="button" class="btn sm" data-act="delete">Delete</button>` : ""}
    ${S.builderErr ? `<div class="err">${esc(S.builderErr)}</div>` : ""}
  </div>`;
  if (S.check) renderCheck();
  if (S.pastRuns) renderPastRuns();
}

function compassHtml(e) {
  const pos = sweepingPos(e) ? null : e.position, d = pos ? dealerFor(pos) : null;
  const seat = (role) => { const s = ROLE_SEAT[role]; return `<div class="seat ${role === "me" ? "me" : ""} ${d === s ? "dealer" : ""}">${ROLE_NAME[role]}<br><span class="small muted">${SEATNAME[SEATS[s]]}</span></div>`; };
  const vul = sweepingVul(e) ? "several vuls" : (e.vul === "none" ? "Nobody vul" : e.vul === "both" ? "Both vul" : e.vul === "we" ? "We're vul" : "They're vul");
  return `<div class="compass"><div></div>${seat("partner")}<div></div>${seat("lho")}<div class="mid">${pos ? POSTXT[pos] : "several seats"}<br>${vul}</div>${seat("rho")}<div></div>${seat("me")}<div></div></div>
    <p class="hint">You always sit South. D marks the dealer.</p>`;
}

function auctionHtml(e) {
  if (sweepingPos(e)) return `<p><b>Sweeping seats:</b> everyone before you passes, then it's your turn. Untick the seats in "Sweep" to write your own auction.</p>`;
  const dealer = dealerFor(e.position);
  const cols = [3, 0, 1, 2];               // W N E S
  const lead = cols.indexOf(dealer);
  const cells = [];
  for (let i = 0; i < lead; i++) cells.push(`<td></td>`);
  e.auction.forEach((c, i) => cells.push(`<td>${callPicker(e.auction.slice(0, i), c, i)}</td>`));
  cells.push(`<td><span class="q">?</span></td>`);
  let rows = "";
  for (let i = 0, r = 1; i < cells.length; i += 4, r++) rows += `<tr><td class="rnd">Round ${r}</td>` + cells.slice(i, i + 4).join("") + "</tr>";
  const bad = e.auction.some((c, i) => !legal(e.auction.slice(0, i), c));
  const over = auctionOver(e.auction);
  return `<table class="auc"><thead><tr><th></th>${cols.map(s => `<th class="${s === 2 ? "me" : ""}">${ROLE_NAME[SEAT_ROLE[s]]}${s === dealer ? '<span class="dealer-tag">D</span>' : ""}<br><span class="muted">${SEATNAME[SEATS[s]]}</span></th>`).join("")}</tr></thead><tbody>${rows}</tbody></table>
    <div class="chips" style="margin-top:10px"><button type="button" class="btn sm" data-act="round+">+ another round</button>
      ${e.auction.length >= 4 ? `<button type="button" class="btn sm" data-act="round-">&minus; remove last round</button>` : ""}
      <button type="button" class="btn sm" data-act="aucclear">Reset to all pass</button></div>
    ${bad ? `<div class="errbox">A call in red isn't legal after the calls before it. Change it.</div>` : ""}
    ${over ? `<div class="errbox">This auction is already over before your turn.</div>` : ""}
    <p class="hint">The auction reads left to right, round by round, starting with the dealer (D). For each call, pick the level (or Pass / X / XX) in the first box and the suit in the second. When a player makes a call, their description below fills in with a typical meaning, which you can edit.</p>`;
}
function callPicker(prior, c, i) {
  /* Two boxes: [Pass | X | XX | 1..7] and, for a bid, [club diamond heart spade NT]. */
  const isBid = /^[1-7]/.test(c);
  const ok = legal(prior, c);
  const lvOpts = ["PASS", "X", "XX"].filter(x => legal(prior, x) || x === c).map(x => [x, x === "PASS" ? "Pass" : x]);
  for (let l = 1; l <= 7; l++) if ("CDHSN".split("").some(st => legal(prior, l + st)) || (isBid && c[0] === String(l))) lvOpts.push([String(l), String(l)]);
  const cur = isBid ? c[0] : c;
  let h = `<span class="callpick"><select class="lv ${ok ? "" : "bad"}" data-act="auclvl" data-i="${i}" aria-label="Call ${i + 1}: level">${lvOpts.map(([v, t]) => `<option value="${v}" ${v === cur ? "selected" : ""}>${t}</option>`).join("")}</select>`;
  if (isBid) {
    const sts = "CDHSN".split("").filter(st => legal(prior, c[0] + st) || c[1] === st);
    h += `<select class="st ${ok ? "" : "bad"}" data-act="aucstr" data-i="${i}" aria-label="Call ${i + 1}: suit">${sts.map(st => `<option value="${st}" ${st === c[1] ? "selected" : ""}>${st === "N" ? "NT" : SYM[st]}</option>`).join("")}</select>`;
  }
  return h + "</span>";
}

function bidBoxHtml(e) {
  const au = effAuction(e);
  let h = `<div class="bidbox">`;
  for (let l = 1; l <= 7; l++) for (const s of "CDHSN") { const c = l + s; h += `<button type="button" data-act="call" data-v="${c}" class="${e.calls.includes(c) ? "on" : ""}" ${legal(au, c) ? "" : "disabled"}>${callHtml(c)}</button>`; }
  h += `<div class="wide">${["PASS", "X", "XX"].map(c => `<button type="button" data-act="call" data-v="${c}" class="${e.calls.includes(c) ? "on" : ""}" ${legal(au, c) ? "" : "disabled"}>${callText(c)}</button>`).join("")}</div></div>`;
  return h;
}

function playerCalls(e, role) {
  const au = effAuction(e), d = sweepingPos(e) ? dealerFor(Math.min(...e.sweep.positions)) : dealerFor(e.position);
  return au.map((c, i) => [c, i]).filter(([c, i]) => (d + i) % 4 === ROLE_SEAT[role]);
}

function playerHtml(e, role) {
  const p = e.players[role], c = p.cond || {};
  const calls = e.kind === "dd" ? [] : playerCalls(e, role);
  const did = calls.length ? calls.map(([x]) => callHtml(x)).join(", ") : "";
  const fx = parseFixed(p.fixed);
  const fixedTxt = p.use_fixed;
  return `<div class="card player ${role === "me" ? "me" : ""}" data-role="${role}">
    <h3><span>${ROLE_LONG[role]}</span>${did ? `<span class="tag">called ${did}</span>` : ""}</h3>
    <div class="seg" style="margin-top:8px"><button type="button" class="${!fixedTxt ? "on" : ""}" data-act="mode" data-role="${role}" data-v="desc">Describe</button><button type="button" class="${fixedTxt ? "on" : ""}" data-act="mode" data-role="${role}" data-v="fixed">Exact cards</button></div>
    ${fixedTxt ? `
      <label class="f" style="margin-top:10px">Cards (spades.hearts.diamonds.clubs)
        <input type="text" data-path="players.${role}.fixed" value="${esc(p.fixed)}" placeholder="KQJ9xxx.x.xx.xxx" class="${p.fixed && !fx.ok ? "bad" : ""}" autocomplete="off" spellcheck="false"></label>
      <div class="handprev" data-prev="${role}">${fx.ok ? handHtml(p.fixed.toUpperCase().replace(/10/g, "T")) : `<span class="small ${p.fixed ? "red" : "muted"}">${esc(fx.err || "x = any small card (2-7). A void: leave the suit empty, e.g. AKxxx..KQxx.Jxxx")}</span>`}</div>`
    : `
      <label class="f" style="margin-top:10px">Start from a preset
        <select data-act="preset" data-role="${role}"><option value="">Choose\u2026</option>${Object.keys(PRESETS).map(n => `<option>${esc(n)}</option>`).join("")}</select></label>
      <div class="fields" style="margin-top:10px">${MAIN_FIELDS.map(([k, l, ph]) => condInput(role, k, l, ph, c)).join("")}
        <label class="f">Balanced?<select data-path="players.${role}.cond.balanced"><option value="">Any</option><option value="yes" ${c.balanced === "yes" ? "selected" : ""}>Yes</option><option value="no" ${c.balanced === "no" ? "selected" : ""}>No</option></select></label></div>
      <details class="more" ${MORE_FIELDS.some(([k]) => c[k]) || c.max_shape || c.shapes || c.rule ? "open" : ""}><summary>More conditions</summary>
        <div class="fields wide" style="margin-top:8px">${MORE_FIELDS.map(([k, l, ph]) => condInput(role, k, l, ph, c)).join("")}
          <label class="f">Wildest shape allowed<select data-path="players.${role}.cond.max_shape"><option value="">Any</option>${PATTERNS.slice(0, 26).map(pt => `<option ${c.max_shape === pt ? "selected" : ""}>${pt}</option>`).join("")}</select></label>
          <label class="f">Only these shapes<input type="text" data-path="players.${role}.cond.shapes" value="${esc(c.shapes || "")}" placeholder="7-2-2-2, 7-3-2-1"></label></div>
        <label class="f" style="margin-top:8px">Rule (anything else)<input type="text" data-path="players.${role}.cond.rule" value="${esc(c.rule || "")}" placeholder="e.g. TOP3_C >= 2 and MAJ4 == 0" spellcheck="false"></label>
        <p class="hint">Rules can use ${esc(RULE_HELP)}. <a href="#/help/conditions">Examples</a></p>
      </details>`}
    ${p.auto_note ? `<div class="autonote">Filled in from their call: <b>${esc(p.auto_note)}</b>. Check it matches your methods.</div>` : ""}
    <div class="descr" data-descr="${role}">${fixedTxt ? "" : "Holds: " + esc(describeCond(c))}</div>
  </div>`;
}
function condInput(role, k, l, ph, c) {
  return `<label class="f">${l}<input type="text" data-path="players.${role}.cond.${k}" value="${esc(c[k] || "")}" placeholder="${ph || "any"}" autocomplete="off"></label>`;
}

function estimateText(e) {
  const runs = Math.max(1, (e.sweep.positions.length || 1) * (e.sweep.vuls.length || 1));
  const n = (+e.run.deals || 0) * runs;
  let per;
  if (e.kind === "dd") per = 0.012;
  else { const lines = e.calls.length + (e.ben_choice ? 1 : 0); per = 0.03 + lines * 0.035 * (e.run.mode === "full" ? 30 : 1) + (e.ben_check && effAuction(e).length ? 0.05 : 0); }
  const s = n * per;
  const t = s < 60 ? "under a minute" : s < 3600 ? `about ${Math.round(s / 60)} minute${Math.round(s / 60) > 1 ? "s" : ""}` : `about ${(s / 3600).toFixed(1)} hours`;
  return `${n.toLocaleString()} deals in total: ${t} on a typical laptop (rare conditions take longer).`;
}

function setPath(obj, path, val) {
  const ks = path.split("."); let o = obj;
  for (let i = 0; i < ks.length - 1; i++) o = o[ks[i]] = o[ks[i]] || {};
  o[ks.at(-1)] = val;
}

// builder events (delegated)
app.addEventListener("input", ev => {
  const t = ev.target; if (!S.exp || !t.dataset.path || !location.hash.match(/^#\/(new|exp)/)) return;
  if (t.tagName === "SELECT" || t.type === "checkbox") return;     // handled by change
  let v = t.value;
  if (t.dataset.path === "contracts_txt") { S.exp.contracts = v.split(",").map(x => x.trim()).filter(Boolean); }
  else if (t.type === "number") setPath(S.exp, t.dataset.path, v === "" ? "" : +v);
  else setPath(S.exp, t.dataset.path, v);
  S.dirty = true;
  const m = t.dataset.path.match(/^players\.(\w+)\.(cond|fixed)/);
  if (m) {
    const role = m[1]; S.exp.players[role].auto_note = "";
    if (m[2] === "fixed") {
      const fx = parseFixed(v), pv = $(`[data-prev="${role}"]`);
      t.classList.toggle("bad", !!v && !fx.ok);
      if (pv) pv.innerHTML = fx.ok ? handHtml(v.toUpperCase().replace(/10/g, "T")) : `<span class="small ${v ? "red" : "muted"}">${esc(fx.err || "")}</span>`;
    } else { const d = $(`[data-descr="${role}"]`); if (d) d.textContent = "Holds: " + describeCond(S.exp.players[role].cond); }
  }
  if (t.dataset.path.startsWith("run.")) { const es = $("#estimate"); if (es) es.textContent = estimateText(S.exp); }
});
app.addEventListener("change", ev => {
  const t = ev.target; if (!S.exp || !location.hash.match(/^#\/(new|exp)/)) return;
  if (t.dataset.act === "auclvl" || t.dataset.act === "aucstr") {
    const i = +t.dataset.i, prior = S.exp.auction.slice(0, i), cur = S.exp.auction[i];
    let v;
    if (t.dataset.act === "aucstr") v = cur[0] + t.value;
    else if (/^[1-7]$/.test(t.value)) {
      const keep = /^[1-7]/.test(cur) ? cur[1] : null;
      v = keep && legal(prior, t.value + keep) ? t.value + keep : t.value + ("CDHSN".split("").find(st => legal(prior, t.value + st)) || "C");
    } else v = t.value;
    S.exp.auction[i] = v; S.dirty = true;
    const seat = (dealerFor(S.exp.position) + i) % 4, role = SEAT_ROLE[seat];
    const first = playerCalls(S.exp, role)[0];
    const pl = S.exp.players[role];
    if (first && first[1] === i && !pl.use_fixed && (condEmpty(pl.cond) || pl.auto_note)) {
      const sug = suggestFor(S.exp, i);
      if (sug) { pl.cond = clone(sug[1]); pl.auto_note = sug[0]; } else if (pl.auto_note) { pl.cond = {}; pl.auto_note = ""; }
    }
    return renderBuilder();
  }
  if (t.dataset.act === "preset") {
    const role = t.dataset.role; if (!t.value) return;
    S.exp.players[role].cond = clone(PRESETS[t.value]); S.exp.players[role].auto_note = ""; S.dirty = true; return renderBuilder();
  }
  if (t.dataset.path) {
    const v = t.type === "checkbox" ? t.checked : t.value;
    setPath(S.exp, t.dataset.path, v); S.dirty = true;
    if (t.dataset.path === "run.mode" || t.type === "checkbox") return renderBuilder();
    const m = t.dataset.path.match(/^players\.(\w+)\.cond/);
    if (m) { const d = $(`[data-descr="${m[1]}"]`); if (d) d.textContent = "Holds: " + describeCond(S.exp.players[m[1]].cond); }
  }
});
app.addEventListener("click", async ev => {
  const b = ev.target.closest("[data-act]"); if (!b || !S.exp || !location.hash.match(/^#\/(new|exp)/)) return;
  if (b.tagName === "SELECT") return;
  const e = S.exp, act = b.dataset.act, v = b.dataset.v;
  const rer = () => { S.dirty = true; renderBuilder(); };
  switch (act) {
    case "kind":
      e.kind = v;
      if (v === "hunt" && e.players.me.use_fixed && !e.players.me.fixed) e.players.me.use_fixed = false;
      return rer();
    case "pos": e.position = +v; e.auction = Array(+v - 1).fill("PASS"); resetAuto(e); applyPassSuggestions(e); return rer();
    case "vul": e.vul = v; return rer();
    case "swpos": toggleIn(e.sweep.positions, +v); e.sweep.positions.sort(); return rer();
    case "swvul": toggleIn(e.sweep.vuls, v); return rer();
    case "round+": e.auction.push("PASS", "PASS", "PASS", "PASS"); return rer();
    case "round-": e.auction.splice(-4, 4); return rer();
    case "aucclear": e.auction = Array(e.position - 1).fill("PASS"); resetAuto(e); applyPassSuggestions(e); return rer();
    case "call": if (e.calls.includes(v)) e.calls = e.calls.filter(x => x !== v); else e.calls.push(v); return rer();
    case "uncall": e.calls = e.calls.filter(x => x !== v); return rer();
    case "base": e.calls = [v, ...e.calls.filter(x => x !== v)]; return rer();
    case "deals": e.run.deals = +v; return rer();
    case "mode": { const p = e.players[b.dataset.role]; p.use_fixed = v === "fixed"; return rer(); }
    case "save": return saveExp();
    case "check": return doCheck();
    case "run": return doRun();
    case "dup": { const c = clone(e); delete c.id; delete c.example; c.name = (c.name || "Experiment").replace(/^Example:\s*/, "") + " (copy)"; history.pushState(null, "", "#/new/" + c.kind); S.lastHash = location.hash; pageBuilder(c); S.dirty = true; toast("Copied - change what you like, then Save"); return; }
    case "export": exportExperiment(e); return;
    case "delete":
      if (!await confirmBox(`Delete the experiment <b>${esc(e.name)}</b>? Its saved results stay on the Results page.`)) return;
      await api("experiments/" + e.id, {method: "DELETE"}); S.dirty = false; location.hash = "#/"; return;
  }
});
function toggleIn(arr, v) { const i = arr.indexOf(v); if (i >= 0) arr.splice(i, 1); else arr.push(v); }
function resetAuto(e) { for (const r of ROLES) if (e.players[r].auto_note) { e.players[r].cond = {}; e.players[r].auto_note = ""; } }
function applyPassSuggestions(e) {
  e.auction.forEach((c, i) => {
    const role = SEAT_ROLE[(dealerFor(e.position) + i) % 4], pl = e.players[role];
    const first = playerCalls(e, role)[0];
    if (first && first[1] === i && !pl.use_fixed && condEmpty(pl.cond)) { const s = suggestFor(e, i); if (s) { pl.cond = clone(s[1]); pl.auto_note = s[0]; } }
  });
}

function exportExperiment(e) {
  const c = Object.assign({}, e); delete c.id; delete c.example; delete c.created; delete c.updated;
  download(fileSafe(c.name || "experiment") + ".parlab.json", JSON.stringify(c, null, 2), "application/json");
  toast("Saved to your Downloads folder as a .parlab.json file", 4000);
}
function builderError(msg) { S.builderErr = msg; renderBuilder(); if (msg) toast(msg.length > 90 ? "Problem - see the message at the bottom" : msg, 4000); }
async function saveExp(quiet) {
  const e = S.exp;
  if (!String(e.name || "").trim()) { builderError("Give the experiment a name first (top of the page)."); $("[data-path=name]")?.focus(); return null; }
  try {
    const saved = await api("experiments", {body: e});
    S.exp = Object.assign(e, {id: saved.id}); S.dirty = false; S.builderErr = "";
    if (!location.hash.endsWith(saved.id)) { history.replaceState(null, "", "#/exp/" + saved.id); S.lastHash = location.hash; }
    if (!quiet) { toast("Saved"); renderBuilder(); }
    return saved;
  } catch (err) { builderError(err.message); return null; }
}
async function doCheck() {
  const out = $("#checkout"); out.innerHTML = `<p class="muted">Dealing\u2026</p>`;
  out.scrollIntoView({behavior: "smooth", block: "start"});
  try { S.check = await api("check", {body: Object.assign({}, S.exp, {name: S.exp.name || "check"})}); S.builderErr = ""; renderCheck(); }
  catch (err) { S.check = null; out.innerHTML = `<div class="errbox">${esc(err.message)}</div>`; }
}
function renderCheck() {
  const c = S.check, out = $("#checkout"); if (!out || !c) return;
  out.innerHTML = `<div class="card">
    <div class="okbox"><b>Looks good.</b> ${c.plans.length > 1 ? `${c.plans.length} runs: ${esc(c.plans.join(" \u00b7 "))}. Examples are for the first one (${esc(c.first)}).` : esc(c.first)}.
      About ${Math.round(c.tries).toLocaleString()} random deal${Math.round(c.tries) === 1 ? "" : "s"} tried for each one that fits.</div>
    ${c.warnings.map(w => `<div class="errbox" style="font-weight:500">${esc(w)}</div>`).join("")}
    <table class="t" style="margin:8px 0 4px"><tbody>${ROLES.map(r => `<tr><td><b>${ROLE_LONG[r]}</b></td><td style="text-align:left">${esc(c.players[r])}</td></tr>`).join("")}</tbody></table>
    ${c.before.length ? `<p class="small">Auction before your turn: ${c.before.map(callHtml).join(" \u2013 ")}</p>` : ""}
    <div class="examples">${c.deals.map((d, i) => `<div class="dealcard"><b class="small">Example ${i + 1}</b>${dealHtml(d.hands, {dealer: c.dealer, hcp: d.hcp})}</div>`).join("")}</div>
  </div>`;
}
async function doRun() {
  const e = S.exp;
  if (e.kind !== "dd" && e.calls.length + (e.ben_choice ? 1 : 0) < 2) return builderError("Pick at least two calls to compare (or one call and tick 'Also let Ben choose').");
  if (e.kind !== "dd" && S.status && !S.status.ben_folder) return builderError("Ben isn't set up yet, so bidding experiments can't run. Go to Settings and tell me where Ben is.");
  const saved = await saveExp(true); if (!saved) return;
  try {
    const job = await api("run", {body: Object.assign({}, S.exp, {_run_name: $("#runname").value})});
    S.dirty = false; location.hash = "#/job/" + job.id;
  } catch (err) { builderError(err.message); }
}
async function loadPastRuns() {
  try { S.pastRuns = await api("runs?exp=" + encodeURIComponent(S.exp.id)); renderPastRuns(); } catch (e) { }
}
function renderPastRuns() {
  const el = $("#pastruns"); if (!el || !S.pastRuns || !S.pastRuns.length) { if (el) el.innerHTML = ""; return; }
  el.innerHTML = `<div class="sec-head"><h2>Past runs of this experiment</h2></div><div class="card shelf">${S.pastRuns.map(r => runItemHtml(r)).join("")}</div>`;
}
function runItemHtml(r) {
  const d = new Date(r.started * 1000);
  return `<div class="item"><div><a class="name" href="#/run/${esc(r.id)}">${esc(r.name)}</a> <span class="small muted">${d.toLocaleString()} \u00b7 ${r.deals.toLocaleString()} deals${r.runs.length > 1 ? ` \u00b7 ${r.runs.length} combinations` : ""}${r.status !== "done" ? ` \u00b7 ${esc(r.status)}` : ""}</span>
    <div class="small">${esc(r.summary || "")}${r.note ? ` \u00b7 <i>${esc(r.note)}</i>` : ""}</div></div><a class="btn sm" href="#/run/${esc(r.id)}">Open</a></div>`;
}

// =================================================================== deal display
function dealHtml(hands, o = {}) {
  const role = s => SEAT_ROLE[s];
  const cell = (s, cls) => `<div class="h ${cls} ${s === 2 ? "me" : ""}"><b>${ROLE_NAME[role(s)]} (${SEATS[s]})${o.hcp ? ` \u00b7 ${o.hcp[s]} HCP` : ""}</b>${handHtml(hands[s], "<br>")}</div>`;
  return `<div class="deal">${cell(0, "n")}${cell(3, "w")}<div class="c">${o.dealer ? `Dealer ${o.dealer}` : ""}${o.vul ? `<br>${esc(o.vul)}` : ""}</div>${cell(1, "e")}${cell(2, "s")}</div>`;
}
function hcpOf(h) { let n = 0; for (const ch of h) n += {A: 4, K: 3, Q: 2, J: 1}[ch] || 0; return n; }

// =================================================================== JOB (progress)
async function pageJob(id) {
  app.innerHTML = `<div class="card" style="margin-top:20px" id="jobbox"><p>Starting\u2026</p></div>`;
  $("#jobbar").innerHTML = "";
  while (location.hash === "#/job/" + id) {
    let j;
    try { j = await api("jobs/" + id); } catch (e) { $("#jobbox").innerHTML = `<div class="errbox">${esc(e.message)}</div>`; return; }
    const f = j.total ? Math.min(1, (j.done_total || 0) / j.total) : 0;
    const cur = j.current || {};
    const live = cur.live ? Object.entries(cur.live) : [];
    const left = cur.elapsed && cur.done ? (cur.elapsed / cur.done) * (j.total - (j.done_total || 0)) : null;
    $("#jobbox").innerHTML = `
      <div class="hand">${j.status === "running" ? "the lab is busy" : j.status === "queued" ? "waiting its turn" : j.status === "done" ? "all done" : j.status}</div>
      <h2 style="margin-top:6px">${esc(j.exp_name)} <span class="muted" style="font-weight:500">\u00b7 ${esc(j.name)}</span></h2>
      <p>${esc(j.phase || "")}</p>
      <div class="prog" style="height:22px;border:2.5px solid var(--ink);background:#fff"><i style="width:${(100 * f).toFixed(1)}%"></i></div>
      <p class="small">${(j.done_total || 0).toLocaleString()} of ${(j.total || 0).toLocaleString()} deals${left ? ` \u00b7 about ${left < 90 ? Math.round(left) + " seconds" : Math.round(left / 60) + " minutes"} left` : ""}${cur.tries ? ` \u00b7 ${Math.round(cur.tries).toLocaleString()} random deals tried per deal kept` : ""}${cur.ben_rejected ? ` \u00b7 ${cur.ben_rejected.toLocaleString()} thrown out because Ben wouldn't have bid that way` : ""}</p>
      ${live.length ? `<div class="card flat cream" style="margin-top:10px"><b>Running estimate</b> <span class="small muted">(${esc(cur.label || "")}; settles down as deals come in)</span>
        <table class="t" style="margin-top:6px"><tbody>${live.map(([k, [m, h]]) => `<tr><td>${esc(k)}</td><td>${fmt(m)} IMPs/board</td><td class="muted">\u00b1 ${h.toFixed(2)}</td></tr>`).join("")}</tbody></table></div>` : ""}
      ${j.error ? `<div class="errbox">${esc(j.error)}</div>` : ""}
      <div class="chips" style="margin-top:14px">
        ${["running", "queued"].includes(j.status) ? `<button class="btn" type="button" id="stopbtn">Stop and keep what's done</button>` : ""}
        ${j.saved ? `<a class="btn go" href="#/run/${esc(j.id)}">See the results &rarr;</a>` : ""}
        <a class="btn" href="#/exp/${esc(j.exp_id)}">Back to the experiment</a></div>`;
    const sb = $("#stopbtn"); if (sb) sb.onclick = async () => { await api(`jobs/${id}/stop`, {body: {}}); toast("Stopping after the current deal\u2026"); };
    if (["done", "stopped", "error"].includes(j.status) && j.finished) {
      if (j.saved && j.status !== "error") { await sleep(600); if (location.hash === "#/job/" + id) location.hash = "#/run/" + id; }
      return;
    }
    await sleep(1000);
  }
}

// =================================================================== RESULTS LIST
async function pageRuns() {
  const [runs, folders] = await Promise.all([api("runs"), api("folders")]);
  S.runsView = S.runsView || {folder: "all", q: ""};
  const V = S.runsView;
  if (V.folder !== "all" && V.folder !== "none" && !folders.find(f => f.id === V.folder)) V.folder = "all";
  const count = id => runs.filter(r => id === "all" ? true : id === "none" ? !r.folder : r.folder === id).length;
  const shown = runs.filter(r => (V.folder === "all" || (V.folder === "none" ? !r.folder : r.folder === V.folder))
    && (!V.q || (r.name + " " + r.exp_name + " " + (r.note || "")).toLowerCase().includes(V.q.toLowerCase())));
  const cur = folders.find(f => f.id === V.folder);
  const fOpts = r => `<option value="">No folder</option>` + folders.map(f => `<option value="${esc(f.id)}" ${f.id === r.folder ? "selected" : ""}>${esc(f.name)}</option>`).join("");
  app.innerHTML = `<div class="sec-head" style="margin-top:16px"><h1 style="font-size:56px">Results</h1></div>
  <div class="runlayout">
    <aside class="folders">
      <button type="button" class="fold ${V.folder === "all" ? "on" : ""}" data-fold="all">All runs <span class="n">${count("all")}</span></button>
      ${folders.map(f => `<button type="button" class="fold ${V.folder === f.id ? "on" : ""}" data-fold="${esc(f.id)}">&#128193; ${esc(f.name)} <span class="n">${count(f.id)}</span></button>`).join("")}
      <button type="button" class="fold ${V.folder === "none" ? "on" : ""}" data-fold="none">Not in a folder <span class="n">${count("none")}</span></button>
      <button type="button" class="btn sm" id="newfold" style="margin-top:6px">+ New folder</button>
      <p class="hint">Folders are for grouping runs under broad titles, e.g. "Preempts" or "Club night questions". A run can be in one folder.</p>
    </aside>
    <div class="card">
      <div class="row" style="align-items:center;gap:10px">
        <h2 style="flex:1 1 240px">${V.folder === "all" ? "All runs" : V.folder === "none" ? "Runs not in a folder" : "&#128193; " + esc(cur.name)}</h2>
        ${cur ? `<span class="chips" style="flex:0 0 auto"><button type="button" class="btn sm" id="renfold">Rename folder</button><button type="button" class="btn sm" id="delfold">Delete folder</button></span>` : ""}
        <input type="text" id="runq" placeholder="Search runs" value="${esc(V.q)}" style="flex:0 1 220px">
      </div>
      ${shown.length ? shown.map(r => `<div class="runrow">
          <div><a class="nm" href="#/run/${esc(r.id)}">${esc(r.name)}</a> <span class="kind ${KIND[r.kind]?.cls}" style="margin-left:6px">${esc(KIND[r.kind]?.short || "")}</span>
            <div class="small"><a href="#/exp/${esc(r.exp_id)}">${esc(r.exp_name)}</a> · <span class="muted">${new Date(r.started * 1000).toLocaleString()} · ${r.deals.toLocaleString()} deals${r.runs.length > 1 ? ` · ${r.runs.length} combinations` : ""}${r.status !== "done" ? ` · ${esc(r.status)}` : ""}</span></div>
            ${r.summary ? `<div class="small">${esc(r.summary)}</div>` : ""}${r.note ? `<div class="small muted"><i>${esc(r.note)}</i></div>` : ""}</div>
          <div class="act"><a class="btn sm" href="#/run/${esc(r.id)}">Open</a><button type="button" class="btn sm" data-ren="${esc(r.id)}">Rename</button>
            <select data-move="${esc(r.id)}" aria-label="Folder">${fOpts(r)}</select><button type="button" class="btn sm" data-del="${esc(r.id)}">Delete</button></div></div>`).join("")
        : `<p class="muted">${runs.length ? "Nothing here yet. Move runs into this folder with the folder box next to each run." : `No results yet. <a href="#/">Start an experiment.</a>`}</p>`}
    </div>
  </div>`;
  const find = id => runs.find(r => r.id === id);
  $$("[data-fold]").forEach(b => b.onclick = () => { V.folder = b.dataset.fold; pageRuns(); });
  $("#newfold").onclick = async () => { const n = await promptBox("New folder", "", "Folder name", "Create"); if (!n) return; const f = await api("folders", {body: {name: n}}); V.folder = f.id; toast("Folder created"); pageRuns(); };
  if ($("#renfold")) $("#renfold").onclick = async () => { const n = await promptBox("Rename folder", cur.name, "Folder name"); if (!n) return; await api(`folders/${cur.id}/rename`, {body: {name: n}}); pageRuns(); };
  if ($("#delfold")) $("#delfold").onclick = async () => { if (!await confirmBox(`Delete the folder <b>${esc(cur.name)}</b>? The runs inside are kept; they just won't be in a folder any more.`, "Yes, delete the folder")) return; await api("folders/" + cur.id, {method: "DELETE"}); V.folder = "all"; toast("Folder deleted"); pageRuns(); };
  $$("[data-ren]").forEach(b => b.onclick = async () => { const r = find(b.dataset.ren); const n = await promptBox("Rename this run", r.name, "Run name"); if (!n) return; await api(`runs/${r.id}/rename`, {body: {name: n}}); toast("Renamed"); pageRuns(); });
  $$("[data-move]").forEach(sel => sel.onchange = async () => { await api(`runs/${sel.dataset.move}/rename`, {body: {folder: sel.value}}); toast(sel.value ? "Moved" : "Removed from folder"); pageRuns(); });
  $$("[data-del]").forEach(b => b.onclick = async () => { const r = find(b.dataset.del); if (!await confirmBox(`Delete the run <b>${esc(r.name)}</b> (${esc(r.exp_name)}) and all its results? This can't be undone.`)) return; await api("runs/" + r.id, {method: "DELETE"}); toast("Run deleted"); pageRuns(); });
  const q = $("#runq"); q.oninput = () => { V.q = q.value; clearTimeout(q._t); q._t = setTimeout(() => { pageRuns().then(() => { const n = $("#runq"); n.focus(); n.setSelectionRange(n.value.length, n.value.length); }); }, 250); };
}

// =================================================================== RESULTS VIEW
const R = {};
async function pageRun(id) {
  app.innerHTML = `<p class="loading">Loading results\u2026</p>`;
  const data = await api("runs/" + id);
  const metas = await api("runs?exp=" + encodeURIComponent(data.exp_id)).catch(() => []);
  R.folders = await api("folders").catch(() => []);
  R.swap = false; R.open = {}; R.opened = {};
  data.runs.forEach(r => r.deals.forEach(d => { d._pos = r.position; d._vul = r.vul; d._dealer = r.dealer; d._k = r.before.length; }));
  if (data.runs.length > 1) {
    const r0 = data.runs[0];
    R.pooled = {label: "All combinations pooled", pooled: true, position: null, vul: null, dealer: r0.dealer, before: [], lines: r0.lines, players: r0.players,
      fixed: r0.fixed, deals: data.runs.flatMap(r => r.deals), tries: data.runs.reduce((a, r) => a + r.tries, 0) / data.runs.length,
      ben_rejected: data.runs.reduce((a, r) => a + r.ben_rejected, 0), ben_checked: r0.ben_checked, elapsed: data.runs.reduce((a, r) => a + r.elapsed, 0).toFixed(1)};
  } else R.pooled = null;
  Object.assign(R, {data, meta: metas.find(m => m.id === id) || {name: data.name}, ri: 0, pair: 1, group: null, filter: null, sort: "gain", shown: 8, ddMetric: "game"});
  renderRun();
}
function curRun() { return R.ri < 0 ? R.pooled : R.data.runs[R.ri]; }
function lineDiff(run, a, b, d, imps = true) { const x = d.lines[b].us - d.lines[a].us; return imps ? imp(x) : x; }
function pairOf(run) {
  const a = run.lines[0], b = run.lines[Math.min(R.pair, run.lines.length - 1)];
  return R.swap ? [b, a] : [a, b];
}
const lineName = L => L === "BEN" ? "Ben’s choice" : callText(L);
const lineHtml = L => L === "BEN" ? "Ben’s choice" : callHtml(L);

// ---- the (?) texts for the results pages
const TIP = {
  imps: "**IMPs per board.** On every deal, your side's score after the tested call is compared with its score after the baseline call (same cards). The difference is converted to IMPs, the team-match scale, and averaged. Positive = the tested call did better.",
  range: "**95% range.** How precise the average is. Run the experiment again with fresh deals and the average would land in this range 95% of the time. If the range includes 0 we can't yet say which call is better; four times as many deals roughly halves the range.",
  points: "**Points per board.** The same comparison in raw points, without converting to IMPs, so big swings (a missed slam, a large penalty) count in full.",
  winloss: "**Better / worse.** The share of deals where the tested call won IMPs against the baseline, and where it lost IMPs. The rest scored the same.",
  mp: "**Matchpoints.** Your score in a pairs event where the only other table made the baseline call: win = 100%, tie = 50%, loss = 0%, averaged over all deals.",
  ben: "**Ben's choice.** On the same deals Ben was also allowed to choose your call. This shows how often he picked each one: a guide to what the robot considers normal.",
  avg: "**Average score.** Your side's score after each call, averaged over all deals. Positive: we scored; negative: they did. Every contract is scored double dummy at this run's vulnerability.",
  webid: "**We bid and make game.** Of the deals where your side can make a game (double dummy), how often the auction after this call ended in a game by your side that made.",
  theyplay: "**They play it.** Of the deals where your side can make a game, how often the opponents ended up declaring instead, e.g. because a preempt or a fight for the part score took the hand away.",
  theybid: "**They bid and make game.** Of the deals where the opponents can make a game, how often they bid it and made it after this call.",
  par: "**Par.** The result if both sides bid perfectly with all cards visible: the best your side can achieve against the best defence of the auction. A yardstick, not a target.",
  where: "**Where the difference comes from.** The deals are split by which side can make a game (3NT, 4♥/4♠, 5♣/5♦ or more) with perfect play. Each row's contribution = its share of the deals × its average IMP swing, so the rows add up to the total.",
  slice: "**Slice the deals.** Groups the deals by the feature you choose and shows the gain from the tested call in each group. This is how you find which hands, seats or partner holdings make a call worth it. Small groups are unreliable: look at the 95% range.",
  dd: "**Double dummy tricks.** How many tricks each player would take as declarer in each strain with all four hands visible and perfect play by everyone. Computed by the DDS solver (via endplay).",
  tries: "**Random deals tried.** The ParLab deals completely random hands and throws away any that don't fit your descriptions. This is the average number dealt for each one kept: it shows how rare your conditions are.",
  benrej: "**Ben's check.** Deals that fitted your descriptions but where Ben, holding those cards, would have made different earlier calls from the auction you entered. They were thrown away.",
  matrix: "**Side by side.** One square per seat and vulnerability. The number is the gain from the tested call over the baseline, in IMPs per board, with the 95% range underneath. Green: tested call better. Pink: baseline better. Pale: too close to call.",
  ddgame: "**We can make a game.** Share of deals where your side (you or partner as declarer) can make at least one game contract with perfect play, from the double dummy table. It ignores the bidding.",
  ddslam: "**We can make a slam.** Share of deals where your side can take 12 or more tricks in some strain, double dummy.",
  ddthey: "**They can make a game.** The same for the opponents: useful for judging how often they would outbid you.",
  ddpar: "**Average par.** Par is the score with perfect bidding and play by both sides (including sacrifices). This is its average, from your side's point of view.",
  strain: "**Strain by strain.** For each strain, the tricks taken by the better declarer of you and partner, with all cards visible. 'Game makes' uses 9 tricks in NT, 10 in a major, 11 in a minor.",
  contracts: "**Your contracts.** For each contract you listed: how often it makes double dummy, and its average score for your side at this run's vulnerability (negative = it costs you).",
};

function renderRun() {
  const D = R.data, run = curRun(), exp = D.experiment, kind = D.kind;
  const started = new Date(D.started * 1000);
  const multi = D.runs.length > 1;
  app.innerHTML = `
  <div class="noprint" style="margin-top:12px;display:flex;gap:8px;flex-wrap:wrap"><a class="btn sm" href="#/runs">&larr; All results</a><a class="btn sm" href="#/exp/${esc(D.exp_id)}">Open the experiment</a></div>
  <div class="card" style="margin-top:14px">
    <div class="row" style="align-items:flex-start">
      <div style="flex:3 1 480px"><span class="kind ${KIND[kind]?.cls}">${esc(KIND[kind]?.short)}</span><span class="small muted">${esc(D.exp_name)}</span>
        <h2 style="margin-top:6px">${esc(R.meta.name)}</h2>
        <div class="small muted" style="margin-top:4px">${started.toLocaleString()} · ${D.runs.reduce((a, r) => a + r.deals.length, 0).toLocaleString()} deals · seed ${exp.run?.seed} · ${exp.run?.mode === "full" ? "Ben full mode" : kind === "dd" ? "double dummy only" : "Ben fast mode"}${D.status !== "done" ? ` · <b>${esc(D.status)}</b>` : ""}</div>
        ${exp.notes ? `<p class="small" style="margin:8px 0 0">${esc(exp.notes)}</p>` : ""}</div>
      <div class="noprint" style="flex:1 1 300px;display:flex;flex-direction:column;gap:8px;align-items:flex-end">
        <div class="chips" style="justify-content:flex-end"><button class="btn sm" type="button" id="renrun">Rename</button><button class="btn sm" type="button" id="delrun">Delete</button></div>
        <label class="f" style="flex-direction:row;align-items:center;gap:8px">Folder <select id="runfolder" style="width:auto;min-height:34px">${folderOptions(R.meta.folder)}</select></label>
        <div class="chips" style="justify-content:flex-end"><a class="btn sm go" href="/api/runs/${esc(D.id)}/xlsx" id="xlsxbtn">Download Excel report</a><button class="btn sm" type="button" id="csvbtn">CSV</button><button class="btn sm" type="button" id="jsonbtn">Run file</button><button class="btn sm" type="button" onclick="print()">Print / PDF</button></div>
      </div>
    </div>
    <label class="f" style="margin-top:10px">Your notes on this run<textarea id="rnote" placeholder="What did you learn? (saved automatically)">${esc(R.meta.note || "")}</textarea></label>
  </div>
  ${D.error ? `<div class="errbox">${esc(D.error)}</div>` : ""}
  ${multi ? matrixHtml() : ""}
  <div id="detail">${kind === "dd" ? ddDetailHtml(run) : duelDetailHtml(run)}</div>
  <div class="caveat" style="margin-top:28px"><b>How far to trust this.</b> Partner and the opponents bid like Ben (see <a href="#/help/ben" style="color:var(--sun)">how Ben bids</a>), not like your partnership or real opponents; different agreements could change the answer. Double dummy scoring assumes perfect play and defence. A 95% range that includes zero means the simulation can't tell the options apart, not that they are equal.</div>`;
  bindRun();
}
function fold(id, title, sub, body, openDefault) {
  R.open = R.open || {};
  const open = id in R.open ? R.open[id] : openDefault;
  return `<details class="fold sec" data-fold-id="${id}" ${open ? "open" : ""}><summary><span class="fh">${title}</span>${sub ? `<span class="muted fs">${sub}</span>` : ""}<span class="fx">${open ? "Hide" : "Show"}</span></summary>${body}</details>`;
}
function folderOptions(cur) {
  return `<option value="">No folder</option>` + (R.folders || []).map(f => `<option value="${esc(f.id)}" ${f.id === cur ? "selected" : ""}>${esc(f.name)}</option>`).join("");
}

function pairPicker(run) {
  const [a, b] = pairOf(run);
  const alts = run.lines.slice(1);
  return `<div class="chips noprint" style="align-items:center">
    ${alts.length > 1 ? alts.map((bb, i) => `<button type="button" class="chip ${R.pair === i + 1 ? "on" : ""}" data-pair="${i + 1}">${R.swap ? `${callHtml(run.lines[0])} tested against ${lineHtml(bb)}` : `${lineHtml(bb)} tested against ${callHtml(run.lines[0])}`}</button>`).join("") : ""}
    <button type="button" class="chip" id="swapbtn" title="Make the other call the baseline">&#8644; Swap: make ${lineHtml(b)} the baseline</button></div>`;
}

function matrixHtml() {
  const D = R.data, kind = D.kind;
  const positions = [...new Set(D.runs.map(r => r.position))], vuls = [...new Set(D.runs.map(r => r.vul))];
  const r0 = D.runs[0];
  const val = r => {
    if (kind === "dd") { const g = r.deals.filter(d => d.we !== "part").length / r.deals.length; return {txt: pct(g), sub: "game for us", v: g - 0.5, scale: 0.5}; }
    const [a, b] = pairOf(r); const st = stats(r.deals.map(d => lineDiff(r, a, b, d)));
    return {txt: fmt(st.m), sub: `${fmt(st.lo, 1)} to ${fmt(st.hi, 1)}`, v: st.lo > 0 || st.hi < 0 ? st.m : st.m * 0.35, scale: 1.5};
  };
  const color = (v, sc) => { const x = Math.max(-1, Math.min(1, v / sc)); return x >= 0 ? `rgba(182,242,107,${0.15 + 0.85 * x})` : `rgba(255,77,141,${0.15 + 0.85 * -x})`; };
  const [a, b] = kind === "dd" ? [] : pairOf(r0);
  return `<section class="sec"><div class="sec-head"><h2>Side by side${tip(kind === "dd" ? TIP.ddgame : TIP.matrix)}</h2><span class="muted">${kind === "dd" ? "how often we can make game" : `gain from <b>${lineHtml(b)}</b> over the baseline <b>${lineHtml(a)}</b>, IMPs per board`}. Click a square for its details.</span></div>
    <div class="card">${kind === "dd" ? "" : pairPicker(r0)}<table class="matrix" style="margin-top:8px"><thead><tr><th></th>${vuls.map(v => `<th>${esc(VULTXT[v])}</th>`).join("")}</tr></thead><tbody>
      ${positions.map(p => `<tr><th style="text-align:right">${POSTXT[p]}</th>${vuls.map(v => { const i = D.runs.findIndex(r => r.position === p && r.vul === v); if (i < 0) return "<td></td>"; const x = val(D.runs[i]); return `<td class="cell ${i === R.ri ? "sel" : ""}" data-ri="${i}" style="background:${color(x.v, x.scale)};padding:10px 16px;min-width:120px">${x.txt}<small>${esc(x.sub)}</small></td>`; }).join("")}</tr>`).join("")}
    </tbody></table>
    <p><button type="button" class="btn sm ${R.ri < 0 ? "dark" : ""}" data-ri="-1">${R.ri < 0 ? "Showing" : "Show"} all combinations pooled together</button> <span class="small muted">Pools every deal, so you can slice by seat, vulnerability and hand type at once.</span></p>
    ${kind === "dd" ? "" : `<p class="hint">Green: ${lineName(b)} does better. Pink: ${lineName(a)} does better. Pale: too close to call.</p>`}</div></section>`;
}

function runHeader(run) {
  const players = `<table class="t" style="margin-top:6px"><tbody>${ROLES.map(r => `<tr><td style="width:150px"><b>${ROLE_LONG[r]}</b></td><td style="text-align:left">${esc(run.players[r])}</td></tr>`).join("")}</tbody></table>`;
  if (run.pooled) return `<div class="card cream flat" style="margin-top:22px"><b>All ${R.data.runs.length} combinations pooled</b> · ${run.deals.length.toLocaleString()} deals.${players}
    <p class="small muted" style="margin:6px 0 0">Players who passed before you also had to fit the "passed" description. Use "Slice the deals" with Seat or Vulnerability to compare.</p></div>`;
  return `<div class="card cream flat" style="margin-top:22px"><b>${esc(run.label)}</b>${run.before.length ? ` · auction so far: ${run.before.map(callHtml).join(" – ")} – <b>?</b>` : " · you are first to call"} · dealer ${SEATNAME[run.dealer]}${players}
    <p class="small muted" style="margin:6px 0 0">${run.deals.length.toLocaleString()} deals · ${Math.round(run.tries).toLocaleString()} random deals tried per deal kept${tip(TIP.tries)}${run.ben_checked?.length ? ` · Ben checked the earlier calls of ${run.ben_checked.map(r => ROLE_NAME[r]).join(", ")}: ${run.ben_rejected.toLocaleString()} deals thrown out${tip(TIP.benrej)}` : ""} · ${run.elapsed}s</p></div>`;
}

function duelDetailHtml(run) {
  const [a, b] = pairOf(run);
  const A = lineName(a), B = lineName(b);
  const deals = run.deals;
  const imps = deals.map(d => lineDiff(run, a, b, d)), pts = deals.map(d => lineDiff(run, a, b, d, false));
  const st = stats(imps), sp = stats(pts);
  const better = imps.filter(x => x > 0).length / deals.length, worse = imps.filter(x => x < 0).length / deals.length;
  const ptsBetter = pts.filter(x => x > 0).length / deals.length, ptsWorse = pts.filter(x => x < 0).length / deals.length;
  const mpB = 100 * (ptsBetter + 0.5 * (1 - ptsBetter - ptsWorse));
  const winner = st.lo > 0 ? b : st.hi < 0 ? a : null;
  const verdict = winner === b ? `${B} wins by ${st.m.toFixed(2)} IMPs a board.` : winner === a ? `${A} wins: ${B} costs ${(-st.m).toFixed(2)} IMPs a board.` : `Too close to call.`;
  const side = (L, role) => `<div class="side ${role} ${winner === L ? "win" : ""}"><small>${role === "base" ? "Baseline" : "Tested call"}</small><b>${lineHtml(L)}</b>${winner === L ? `<span class="crown">★ better</span>` : ""}</div>`;
  let benTxt = "";
  if (run.lines.includes("BEN")) {
    const k = run.before.length, cnt = {};
    deals.forEach(d => { const c = d.lines.BEN.au.split(" ")[d._k ?? k] || "?"; cnt[c] = (cnt[c] || 0) + 1; });
    benTxt = Object.entries(cnt).sort((x, y) => y[1] - x[1]).map(([c, n]) => `${callHtml(c)} ${pct(n / deals.length)}`).join(", ");
  }
  const cats = [["Only we can make a game", d => d.we !== "part" && d.they === "part"], ["Only they can make a game", d => d.they !== "part" && d.we === "part"],
    ["Both sides can make a game", d => d.we !== "part" && d.they !== "part"], ["Neither side has a game", d => d.we === "part" && d.they === "part"]];
  const whereRows = cats.map(([n, f]) => { const sub = deals.filter(f); if (!sub.length) return ""; const m = stats(sub.map(d => lineDiff(run, a, b, d))).m, sh = sub.length / deals.length; return `<tr><td>${n}</td><td>${pct(sh)}</td><td>${fmt(m)}</td><td><b>${fmt(sh * m)}</b></td></tr>`; }).join("");
  const wg = deals.filter(d => d.we !== "part"), tg = deals.filter(d => d.they !== "part");
  const order = [a, b, ...run.lines.filter(L => L !== a && L !== b)];
  const gameRows = order.map(L => {
    const wbm = wg.length ? wg.filter(d => d.lines[L].side === "we" && d.lines[L].game && d.lines[L].made).length / wg.length : null;
    const steal = wg.length ? wg.filter(d => d.lines[L].side === "they").length / wg.length : null;
    const tbm = tg.length ? tg.filter(d => d.lines[L].side === "they" && d.lines[L].game && d.lines[L].made).length / tg.length : null;
    const avg = stats(deals.map(d => d.lines[L].us)).m;
    const tag = L === a ? ' <span class="small muted">baseline</span>' : L === b ? ' <span class="small muted">tested</span>' : "";
    return `<tr><td><b>${lineHtml(L)}</b>${tag}</td><td>${fmt(avg, 0)}</td><td>${wbm == null ? "–" : pct(wbm)}</td><td>${steal == null ? "–" : pct(steal)}</td><td>${tbm == null ? "–" : pct(tbm)}</td></tr>`;
  }).join("");
  const par = stats(deals.map(d => d.par)).m;
  return `${runHeader(run)}
  <section class="sec"><div class="card">
    ${pairPicker(run)}
    <div class="matchup" style="margin-top:14px">${side(a, "base")}<span class="vs">vs</span>${side(b, "alt")}</div>
    <div class="verdict" style="margin-top:12px">${esc(verdict)}</div>
    <p style="max-width:860px;font-size:17px;margin:6px 0 12px">Choosing <b>${esc(B)}</b> instead of <b>${esc(A)}</b>: <b>${fmt(st.m)} IMPs a board</b>${tip(TIP.imps)}, 95% range ${fmt(st.lo)} to ${fmt(st.hi)}${tip(TIP.range)}.</p>
    ${ciBar([{label: `${B} over ${A}`, ...st}])}
    <div class="split" style="margin-top:16px" title="Share of deals">
      <i class="w" style="width:${(100 * better).toFixed(1)}%"></i><i class="t" style="width:${(100 * (1 - better - worse)).toFixed(1)}%"></i><i class="l" style="width:${(100 * worse).toFixed(1)}%"></i></div>
    <div class="splitlab"><span><b>${pct(better)}</b> of deals ${esc(B)} does better</span><span><b>${pct(1 - better - worse)}</b> the same</span><span><b>${pct(worse)}</b> ${esc(B)} does worse${tip(TIP.winloss)}</span></div>
    ${benTxt ? `<p style="margin:14px 0 0"><b>Left to choose, Ben bids:</b> ${benTxt}${tip(TIP.ben)}</p>` : ""}
    <details class="more" style="margin-top:14px"><summary>More numbers</summary>
      <table class="t" style="margin-top:8px;max-width:640px"><tbody>
        <tr><td>Total points per board (no IMP conversion)${tip(TIP.points)}</td><td><b>${fmt(sp.m, 0)}</b> <span class="muted">(95% range ${fmt(sp.lo, 0)} to ${fmt(sp.hi, 0)})</span></td></tr>
        <tr><td>Matchpoints for ${esc(B)} against a table that chose ${esc(A)}${tip(TIP.mp)}</td><td><b>${mpB.toFixed(0)}%</b></td></tr>
        <tr><td>Deals simulated</td><td><b>${deals.length.toLocaleString()}</b></td></tr></tbody></table></details>
  </div></section>
  ${fold("why", "Where the gains and losses come from", "average scores, games bid and missed", `<div class="grid2">
    <div class="card"><h3>Average score for your side${tip(TIP.avg)}</h3>
      <table class="t" style="margin-top:8px"><thead><tr><th>After</th><th>Avg score</th><th>We bid &amp; make game*${tip(TIP.webid)}</th><th>They play it*${tip(TIP.theyplay)}</th><th>They bid &amp; make game**${tip(TIP.theybid)}</th></tr></thead><tbody>${gameRows}</tbody></table>
      <p class="hint">* on the ${wg.length} deals where we can make a game (${pct(wg.length / deals.length)}). ** on the ${tg.length} deals where they can (${pct(tg.length / deals.length)}). Par for these deals averages ${fmt(par, 0)} for us${tip(TIP.par)}.</p></div>
    <div class="card"><h3>Who can make a game${tip(TIP.where)}</h3>
      <table class="t" style="margin-top:8px"><thead><tr><th>Deals where (double dummy)</th><th>Share</th><th>${esc(B)} gain, IMPs/bd</th><th>Adds up to</th></tr></thead><tbody>${whereRows}
        <tr><td><b>Total</b></td><td></td><td></td><td><b>${fmt(st.m)}</b></td></tr></tbody></table>
      <p class="hint">Positive numbers favour ${esc(B)}, negative favour ${esc(A)}.</p></div></div>`, false)}
  ${explorerHtml(run)}
  ${dealsHtml(run)}`;
}

function ciBar(items) {
  const lo = Math.min(-0.5, ...items.map(i => i.lo)), hi = Math.max(0.5, ...items.map(i => i.hi));
  const X = v => (100 * (v - lo) / (hi - lo)).toFixed(2) + "%";
  return items.map(it => `<div style="display:flex;gap:12px;align-items:center;max-width:760px"><span class="small" style="width:170px">${esc(it.label)}</span>
    <div class="cibar" style="flex:1"><div class="axis"></div><div class="zero" style="left:${X(0)}"></div><div class="ci" style="left:${X(it.lo)};width:calc(${X(it.hi)} - ${X(it.lo)})"></div><div class="pt" style="left:calc(${X(it.m)} - 2px)"></div></div>
    <span class="small muted" style="width:120px">dashed line = no difference</span></div>`).join("");
}

function groupings(run) {
  const kind = R.data.kind;
  const [a, b] = kind === "dd" ? [null, null] : pairOf(run);
  let fitSuit = null;
  for (const c of [b, a]) if (c && /^[1-7][CDHS]$/.test(c)) { fitSuit = c[1]; break; }
  const longS = d => d.f.me.LONG_SUIT;
  const g = [
    ["me.HCP", "Your HCP", d => d.f.me.HCP],
    ["me.LONGEST", "Length of your longest suit", d => d.f.me.LONGEST],
    ["me.LONG_HON", "Your long suit: how many of A K Q J 10", d => d.f.me.LONG_HON],
    ["me.LONG_TOP3", "Your long suit: how many of A K Q", d => d.f.me.LONG_TOP3],
    ["me.LTC", "Your losing trick count", d => d.f.me.LTC],
    ["me.CONTROLS", "Your controls (A=2, K=1)", d => d.f.me.CONTROLS],
    ["me.OUT_ACES", "Your aces outside the long suit", d => d.f.me.OUT_ACES],
    ["me.MAJ4", "You have a side 4-card major", d => d.f.me.MAJ4 ? "yes" : "no"],
    ["me.PATTERN", "Your shape", d => d.f.me.PATTERN],
    ["me.BAL", "You are balanced", d => d.f.me.BAL ? "yes" : "no"],
    ["partner.HCP", "Partner's HCP", d => bucket(d.f.partner.HCP, [0, 6, 9, 12, 15, 18])],
    ["partner.fit", fitSuit ? `Partner's length in ${SYM[fitSuit]}` : "Partner's length in your long suit", d => { const s = fitSuit || longS(d); return Math.min(5, d.f.partner[s]) + (d.f.partner[s] >= 5 ? "+" : ""); }],
    ["partner.LTC", "Partner's losing trick count", d => d.f.partner.LTC],
    ["lho.HCP", "LHO's HCP", d => bucket(d.f.lho.HCP, [0, 6, 9, 12, 15, 18])],
    ["rho.HCP", "RHO's HCP", d => bucket(d.f.rho.HCP, [0, 6, 9, 12, 15, 18])],
    ["opp.HCP", "Opponents' combined HCP", d => bucket(d.f.lho.HCP + d.f.rho.HCP, [0, 15, 18, 21, 24, 27])],
    ...(run.pooled ? [["seat", "Seat", d => POSTXT[d._pos]], ["vulnerability", "Vulnerability", d => VULTXT[d._vul]]] : []),
    ["dealtype", "Who can make a game", d => d.we !== "part" && d.they !== "part" ? "both sides" : d.we !== "part" ? "only us" : d.they !== "part" ? "only them" : "neither"],
  ];
  return g;
}
function bucket(v, edges) { for (let i = edges.length - 1; i >= 0; i--) if (v >= edges[i]) return i === edges.length - 1 ? `${edges[i]}+` : `${edges[i]}-${edges[i + 1] - 1}`; return String(v); }
function sortKey(k) { const n = parseFloat(k); return isNaN(n) ? k : n; }

function ddMetrics(run) {
  const m = [["game", "We can make game", d => d.we !== "part" ? 1 : 0, "pct"], ["slam", "We can make slam", d => d.we === "slam" ? 1 : 0, "pct"],
    ["theygame", "They can make game", d => d.they !== "part" ? 1 : 0, "pct"], ["par", "Par score for us", d => d.par, "num"]];
  for (const [i, s] of [[3, "S"], [2, "H"], [1, "D"], [0, "C"], [4, "N"]]) m.push(["tr" + s, `Our tricks in ${s === "N" ? "NT" : SYM[s]}`, d => Math.max(d.dd[i][0], d.dd[i][2]), "num"]);
  for (const c of Object.keys(run.deals[0]?.contracts || {})) m.push(["c:" + c, `${c} makes`, d => d.contracts[c].made ? 1 : 0, "pct"]);
  return m;
}

function explorerHtml(run) {
  const kind = R.data.kind, gs = groupings(run);
  if (!R.group || !gs.find(x => x[0] === R.group)) R.group = (gs.find(x => new Set(run.deals.map(d => String(x[2](d)))).size > 1) || gs[0])[0];
  const g = gs.find(x => x[0] === R.group) || gs[0];
  const groups = {};
  run.deals.forEach((d, i) => { const k = String(g[2](d)); (groups[k] = groups[k] || []).push(i); });
  const keys = Object.keys(groups).sort((x, y) => { const a = sortKey(x), b = sortKey(y); return typeof a === "number" && typeof b === "number" ? a - b : String(a).localeCompare(String(b)); });
  let head, rows;
  if (kind === "dd") {
    const ms = ddMetrics(run), met = ms.find(x => x[0] === R.ddMetric) || ms[0];
    head = `<th>${esc(g[1])}</th><th>Deals</th><th>${esc(met[1])}</th><th></th>`;
    const all = stats(run.deals.map(met[2]));
    const mx = Math.max(...keys.map(k => Math.abs(stats(groups[k].map(i => met[2](run.deals[i]))).m)), 1e-9);
    rows = keys.map(k => { const s = stats(groups[k].map(i => met[2](run.deals[i]))); const w = met[3] === "pct" ? 100 * s.m : 100 * Math.abs(s.m) / mx;
      return `<tr class="click ${R.filter === k ? "sel" : ""}" data-filter="${esc(k)}" style="${groups[k].length < 15 ? "opacity:.55" : ""}"><td>${esc(k)}</td><td>${groups[k].length}</td><td><b>${met[3] === "pct" ? pct(s.m) : s.m.toFixed(1)}</b></td><td><div class="bar"><i style="left:0;width:${w.toFixed(1)}%"></i></div></td></tr>`; }).join("")
      + `<tr><td><b>All deals</b></td><td>${run.deals.length}</td><td><b>${met[3] === "pct" ? pct(all.m) : all.m.toFixed(1)}</b></td><td></td></tr>`;
  } else {
    const [a, b] = pairOf(run);
    head = `<th>${esc(g[1])}</th><th>Deals</th><th>Gain from ${lineName(b)} over ${lineName(a)}, IMPs/bd${tip(TIP.imps)}</th><th>95% range${tip(TIP.range)}</th><th style="width:28%"><span class="small">← ${esc(lineName(a))} better · ${esc(lineName(b))} better →</span></th><th>${lineName(b)} better / worse${tip(TIP.winloss)}</th>`;
    const sts = keys.map(k => stats(groups[k].map(i => lineDiff(run, a, b, run.deals[i]))));
    const mx = Math.max(1, ...sts.map(s => Math.abs(s.m)));
    rows = keys.map((k, j) => { const s = sts[j], ids = groups[k];
      const w = ids.filter(i => lineDiff(run, a, b, run.deals[i]) > 0).length / ids.length, l = ids.filter(i => lineDiff(run, a, b, run.deals[i]) < 0).length / ids.length;
      const clear = s.lo > 0 || s.hi < 0, half = 50 * Math.abs(s.m) / mx;
      return `<tr class="click" data-filter="${esc(k)}" style="${ids.length < 15 ? "opacity:.55" : ""}${R.filter === k ? ";background:var(--cream)" : ""}"><td>${esc(k)}</td><td>${ids.length}</td><td><b class="${clear ? (s.m > 0 ? "green" : "red") : ""}">${fmt(s.m)}</b></td><td class="muted">${ids.length > 1 ? `${fmt(s.lo, 1)} to ${fmt(s.hi, 1)}` : ""}</td>
        <td><div class="bar div"><i class="${s.m < 0 ? "neg" : ""}" style="${s.m >= 0 ? `left:50%;width:${half}%` : `left:${50 - half}%;width:${half}%`}"></i></div></td><td>${pct(w)} / ${pct(l)}</td></tr>`; }).join("");
  }
  return fold("slice", `Slice the deals${tip(TIP.slice)}`, kind === "hunt" ? "this is where you find which hands gain" : kind === "dd" ? "see which hands do better" : "see when one call does better", `
    <div class="card"><div class="row" style="gap:14px">
      <label class="f" style="flex:1 1 280px">Group the deals by<select id="grpsel">${gs.map(x => `<option value="${x[0]}" ${x[0] === g[0] ? "selected" : ""}>${esc(x[1])}</option>`).join("")}</select></label>
      ${kind === "dd" ? `<label class="f" style="flex:1 1 240px">Show<select id="ddmet">${ddMetrics(run).map(x => `<option value="${esc(x[0])}" ${x[0] === R.ddMetric ? "selected" : ""}>${esc(x[1])}</option>`).join("")}</select></label>` : ""}
    </div>
    <table class="t" style="margin-top:12px"><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table>
    <p class="hint">Faded rows have fewer than 15 deals, so treat them with care. Click a row to see those deals below.${kind === "hunt" ? " Tip: for hand-type questions, try your HCP, suit quality (A K Q J 10 in the long suit), losing trick count and shape." : ""}</p></div>`, true);
}

// ---- deal browser
function dealsHtml(run) {
  const kind = R.data.kind;
  let idx = run.deals.map((d, i) => i);
  const gs = groupings(run), g = gs.find(x => x[0] === R.group) || gs[0];
  if (R.filter != null) idx = idx.filter(i => String(g[2](run.deals[i])) === R.filter);
  let sorts = [["first", "In order"]];
  if (kind !== "dd") {
    const [a, b] = pairOf(run);
    sorts = [["gain", `Where ${lineName(b)} gained most`], ["loss", `Where ${lineName(b)} lost most`], ["first", "In order"]];
    if (R.sort === "gain") idx.sort((i, j) => lineDiff(run, a, b, run.deals[j], false) - lineDiff(run, a, b, run.deals[i], false));
    if (R.sort === "loss") idx.sort((i, j) => lineDiff(run, a, b, run.deals[i], false) - lineDiff(run, a, b, run.deals[j], false));
  }
  const show = idx.slice(0, R.shown);
  const sub = R.filter != null ? `only "${esc(g[1])}: ${esc(R.filter)}" (${idx.length}) · <a href="#" id="clearfilter">show all</a>` : `${idx.length} deals, one line each · click a deal to see the hands and auctions`;
  return fold("deals", "The deals", sub, `<div class="card"><div class="chips noprint">${sorts.map(([k, l]) => `<button type="button" class="chip ${R.sort === k ? "on" : ""}" data-sort="${k}">${esc(l)}</button>`).join("")}</div>
    <div class="deallist" style="margin-top:10px">${show.map(i => dealLine(run, i)).join("")}</div>
    ${idx.length > R.shown ? `<p class="noprint"><button class="btn" type="button" id="more">Show ${Math.min(10, idx.length - R.shown)} more</button> <span class="small muted">${R.shown} of ${idx.length} shown</span></p>` : ""}</div>`, R.filter != null);
}
function dealLine(run, i) {
  /* One collapsed line per deal; opening it shows the full deal. */
  const d = run.deals[i], kind = R.data.kind;
  let right;
  if (kind === "dd") right = `<span>We can make <b>${d.we === "part" ? "a part score" : d.we}</b> · par ${fmt(d.par, 0)}</span>`;
  else {
    const [a, b] = pairOf(run), di = lineDiff(run, a, b, d);
    const con = L => { const m = String(d.lines[L].res).match(/^(\S+) by ([NESW])/); return m ? `${m[1].replace(/^([1-7])([CDHS])/, (q, l, x) => l + SYM[x]).replace(/^([1-7])N(?!T)/, "$1NT")} by ${ROLE_NAME[SEAT_ROLE[SEATS.indexOf(m[2])]]}` : "Passed out"; };
    right = `<span class="small">${esc(lineName(a))}: ${esc(con(a))} · ${esc(lineName(b))}: ${esc(con(b))}</span><b class="sw ${di > 0 ? "green" : di < 0 ? "red" : "muted"}">${di === 0 ? "flat" : (di > 0 ? "+" : "−") + Math.abs(di) + " IMPs"}</b>`;
  }
  return `<details class="dl" data-deal="${i}"><summary><b>Deal ${i + 1}</b><span class="yh">${handHtml(d.hands[2])}</span>${right}</summary><div class="dlbody">${(R.opened || {})[i] ? dealRowHtml(run, i) : ""}</div></details>`;
}
function dealRowHtml(run, i) {
  const d = run.deals[i], kind = R.data.kind;
  const ddT = `<table class="ddmini"><tr><th></th>${["♣", "♦", "♥", "♠", "NT"].map(x => `<th>${x}</th>`).join("")}</tr>
    ${[[2, "You"], [0, "Partner"], [3, "LHO"], [1, "RHO"]].map(([s, n]) => `<tr><th>${n}</th>${d.dd.map(row => `<td>${row[s]}</td>`).join("")}</tr>`).join("")}</table>`;
  let right;
  if (kind === "dd") {
    right = `<div><b>Double dummy tricks${tip(TIP.dd)}</b>${ddT}<p class="small">Par: ${esc(d.par_c || "")} (${fmt(d.par, 0)} for us)${tip(TIP.par)}. We can make: <b>${d.we === "part" ? "a part score" : d.we}</b>; they can make: <b>${d.they === "part" ? "a part score" : d.they}</b>.</p>
      ${d.contracts ? Object.entries(d.contracts).map(([c, v]) => `<div class="small">${esc(c)}: ${v.tricks} tricks, ${v.made ? "makes" : "fails"} (${fmt(v.us, 0)})</div>`).join("") : ""}</div>`;
  } else {
    const [a, b] = pairOf(run);
    const diff = lineDiff(run, a, b, d, false), di = lineDiff(run, a, b, d);
    const order = [a, b, ...run.lines.filter(L => L !== a && L !== b)];
    const summary = diff === 0 ? `${lineName(b)} and ${lineName(a)} scored the same.` : `${lineName(b)} ${diff > 0 ? "gains" : "loses"} ${Math.abs(diff)} points (${Math.abs(di)} IMP${Math.abs(di) === 1 ? "" : "s"}) against ${lineName(a)}.`;
    right = `<div><div class="bidtables">${order.map(L => bidTable(run, d, L, L === a ? "baseline" : L === b ? "tested" : "")).join("")}</div>
      <p style="margin:10px 0 4px"><b class="${diff > 0 ? "green" : diff < 0 ? "red" : ""}">${esc(summary)}</b> <span class="small muted">Par ${fmt(d.par, 0)} for us (${esc(d.par_c || "")})${tip(TIP.par)}</span></p>
      <details><summary class="small">Double dummy tricks</summary>${ddT}</details></div>`;
  }
  return `<div class="dealrow"><div><b class="small">Deal ${i + 1}</b>${dealHtml(d.hands, {dealer: d._dealer || run.dealer, vul: VULTXT[d._vul || run.vul] + (d._pos ? ", you " + POSTXT[d._pos] : ""), hcp: d.hands.map(hcpOf)})}</div>${right}</div>`;
}
function bidTable(run, d, L, role) {
  /* One auction as a W-N-E-S bidding table: passes muted, the opening bid underlined, your compared call highlighted. */
  const x = d.lines[L], au = x.au.split(" ");
  const dealer = SEATS.indexOf(d._dealer || run.dealer), cols = [3, 0, 1, 2];
  const k = d._k ?? run.before.length;
  const firstBid = au.findIndex(c => /^[1-7]/.test(c));
  const cells = []; for (let j = 0; j < cols.indexOf(dealer); j++) cells.push("<td></td>");
  au.forEach((c, j) => {
    const cls = [c === "PASS" ? "p" : c === "X" || c === "XX" ? "dbl" : "bid", j === k ? "cmp" : "", j === firstBid ? "first" : ""].join(" ");
    cells.push(`<td class="${cls}" title="${ROLE_NAME[SEAT_ROLE[(dealer + j) % 4]]}">${c === "PASS" ? "Pass" : callHtml(c)}</td>`);
  });
  let rows = ""; for (let j = 0; j < cells.length; j += 4) rows += "<tr>" + cells.slice(j, j + 4).join("") + "</tr>";
  const m = String(x.res).match(/^(\S+) by ([NESW]) (.+)$/);
  let res;
  if (!m) res = `<b>${esc(x.res)}</b>`;
  else {
    const con = m[1].replace(/^([1-7])([CDHS])/, (q, l, st) => l + SYM[st]).replace(/^([1-7])N(?!T)/, "$1NT");
    const r = m[3] === "=" ? "made exactly" : m[3].startsWith("+") ? `made ${m[3]}` : `down ${m[3].slice(1)}`;
    res = `<b>${esc(con)}</b> by ${ROLE_NAME[SEAT_ROLE[SEATS.indexOf(m[2])]]}, ${r}`;
  }
  const opener = firstBid >= 0 ? `${ROLE_NAME[SEAT_ROLE[(dealer + firstBid) % 4]]} opened` : "Passed out";
  return `<div class="bt"><div class="cap">${L === "BEN" ? "Ben chooses" : `After ${callHtml(L)}`} ${role ? `<span class="small muted">(${role})</span>` : ""}</div>
    <table><thead><tr>${cols.map(s => `<th class="${s === 2 ? "me" : ""}">${ROLE_NAME[SEAT_ROLE[s]]}${s === dealer ? '<span class="dealer-tag">D</span>' : ""}</th>`).join("")}</tr></thead><tbody>${rows}</tbody></table>
    <div class="res">${res} <span class="small muted">· ${opener}</span><br>Score for us: <b class="${x.us > 0 ? "green" : x.us < 0 ? "red" : ""}">${fmt(x.us, 0)}</b></div></div>`;
}

function ddDetailHtml(run) {
  const deals = run.deals, n = deals.length;
  const share = f => deals.filter(f).length / n;
  const strains = [[4, "NT"], [3, "\u2660"], [2, "\u2665"], [1, "\u2666"], [0, "\u2663"]];
  const need = {4: 9, 3: 10, 2: 10, 1: 11, 0: 11};
  const strainRows = strains.map(([i, s]) => {
    const tr = deals.map(d => Math.max(d.dd[i][0], d.dd[i][2]));
    const dist = {}; tr.forEach(t => dist[t] = (dist[t] || 0) + 1);
    const avg = tr.reduce((a, b) => a + b, 0) / n;
    const hist = Array.from({length: 14}, (_, t) => t).filter(t => dist[t]).map(t => `${t}:${pct(dist[t] / n)}`).join(" ");
    return `<tr><td><b>${s}</b></td><td>${avg.toFixed(1)}</td><td>${pct(tr.filter(t => t >= need[i]).length / n)}</td><td>${pct(tr.filter(t => t >= 12).length / n)}</td><td class="small muted" style="text-align:left">${hist}</td></tr>`;
  }).join("");
  const contracts = Object.keys(deals[0]?.contracts || {});
  const parS = stats(deals.map(d => d.par));
  return `${runHeader(run)}
  <section class="sec"><div class="card">
    <div class="hand">the short answer</div>
    <div class="verdict">We can make game on ${pct(share(d => d.we !== "part"))} of these deals${share(d => d.we === "slam") >= 0.02 ? `, and slam on ${pct(share(d => d.we === "slam"))}` : ""}.</div>
    <div class="stats" style="margin-top:14px">
      <div class="stat"><span class="v">${pct(share(d => d.we !== "part"))}</span><span class="l">we can make a game (double dummy)${tip(TIP.ddgame)}</span></div>
      <div class="stat"><span class="v">${pct(share(d => d.we === "slam"))}</span><span class="l">we can make a slam${tip(TIP.ddslam)}</span></div>
      <div class="stat"><span class="v">${pct(share(d => d.they !== "part"))}</span><span class="l">they can make a game${tip(TIP.ddthey)}</span></div>
      <div class="stat"><span class="v">${fmt(parS.m, 0)}</span><span class="l">average par score for us${tip(TIP.ddpar)}</span></div>
    </div></div></section>
  ${fold("strains", "Strain by strain", "tricks, games and slams in each suit", `<div class="grid2">
    <div class="card"><h3>Our side, strain by strain${tip(TIP.strain)}</h3><table class="t" style="margin-top:8px"><thead><tr><th>Strain</th><th>Avg tricks</th><th>Game makes</th><th>Slam makes</th><th>Tricks: share of deals</th></tr></thead><tbody>${strainRows}</tbody></table>
      <p class="hint">Tricks for the better declarer of you and partner, with the cards face up.</p></div>
    ${contracts.length ? `<div class="card"><h3>Your contracts${tip(TIP.contracts)}</h3><table class="t" style="margin-top:8px"><thead><tr><th>Contract</th><th>Makes</th><th>Avg score for us</th><th>Avg tricks</th></tr></thead><tbody>
      ${contracts.map(c => { const v = deals.map(d => d.contracts[c]); return `<tr><td><b>${esc(c)}</b></td><td>${pct(v.filter(x => x.made).length / n)}</td><td>${fmt(stats(v.map(x => x.us)).m, 0)}</td><td>${(v.reduce((a, x) => a + x.tricks, 0) / n).toFixed(1)}</td></tr>`; }).join("")}</tbody></table>
      <p class="hint">Scores use the vulnerability of this run. Negative = we lose points.</p></div>` : ""}
  </div>`, true)}
  ${explorerHtml(run)}
  ${dealsHtml(run)}`;
}

function bindRun() {
  const D = R.data;
  $$("[data-ri]").forEach(el => el.onclick = () => { R.ri = +el.dataset.ri; R.filter = null; R.shown = 8; R.opened = {}; renderRun(); $("#detail").scrollIntoView({behavior: "smooth"}); });
  $$("[data-pair]").forEach(el => el.onclick = () => { R.pair = +el.dataset.pair; R.opened = {}; renderRun(); });
  $$("[data-filter]").forEach(el => el.onclick = () => { R.filter = R.filter === el.dataset.filter ? null : el.dataset.filter; R.shown = 8; R.open.deals = R.filter != null; R.opened = {}; renderRun(); setTimeout(() => $("#detail .sec:last-child")?.scrollIntoView({behavior: "smooth"}), 30); });
  $$("[data-sort]").forEach(el => el.onclick = () => { R.sort = el.dataset.sort; R.shown = 8; R.opened = {}; renderRun(); });
  const gs = $("#grpsel"); if (gs) gs.onchange = () => { R.group = gs.value; R.filter = null; renderRun(); };
  const dm = $("#ddmet"); if (dm) dm.onchange = () => { R.ddMetric = dm.value; renderRun(); };
  const mo = $("#more"); if (mo) mo.onclick = () => { R.shown += 10; R.open.deals = true; renderRun(); };
  const cf = $("#clearfilter"); if (cf) cf.onclick = ev => { ev.preventDefault(); R.filter = null; renderRun(); };
  $("#xlsxbtn").onclick = async ev => { ev.preventDefault();
    const r = await fetch(`/api/runs/${D.id}/xlsx`);
    if (!r.ok) { const j = await r.json().catch(() => ({})); return openModal(`<h2>Can't make the Excel file yet</h2><p>${esc(j.error || "Something went wrong.")}</p>`); }
    const blob = await r.blob(), a2 = document.createElement("a"); a2.href = URL.createObjectURL(blob); a2.download = fileSafe(D.exp_name + " " + R.meta.name) + ".xlsx"; document.body.appendChild(a2); a2.click(); a2.remove(); toast("Excel report saved to Downloads"); };
  $("#csvbtn").onclick = () => download(fileSafe(D.exp_name + " " + R.meta.name) + ".csv", "\ufeff" + toCsv(D), "text/csv");
  $("#jsonbtn").onclick = () => download(fileSafe(D.exp_name + " " + R.meta.name) + ".parlab-run.json", JSON.stringify(D), "application/json");
  $("#delrun").onclick = async () => { if (!await confirmBox(`Delete the run <b>${esc(R.meta.name)}</b> and all its results? This can't be undone.`)) return; await api("runs/" + D.id, {method: "DELETE"}); toast("Run deleted"); location.hash = "#/runs"; };
  $("#renrun").onclick = async () => { const n = await promptBox("Rename this run", R.meta.name, "Run name"); if (!n) return; R.meta.name = n; await api(`runs/${D.id}/rename`, {body: {name: n}}); toast("Renamed"); renderRun(); };
  $("#runfolder").onchange = async ev => { R.meta.folder = ev.target.value; await api(`runs/${D.id}/rename`, {body: {folder: R.meta.folder}}); toast(R.meta.folder ? "Moved to folder" : "Removed from folder"); };
  $("#rnote").onchange = async () => { R.meta.note = $("#rnote").value; await api(`runs/${D.id}/rename`, {body: {note: R.meta.note}}).catch(() => { }); toast("Notes saved"); };
  const sw = $("#swapbtn"); if (sw) sw.onclick = () => { R.swap = !R.swap; R.opened = {}; renderRun(); };
  $$("details.fold").forEach(el => el.addEventListener("toggle", () => { R.open[el.dataset.foldId] = el.open; const x = el.querySelector(".fx"); if (x) x.textContent = el.open ? "Hide" : "Show"; }));
  $$("details.dl").forEach(el => el.addEventListener("toggle", () => {
    const i = +el.dataset.deal; R.opened = R.opened || {};
    if (el.open && !R.opened[i]) { R.opened[i] = true; el.querySelector(".dlbody").innerHTML = dealRowHtml(curRun(), i); }
  }));
}

function toCsv(D) {
  const q = v => { const s = String(v ?? ""); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const rows = [];
  for (const run of D.runs) {
    const head = ["Run", "Deal", "You (S)", "Partner (N)", "LHO (W)", "RHO (E)", "Your HCP", "Partner HCP", "LHO HCP", "RHO HCP", "We can make", "They can make", "Par for us"];
    if (D.kind === "dd") { for (const c of Object.keys(run.deals[0]?.contracts || {})) head.push(`${c} tricks`, `${c} score for us`); }
    else { for (const L of run.lines) head.push(`Auction after ${callText(L)}`, `Result after ${callText(L)}`, `Score for us after ${callText(L)}`); for (const L of run.lines.slice(1)) head.push(`${callText(L)} minus ${callText(run.lines[0])} (IMPs)`); }
    if (!rows.length) rows.push(head.map(q).join(","));
    run.deals.forEach((d, i) => {
      const H = s => d.hands[s].split(".").map((x, k) => SYM[SUITS[k]] + (x || "-")).join(" ");
      const r = [run.label, i + 1, H(2), H(0), H(3), H(1), d.f.me.HCP, d.f.partner.HCP, d.f.lho.HCP, d.f.rho.HCP, d.we, d.they, d.par];
      if (D.kind === "dd") for (const c of Object.keys(d.contracts || {})) r.push(d.contracts[c].tricks, d.contracts[c].us);
      else { for (const L of run.lines) r.push(d.lines[L].au.split(" ").map(callText).join(" "), d.lines[L].res, d.lines[L].us); for (const L of run.lines.slice(1)) r.push(imp(d.lines[L].us - d.lines[run.lines[0]].us)); }
      rows.push(r.map(q).join(","));
    });
  }
  return rows.join("\r\n");
}

// =================================================================== SETTINGS
async function pageSettings() {
  const s = await api("settings"); await refreshStatus();
  const st = S.status || {};
  app.innerHTML = `<div class="sec-head" style="margin-top:16px"><h1 style="font-size:56px">Settings</h1></div>
  <div class="grid2">
    <div class="card"><h3>Where is Ben?</h3>
      <p class="small">The folder you unzipped Ben into: it contains <span class="code">src</span> and <span class="code">models</span>. For example <span class="code">D:\\ben</span>.</p>
      <label class="f">Ben folder<input type="text" id="benf" value="${esc(s.ben_folder)}" placeholder="D:\\ben"></label>
      <p>${st.ben_folder ? `<span class="green"><b>Found Ben at ${esc(st.ben_folder)}</b></span>` : `<span class="red"><b>Ben not found.</b></span> Bidding experiments need Ben; "How good are these hands?" works without it.`}</p>
      ${st.ben_error ? `<div class="errbox">${esc(st.ben_error)}</div>` : ""}
      <p class="small">Ben status: ${esc(st.ben_state)}. Ben wakes up (loads) the first time you run a bidding experiment, which takes 10-60 seconds; after that it stays awake until you close the app.</p></div>
    <div class="card"><h3>Speed</h3>
      <p class="small">The ParLab can bid and solve several deals at once, one per processor core. More cores = faster runs, but each one uses about 0.8 GB of memory while Ben is loaded. Your computer has <b>${s.cpu_count}</b> cores.</p>
      <label class="f">Processor cores to use<select id="cores">${Array.from({length: s.cpu_count}, (_, i) => i + 1).map(n => `<option value="${n}" ${n === s.cores_now ? "selected" : ""}>${n}${n === s.cores_default ? " (recommended)" : ""}</option>`).join("")}</select></label>
      <p class="hint">Same seed = same deals, whatever you choose here. If your computer struggles, pick fewer.</p></div>
    <div class="card"><h3>About you</h3>
      <label class="f">Your name (goes on feedback)<input type="text" id="yname" value="${esc(s.your_name)}"></label>
      <label class="f" style="margin-top:10px">Where feedback is sent<input type="text" id="fmail" value="${esc(s.feedback_email)}" placeholder="feedback.theparlab@gmail.com"></label>
      <label class="f" style="margin-top:10px">GitHub project for feedback<input type="text" id="grepo" value="${esc(s.github_repo)}"></label></div>
    <div class="card"><h3>Behind the scenes</h3>
      <table class="t"><tbody><tr><td>App version</td><td>${esc(st.version)}</td></tr><tr><td>Python</td><td>${esc(st.python)}</td></tr>
      <tr><td>Double dummy solver (endplay)</td><td>${st.endplay ? "installed" : `<span class="red">missing: run <span class="code">py -3.12 -m pip install endplay</span></span>`}</td></tr></tbody></table>
      <p class="small">Your experiments and results are saved in the <span class="code">data</span> folder inside the ParLab folder. Back it up or copy it to move your work to another computer.</p></div>
  </div>
  <p style="margin-top:20px"><button class="btn go" type="button" id="saveset">Save settings</button></p>`;
  $("#saveset").onclick = async () => {
    try { const r = await api("settings", {body: {ben_folder: $("#benf").value, your_name: $("#yname").value, feedback_email: $("#fmail").value, github_repo: $("#grepo").value, cores: $("#cores").value}});
      toast(r.ben_folder ? "Saved. Ben found!" : "Saved, but I still can't find Ben in that folder", 4000); await refreshStatus(); pageSettings(); }
    catch (e) { toast(e.message, 5000); }
  };
}

// =================================================================== FEEDBACK
async function pageAbout(anchor) {
  const s = await api("settings").catch(() => ({}));
  const st = S.status || {};
  app.innerHTML = `
  <section class="hero2" style="margin-top:10px"><h1 style="font-size:clamp(40px,6vw,76px)">About<br>The ParLab</h1>
    <div class="sub">A free bridge lab that runs on your own computer. Made by Prajjwal, with a lot of help from the open-source tools below.</div></section>
  <section class="grid2 sec">
    <div class="card"><div class="hand">what it is</div>
      <p>The ParLab settles bidding arguments with evidence. It deals hands that fit a situation, lets a bridge robot bid them for each call you're comparing, scores everything double dummy and shows which call wins, and when.</p>
      <p>It's a hobby project, built to answer questions like "do preempts gain more than they cost?". Results are evidence, not proof: see <a href="#/help/read">reading the results</a>.</p>
      <p class="small muted">Version ${esc(st.version || "")} \u00b7 everything stays on your computer; nothing is uploaded.</p></div>
    <div class="card" id="feedback"><div class="hand">tell me what you think</div><h2 style="margin:4px 0 8px">Feedback</h2>
      <p class="small">Bugs, confusing bits, ideas, results that look wrong: all welcome. Write to <a href="mailto:${esc(s.feedback_email || "feedback.theparlab@gmail.com")}"><b>${esc(s.feedback_email || "feedback.theparlab@gmail.com")}</b></a>, or use the form below.</p>
      <div class="chips" id="fbtype">${["Something's broken", "Confusing", "Idea", "Result looks wrong", "Other"].map((t, i) => `<button type="button" class="chip ${i === 0 ? "on" : ""}">${t}</button>`).join("")}</div>
      <label class="f" style="margin-top:12px">What happened, or what would you like?<textarea id="fbmsg" style="min-height:110px" placeholder="What were you trying to do? What did you expect? What happened instead?"></textarea></label>
      <label class="f" style="margin-top:10px">Your name<input type="text" id="fbname" value="${esc(s.your_name || "")}"></label>
      ${S.exp ? `<label class="chk" style="margin-top:10px"><input type="checkbox" id="fbexp" checked><span>Attach the experiment I last opened ("${esc(S.exp.name || "untitled")}") so it can be reproduced</span></label>` : ""}
      <div class="chips" style="margin-top:14px"><button class="btn go" type="button" id="fbmail">Send by email</button>
        <button class="btn" type="button" id="fbgh">Send via GitHub</button><button class="btn" type="button" id="fbcopy">Copy the text</button></div>
      <p class="hint"><b>Send by email</b> opens your email app with everything filled in, addressed to ${esc(s.feedback_email || "feedback.theparlab@gmail.com")}. No email app set up? Use <b>Copy the text</b> and paste it into an email. GitHub needs a free GitHub account.</p></div>
  </section>
  <section class="sec"><div class="sec-head"><h2>Credits</h2><span class="muted">the ParLab stands on these shoulders</span></div>
    <div class="grid2">
      ${[["Ben", "https://github.com/lorserker/ben", "The bridge robot that does all the bidding. Neural networks by Lorand Dali and contributors. GPL-3.0 licence. You download Ben separately; The ParLab only talks to it."],
        ["GIB system notes (BBO)", "https://www.bridgebase.com/doc/gib_system_notes.php", "Ben's standard model learned its bidding from hands bid by GIB, Bridge Base Online's robot, so it plays GIB's 2/1 system. See <a href=\"#/help/ben\">How Ben bids</a>."],
        ["endplay", "https://github.com/dominicprice/endplay", "Python bridge library by Dominic Price (MIT licence). Used for double dummy tables and par scores."],
        ["DDS double dummy solver", "https://github.com/dds-bridge/dds", "By Bo Haglund and Soren Hein (Apache 2.0). The engine inside endplay that works out tricks with all four hands face up."],
        ["ONNX Runtime and TensorFlow", "https://onnxruntime.ai", "Run Ben's neural networks on your computer."],
        ["Python", "https://www.python.org", "The ParLab's engine and its small local web server."],
        ["Bricolage Grotesque and Caveat", "https://fonts.google.com", "Typefaces from Google Fonts, bundled with the app so it looks the same offline (SIL Open Font Licence)."],
        ["Claude", "https://www.anthropic.com/claude", "Anthropic's AI assistant helped write and test the code."]].map(([n, u, d]) => `<div class="card flat"><h3><a href="${u}" target="_blank" rel="noopener">${esc(n)}</a></h3><p class="small" style="margin:6px 0 0">${d}</p></div>`).join("")}
    </div></section>`;
  $$("#fbtype .chip").forEach(c => c.onclick = () => { $$("#fbtype .chip").forEach(x => x.classList.remove("on")); c.classList.add("on"); });
  const build = () => {
    const type = $("#fbtype .chip.on").textContent, msg = $("#fbmsg").value.trim(), name = $("#fbname").value.trim();
    let body = `**Type:** ${type}\n**From:** ${name || "anonymous"}\n**App:** ${st.version || "?"} (Python ${st.python || "?"}, Ben: ${st.ben_state || "?"})\n\n${msg}\n`;
    if (S.exp && $("#fbexp")?.checked) { const j = JSON.stringify(Object.assign({}, S.exp, {id: undefined})); body += `\n<details><summary>Experiment settings</summary>\n\n\`\`\`json\n${j.length > 5000 ? j.slice(0, 5000) + "..." : j}\n\`\`\`\n</details>\n`; }
    return {type, msg, name, title: `[${type}] ${msg.split("\n")[0].slice(0, 70) || "Feedback"}`, body};
  };
  const saveLocal = async fb => { await api("feedback", {body: fb}).catch(() => { }); };
  $("#fbgh").onclick = async () => { const fb = build(); if (!fb.msg) return toast("Write something first"); await saveLocal(fb);
    window.open(`https://github.com/${s.github_repo || "prajjwal-mayur/The-ParLab"}/issues/new?title=${encodeURIComponent(fb.title)}&body=${encodeURIComponent(fb.body)}`, "_blank"); toast("Thanks!"); };
  if ($("#fbmail")) $("#fbmail").onclick = async () => { const fb = build(); if (!fb.msg) return toast("Write something first"); await saveLocal(fb);
    location.href = `mailto:${s.feedback_email || "feedback.theparlab@gmail.com"}?subject=${encodeURIComponent("The ParLab: " + fb.title)}&body=${encodeURIComponent(fb.body)}`; };
  $("#fbcopy").onclick = async () => { const fb = build(); if (!fb.msg) return toast("Write something first"); await saveLocal(fb);
    try { await navigator.clipboard.writeText(fb.title + "\n\n" + fb.body); toast("Copied - paste it into an email or message"); } catch (e) { toast("Couldn't copy - select the text yourself"); } };
  if (anchor) setTimeout(() => $("#" + anchor)?.scrollIntoView({behavior: "smooth"}), 50);
}

// =================================================================== HELP
function pageHelp(anchor) {
  app.innerHTML = `<div class="help">
  <div class="sec-head" style="margin-top:16px"><h1 style="font-size:56px">How it works</h1></div>
  <div class="toc">${[["start", "Getting started"], ["three", "The three questions"], ["walk", "Walkthrough: open 3\u2663 in 3rd seat?"], ["conditions", "Describing hands"], ["bencheck", "Ben's check"], ["sweep", "Seats & vulnerability"], ["read", "Reading the results"], ["ben", "How Ben bids"], ["share", "Saving & sharing"], ["faq", "FAQ"]].map(([a, t]) => `<a class="chip" href="#/help/${a}">${t}</a>`).join("")}</div>

  <div class="card" id="h-start"><h2>Getting started</h2>
    <p>The ParLab answers bidding questions by <b>simulation</b>. You describe a situation: your seat, the vulnerability, the auction so far, your hand (exact cards or a description), and what the other players' calls tell you. The ParLab then:</p>
    <ol><li>deals hundreds or thousands of random hands that fit your description;</li>
      <li>on each deal, lets <b>Ben</b> (an open-source bridge robot) bid the rest of the auction once for each call you want to compare, on identical cards;</li>
      <li>scores every final contract <b>double dummy</b> (the number of tricks with all cards face up and perfect play);</li>
      <li>tells you which call wins on average, in IMPs and points, and lets you slice the results to see <i>when</i> it wins.</li></ol>
    <p>Everything runs on your own computer. Nothing is uploaded anywhere.</p></div>

  <div class="card" id="h-three"><h2>The three questions</h2>
    <p><span class="kind dd">What can we make</span> <b>How good are these hands?</b> No bidding, so no Ben. Give a hand and see how often your side can make game or slam in each strain, the par score, and how any contracts you list would do. Example: "Partner opened 1NT and I have 8 HCP with five spades: how often is 4\u2660 on?"</p>
    <p><span class="kind duel">Call duel</span> <b>Which call is better?</b> The main tool. Choose your seat, fill in the auction, pick two or more calls (the first is the baseline), and give your hand. Ben bids every deal once for each call.</p>
    <p><span class="kind hunt">Hand hunt</span> <b>Which hands should make a call?</b> The same as a duel, but your hand is a <i>description</i> (say 5-10 HCP with seven clubs) and you usually sweep several seats and vulnerabilities. Then use "Slice the deals" to see which kinds of hand gain from the call: by points, suit quality, losing trick count, shape and more.</p></div>

  <div class="card" id="h-walk"><h2>Walkthrough: should I open 3\u2663 in 3rd seat?</h2>
    <ol>
      <li>On the home page, click <b>Which call is better?</b></li>
      <li>Name it, e.g. "3\u2663 in 3rd seat with Kxx.KQJxxxx".</li>
      <li><b>The table:</b> click <b>3rd seat</b> and the vulnerability. The auction now shows Partner and RHO with Pass already filled in, and a <b>?</b> for you. To change a call, use its two boxes: the first is the level (or Pass, X, XX), the second the suit.</li>
      <li>Both of their descriptions are filled in as "Passed (no opening bid)". Adjust them if your partnership opens lighter or preempts differently.</li>
      <li><b>Your options:</b> click 3\u2663 and Pass in the bid box. Make Pass the baseline if you like (the arrow).</li>
      <li><b>Your hand:</b> under You, choose <b>Exact cards</b> and type it, e.g. <span class="code">xx.x.Kxx.KQJxxxx</span> (x = any small card).</li>
      <li>Leave <b>Ben must agree with the earlier calls</b> ticked, so partner and RHO really are hands Ben would have passed with.</li>
      <li>Click <b>Check deals</b> to see example deals. If they look right, click <b>Run</b>. 300-500 deals take a few minutes.</li>
      <li>Read the verdict, then use <b>Slice the deals</b> (e.g. by partner's HCP) to see where 3\u2663 gains or loses. Want to know about other seats? Tick them under <b>Sweep</b> and run again.</li></ol></div>

  <div class="card" id="h-conditions"><h2>Describing hands</h2>
    <p>Every player can be <b>Exact cards</b> or <b>Describe</b>. A description is a set of conditions; a player with none can hold anything. Ranges are written like <span class="code">11-15</span>, <span class="code">5+</span>, <span class="code">0-2</span> or a single number like <span class="code">7</span>.</p>
    <table class="t"><thead><tr><th>Box</th><th style="text-align:left">Meaning</th></tr></thead><tbody>
      <tr><td>HCP, \u2660 \u2665 \u2666 \u2663</td><td style="text-align:left">high-card points and suit lengths</td></tr>
      <tr><td>Balanced?</td><td style="text-align:left">4-3-3-3, 4-4-3-2 or 5-3-3-2</td></tr>
      <tr><td>Longest / shortest suit</td><td style="text-align:left">e.g. longest 7 = a 7-card suit (and nothing longer)</td></tr>
      <tr><td>Losers (LTC)</td><td style="text-align:left">losing trick count: in each suit, the missing A, K, Q among the top cards (max 3 per suit)</td></tr>
      <tr><td>Controls</td><td style="text-align:left">ace = 2, king = 1</td></tr>
      <tr><td>AKQJT / AKQ in long suit</td><td style="text-align:left">suit quality of the longest suit: e.g. AKQ = 2+ means two of the top three honours</td></tr>
      <tr><td>Not balanced with</td><td style="text-align:left">rule out balanced hands in these ranges, e.g. 15-17 (they'd have opened 1NT)</td></tr>
      <tr><td>Wildest shape allowed</td><td style="text-align:left">keeps hands closer to balanced: e.g. 6-3-2-2 allows 4-3-3-3 up to 6-3-2-2 but not 6-4-2-1 or 7-2-2-2</td></tr>
      <tr><td>Only these shapes</td><td style="text-align:left">e.g. <span class="code">7-2-2-2, 7-3-2-1</span></td></tr>
      <tr><td>Rule</td><td style="text-align:left">anything else, written as a condition</td></tr></tbody></table>
    <p><b>Rules</b> can use: <span class="code">S H D C</span> (suit lengths), <span class="code">HCP</span>, <span class="code">BAL</span>, <span class="code">LONGEST</span>, <span class="code">SECOND</span>, <span class="code">SHORTEST</span>, <span class="code">LTC</span>, <span class="code">CONTROLS</span>, <span class="code">LONG_HON</span>, <span class="code">LONG_TOP3</span>, <span class="code">OUT_ACES</span> (aces outside the long suit), <span class="code">MAJ4</span> (1 if you have a side 4-card major), and per suit <span class="code">HCP_S</span>, <span class="code">TOP3_H</span> (how many of AKQ), <span class="code">HON_D</span> (how many of AKQJT), with <span class="code">and or not &lt; &gt; &lt;= &gt;= == + -</span>.</p>
    <ul><li><span class="code">D &gt;= C and D &gt; H and D &gt; S</span>: diamonds is the longest suit</li>
      <li><span class="code">S &gt;= 4 and H &gt;= 4</span>: both majors</li>
      <li><span class="code">HCP + LONGEST + SECOND &gt;= 20</span>: rule of 20</li>
      <li><span class="code">TOP3_C &gt;= 2 and MAJ4 == 0</span>: two of the top three clubs, no side 4-card major</li>
      <li><span class="code">HCP_C &gt;= HCP - HCP_C</span>: at least half the points in clubs</li></ul>
    <p><b>Presets</b> fill in typical meanings (opened 1\u2665, weak two, passed hand...). When you enter a call in the auction, that player's description is filled in automatically; it's a starting point, so check it fits your methods.</p></div>

  <div class="card" id="h-bencheck"><h2>Ben's check of the earlier calls</h2>
    <p>Describing what an opening bid or a pass "means" is never perfect. With <b>Ben must agree with the earlier calls</b> ticked, The ParLab first deals a hand that fits your descriptions, then asks Ben what each player would have called, and keeps the deal only if Ben matches the auction. The descriptions do the quick filtering; Ben removes the hands that wouldn't really have bid that way. It's slower when Ben often disagrees (the progress page shows how many deals were thrown out). If Ben almost never agrees, the run stops and tells you, which usually means a description doesn't match the call.</p></div>

  <div class="card" id="h-sweep"><h2>Seats and vulnerability: the sweep</h2>
    <p>Under <b>The table \u2192 Sweep</b>, tick several seats and/or vulnerabilities. Each combination becomes its own run (up to 16) with the same number of deals, and the results open with a <b>side-by-side grid</b>: green squares favour the second call, pink the baseline, pale means no clear winner. Click a square for its full details.</p>
    <p>When you sweep seats, everyone before you passes. "What a player who passed before you can hold" sets what those passes mean (default: 0-11 HCP, and not a 6-card suit with 5+ HCP). With Ben's check on, Ben also has to agree with each pass.</p></div>

  <div class="card" id="h-read"><h2>Reading the results</h2>
    <ul>
      <li><b>IMPs per board</b>: the average swing in a team match where your table makes the second call and the other table the baseline, on the same cards. Positive favours the second call.</li>
      <li><b>95% range</b>: how sure we are. If it includes zero, the simulation can't tell the calls apart: run more deals (four times the deals roughly halves the range) or accept they're close.</li>
      <li><b>Matchpoints</b>: the percentage you'd score against a single other table that chose the baseline.</li>
      <li><b>Where the difference comes from</b>: splits the deals by which side can make a game, so you can see whether a preempt gains by stopping their game or loses by keeping you out of yours.</li>
      <li><b>Slice the deals</b>: group by any feature of your hand, partner's or the opponents' and see the swing in each group. Click a row to list those deals.</li>
      <li><b>The deals</b>: each deal with all four hands, every auction Ben produced and the score. Sort by biggest gains or losses to see what drives the result.</li></ul></div>


  <div class="card" id="h-ben"><h2>How Ben bids</h2>
    <p>Partner and the opponents in every simulation bid like <b>Ben</b>. Ben can be trained to play any system; the standard model used here was trained on hands bid by <b>GIB</b>, the robot on Bridge Base Online, so it plays GIB's system. This is the convention card published with Ben.</p>
    <div class="sysgrid" style="margin-top:12px">
      <div class="card flat cream"><h3>General approach</h3><p style="margin:6px 0 0"><b>2/1 game forcing.</b></p>
        <h3 style="margin-top:14px">No-trump openings</h3><table class="t" style="margin-top:6px"><tbody>
        <tr><td>1NT</td><td style="text-align:left">15-17</td></tr><tr><td>2NT</td><td style="text-align:left">20-21</td></tr><tr><td>3NT</td><td style="text-align:left">24+</td></tr></tbody></table></div>
      <div class="card flat cream"><h3>Suit openings</h3><table class="t" style="margin-top:6px"><tbody>
        <tr><td>1\u2663</td><td style="text-align:left">3+ clubs</td></tr>
        <tr><td>1\u2666</td><td style="text-align:left">4+ diamonds (except with exactly 4=4=3=2)</td></tr>
        <tr><td>2\u2663</td><td style="text-align:left">forcing (strong)</td></tr>
        <tr><td>2\u2666 / 2\u2665 / 2\u2660</td><td style="text-align:left">weak twos</td></tr></tbody></table></div>
      <div class="card flat cream"><h3>Conventions</h3><ul style="padding-left:18px;margin:6px 0 0;columns:2;column-gap:18px">
        ${["Forcing 1NT", "Strong jump shifts", "New minor forcing", "4th suit forcing", "Jacoby 2NT", "Splinters", "Support X and XX", "Michaels cue-bid", "Unusual NT", "Stayman", "Transfers", "Texas", "Smolen", "Cappelletti", "Soloway jump shift", "Reverse Drury"].map(c => `<li>${c}</li>`).join("")}</ul></div>
      <div class="card flat cream"><h3>Style</h3><ul style="padding-left:18px;margin:6px 0 0">
        <li>Minimum requirements for opening, weak twos, preempts and overcalls are quite conservative and rather old-school.</li>
        <li>Competes quite aggressively.</li>
        <li>Slam auctions are weird.</li></ul></div>
    </div>
    <h3 style="margin-top:16px">What that means for a simulation</h3>
    <ul><li>Partner and both opponents all play this system, whatever you and your partner play. Your own calls are the ones you choose to compare.</li>
      <li>When you describe what an earlier call shows, describe it the way Ben plays it, or leave <b>Ben must agree with the earlier calls</b> switched on.</li>
      <li>Fast mode uses Ben's neural network directly. Full mode lets him simulate before close decisions, which is closer to how he bids online.</li></ul>
    <p class="small muted">Sources: <a href="https://github.com/lorserker/ben/blob/main/convention_card.md" target="_blank" rel="noopener">Ben's convention card</a> and the <a href="https://www.bridgebase.com/doc/gib_system_notes.php" target="_blank" rel="noopener">GIB system notes on BBO</a>, which have the full detail.</p></div>
  <div class="card" id="h-share"><h2>Saving and sharing</h2>
    <ul><li>Experiments save under the name you give them. Each time you press <b>Run</b> you can name the run; all runs are kept under the experiment and on the <b>Results</b> page, with your notes.</li>
      <li><b>Duplicate</b> an experiment to try a variation without losing the original.</li>
      <li><b>Export</b> (on each experiment tile on the Lab page, and at the top of every experiment) saves it as a small <span class="code">.parlab.json</span> file in your Downloads folder. Send it to a friend; they click <b>Import an experiment</b> on the Lab page and pick the file. With the same seed they get exactly the same deals.</li>
      <li>On a results page, <b>Download Excel report</b> gives a branded workbook: a summary sheet, every deal with its auctions written out, and every auction as a bidding table. There's also a plain CSV, the whole run as a file, and Print / PDF.</li>
      <li>On the <b>Results</b> page, make <b>folders</b> with broad titles ("Preempts", "Club night") and move runs into them. Every run can be renamed or deleted there too.</li>
      <li>Everything lives in the <span class="code">data</span> folder inside the ParLab folder.</li></ul></div>

  <div class="card" id="h-faq"><h2>FAQ</h2>
    <p><b>Why is Ben's choice line sometimes identical to one of my calls?</b> Because Ben would have made that call. The "Left to choose, Ben bids" line shows how often.</p>
    <p><b>The run is slow.</b> Most of the time goes on the double dummy solver, not Ben. Under Settings &rarr; Speed, use more processor cores. Rare conditions also take many random deals to find one that fits (the Check button tells you how many), and Ben's check throws more away. Fast mode is plenty for most questions.</p>
    <p><b>"I couldn't find deals that fit".</b> Your conditions contradict each other or are extremely rare. Press Check to test them, and loosen them.</p>
    <p><b>Does Ben play my system?</b> No: he plays GIB's 2/1 system (see <a href="#/help/ben">How Ben bids</a>). Partner's and the opponents' calls follow it, not your partnership's.</p>
    <p><b>The top-right pill says Ben is offline.</b> Click it: it walks you through getting him online.</p>
    <p><b>Something looks wrong.</b> Email <a href="mailto:feedback.theparlab@gmail.com">feedback.theparlab@gmail.com</a>, or use <a href="#/about/feedback">Send feedback</a> (bottom of every page): it can attach your experiment so the problem can be reproduced.</p></div>
  </div>`;
  if (anchor) setTimeout(() => $("#h-" + anchor)?.scrollIntoView({behavior: "smooth"}), 50);
}

// =================================================================== start
(async function start() {
  try { const p = await api("patterns"); PATTERNS = p.patterns; } catch (e) { }
  await refreshStatus();
  route();
})();
