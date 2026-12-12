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

function download(name, text, type = "text/plain") {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], {type}));
  a.download = name; document.body.appendChild(a); a.click(); a.remove();
}
const fileSafe = s => String(s).replace(/[^A-Za-z0-9 _-]+/g, "").trim().replace(/\s+/g, "_").slice(0, 60) || "parlab";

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
  try {
    S.status = await api("status");
    const p = $("#benpill");
    if (S.status.ben_state === "ready") { p.className = "pill"; p.textContent = "Ben is awake"; }
    else if (S.status.ben_state === "loading") { p.className = "pill warn"; p.textContent = "Ben is waking up"; }
    else if (S.status.ben_state === "error") { p.className = "pill bad"; p.textContent = "Ben had a problem"; }
    else if (S.status.ben_folder) { p.className = "pill"; p.textContent = "Ben found, asleep"; }
    else { p.className = "pill bad"; p.textContent = "Ben not found"; }
    p.title = S.status.ben_error || (S.status.ben_folder ? "Ben folder: " + S.status.ben_folder : "Set the Ben folder in Settings");
    renderJobBar(S.status.busy);
  } catch (e) {
    $("#benpill").className = "pill bad"; $("#benpill").textContent = "App not running";
  }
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
  $$("nav a").forEach(a => a.classList.toggle("on", a.getAttribute("href") === h || (h.startsWith("#/run") && a.getAttribute("href") === "#/runs")));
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
  app.innerHTML = `
  <section class="hero">
    <h1>Deal. Bid.<br>Argue with<br>maths.</h1>
    <div class="card tilt-r"><div class="hand">what we do here</div>
      <p style="margin:6px 0 0">Shuffle thousands of imaginary hands that fit your situation, let Ben (a bridge-playing robot) bid them, score every result double dummy, and find out whether your hunch was brilliant or just loud.</p>
      <p class="small" style="margin:10px 0 0"><a href="#/help">New here? Read how it works &rarr;</a></p></div>
  </section>
  ${benMissing ? `<div class="errbox" style="margin-top:24px">I can't find Ben yet, so only "How good are these hands?" will work. <a href="#/settings">Tell me where Ben is &rarr;</a></div>` : ""}
  <section class="qcards">
    <a class="qcard lime" style="transform:rotate(-2deg)" href="#/new/dd">
      <div class="hand" style="color:var(--ink)">question one</div><div class="t">How good are these hands?</div>
      <div style="margin-top:10px">Give a hand (or a description). See how often your side can make game or slam, which strain plays best, and what any contract is worth. No bidding, so no Ben needed.</div>
      <div class="tags"><span>game chances</span><span>4&spades; or 3NT?</span><span>par</span></div>
      <span class="go">Count the tricks &rarr;</span></a>
    <a class="qcard pinkbg" style="transform:rotate(1.5deg) translateY(24px)" href="#/new/duel">
      <div class="hand" style="color:#fff">question two</div><div class="t">Which call is better?</div>
      <div style="margin-top:10px">Pick your seat, fill in the auction so far, pick two or more calls. Ben bids the rest of every deal once for each call, on identical cards.</div>
      <div class="tags"><span>open 3&clubs; or pass?</span><span>1&spades; or 2&spades;?</span><span>X or 1NT?</span></div>
      <span class="go">Start a duel &rarr;</span></a>
    <a class="qcard skybg" style="transform:rotate(-1deg)" href="#/new/hunt">
      <div class="hand" style="color:var(--ink)">question three</div><div class="t">Which hands should make a call?</div>
      <div style="margin-top:10px">Describe a family of hands and sweep seats and vulnerabilities. Then slice the results by points, suit quality, shape, losers and more to find which hands gain.</div>
      <div class="tags"><span>preempt by seat</span><span>by vulnerability</span><span>suit quality</span></div>
      <span class="go">Hunt for patterns &rarr;</span></a>
  </section>
  <section class="row" style="margin-top:70px">
    <div class="card shelf" style="flex:2 1 520px">
      <div class="sec-head" style="justify-content:space-between"><div class="hand">the experiment shelf</div>
        <span><label class="btn sm" style="cursor:pointer">Import an experiment<input type="file" accept=".json,application/json" id="importfile" hidden></label></span></div>
      ${exps.length ? exps.map(e => `<div class="item">
          <div><span class="kind ${KIND[e.kind]?.cls}">${esc(KIND[e.kind]?.short || e.kind)}</span><a class="name" href="#/exp/${esc(e.id)}">${esc(e.name)}</a>
            <div class="small muted">${e.runs ? `${e.runs} run${e.runs > 1 ? "s" : ""}${e.last_run?.summary ? " \u00b7 last: " + esc(e.last_run.summary) : ""}` : "not run yet"}${e.notes ? " \u00b7 " + esc(e.notes.slice(0, 90)) : ""}</div></div>
          <div class="chips">${e.last_run ? `<a class="btn sm" href="#/run/${esc(e.last_run.id)}">Latest results</a>` : ""}<a class="btn sm" href="#/exp/${esc(e.id)}">Open</a></div></div>`).join("")
        : `<p class="muted">Nothing here yet. Pick a question above to start your first experiment.</p>`}
    </div>
    <div class="caveat tilt-l" style="flex:1 1 300px"><b>Small print, big font:</b> double dummy means everyone plays perfectly with the cards face up. Real tables are messier. Ben bids like Ben, not like your partner. Treat results as evidence, not gospel.</div>
  </section>`;
  $("#importfile").addEventListener("change", async ev => {
    const f = ev.target.files[0]; if (!f) return;
    try {
      const e = JSON.parse(await f.text());
      const saved = await api("import", {body: {experiment: e.experiment || e}});
      toast("Imported: " + saved.name); location.hash = "#/exp/" + saved.id;
    } catch (err) { toast("Couldn't import that file: " + err.message, 5000); }
  });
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
        <div class="picked">${e.calls.length ? e.calls.map((c, i) => `<span class="call ${i === 0 ? "base" : ""}">${callHtml(c)}${i === 0 ? `<span class="small">&nbsp;baseline</span>` : `<button type="button" title="Make this the baseline" data-act="base" data-v="${c}">&#8679;</button>`}<button type="button" title="Remove" data-act="uncall" data-v="${c}">&times;</button></span>`).join("") : `<span class="muted">Click calls in the bid box.</span>`}</div>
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
    <button type="button" class="btn sm" data-act="export">Export</button>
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
  e.auction.forEach((c, i) => {
    const prior = e.auction.slice(0, i), ok = legal(prior, c);
    const opts = ALLCALLS.filter(x => legal(prior, x) || x === c);
    cells.push(`<td><select data-act="aucset" data-i="${i}" class="${ok ? "" : "bad"}" aria-label="Call ${i + 1}">${opts.map(x => `<option value="${x}" ${x === c ? "selected" : ""}>${callText(x)}</option>`).join("")}</select></td>`);
  });
  cells.push(`<td><span class="q">?</span></td>`);
  let rows = "";
  for (let i = 0; i < cells.length; i += 4) rows += "<tr>" + cells.slice(i, i + 4).join("") + "</tr>";
  const bad = e.auction.some((c, i) => !legal(e.auction.slice(0, i), c));
  const over = auctionOver(e.auction);
  return `<table class="auc"><thead><tr>${cols.map(s => `<th class="${s === 2 ? "me" : ""}">${ROLE_NAME[SEAT_ROLE[s]]}<br><span class="muted">${SEATNAME[SEATS[s]]}</span></th>`).join("")}</tr></thead><tbody>${rows}</tbody></table>
    <div class="chips" style="margin-top:10px"><button type="button" class="btn sm" data-act="round+">+ another round</button>
      ${e.auction.length >= 4 ? `<button type="button" class="btn sm" data-act="round-">&minus; remove last round</button>` : ""}
      <button type="button" class="btn sm" data-act="aucclear">All pass</button></div>
    ${bad ? `<div class="errbox">A call in red isn't legal after the calls before it. Change it.</div>` : ""}
    ${over ? `<div class="errbox">This auction is already over before your turn.</div>` : ""}
    <p class="hint">Pick each player's call from the dropdowns. "+ another round" adds a full round (including your own earlier call) for longer auctions. When a player makes a call, their description below is filled in with a typical meaning, which you can edit.</p>`;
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
  if (t.dataset.act === "aucset") {
    const i = +t.dataset.i; S.exp.auction[i] = t.value; S.dirty = true;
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
    case "dup": { const c = clone(e); delete c.id; c.name = (c.name || "Experiment") + " (copy)"; history.pushState(null, "", "#/new/" + c.kind); S.lastHash = location.hash; pageBuilder(c); S.dirty = true; toast("Copied - change what you like, then Save"); return; }
    case "export": download(fileSafe(e.name || "experiment") + ".parlab.json", JSON.stringify(Object.assign({}, e, {id: undefined}), null, 2), "application/json"); return;
    case "delete":
      if (!confirm(`Delete the experiment "${e.name}"? Its saved results stay in the Results page.`)) return;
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
  const runs = await api("runs");
  const groups = {};
  for (const r of runs) (groups[r.exp_id] = groups[r.exp_id] || {name: r.exp_name, kind: r.kind, runs: []}).runs.push(r);
  app.innerHTML = `<div class="sec-head" style="margin-top:16px"><h1 style="font-size:56px">Results</h1></div>
    ${runs.length ? Object.entries(groups).map(([id, g]) => `<div class="card shelf" style="margin-top:20px">
      <div class="sec-head"><span class="kind ${KIND[g.kind]?.cls}">${esc(KIND[g.kind]?.short || "")}</span><h3>${esc(g.name)}</h3><a class="btn sm" href="#/exp/${esc(id)}">Open experiment</a></div>
      ${g.runs.map(runItemHtml).join("")}</div>`).join("") : `<p>No results yet. <a href="#/">Start an experiment.</a></p>`}`;
}

// =================================================================== RESULTS VIEW
const R = {};
async function pageRun(id) {
  app.innerHTML = `<p class="loading">Loading results\u2026</p>`;
  const data = await api("runs/" + id);
  const metas = await api("runs?exp=" + encodeURIComponent(data.exp_id)).catch(() => []);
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
function pairOf(run) { const a = run.lines[0], b = run.lines[Math.min(R.pair, run.lines.length - 1)]; return [a, b]; }

function renderRun() {
  const D = R.data, run = curRun(), exp = D.experiment, kind = D.kind;
  const started = new Date(D.started * 1000);
  const multi = D.runs.length > 1;
  app.innerHTML = `
  <div class="noprint" style="margin-top:12px"><a class="btn sm" href="#/exp/${esc(D.exp_id)}">&larr; Back to the experiment</a></div>
  <div class="card" style="margin-top:14px">
    <div class="row" style="align-items:center">
      <div style="flex:3 1 480px"><span class="kind ${KIND[kind]?.cls}">${esc(KIND[kind]?.short)}</span><h2 style="display:inline">${esc(D.exp_name)}</h2>
        <div style="margin-top:6px"><input type="text" id="rname" value="${esc(R.meta.name)}" style="max-width:340px;font-weight:700" aria-label="Run name"> <span class="small muted">${started.toLocaleString()} \u00b7 ${D.runs.reduce((a, r) => a + r.deals.length, 0).toLocaleString()} deals \u00b7 seed ${exp.run?.seed} \u00b7 ${exp.run?.mode === "full" ? "Ben full mode" : kind === "dd" ? "double dummy only" : "Ben fast mode"}${D.status !== "done" ? ` \u00b7 <b>${esc(D.status)}</b>` : ""}</span></div>
        ${exp.notes ? `<p class="small" style="margin:8px 0 0">${esc(exp.notes)}</p>` : ""}</div>
      <div class="chips noprint" style="flex:1 1 260px;justify-content:flex-end">
        <button class="btn sm" type="button" id="csvbtn">Download deals (CSV)</button>
        <button class="btn sm" type="button" id="jsonbtn">Download run</button>
        <button class="btn sm" type="button" onclick="print()">Print / PDF</button>
        <button class="btn sm" type="button" id="delrun">Delete</button></div>
    </div>
    <label class="f" style="margin-top:10px">Your notes on this run<textarea id="rnote" placeholder="What did you learn? (saved automatically)">${esc(R.meta.note || "")}</textarea></label>
  </div>
  ${D.error ? `<div class="errbox">${esc(D.error)}</div>` : ""}
  ${multi ? matrixHtml() : ""}
  <div id="detail">${kind === "dd" ? ddDetailHtml(run) : duelDetailHtml(run)}</div>
  <div class="caveat" style="margin-top:28px"><b>How far to trust this.</b> Partner and the opponents bid the way Ben's neural network learned to bid, not the way your partnership or real opponents would; different agreements could change the answer. Double dummy scoring assumes perfect play and defence, which flatters declarers and pre-empters' opponents alike. A 95% range that includes zero means the simulation can't tell the options apart, not that they are equal: run more deals. Small changes to a hand can change the answer.</div>`;
  bindRun();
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
  const pairSel = kind === "dd" ? "" : `<div class="chips" style="margin-bottom:10px">${r0.lines.slice(1).map((b, i) => `<button type="button" class="chip ${R.pair === i + 1 ? "on" : ""}" data-pair="${i + 1}">${callHtml(b)} vs ${callHtml(r0.lines[0])}</button>`).join("")}</div>`;
  return `<section class="sec"><div class="sec-head"><h2>Side by side</h2><span class="muted">${kind === "dd" ? "how often we can make game" : "IMPs per board for the second call against the first (95% range underneath)"}. Click a square for the details.</span></div>
    <div class="card">${pairSel}<table class="matrix"><thead><tr><th></th>${vuls.map(v => `<th>${esc(VULTXT[v])}</th>`).join("")}</tr></thead><tbody>
      ${positions.map(p => `<tr><th style="text-align:right">${POSTXT[p]}</th>${vuls.map(v => { const i = D.runs.findIndex(r => r.position === p && r.vul === v); if (i < 0) return "<td></td>"; const x = val(D.runs[i]); return `<td class="cell ${i === R.ri ? "sel" : ""}" data-ri="${i}" style="background:${color(x.v, x.scale)};padding:10px 16px;min-width:120px">${x.txt}<small>${esc(x.sub)}</small></td>`; }).join("")}</tr>`).join("")}
    </tbody></table>
    <p><button type="button" class="btn sm ${R.ri < 0 ? "dark" : ""}" data-ri="-1">${R.ri < 0 ? "Showing" : "Show"} all combinations pooled together</button> <span class="small muted">Pools every deal, so you can slice by seat, vulnerability and hand type at once.</span></p>
    ${kind === "dd" ? "" : `<p class="hint">Green: ${callText(pairOf(r0)[1])} does better. Pink: ${callText(pairOf(r0)[0])} does better. Pale colours: the range includes zero, so no clear winner.</p>`}</div></section>`;
}

function runHeader(run) {
  if (run.pooled) return `<div class="card cream flat" style="margin-top:22px"><b>All ${R.data.runs.length} combinations pooled</b> \u00b7 ${run.deals.length.toLocaleString()} deals.
    <table class="t" style="margin-top:6px"><tbody>${ROLES.map(r => `<tr><td style="width:150px"><b>${ROLE_LONG[r]}</b></td><td style="text-align:left">${esc(run.players[r])}</td></tr>`).join("")}</tbody></table>
    <p class="small muted" style="margin:6px 0 0">Players who passed before you also had to fit the "passed" description. Use "Slice the deals" with Seat or Vulnerability to compare.</p></div>`;
  return `<div class="card cream flat" style="margin-top:22px"><b>${esc(run.label)}</b>${run.before.length ? ` \u00b7 auction: ${run.before.map(callHtml).join(" \u2013 ")} \u2013 <b>?</b>` : " \u00b7 you are first to call"} \u00b7 dealer ${SEATNAME[run.dealer]}
    <table class="t" style="margin-top:6px"><tbody>${ROLES.map(r => `<tr><td style="width:150px"><b>${ROLE_LONG[r]}</b></td><td style="text-align:left">${esc(run.players[r])}</td></tr>`).join("")}</tbody></table>
    <p class="small muted" style="margin:6px 0 0">${run.deals.length.toLocaleString()} deals${run.ben_checked?.length ? ` \u00b7 Ben checked the earlier calls of ${run.ben_checked.map(r => ROLE_NAME[r]).join(", ")} (${run.ben_rejected.toLocaleString()} deals thrown out)` : ""} \u00b7 ${Math.round(run.tries).toLocaleString()} random deals tried per deal kept \u00b7 ${run.elapsed}s</p></div>`;
}

function verdictText(st, a, b, ctx) {
  const A = callText(a), B = callText(b);
  if (st.lo > 0) return `${B} beats ${A} by ${st.m.toFixed(2)} IMPs a board.`;
  if (st.hi < 0) return `${A} beats ${B} by ${(-st.m).toFixed(2)} IMPs a board.`;
  return `No clear difference between ${A} and ${B}.`;
}

function duelDetailHtml(run) {
  const [a, b] = pairOf(run);
  const deals = run.deals;
  const imps = deals.map(d => lineDiff(run, a, b, d)), pts = deals.map(d => lineDiff(run, a, b, d, false));
  const st = stats(imps), sp = stats(pts);
  const better = imps.filter(x => x > 0).length / deals.length, worse = imps.filter(x => x < 0).length / deals.length;
  const ptsBetter = pts.filter(x => x > 0).length / deals.length, ptsWorse = pts.filter(x => x < 0).length / deals.length;
  const mpB = 100 * (ptsBetter + 0.5 * (1 - ptsBetter - ptsWorse));
  const pairChips = run.lines.length > 2 ? `<div class="chips noprint">${run.lines.slice(1).map((bb, i) => `<button type="button" class="chip ${R.pair === i + 1 ? "on" : ""}" data-pair="${i + 1}">${callHtml(bb)} vs ${callHtml(run.lines[0])}</button>`).join("")}</div>` : "";
  // Ben's own choice
  let benTxt = "";
  if (run.lines.includes("BEN")) {
    const k = run.before.length, cnt = {};
    deals.forEach(d => { const c = d.lines.BEN.au.split(" ")[d._k ?? k] || "?"; cnt[c] = (cnt[c] || 0) + 1; });
    benTxt = Object.entries(cnt).sort((x, y) => y[1] - x[1]).map(([c, n]) => `${callHtml(c)} ${pct(n / deals.length)}`).join(", ");
  }
  // where from
  const cats = [["Only we can make a game", d => d.we !== "part" && d.they === "part"], ["Only they can make a game", d => d.they !== "part" && d.we === "part"],
    ["Both sides can make a game", d => d.we !== "part" && d.they !== "part"], ["Neither side has a game", d => d.we === "part" && d.they === "part"]];
  const whereRows = cats.map(([n, f]) => { const sub = deals.filter(f); if (!sub.length) return ""; const m = stats(sub.map(d => lineDiff(run, a, b, d))).m, sh = sub.length / deals.length; return `<tr><td>${n}</td><td>${pct(sh)}</td><td>${fmt(m)}</td><td><b>${fmt(sh * m)}</b></td></tr>`; }).join("");
  const wg = deals.filter(d => d.we !== "part"), tg = deals.filter(d => d.they !== "part");
  const gameRows = run.lines.map(L => {
    const wbm = wg.length ? wg.filter(d => d.lines[L].side === "we" && d.lines[L].game && d.lines[L].made).length / wg.length : null;
    const steal = wg.length ? wg.filter(d => d.lines[L].side === "they").length / wg.length : null;
    const tbm = tg.length ? tg.filter(d => d.lines[L].side === "they" && d.lines[L].game && d.lines[L].made).length / tg.length : null;
    const avg = stats(deals.map(d => d.lines[L].us)).m;
    return `<tr><td><b>${callHtml(L)}</b></td><td>${fmt(avg, 0)}</td><td>${wbm == null ? "\u2013" : pct(wbm)}</td><td>${steal == null ? "\u2013" : pct(steal)}</td><td>${tbm == null ? "\u2013" : pct(tbm)}</td></tr>`;
  }).join("");
  const par = stats(deals.map(d => d.par)).m;
  return `${runHeader(run)}
  <section class="sec"><div class="card">
    ${pairChips}
    <div class="hand" style="margin-top:8px">the verdict</div>
    <div class="verdict">${esc(verdictText(st, a, b))}</div>
    <p style="max-width:900px;font-size:17px">Choosing ${callHtml(b)} instead of ${callHtml(a)} is worth <b>${fmt(st.m)} IMPs a board</b> on average. 95% range: ${fmt(st.lo)} to ${fmt(st.hi)}${st.lo <= 0 && st.hi >= 0 ? " (includes zero, so the simulation can't separate them; more deals may help)" : ""}.</p>
    ${ciBar([{label: `${callText(b)} vs ${callText(a)}`, ...st}])}
    <div class="stats" style="margin-top:16px">
      <div class="stat"><span class="v">${fmt(st.m)}</span><span class="l">IMPs per board (teams)</span></div>
      <div class="stat"><span class="v">${fmt(sp.m, 0)}</span><span class="l">points per board (95%: ${fmt(sp.lo, 0)} to ${fmt(sp.hi, 0)})</span></div>
      <div class="stat"><span class="v">${pct(better)} / ${pct(worse)}</span><span class="l">boards ${callText(b)} wins / loses IMPs (rest flat)</span></div>
      <div class="stat"><span class="v">${mpB.toFixed(0)}%</span><span class="l">matchpoints for ${callText(b)} if the only other table chose ${callText(a)}</span></div>
    </div>
    ${benTxt ? `<p style="margin-top:14px"><b>Left to choose, Ben bids:</b> ${benTxt}</p>` : ""}
  </div></section>
  <section class="sec grid2">
    <div class="card"><h3>Average score for your side</h3>
      <table class="t" style="margin-top:8px"><thead><tr><th>After</th><th>Avg score</th><th>We bid &amp; make game*</th><th>They play it*</th><th>They bid &amp; make game**</th></tr></thead><tbody>${gameRows}</tbody></table>
      <p class="hint">* on the ${wg.length} deals where we can make a game (${pct(wg.length / deals.length)}). ** on the ${tg.length} deals where they can (${pct(tg.length / deals.length)}). Par for these deals averages ${fmt(par, 0)} for us.</p></div>
    <div class="card"><h3>Where the difference comes from</h3>
      <table class="t" style="margin-top:8px"><thead><tr><th>Who can make a game (double dummy)</th><th>Share</th><th>IMPs/bd</th><th>Adds</th></tr></thead><tbody>${whereRows}
        <tr><td><b>Total</b></td><td></td><td></td><td><b>${fmt(st.m)}</b></td></tr></tbody></table>
      <p class="hint">Each row's contribution is its share of deals times its average swing; they add up to the total.</p></div>
  </section>
  ${explorerHtml(run)}
  ${dealsHtml(run)}`;
}

function ciBar(items) {
  const lo = Math.min(-0.5, ...items.map(i => i.lo)), hi = Math.max(0.5, ...items.map(i => i.hi));
  const X = v => (100 * (v - lo) / (hi - lo)).toFixed(2) + "%";
  return items.map(it => `<div style="display:flex;gap:12px;align-items:center;max-width:720px"><span class="small" style="width:150px">${esc(it.label)}</span>
    <div class="cibar" style="flex:1"><div class="axis"></div><div class="zero" style="left:${X(0)}"></div><div class="ci" style="left:${X(it.lo)};width:calc(${X(it.hi)} - ${X(it.lo)})"></div><div class="pt" style="left:calc(${X(it.m)} - 2px)"></div></div>
    <span class="small muted" style="width:90px">${fmt(lo, 1)} \u2026 ${fmt(hi, 1)}</span></div>`).join("");
}

// ---- explorer: slice the deals by any feature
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
    head = `<th>${esc(g[1])}</th><th>Deals</th><th>${callText(b)} vs ${callText(a)}, IMPs/bd</th><th>95% range</th><th style="width:30%"></th><th>${callText(b)} wins / loses</th>`;
    const sts = keys.map(k => stats(groups[k].map(i => lineDiff(run, a, b, run.deals[i]))));
    const mx = Math.max(1, ...sts.map(s => Math.abs(s.m)));
    rows = keys.map((k, j) => { const s = sts[j], ids = groups[k];
      const w = ids.filter(i => lineDiff(run, a, b, run.deals[i]) > 0).length / ids.length, l = ids.filter(i => lineDiff(run, a, b, run.deals[i]) < 0).length / ids.length;
      const clear = s.lo > 0 || s.hi < 0, half = 50 * Math.abs(s.m) / mx;
      return `<tr class="click" data-filter="${esc(k)}" style="${ids.length < 15 ? "opacity:.55" : ""}${R.filter === k ? ";background:var(--cream)" : ""}"><td>${esc(k)}</td><td>${ids.length}</td><td><b class="${clear ? (s.m > 0 ? "green" : "red") : ""}">${fmt(s.m)}</b></td><td class="muted">${ids.length > 1 ? `${fmt(s.lo, 1)} to ${fmt(s.hi, 1)}` : ""}</td>
        <td><div class="bar div"><i class="${s.m < 0 ? "neg" : ""}" style="${s.m >= 0 ? `left:50%;width:${half}%` : `left:${50 - half}%;width:${half}%`}"></i></div></td><td>${pct(w)} / ${pct(l)}</td></tr>`; }).join("");
  }
  return `<section class="sec"><div class="sec-head"><h2>Slice the deals</h2><span class="muted">${kind === "hunt" ? "this is where you find which hands gain" : kind === "dd" ? "see which hands do better" : "see when one call does better"}</span></div>
    <div class="card"><div class="row" style="gap:14px">
      <label class="f" style="flex:1 1 280px">Group the deals by<select id="grpsel">${gs.map(x => `<option value="${x[0]}" ${x[0] === g[0] ? "selected" : ""}>${esc(x[1])}</option>`).join("")}</select></label>
      ${kind === "dd" ? `<label class="f" style="flex:1 1 240px">Show<select id="ddmet">${ddMetrics(run).map(x => `<option value="${esc(x[0])}" ${x[0] === R.ddMetric ? "selected" : ""}>${esc(x[1])}</option>`).join("")}</select></label>` : ""}
    </div>
    <table class="t" style="margin-top:12px"><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table>
    <p class="hint">Faded rows have fewer than 15 deals, so treat them with care. Click a row to see those deals below.${kind === "hunt" ? " Tip: for hand-type questions, try your HCP, suit quality (A K Q J 10 in the long suit), losing trick count and shape." : ""}</p></div></section>`;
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
    sorts = [["gain", `Biggest gains for ${callText(b)}`], ["loss", `Biggest losses for ${callText(b)}`], ["first", "In order"]];
    if (R.sort === "gain") idx.sort((i, j) => lineDiff(run, a, b, run.deals[j], false) - lineDiff(run, a, b, run.deals[i], false));
    if (R.sort === "loss") idx.sort((i, j) => lineDiff(run, a, b, run.deals[i], false) - lineDiff(run, a, b, run.deals[j], false));
  }
  const show = idx.slice(0, R.shown);
  return `<section class="sec"><div class="sec-head"><h2>The deals</h2><span class="muted">${R.filter != null ? `only "${esc(g[1])}: ${esc(R.filter)}" (${idx.length}) \u00b7 <a href="#" id="clearfilter">show all</a>` : `${idx.length} deals`}</span></div>
    <div class="card"><div class="chips noprint">${sorts.map(([k, l]) => `<button type="button" class="chip ${R.sort === k ? "on" : ""}" data-sort="${k}">${esc(l)}</button>`).join("")}</div>
    ${show.map(i => dealRowHtml(run, i)).join("")}
    ${idx.length > R.shown ? `<p class="noprint"><button class="btn" type="button" id="more">Show more deals</button></p>` : ""}</div></section>`;
}
function dealRowHtml(run, i) {
  const d = run.deals[i], kind = R.data.kind;
  const ddT = `<table class="ddmini"><tr><th></th>${["\u2663", "\u2666", "\u2665", "\u2660", "NT"].map(x => `<th>${x}</th>`).join("")}</tr>
    ${[[2, "You"], [0, "Partner"], [3, "LHO"], [1, "RHO"]].map(([s, n]) => `<tr><th>${n}</th>${d.dd.map(row => `<td>${row[s]}</td>`).join("")}</tr>`).join("")}</table>`;
  let right;
  if (kind === "dd") {
    right = `<div><b>Double dummy tricks</b>${ddT}<p class="small">Par: ${esc(d.par_c || "")} (${fmt(d.par, 0)} for us). We can make: <b>${d.we === "part" ? "a part score" : d.we}</b>; they can make: <b>${d.they === "part" ? "a part score" : d.they}</b>.</p>
      ${d.contracts ? Object.entries(d.contracts).map(([c, v]) => `<div class="small">${esc(c)}: ${v.tricks} tricks, ${v.made ? "makes" : "fails"} (${fmt(v.us, 0)})</div>`).join("") : ""}</div>`;
  } else {
    const dealer = SEATS.indexOf(d._dealer || run.dealer);
    const [a, b] = pairOf(run);
    right = `<div>${run.lines.map(L => { const x = d.lines[L], au = x.au.split(" ");
        return `<div class="auline"><b>After ${callHtml(L)}:</b> ${au.map((c, k) => `<span title="${SEATNAME[SEATS[(dealer + k) % 4]]}">${callHtml(c)}</span>`).join(" ")} <br><b>${esc(x.res)}</b> \u2192 us ${fmt(x.us, 0)}</div>`; }).join("")}
      <p class="small"><b>${callText(b)} vs ${callText(a)}: ${fmt(lineDiff(run, a, b, d, false), 0)} points = ${fmt(lineDiff(run, a, b, d), 0)} IMPs.</b> Par ${fmt(d.par, 0)} for us (${esc(d.par_c || "")}).</p>
      <details><summary class="small">Double dummy tricks</summary>${ddT}</details></div>`;
  }
  return `<div class="dealrow"><div><b class="small">Deal ${i + 1}</b>${dealHtml(d.hands, {dealer: d._dealer || run.dealer, vul: VULTXT[d._vul || run.vul] + (d._pos ? ", you " + POSTXT[d._pos] : ""), hcp: d.hands.map(hcpOf)})}</div>${right}</div>`;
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
      <div class="stat"><span class="v">${pct(share(d => d.we !== "part"))}</span><span class="l">we can make a game (double dummy)</span></div>
      <div class="stat"><span class="v">${pct(share(d => d.we === "slam"))}</span><span class="l">we can make a slam</span></div>
      <div class="stat"><span class="v">${pct(share(d => d.they !== "part"))}</span><span class="l">they can make a game</span></div>
      <div class="stat"><span class="v">${fmt(parS.m, 0)}</span><span class="l">average par score for us</span></div>
    </div></div></section>
  <section class="sec grid2">
    <div class="card"><h3>Our side, strain by strain</h3><table class="t" style="margin-top:8px"><thead><tr><th>Strain</th><th>Avg tricks</th><th>Game makes</th><th>Slam makes</th><th>Tricks: share of deals</th></tr></thead><tbody>${strainRows}</tbody></table>
      <p class="hint">Tricks for the better declarer of you and partner, with the cards face up.</p></div>
    ${contracts.length ? `<div class="card"><h3>Your contracts</h3><table class="t" style="margin-top:8px"><thead><tr><th>Contract</th><th>Makes</th><th>Avg score for us</th><th>Avg tricks</th></tr></thead><tbody>
      ${contracts.map(c => { const v = deals.map(d => d.contracts[c]); return `<tr><td><b>${esc(c)}</b></td><td>${pct(v.filter(x => x.made).length / n)}</td><td>${fmt(stats(v.map(x => x.us)).m, 0)}</td><td>${(v.reduce((a, x) => a + x.tricks, 0) / n).toFixed(1)}</td></tr>`; }).join("")}</tbody></table>
      <p class="hint">Scores use the vulnerability of this run. Negative = we lose points.</p></div>` : ""}
  </section>
  ${explorerHtml(run)}
  ${dealsHtml(run)}`;
}

function bindRun() {
  const D = R.data;
  $$("[data-ri]").forEach(el => el.onclick = () => { R.ri = +el.dataset.ri; R.filter = null; R.shown = 8; renderRun(); $("#detail").scrollIntoView({behavior: "smooth"}); });
  $$("[data-pair]").forEach(el => el.onclick = () => { R.pair = +el.dataset.pair; renderRun(); });
  $$("[data-filter]").forEach(el => el.onclick = () => { R.filter = R.filter === el.dataset.filter ? null : el.dataset.filter; R.shown = 8; renderRun(); setTimeout(() => $("#detail .sec:last-child")?.scrollIntoView({behavior: "smooth"}), 30); });
  $$("[data-sort]").forEach(el => el.onclick = () => { R.sort = el.dataset.sort; R.shown = 8; renderRun(); });
  const gs = $("#grpsel"); if (gs) gs.onchange = () => { R.group = gs.value; R.filter = null; renderRun(); };
  const dm = $("#ddmet"); if (dm) dm.onchange = () => { R.ddMetric = dm.value; renderRun(); };
  const mo = $("#more"); if (mo) mo.onclick = () => { R.shown += 12; renderRun(); };
  const cf = $("#clearfilter"); if (cf) cf.onclick = ev => { ev.preventDefault(); R.filter = null; renderRun(); };
  $("#csvbtn").onclick = () => download(fileSafe(D.exp_name + " " + R.meta.name) + ".csv", "\ufeff" + toCsv(D), "text/csv");
  $("#jsonbtn").onclick = () => download(fileSafe(D.exp_name + " " + R.meta.name) + ".parlab-run.json", JSON.stringify(D), "application/json");
  $("#delrun").onclick = async () => { if (!confirm("Delete this run's results for good?")) return; await api("runs/" + D.id, {method: "DELETE"}); location.hash = "#/exp/" + D.exp_id; };
  const save = async () => { R.meta.name = $("#rname").value; R.meta.note = $("#rnote").value; await api(`runs/${D.id}/rename`, {body: {name: R.meta.name, note: R.meta.note}}).catch(() => { }); toast("Saved"); };
  $("#rname").onchange = save; $("#rnote").onchange = save;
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
    <div class="card"><h3>About you</h3>
      <label class="f">Your name (goes on feedback)<input type="text" id="yname" value="${esc(s.your_name)}"></label>
      <label class="f" style="margin-top:10px">Feedback email (optional: where feedback is sent)<input type="text" id="fmail" value="${esc(s.feedback_email)}" placeholder="the person who sent you The ParLab"></label>
      <label class="f" style="margin-top:10px">GitHub project for feedback<input type="text" id="grepo" value="${esc(s.github_repo)}"></label></div>
    <div class="card"><h3>Behind the scenes</h3>
      <table class="t"><tbody><tr><td>App version</td><td>${esc(st.version)}</td></tr><tr><td>Python</td><td>${esc(st.python)}</td></tr>
      <tr><td>Double dummy solver (endplay)</td><td>${st.endplay ? "installed" : `<span class="red">missing: run <span class="code">py -3.12 -m pip install endplay</span></span>`}</td></tr></tbody></table>
      <p class="small">Your experiments and results are saved in the <span class="code">data</span> folder inside the ParLab folder. Back it up or copy it to move your work to another computer.</p></div>
  </div>
  <p style="margin-top:20px"><button class="btn go" type="button" id="saveset">Save settings</button></p>`;
  $("#saveset").onclick = async () => {
    try { const r = await api("settings", {body: {ben_folder: $("#benf").value, your_name: $("#yname").value, feedback_email: $("#fmail").value, github_repo: $("#grepo").value}});
      toast(r.ben_folder ? "Saved. Ben found!" : "Saved, but I still can't find Ben in that folder", 4000); await refreshStatus(); pageSettings(); }
    catch (e) { toast(e.message, 5000); }
  };
}

// =================================================================== FEEDBACK
$("#fbbtn").addEventListener("click", async () => {
  const s = await api("settings").catch(() => ({}));
  const exp = S.exp && location.hash.match(/^#\/(new|exp)/) ? S.exp : null;
  openModal(`<div class="hand">tell me what you think</div><h2 style="margin:4px 0 12px">Feedback</h2>
    <p class="small">Bugs, confusing bits, ideas, results that look wrong: all welcome.</p>
    <div class="chips" id="fbtype">${["Something's broken", "Confusing", "Idea", "Result looks wrong", "Other"].map((t, i) => `<button type="button" class="chip ${i === 0 ? "on" : ""}">${t}</button>`).join("")}</div>
    <label class="f" style="margin-top:12px">What happened, or what would you like?<textarea id="fbmsg" style="min-height:120px" placeholder="What were you trying to do? What did you expect? What happened instead?"></textarea></label>
    <label class="f" style="margin-top:10px">Your name<input type="text" id="fbname" value="${esc(s.your_name || "")}"></label>
    ${exp ? `<label class="chk" style="margin-top:10px"><input type="checkbox" id="fbexp" checked><span>Include this experiment's settings (so it can be reproduced)</span></label>` : ""}
    <div class="chips" style="margin-top:16px">
      <button class="btn go" type="button" id="fbgh">Send via GitHub</button>
      ${s.feedback_email ? `<button class="btn" type="button" id="fbmail">Send by email</button>` : ""}
      <button class="btn" type="button" id="fbcopy">Copy the text</button></div>
    <p class="hint">GitHub opens a page with your feedback filled in; you'll need a (free) GitHub account to post it. No account? Copy the text and send it however you like. A copy is also saved in the data\\feedback folder.</p>`);
  $$("#fbtype .chip").forEach(c => c.onclick = () => { $$("#fbtype .chip").forEach(x => x.classList.remove("on")); c.classList.add("on"); });
  const build = () => {
    const type = $("#fbtype .chip.on").textContent, msg = $("#fbmsg").value.trim(), name = $("#fbname").value.trim();
    let body = `**Type:** ${type}\n**From:** ${name || "anonymous"}\n**Page:** ${location.hash}\n**App:** ${S.status?.version || "?"} (Python ${S.status?.python || "?"}, Ben: ${S.status?.ben_state || "?"})\n\n${msg}\n`;
    if (exp && $("#fbexp")?.checked) { const j = JSON.stringify(Object.assign({}, exp, {id: undefined})); body += `\n<details><summary>Experiment settings</summary>\n\n\`\`\`json\n${j.length > 5000 ? j.slice(0, 5000) + "..." : j}\n\`\`\`\n</details>\n`; }
    return {type, msg, name, title: `[${type}] ${msg.split("\n")[0].slice(0, 70) || "Feedback"}`, body};
  };
  const saveLocal = async fb => { await api("feedback", {body: fb}).catch(() => { }); };
  $("#fbgh").onclick = async () => { const fb = build(); if (!fb.msg) return toast("Write something first"); await saveLocal(fb);
    window.open(`https://github.com/${s.github_repo || "prajjwal-mayur/The-ParLab"}/issues/new?title=${encodeURIComponent(fb.title)}&body=${encodeURIComponent(fb.body)}`, "_blank"); closeModal(); toast("Thanks!"); };
  if ($("#fbmail")) $("#fbmail").onclick = async () => { const fb = build(); if (!fb.msg) return toast("Write something first"); await saveLocal(fb);
    location.href = `mailto:${s.feedback_email}?subject=${encodeURIComponent("The ParLab: " + fb.title)}&body=${encodeURIComponent(fb.body)}`; closeModal(); };
  $("#fbcopy").onclick = async () => { const fb = build(); if (!fb.msg) return toast("Write something first"); await saveLocal(fb);
    try { await navigator.clipboard.writeText(fb.title + "\n\n" + fb.body); toast("Copied - paste it into an email or message"); } catch (e) { toast("Couldn't copy - select the text yourself"); } };
});

// =================================================================== HELP
function pageHelp(anchor) {
  app.innerHTML = `<div class="help">
  <div class="sec-head" style="margin-top:16px"><h1 style="font-size:56px">How it works</h1></div>
  <div class="toc">${[["start", "Getting started"], ["three", "The three questions"], ["walk", "Walkthrough: open 3\u2663 in 3rd seat?"], ["conditions", "Describing hands"], ["bencheck", "Ben's check"], ["sweep", "Seats & vulnerability"], ["read", "Reading the results"], ["share", "Saving & sharing"], ["faq", "FAQ"]].map(([a, t]) => `<a class="chip" href="#/help/${a}">${t}</a>`).join("")}</div>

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
      <li><b>The table:</b> click <b>3rd seat</b> and the vulnerability. The auction now shows Partner and RHO with Pass already filled in, and a <b>?</b> for you.</li>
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

  <div class="card" id="h-share"><h2>Saving and sharing</h2>
    <ul><li>Experiments save under the name you give them. Each time you press <b>Run</b> you can name the run; all runs are kept under the experiment and on the <b>Results</b> page, with your notes.</li>
      <li><b>Duplicate</b> an experiment to try a variation without losing the original.</li>
      <li><b>Export</b> saves an experiment as a small <span class="code">.parlab.json</span> file. Send it to a friend; they click <b>Import an experiment</b> on the home page. With the same seed they get exactly the same deals.</li>
      <li>On a results page you can download every deal as a spreadsheet (CSV, opens in Excel), save the whole run, or print it to PDF.</li>
      <li>Everything lives in the <span class="code">data</span> folder inside the ParLab folder.</li></ul></div>

  <div class="card" id="h-faq"><h2>FAQ</h2>
    <p><b>Why is Ben's choice line sometimes identical to one of my calls?</b> Because Ben would have made that call. The "Left to choose, Ben bids" line shows how often.</p>
    <p><b>The run is slow.</b> Rare conditions take many random deals to find one that fits (the Check button tells you how many), and Ben's check throws more away. Fast mode is plenty for most questions.</p>
    <p><b>"I couldn't find deals that fit".</b> Your conditions contradict each other or are extremely rare. Press Check to test them, and loosen them.</p>
    <p><b>Does Ben play my system?</b> No: Ben plays a 2/1-style system it learned from robot games. Partner's and the opponents' later calls follow Ben's style, not your partnership's.</p>
    <p><b>Something looks wrong.</b> Please use the <b>Feedback</b> button: it can attach your experiment so the problem can be reproduced.</p></div>
  </div>`;
  if (anchor) setTimeout(() => $("#h-" + anchor)?.scrollIntoView({behavior: "smooth"}), 50);
}

// =================================================================== start
(async function start() {
  try { const p = await api("patterns"); PATTERNS = p.patterns; } catch (e) { }
  await refreshStatus();
  route();
})();
