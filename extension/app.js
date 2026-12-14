"use strict";
const $ = (s, el = document) => el.querySelector(s);
const view = $("#view");

// chrome.storage in the extension, localStorage when app.html is opened as a plain page.
const store = globalThis.chrome?.storage?.local ?? {
  get: async () => Object.fromEntries(Object.entries(localStorage).map(([k, v]) => [k, JSON.parse(v)])),
  set: async (o) => Object.entries(o).forEach(([k, v]) => localStorage.setItem(k, JSON.stringify(v))),
  remove: async (keys) => [keys].flat().forEach((k) => localStorage.removeItem(k)),
};

const DEFAULTS = { theme: "auto", mistakes: true, peers: true, same: true, autoClean: true, timer: true, sound: false };
let settings, meta, games, game = null, page = "home", ticker = null;

const blankMeta = () => ({ results: {}, days: {}, last: null, badges: {} });

async function load() {
  const all = await store.get(null);
  settings = { ...DEFAULTS, ...all.settings };
  meta = { ...blankMeta(), ...all.meta };
  games = Object.fromEntries(Object.entries(all).filter(([k]) => k.startsWith("game:")).map(([k, v]) => [k.slice(5), v]));
}

const saveMeta = () => store.set({ meta });
const saveSettings = () => store.set({ settings });
function saveGame() {
  if (!game || game.done) return;
  const { id, v, n, t, undo, redo, hints, errors } = game;
  games[id] = { v, n, t, undo: undo.slice(-200), redo, hints, errors };
  meta.last = id;
  store.set({ ["game:" + id]: games[id], meta });
}

/* ---------- dates and streaks ---------- */
const dayKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const dayNumber = (key) => { const [y, m, d] = key.split("-").map(Number); return Math.round(Date.UTC(y, m - 1, d) / 864e5); };

function streaks() {
  let cur = 0, best = 0, run = 0, prev = null;
  for (const n of Object.keys(meta.days).map(dayNumber).sort((a, b) => a - b)) {
    run = prev !== null && n - prev === 1 ? run + 1 : 1;
    best = Math.max(best, run);
    prev = n;
  }
  if (prev !== null && dayNumber(dayKey()) - prev <= 1) cur = run;
  return { cur, best };
}

/* ---------- puzzles ---------- */
function puzzleFor(id) {
  if (id.startsWith("d:")) return DAILY[((dayNumber(id.slice(2)) % DAILY.length) + DAILY.length) % DAILY.length];
  return LEVELS[Number(id) - 1];
}
const titleFor = (id) => (id.startsWith("d:") ? `Daily ${id.slice(2)}` : `Level ${id}`);
const clock = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
const UNITS = [];
for (let i = 0; i < 9; i++) {
  UNITS.push([...Array(9)].map((_, j) => i * 9 + j), [...Array(9)].map((_, j) => j * 9 + i),
    [...Array(9)].map((_, j) => (Math.floor(i / 3) * 3 + Math.floor(j / 3)) * 9 + (i % 3) * 3 + (j % 3)));
}
const PEERS = [...Array(81)].map((_, i) => new Set(UNITS.filter((u) => u.includes(i)).flat().filter((c) => c !== i)));
const candidates = (v, i) => [1, 2, 3, 4, 5, 6, 7, 8, 9].filter((d) => ![...PEERS[i]].some((p) => v[p] === d));

/* ---------- play ---------- */
function open(id) {
  const p = puzzleFor(id), saved = games[id];
  const given = [...p.p].map(Number);
  game = {
    id, given, sol: [...p.s].map(Number), tier: p.d,
    v: saved?.v?.slice() ?? given.slice(),
    n: saved?.n?.slice() ?? Array(81).fill(0),
    t: saved?.t ?? 0, undo: saved?.undo?.slice() ?? [], redo: saved?.redo?.slice() ?? [],
    hints: saved?.hints ?? 0, errors: saved?.errors ?? 0,
    sel: given.indexOf(0), notes: false, lock: 0, paused: false, done: false,
  };
  meta.last = id;
  saveMeta();
  go("play");
}

function snapshot() { return { v: game.v.slice(), n: game.n.slice() }; }
function commit(change) {
  const before = snapshot();
  change();
  if (before.v.join() === game.v.join() && before.n.join() === game.n.join()) return;
  game.undo.push(before);
  game.redo = [];
  saveGame();
  drawBoard();
  checkWin();
}

function enter(d, i = game.sel) {
  if (game.paused || game.done || game.given[i]) return;
  commit(() => {
    if (d === 0) { game.v[i] = 0; game.n[i] = 0; return; }
    if (game.notes) { if (!game.v[i]) game.n[i] ^= 1 << d; return; }
    if (game.v[i] === d) { game.v[i] = 0; return; }
    game.v[i] = d;
    game.n[i] = 0;
    const wrong = d !== game.sol[i];
    if (wrong && settings.mistakes) game.errors++;
    if (!wrong && settings.autoClean) for (const p of PEERS[i]) game.n[p] &= ~(1 << d);
    beep(wrong && settings.mistakes ? 180 : 520);
  });
}

function step(from, to) {
  if (game.paused || game.done || !game[from].length) return;
  game[to].push(snapshot());
  Object.assign(game, game[from].pop());
  saveGame();
  drawBoard();
}

function hint() {
  if (game.paused || game.done) return;
  const wrong = game.v.findIndex((x, i) => x && x !== game.sol[i]);
  if (wrong >= 0) {
    game.sel = wrong;
    game.hints++;
    saveGame();
    drawBoard();
    return toast("This number is wrong. Erase it and look again.");
  }
  let cell = -1, why = "";
  for (let i = 0; i < 81 && cell < 0; i++) {
    if (!game.v[i] && candidates(game.v, i).length === 1) { cell = i; why = "Only one number fits this cell (naked single)."; }
  }
  for (let u = 0; u < UNITS.length && cell < 0; u++) {
    for (let d = 1; d <= 9 && cell < 0; d++) {
      const at = UNITS[u].filter((i) => !game.v[i] && candidates(game.v, i).includes(d));
      if (at.length === 1) { cell = at[0]; why = `${d} has only one place in this ${["row", "column", "box"][u % 3]} (hidden single).`; }
    }
  }
  if (cell < 0) {
    const empty = game.v.map((x, i) => (x ? -1 : i)).filter((i) => i >= 0);
    cell = empty.includes(game.sel) ? game.sel : empty[0];
    why = "No easy step here, so this one is revealed.";
  }
  game.hints++;
  game.sel = cell;
  const notes = game.notes;
  game.notes = false;
  enter(game.sol[cell], cell);
  game.notes = notes;
  toast(why);
}

function fillNotes() {
  commit(() => game.v.forEach((x, i) => {
    if (!x) game.n[i] = candidates(game.v, i).reduce((m, d) => m | (1 << d), 0);
  }));
}

function checkWin() {
  if (game.v.join() !== game.sol.join()) return;
  game.done = true;
  const stars = game.hints === 0 && game.errors === 0 ? 3 : game.hints + game.errors <= 3 ? 2 : 1;
  const old = meta.results[game.id];
  meta.results[game.id] = {
    time: old ? Math.min(old.time, game.t) : game.t,
    stars: old ? Math.max(old.stars, stars) : stars,
    tier: game.tier,
  };
  meta.days[dayKey()] = (meta.days[dayKey()] || 0) + 1;
  delete games[game.id];
  store.remove("game:" + game.id);
  meta.last = null;
  const fresh = awardBadges();
  saveMeta();
  updateFlame();
  confetti();
  beep(660); setTimeout(() => beep(880), 140);

  const next = !game.id.startsWith("d:") && Number(game.id) < LEVELS.length ? String(Number(game.id) + 1) : null;
  const text = `I solved Ninefold Sudoku ${titleFor(game.id)} (${TIERS[game.tier]}) in ${clock(game.t)} ${"★".repeat(stars)}. Streak: ${streaks().cur}`;
  ask(`<h1>Solved!</h1><p class="big">${"★".repeat(stars)}${"☆".repeat(3 - stars)}</p>
    <p>${titleFor(game.id)} · ${clock(game.t)} · ${game.errors} mistakes · ${game.hints} hints</p>
    <p>Streak: ${streaks().cur} day(s)</p>${fresh.map((b) => `<p>New badge: <b>${b}</b></p>`).join("")}`,
    [["Share", () => navigator.clipboard.writeText(text).then(() => toast("Result copied"))],
      ["Home", () => go("home")],
      next ? ["Next level", () => open(next), true] : ["Levels", () => go("levels"), true]]);
}

/* ---------- badges ---------- */
const BADGES = [
  ["First solve", "Finish any puzzle", (r) => r.length >= 1],
  ["Ten down", "Finish 10 puzzles", (r) => r.length >= 10],
  ["Halfway", "Finish 50 levels", (_, l) => l >= 50],
  ["Centurion", "Finish all 100 levels", (_, l) => l >= 100],
  ["Spotless", "Three stars on 10 puzzles", (r) => r.filter((x) => x.stars === 3).length >= 10],
  ["Quick hands", "Solve in under 5 minutes", (r) => r.some((x) => x.time < 300)],
  ["Brave", "Finish an Evil puzzle", (r) => r.some((x) => x.tier === 4)],
  ["Week streak", "Play 7 days in a row", (_, __, s) => s >= 7],
  ["Month streak", "Play 30 days in a row", (_, __, s) => s >= 30],
];
function awardBadges() {
  const all = Object.values(meta.results);
  const levels = Object.keys(meta.results).filter((k) => !k.startsWith("d:")).length;
  return BADGES.filter(([name, , ok]) => !meta.badges[name] && ok(all, levels, streaks().best))
    .map(([name]) => { meta.badges[name] = dayKey(); return name; });
}

/* ---------- views ---------- */
function go(to) {
  if (page === "play" && to !== "play") saveGame();
  page = to;
  clearInterval(ticker);
  $("#dialog").close();
  document.querySelectorAll("nav button").forEach((b) => b.classList.toggle("cur", b.dataset.go === to));
  ({ home, levels, stats, settings: prefs, play })[to]();
  updateFlame();
  scrollTo(0, 0);
}

function updateFlame() {
  const { cur } = streaks();
  $("#flame").textContent = `🔥 ${cur}`;
  globalThis.chrome?.action?.setBadgeText({ text: cur ? String(cur) : "" });
}

function home() {
  const today = "d:" + dayKey(), { cur, best } = streaks();
  const done = Object.keys(meta.results).filter((k) => !k.startsWith("d:")).length;
  const next = LEVELS.findIndex((_, i) => !meta.results[i + 1]) + 1 || 1;
  const last = meta.last && games[meta.last] ? meta.last : null;
  const week = [...Array(7)].map((_, i) => {
    const d = addDays(new Date(), i - 6);
    return `<span class="${meta.days[dayKey(d)] ? "hit" : ""}" title="${dayKey(d)}">${"SMTWTFS"[d.getDay()]}</span>`;
  }).join("");
  view.innerHTML = `<h1>Good to see you.</h1><p class="mute">Every move is saved. Stop whenever you like.</p>
  <div class="cards">
    ${last ? `<div class="card"><span class="mute">Continue</span><span class="big">${titleFor(last)}</span>
      <span>${clock(games[last].t)} played · ${games[last].v.filter(Boolean).length}/81 filled</span>
      <button class="primary" data-open="${last}">Resume</button></div>` : ""}
    <div class="card"><span class="mute">Daily puzzle</span><span class="big">${TIERS[puzzleFor(today).d]}</span>
      <span>${meta.results[today] ? "Done today. Come back tomorrow." : dayKey()}</span>
      <button class="${last ? "" : "primary"}" data-open="${today}">${meta.results[today] ? "Play again" : "Play today"}</button></div>
    <div class="card"><span class="mute">Streak</span><span class="big">${cur} day${cur === 1 ? "" : "s"}</span>
      <div class="week">${week}</div><span>Best: ${best}</span></div>
    <div class="card"><span class="mute">Levels</span><span class="big">${done}/100</span>
      <span>Next up: level ${next} (${TIERS[LEVELS[next - 1].d]})</span><button data-open="${next}">Play level ${next}</button></div>
  </div>`;
}

function levels() {
  view.innerHTML = `<h1>Levels</h1><p class="mute">All open. Dashed border means half finished.</p>` + TIERS.map((name, t) => `
    <h2>${name}</h2><div class="levels">${LEVELS.map((l, i) => {
      if (l.d !== t) return "";
      const id = String(i + 1), r = meta.results[id];
      return `<button class="lv ${r ? "done" : ""} ${games[id] ? "part" : ""}" data-open="${id}">${id}
        <small>${games[id] ? "resume" : r ? "★".repeat(r.stars) : "&nbsp;"}</small></button>`;
    }).join("")}</div>`).join("");
}

function stats() {
  const all = Object.values(meta.results), { cur, best } = streaks();
  const start = addDays(new Date(), -(181 + new Date().getDay()));
  const heat = [...Array(182 + new Date().getDay())].map((_, i) => {
    const k = dayKey(addDays(start, i));
    return `<i class="${meta.days[k] ? "hit" : ""}" title="${k}: ${meta.days[k] || 0} solved"></i>`;
  }).join("");
  view.innerHTML = `<h1>Stats</h1>
  <p>${all.length} puzzles solved · current streak ${cur} · best streak ${best}</p>
  <h2>Last six months</h2><div class="heat">${heat}</div>
  <h2>By difficulty</h2><table><tr><th>Level</th><th>Solved</th><th>Best time</th><th>Average best</th></tr>
  ${TIERS.map((name, t) => {
    const r = all.filter((x) => x.tier === t);
    return `<tr><td>${name}</td><td>${r.length}</td><td>${r.length ? clock(Math.min(...r.map((x) => x.time))) : "-"}</td>
      <td>${r.length ? clock(Math.round(r.reduce((a, x) => a + x.time, 0) / r.length)) : "-"}</td></tr>`;
  }).join("")}</table>
  <h2>Badges</h2><div class="badges">${BADGES.map(([n, d]) => `<div class="badge ${meta.badges[n] ? "got" : ""}"><b>${n}</b><br><span class="mute">${d}</span></div>`).join("")}</div>`;
}

function prefs() {
  const box = (key, label) => `<label class="row">${label}<input type="checkbox" data-set="${key}" ${settings[key] ? "checked" : ""}></label>`;
  view.innerHTML = `<h1>Settings</h1>
  <label class="row">Theme<select data-set="theme">${["auto", "light", "dark", "forest", "sunset"].map((t) => `<option ${settings.theme === t ? "selected" : ""}>${t}</option>`).join("")}</select></label>
  ${box("mistakes", "Show wrong numbers in red")}${box("peers", "Highlight row, column and box")}${box("same", "Highlight matching numbers")}
  ${box("autoClean", "Remove notes automatically")}${box("timer", "Show timer")}${box("sound", "Sounds")}
  <h2>Keys</h2><p class="mute">Arrows move · 1-9 enter · Backspace erase · N notes · H hint · Z undo · Y redo · P pause · Alt+Shift+S opens the game</p>
  <h2>Your data</h2><p class="mute">Kept only in this browser.</p>
  <p><button data-act="export">Export backup</button> <button data-act="import">Import backup</button> <button data-act="reset">Erase everything</button></p>`;
}

function play() {
  view.innerHTML = `<div class="play">
    <div class="boardwrap">
      <div class="bar"><b>${titleFor(game.id)} · ${TIERS[game.tier]}</b><span id="info"></span></div>
      <div class="board" id="board" role="grid">${[...Array(81)].map((_, i) => `<button class="cell" data-cell="${i}" aria-label="row ${Math.floor(i / 9) + 1} column ${(i % 9) + 1}"></button>`).join("")}</div>
    </div>
    <div class="side">
      <div class="pad" id="pad"></div>
      <div class="tools">
        <button data-act="notes">Notes (N)</button><button data-act="erase">Erase</button>
        <button data-act="undo">Undo (Z)</button><button data-act="redo">Redo (Y)</button>
        <button data-act="hint">Hint (H)</button><button data-act="fill">Fill notes</button>
        <button data-act="pause">Pause (P)</button><button data-act="restart">Restart</button>
      </div>
      <p class="mute">Double-tap a number to lock it, then tap cells.</p>
    </div></div>`;
  drawBoard();
  ticker = setInterval(() => {
    if (game.paused || game.done || document.hidden) return;
    game.t++;
    drawInfo();
    if (game.t % 5 === 0) saveGame();
  }, 1000);
}

function drawInfo() {
  $("#info").textContent = [settings.timer ? clock(game.t) : "", settings.mistakes ? `${game.errors} mistakes` : "", game.paused ? "paused" : ""].filter(Boolean).join(" · ");
}

function drawBoard() {
  if (page !== "play") return;
  const { v, n, given, sol, sel } = game;
  const focus = game.lock || v[sel];
  document.querySelectorAll(".cell").forEach((el, i) => {
    el.className = "cell";
    if (given[i]) el.classList.add("given");
    if (settings.peers && PEERS[sel]?.has(i)) el.classList.add("peer");
    if (settings.same && focus && v[i] === focus) el.classList.add("same");
    if (i === sel) el.classList.add("sel");
    const clash = v[i] && !given[i] && [...PEERS[i]].some((p) => v[p] === v[i]);
    if (v[i] && settings.mistakes && (v[i] !== sol[i] && !given[i] || clash)) el.classList.add("bad");
    el.innerHTML = v[i] ? v[i] : n[i]
      ? `<span class="notes">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((d) => `<b class="${d === focus ? "hl" : ""}">${n[i] >> d & 1 ? d : ""}</b>`).join("")}</span>` : "";
  });
  $("#pad").innerHTML = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((d) => {
    const left = 9 - v.filter((x) => x === d).length;
    return `<button data-num="${d}" class="${game.lock === d ? "cur" : ""}">${d}<small>${left > 0 ? left + " left" : "done"}</small></button>`;
  }).join("");
  $("#board").classList.toggle("paused", game.paused);
  $('[data-act="notes"]').classList.toggle("cur", game.notes);
  $('[data-act="undo"]').disabled = !game.undo.length;
  $('[data-act="redo"]').disabled = !game.redo.length;
  drawInfo();
}

/* ---------- small helpers ---------- */
let toastTimer;
function toast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), 3200);
}
function ask(html, actions) {
  const d = $("#dialog");
  d.innerHTML = html + `<div class="actions">${actions.map(([label, , primary], i) => `<button data-i="${i}" class="${primary ? "primary" : ""}">${label}</button>`).join("")}</div>`;
  d.onclick = (e) => {
    const i = e.target.dataset.i;
    if (i === undefined) return;
    if (actions[i][0] !== "Share") d.close();
    actions[i][1]();
  };
  d.showModal();
}
let audio;
function beep(freq) {
  if (!settings.sound) return;
  audio ??= new AudioContext();
  const o = audio.createOscillator(), g = audio.createGain();
  o.frequency.value = freq;
  g.gain.setValueAtTime(0.06, audio.currentTime);
  g.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + 0.15);
  o.connect(g).connect(audio.destination);
  o.start();
  o.stop(audio.currentTime + 0.16);
}
function confetti() {
  const c = $("#confetti"), x = c.getContext("2d");
  c.width = innerWidth;
  c.height = innerHeight;
  const bits = [...Array(160)].map((_, i) => ({ x: Math.random() * c.width, y: -Math.random() * c.height / 2, s: 4 + Math.random() * 6, v: 3 + Math.random() * 4, h: (i * 47) % 360 }));
  let frames = 0;
  (function draw() {
    x.clearRect(0, 0, c.width, c.height);
    if (++frames > 180) return;
    for (const b of bits) { b.y += b.v; x.fillStyle = `hsl(${b.h} 80% 60%)`; x.fillRect(b.x + Math.sin(b.y / 30) * 12, b.y, b.s, b.s / 2); }
    requestAnimationFrame(draw);
  })();
}
function applyTheme() {
  const dark = matchMedia("(prefers-color-scheme: dark)").matches;
  document.documentElement.dataset.theme = settings.theme === "auto" ? (dark ? "dark" : "light") : settings.theme;
}

const ACTIONS = {
  notes: () => { game.notes = !game.notes; drawBoard(); },
  erase: () => enter(0),
  undo: () => step("undo", "redo"),
  redo: () => step("redo", "undo"),
  hint,
  fill: () => { if (!game.paused) fillNotes(); },
  pause: () => { game.paused = !game.paused; saveGame(); drawBoard(); },
  restart: () => ask("<h2>Restart this puzzle?</h2><p>Your progress on it is cleared.</p>", [["Cancel", () => {}], ["Restart", () => {
    delete games[game.id];
    store.remove("game:" + game.id);
    open(game.id);
  }, true]]),
  export: async () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(await store.get(null))], { type: "application/json" }));
    a.download = `ninefold-backup-${dayKey()}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  },
  import: () => {
    const f = Object.assign(document.createElement("input"), { type: "file", accept: "application/json" });
    f.onchange = async () => {
      try {
        const data = JSON.parse(await f.files[0].text());
        const keys = Object.keys(data).filter((k) => k === "meta" || k === "settings" || /^game:(\d+|d:[\d-]+)$/.test(k));
        if (!keys.includes("meta")) throw new Error("not a backup");
        await store.remove(Object.keys(await store.get(null)));
        await store.set(Object.fromEntries(keys.map((k) => [k, data[k]])));
        await load();
        applyTheme();
        go("home");
        toast("Backup restored");
      } catch { toast("That file is not a Ninefold backup."); }
    };
    f.click();
  },
  reset: () => ask("<h2>Erase everything?</h2><p>Levels, streak and settings are lost.</p>", [["Cancel", () => {}], ["Erase", async () => {
    await store.remove(Object.keys(await store.get(null)));
    await load();
    applyTheme();
    go("home");
  }, true]]),
};

let lastPad = [0, 0, false]; // number, time, did that tap change the board
document.addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  const d = b.dataset;
  if (d.go) go(d.go);
  else if (d.open) open(d.open);
  else if (d.act) ACTIONS[d.act]();
  else if (d.cell) {
    game.sel = Number(d.cell);
    if (game.lock && !game.given[game.sel]) enter(game.lock);
    drawBoard();
  } else if (d.num) {
    const num = Number(d.num), now = Date.now();
    if (game.lock) game.lock = game.lock === num ? 0 : num;
    else if (lastPad[0] === num && now - lastPad[1] < 400) {
      if (lastPad[2]) { step("undo", "redo"); game.redo.pop(); } // take back the first tap
      game.lock = num;
      lastPad = [0, 0, false];
    } else {
      const moves = game.undo.length, top = game.undo.at(-1);
      enter(num);
      lastPad = [num, now, game.undo.length !== moves || game.undo.at(-1) !== top];
    }
    drawBoard();
  }
});

document.addEventListener("change", (e) => {
  const key = e.target.dataset.set;
  if (!key) return;
  settings[key] = e.target.type === "checkbox" ? e.target.checked : e.target.value;
  saveSettings();
  applyTheme();
});

document.addEventListener("keydown", (e) => {
  if (page !== "play" || $("#dialog").open || e.ctrlKey || e.metaKey || e.altKey) return;
  const move = { ArrowUp: -9, ArrowDown: 9, ArrowLeft: -1, ArrowRight: 1 }[e.key];
  const key = e.key.toLowerCase();
  if (move) game.sel = (game.sel + move + 81) % 81;
  else if (/^[1-9]$/.test(key)) enter(Number(key));
  else if (key === "backspace" || key === "delete" || key === "0") enter(0);
  else {
    const act = { n: "notes", h: "hint", z: "undo", y: "redo", p: "pause" }[key];
    if (!act) return;
    ACTIONS[act]();
  }
  e.preventDefault();
  drawBoard();
});

document.addEventListener("visibilitychange", () => { if (document.hidden && page === "play") saveGame(); });
addEventListener("pagehide", () => { if (page === "play") saveGame(); });
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => applyTheme());

load().then(() => { applyTheme(); go("home"); });
