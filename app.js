/* Vocab 10K — app UI */
import {
  TYPES,
  buildLookup,
  buildQueue,
  deckStats,
  findDuplicate,
  formatInterval,
  isDue,
  isMastered,
  itemKey,
  nextState,
  normalizeKey,
  parseItemKey,
  searchIndex,
  shuffle,
  toDeckItem,
  validateMyWord,
  wrongKeys,
} from "./app-core.js";

const $ = (id) => document.getElementById(id);
const KEY = {
  srs: "v10k:srs",
  my: "v10k:mywords",
  settings: "v10k:settings",
};

const DEFAULT_SETTINGS = { timer: true, autoSpeak: false, shuffle: false };

const state = {
  manifest: null,
  decks: new Map(),
  index: null,
  lookup: null,
  indexLoading: null,
  srs: load("v10k:srs", {}),
  myWords: load("v10k:mywords", []),
  settings: { ...DEFAULT_SETTINGS, ...load("v10k:settings", {}) },
  session: null,
  view: "home",
  duplicate: null,
  forceAdd: false,
  searchRows: [],
};

function load(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
}

let saveTimer = null;
function saveSrs() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      localStorage.setItem(KEY.srs, JSON.stringify(state.srs));
    } catch (err) {
      console.warn("저장 실패", err);
    }
  }, 250);
}
function saveMyWords() {
  localStorage.setItem(KEY.my, JSON.stringify(state.myWords));
}
function saveSettings() {
  localStorage.setItem(KEY.settings, JSON.stringify(state.settings));
}

/* ────────────────────────── 데이터 ────────────────────────── */

async function getManifest() {
  if (!state.manifest) {
    const res = await fetch("data/manifest.json", { cache: "no-cache" });
    if (!res.ok) throw new Error("manifest");
    state.manifest = await res.json();
  }
  return state.manifest;
}

async function loadDeck(deckId) {
  if (state.decks.has(deckId)) return state.decks.get(deckId);
  if (deckId === "my") {
    const deck = {
      deck: "my",
      name: "내 단어장",
      items: state.myWords.map((w, i) => ({ ...toDeckItem(w, i), _key: `my:${w.id}` })),
    };
    state.decks.set("my", deck);
    return deck;
  }
  const res = await fetch(`data/deck_${deckId}.json`);
  if (!res.ok) throw new Error(`deck ${deckId}`);
  const deck = await res.json();
  const meta = (state.manifest?.decks || []).find((d) => d.id === deckId);
  if (meta) deck.name = meta.name;
  state.decks.set(deckId, deck);
  return deck;
}

function invalidateMyDeck() {
  state.decks.delete("my");
}

async function loadIndex() {
  if (state.index) return state.index;
  if (!state.indexLoading) {
    state.indexLoading = fetch("data/index.json")
      .then((res) => {
        if (!res.ok) throw new Error("index");
        return res.json();
      })
      .then((rows) => {
        state.index = rows;
        state.lookup = buildLookup(rows);
        return rows;
      })
      .catch((err) => {
        state.indexLoading = null;
        throw err;
      });
  }
  return state.indexLoading;
}

function deckName(deckId) {
  if (deckId === "my") return "내 단어장";
  return (state.manifest?.decks || []).find((d) => d.id === deckId)?.name || deckId;
}

function deckKeys(deckId, count) {
  return Array.from({ length: count }, (_, i) => `${deckId}:${i}`);
}

/** 키 하나로 덱 안의 항목을 찾는다. 내 단어장은 id 키를 쓴다. */
function entryAt(deck, key, index) {
  if (key.startsWith("my:")) return deck.items.find((it) => it._key === key);
  return deck.items[index];
}

/* 전체 학습 통계 */
function overallStats() {
  const values = Object.values(state.srs);
  const learned = values.filter((s) => s.ok > 0).length;
  const ok = values.reduce((n, s) => n + (s.ok || 0), 0);
  const ng = values.reduce((n, s) => n + (s.ng || 0), 0);
  return {
    learned,
    ok,
    ng,
    wrong: wrongKeys(state.srs).length,
    accuracy: ok + ng ? Math.round((ok / (ok + ng)) * 100) : null,
  };
}

function dueKeys() {
  const now = Date.now();
  return Object.keys(state.srs).filter((k) => isDue(state.srs[k], now));
}

/* ────────────────────────── 화면 전환 ────────────────────────── */

const VIEWS = ["home", "study", "summary", "wrong", "search", "mywords"];

function showView(name, { push = true } = {}) {
  if (!VIEWS.includes(name)) name = "home";
  if (name === "study" && !state.session?.active) name = "home";
  if (name === "summary" && !state.session) name = "home";
  state.view = name;
  for (const v of VIEWS) {
    $(`view-${v}`).classList.toggle("is-active", v === name);
  }
  document.querySelectorAll(".tab").forEach((tab) => {
    tab.classList.toggle("is-active", tab.dataset.nav === name);
  });
  window.scrollTo({ top: 0 });
  if (push) {
    const target = `#/${name}`;
    if (location.hash !== target) history.pushState(null, "", target);
  }
  if (name === "home") renderHome();
  if (name === "wrong") renderWrong();
  if (name === "search") {
    renderSearch();
    setTimeout(() => $("searchInput").focus(), 60);
  }
  if (name === "mywords") renderMyWords();
}

window.addEventListener("popstate", () => {
  const name = (location.hash || "#/home").replace("#/", "") || "home";
  if (state.session && state.session.active) state.session.active = false;
  showView(name, { push: false });
});

document.addEventListener("click", (ev) => {
  const nav = ev.target.closest("[data-nav]");
  if (nav) {
    ev.preventDefault();
    showView(nav.dataset.nav);
  }
});

/* ────────────────────────── 홈 ────────────────────────── */

function renderHome() {
  const total = state.manifest?.total || 10000;
  $("heroTotal").textContent = total.toLocaleString();
  $("totalPill").textContent = `${total.toLocaleString()}개`;

  const stats = overallStats();
  $("statLearned").textContent = stats.learned.toLocaleString();
  $("statAccuracy").textContent = stats.accuracy === null ? "—" : `${stats.accuracy}%`;
  $("statWrong").textContent = stats.wrong.toLocaleString();
  $("quickWrong").textContent = `${stats.wrong}개`;
  $("quickMy").textContent = `${state.myWords.length}개`;

  const due = dueKeys().length;
  $("dailyNote").textContent = due
    ? `지금 복습할 카드가 ${due}개 있습니다. 3초 안에 뜻이 떠오르는지 확인해 보세요.`
    : stats.learned
      ? "오늘 복습할 카드는 없습니다. 새 단어로 범위를 넓혀 보세요."
      : "아직 학습 기록이 없습니다. 아무 덱이나 골라 시작해 보세요.";
  $("startDaily").textContent = due ? `오늘의 복습 ${due}` : "오늘의 복습";

  renderDecks();
}

function renderDecks() {
  const grid = $("deckGrid");
  grid.textContent = "";
  const decks = [...(state.manifest?.decks || [])];
  const frag = document.createDocumentFragment();

  const cards = [...decks];
  if (state.myWords.length) {
    cards.unshift({ id: "my", name: "내 단어장", desc: "직접 추가한 표현", count: state.myWords.length, type: "word" });
  }

  for (const deck of cards) {
    const keys = deck.id === "my" ? state.myWords.map((w) => `my:${w.id}`) : deckKeys(deck.id, deck.count);
    const st = deckStats(state.srs, keys);
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "deck" + (deck.id === "my" ? " is-mine" : "");
    btn.dataset.deck = deck.id;
    btn.innerHTML = `
      <div class="deck-top"><b class="deck-name"></b></div>
      <p class="deck-desc"></p>
      <div class="bar"><i></i></div>
      <div class="deck-foot"><span class="pct"></span><span class="due"></span></div>`;
    btn.querySelector("b").textContent = deck.name;
    btn.querySelector(".deck-desc").textContent = deck.desc || "";
    btn.querySelector(".bar i").style.width = `${st.percent}%`;
    btn.querySelector(".pct").textContent = st.learned ? `${st.percent}% 외움` : "시작 전";
    btn.querySelector(".due").textContent = st.due
      ? `복습 ${st.due}`
      : st.learned
        ? `외움 ${st.learned.toLocaleString()}`
        : `${deck.count.toLocaleString()}개`;
    btn.addEventListener("click", () => startDeck(deck.id));
    frag.appendChild(btn);
  }
  grid.appendChild(frag);
}

/* ────────────────────────── 세션 ────────────────────────── */

async function startDeck(deckId) {
  try {
    const deck = await loadDeck(deckId);
    if (!deck.items.length) {
      toast(deckId === "my" ? "내 단어장이 비어 있습니다." : "이 덱은 아직 준비 중입니다.");
      return;
    }
    if (state.settings.shuffle) {
      const order = shuffle(deck.items.map((_, i) => i));
      startSession(deckId, order.map((i) => i), deck);
    } else {
      startSession(deckId, deck.items.map((_, i) => i), deck);
    }
  } catch (err) {
    console.error(err);
    toast("덱을 불러오지 못했습니다. 연결을 확인해 주세요.");
  }
}

function startSession(deckId, order, deck) {
  const entries = order.map((i) => ({
    key: deck.items[i]._key || `${deckId}:${i}`,
    item: deck.items[i],
    deckName: deck.name || deckName(deckId),
  }));
  state.session = {
    deckId,
    title: deck.name || deckName(deckId),
    entries,
    idx: 0,
    ok: 0,
    wrong: 0,
    wrongEntries: [],
    startedAt: Date.now(),
    active: true,
    flipped: false,
  };
  showView("study");
  renderCard();
}

async function startDaily() {
  const due = dueKeys();
  if (!due.length) {
    await startRandomNew(20);
    return;
  }
  try {
    const byDeck = new Map();
    for (const key of due) {
      const { deckId } = parseItemKey(key);
      if (!byDeck.has(deckId)) byDeck.set(deckId, []);
      byDeck.get(deckId).push(key);
    }
    const entries = [];
    for (const [deckId, keys] of byDeck) {
      const deck = await loadDeck(deckId);
      for (const key of keys) {
        // 내 단어장 키는 `my:${uuid}` 라서 번호(index)가 없다.
        // entryAt()이 my: 키를 id로 찾아 주므로 키를 그대로 넘긴다.
        // (예전에는 Number("uuid")=NaN 으로 걸러져 내 단어장 카드가
        //  '오늘의 복습'에서 통째로 빠졌다)
        const item = entryAt(deck, key, Number(parseItemKey(key).index));
        if (item) entries.push({ key: item._key || key, item, deckName: deck.name });
      }
    }
    if (!entries.length) {
      await startRandomNew(20);
      return;
    }
    state.session = {
      deckId: "daily",
      title: "오늘의 복습",
      entries: shuffle(entries),
      idx: 0,
      ok: 0,
      wrong: 0,
      wrongEntries: [],
      startedAt: Date.now(),
      active: true,
      flipped: false,
    };
    showView("study");
    renderCard();
  } catch (err) {
    console.error(err);
    toast("복습 카드를 불러오지 못했습니다.");
  }
}

/** 아직 안 본 카드 20개를 가장 많이 남긴 덱에서 꺼낸다. */
async function startRandomNew(count = 20) {
  const decks = state.manifest?.decks || [];
  const candidates = [];
  for (const deck of decks) {
    let unseen = 0;
    for (let i = 0; i < deck.count; i += 1) if (!state.srs[`${deck.id}:${i}`]) unseen += 1;
    if (unseen) candidates.push({ deck, unseen });
  }
  if (!candidates.length) {
    toast("모든 카드를 한 번씩 봤습니다. 오답노트로 복습해 보세요.");
    return;
  }
  candidates.sort((a, b) => b.unseen - a.unseen);
  const pick = candidates[Math.floor(Math.random() * Math.min(3, candidates.length))];
  try {
    const deck = await loadDeck(pick.deck.id);
    const unseenIdx = deck.items.map((_, i) => i).filter((i) => !state.srs[`${deck.id}:${i}`]);
    const chosen = shuffle(unseenIdx).slice(0, count);
    startSession(pick.deck.id, chosen, deck);
  } catch (err) {
    console.error(err);
    toast("카드를 불러오지 못했습니다.");
  }
}

function currentEntry() {
  const s = state.session;
  return s ? s.entries[s.idx] : null;
}

function renderCard() {
  const s = state.session;
  if (!s || !s.active) return;
  const entry = s.entries[s.idx];
  if (!entry) {
    finishSession();
    return;
  }
  const { item } = entry;

  $("studyTitle").textContent = s.title;
  $("studyCount").textContent = `${s.idx + 1} / ${s.entries.length}`;
  $("studyProgress").style.width = `${((s.idx + 1) / s.entries.length) * 100}%`;

  const deckLabel = item.deck === "my" ? "내 단어장" : deckName(item.deck);
  $("cardDeck").textContent = deckLabel;
  $("cardDeckBack").textContent = deckLabel;
  $("cardPos").textContent = item.pos || "단어";
  $("cardEn").textContent = item.en;
  $("cardKo").textContent = item.ko;
  $("cardEx").textContent = item.ex || "";
  $("cardExKo").textContent = item.ex_ko || "";

  s.flipped = false;
  $("card").classList.remove("is-flipped");
  $("judgeOk").disabled = true;
  $("judgeWrong").disabled = true;

  const prev = state.srs[entry.key];
  const preview = nextState(prev, true);
  $("nextInterval").textContent = `${formatInterval(preview)} 뒤`;

  startTimer();
  if (state.settings.autoSpeak) speak(item.en);
}

function startTimer() {
  const timer = document.querySelector(".timer");
  const bar = $("timerBar");
  clearTimeout(startTimer._t);
  timer.classList.remove("is-running");
  bar.style.transition = "none";
  bar.style.width = "0";
  $("cardHint").textContent = state.settings.timer ? "3초 뒤 뜻이 보입니다" : "탭하면 뜻이 보입니다";
  if (!state.settings.timer) return;
  // force reflow so the transition restarts
  void bar.offsetWidth;
  bar.style.transition = "width 3s linear";
  bar.style.width = "100%";
  startTimer._t = setTimeout(() => flipCard(true), 3000);
}

function flipCard(auto = false) {
  const s = state.session;
  if (!s || !s.active || s.flipped) return;
  s.flipped = true;
  clearTimeout(startTimer._t);
  $("card").classList.add("is-flipped");
  $("judgeOk").disabled = false;
  $("judgeWrong").disabled = false;
  if (auto && state.settings.autoSpeak) speak(s.entries[s.idx].item.ex || s.entries[s.idx].item.en);
}

function judge(correct) {
  const s = state.session;
  if (!s || !s.active || !s.flipped) return;
  const entry = s.entries[s.idx];
  state.srs[entry.key] = nextState(state.srs[entry.key], correct);
  saveSrs();
  if (correct) s.ok += 1;
  else {
    s.wrong += 1;
    if (!s.wrongEntries.some((w) => w.key === entry.key)) s.wrongEntries.push(entry);
  }
  s.idx += 1;
  if (s.idx >= s.entries.length) finishSession();
  else renderCard();
}

function finishSession() {
  const s = state.session;
  if (!s) return;
  s.active = false;
  const total = s.ok + s.wrong;
  const acc = total ? Math.round((s.ok / total) * 100) : 0;
  $("summaryAcc").textContent = `${acc}%`;
  $("scoreRing").style.setProperty("--pct", `${acc}%`);
  $("summaryOk").textContent = s.ok;
  $("summaryWrong").textContent = s.wrong;
  const minutes = Math.max(1, Math.round((Date.now() - s.startedAt) / 60000));
  $("summaryTime").textContent = `${minutes}분`;
  const list = $("summaryWrongList");
  list.textContent = "";
  for (const w of s.wrongEntries.slice(0, 30)) {
    const row = document.createElement("button");
    row.type = "button";
    row.className = "row";
    row.innerHTML = `<div class="row-main"><div class="row-en"></div><div class="row-ko"></div></div>`;
    row.querySelector(".row-en").textContent = w.item.en;
    row.querySelector(".row-ko").textContent = w.item.ko;
    row.addEventListener("click", () => speak(w.item.en));
    list.appendChild(row);
  }
  $("summaryRetry").disabled = s.wrongEntries.length === 0;
  showView("summary");
}

function retryWrong() {
  const s = state.session;
  if (!s || !s.wrongEntries.length) return;
  state.session = {
    deckId: s.deckId,
    title: "오답 다시 풀기",
    entries: s.wrongEntries.map((w) => ({ ...w, key: w.key })),
    idx: 0,
    ok: 0,
    wrong: 0,
    wrongEntries: [],
    startedAt: Date.now(),
    active: true,
    flipped: false,
  };
  showView("study");
  renderCard();
}

/* ────────────────────────── 발음 ────────────────────────── */

let voices = [];
function pickVoice() {
  if (!("speechSynthesis" in window)) return null;
  voices = window.speechSynthesis.getVoices();
  return (
    voices.find((v) => /^en[-_]US/i.test(v.lang) && /Google|Samantha|Natural/i.test(v.name)) ||
    voices.find((v) => /^en[-_]US/i.test(v.lang)) ||
    voices.find((v) => /^en/i.test(v.lang)) ||
    null
  );
}
if ("speechSynthesis" in window) {
  pickVoice();
  window.speechSynthesis.addEventListener?.("voiceschanged", pickVoice);
}

function speak(text) {
  if (!text || !("speechSynthesis" in window)) return;
  try {
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    const voice = pickVoice();
    if (voice) utter.voice = voice;
    utter.lang = voice?.lang || "en-US";
    utter.rate = 0.92;
    window.speechSynthesis.speak(utter);
  } catch (err) {
    console.warn("발음 재생 실패", err);
  }
}

/* ────────────────────────── 오답노트 ────────────────────────── */

async function renderWrong() {
  const list = $("wrongList");
  const note = $("wrongNote");
  const keys = wrongKeys(state.srs);
  $("wrongStart").disabled = keys.length === 0;
  list.textContent = "";
  if (!keys.length) {
    note.textContent = "아직 오답이 없습니다. 틀린 카드는 여기에 모여 집중 복습할 수 있습니다.";
    return;
  }
  note.textContent = `틀린 카드 ${keys.length}개 · 자주 틀린 순서로 보여 드립니다.`;
  const byDeck = new Map();
  for (const key of keys) {
    const { deckId } = parseItemKey(key);
    if (!byDeck.has(deckId)) byDeck.set(deckId, []);
    byDeck.get(deckId).push(key);
  }
  const items = new Map();
  for (const [deckId] of byDeck) {
    try {
      const deck = await loadDeck(deckId);
      for (const key of byDeck.get(deckId)) {
        const { index } = parseItemKey(key);
        const item = entryAt(deck, key, index);
        if (item) items.set(key, { item, deckId });
      }
    } catch {
      /* 덱을 못 불러오면 건너뛴다 */
    }
  }
  const frag = document.createDocumentFragment();
  for (const key of keys) {
    const found = items.get(key);
    if (!found) continue;
    const { item } = found;
    const row = document.createElement("div");
    row.className = "row";
    row.innerHTML = `
      <div class="row-main"><div class="row-en"></div><div class="row-ko"></div></div>
      <div class="row-side"><span class="row-badge bad"></span><button class="row-del" type="button" aria-label="발음">🔊</button></div>`;
    row.querySelector(".row-en").textContent = item.en;
    row.querySelector(".row-ko").textContent = item.ko + (item.ex ? ` · ${item.ex}` : "");
    row.querySelector(".row-badge").textContent = `${state.srs[key].ng}회`;
    row.querySelector(".row-del").addEventListener("click", () => speak(item.en));
    frag.appendChild(row);
  }
  list.appendChild(frag);
}

async function startWrongReview() {
  const keys = wrongKeys(state.srs);
  if (!keys.length) return;
  const entries = [];
  const byDeck = new Map();
  for (const key of keys) {
    const { deckId } = parseItemKey(key);
    if (!byDeck.has(deckId)) byDeck.set(deckId, []);
    byDeck.get(deckId).push(key);
  }
  for (const [deckId, group] of byDeck) {
    try {
      const deck = await loadDeck(deckId);
      for (const key of group) {
        const { index } = parseItemKey(key);
        const item = entryAt(deck, key, index);
        if (item) entries.push({ key, item, deckName: deck.name });
      }
    } catch {
      /* skip */
    }
  }
  if (!entries.length) return;
  state.session = {
    deckId: "wrong",
    title: "오답 집중 복습",
    entries: shuffle(entries),
    idx: 0,
    ok: 0,
    wrong: 0,
    wrongEntries: [],
    startedAt: Date.now(),
    active: true,
    flipped: false,
  };
  showView("study");
  renderCard();
}

/* ────────────────────────── 검색 ────────────────────────── */

async function renderSearch() {
  const input = $("searchInput");
  const list = $("searchList");
  $("searchState").textContent = "불러오는 중";
  try {
    const rows = await loadIndex();
    $("searchState").textContent = `${rows.length.toLocaleString()}개`;
  } catch {
    $("searchState").textContent = "오프라인";
  }
  if (input.value.trim()) runSearch(input.value);
  else {
    list.textContent = "";
    const hint = document.createElement("p");
    hint.className = "muted small";
    hint.style.marginTop = "14px";
    hint.textContent = "영문 철자나 한국어 뜻 일부로 찾아보세요. 예: abandon, 포기, take for";
    list.appendChild(hint);
  }
}

function runSearch(query) {
  const list = $("searchList");
  const rows = searchIndex(state.index || [], query, 60);
  state.searchRows = rows;
  list.textContent = "";
  if (!rows.length) {
    const p = document.createElement("p");
    p.className = "muted small";
    p.style.marginTop = "14px";
    p.textContent = "검색 결과가 없습니다.";
    list.appendChild(p);
    return;
  }
  appendRows(list, rows);
}

function appendRows(list, rows) {
  const frag = document.createDocumentFragment();
  for (const row of rows) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "row";
    btn.innerHTML = `
      <div class="row-main"><div class="row-en"></div><div class="row-ko"></div></div>
      <div class="row-side"><span class="row-badge"></span></div>`;
    btn.querySelector(".row-en").textContent = row[1];
    btn.querySelector(".row-ko").textContent = row[2];
    btn.querySelector(".row-badge").textContent = deckName(row[3]);
    btn.addEventListener("click", () => previewItem(row[3], row[4]));
    frag.appendChild(btn);
  }
  list.appendChild(frag);
}

async function previewItem(deckId, index) {
  try {
    const deck = await loadDeck(deckId);
    const item = deck.items[index];
    if (!item) return;
    state.session = {
      deckId,
      title: deck.name || deckName(deckId),
      entries: [{ key: `${deckId}:${index}`, item, deckName: deck.name }],
      idx: 0,
      ok: 0,
      wrong: 0,
      wrongEntries: [],
      startedAt: Date.now(),
      active: true,
      flipped: false,
    };
    showView("study");
    renderCard();
  } catch {
    toast("카드를 불러오지 못했습니다.");
  }
}

/* ────────────────────────── 내 단어장 ────────────────────────── */

function myWordItems() {
  return state.myWords.map(toDeckItem);
}

async function checkDuplicate() {
  const en = $("myEn").value;
  const box = $("dupBox");
  state.duplicate = null;
  state.forceAdd = false;
  if (!en.trim()) {
    box.hidden = true;
    $("mySave").disabled = false;
    return;
  }
  box.hidden = false;
  $("dupBox").classList.remove("is-info");
  $("dupMsg").textContent = "10,000개와 대조하는 중…";
  $("dupPreview").textContent = "";
  $("dupActions").hidden = true;

  const fromMy = findDuplicate({ lookup: null, myWords: state.myWords, en });
  if (fromMy) {
    showDuplicate(fromMy);
    return;
  }
  try {
    await loadIndex();
  } catch {
    $("dupMsg").textContent = "색인을 불러오지 못했습니다. 저장할 때 다시 확인합니다.";
    return;
  }
  const dup = findDuplicate({ lookup: state.lookup, myWords: state.myWords, en });
  if (dup) showDuplicate(dup);
  else {
    box.hidden = true;
    $("mySave").disabled = false;
  }
}

async function showDuplicate(dup) {
  state.duplicate = dup;
  state.dupEn = normalizeKey(dup.item.en);
  state.forceAdd = false;
  const box = $("dupBox");
  box.hidden = false;
  box.classList.add("is-info");
  $("dupMsg").textContent = `이미 ${dup.kind === "my" ? "내 단어장" : deckName(dup.deckId)}에 등록된 표현입니다`;
  const preview = $("dupPreview");
  preview.textContent = "";
  const enLine = document.createElement("div");
  enLine.className = "pv-en";
  enLine.textContent = dup.item.en;
  const koLine = document.createElement("div");
  koLine.className = "pv-ko";
  koLine.textContent = dup.item.ko;
  preview.append(enLine, koLine);
  $("dupActions").hidden = false;
  $("mySave").disabled = true;

  if (dup.kind === "deck") {
    try {
      const deck = await loadDeck(dup.deckId);
      const item = deck.items[dup.index];
      if (item?.ex) {
        const exLine = document.createElement("div");
        exLine.className = "pv-ex";
        exLine.textContent = `${item.ex}${item.ex_ko ? ` — ${item.ex_ko}` : ""}`;
        preview.appendChild(exLine);
      }
    } catch {
      /* 예문은 없어도 된다 */
    }
  } else if (dup.item.ex) {
    const exLine = document.createElement("div");
    exLine.className = "pv-ex";
    exLine.textContent = dup.item.ex;
    preview.appendChild(exLine);
  }
}

function clearMyForm() {
  $("myEn").value = "";
  $("myKo").value = "";
  $("myEx").value = "";
  $("myExKo").value = "";
  $("myType").value = "word";
  $("myError").hidden = true;
  $("dupBox").hidden = true;
  $("mySave").disabled = false;
  state.duplicate = null;
  state.forceAdd = false;
}

function addMyWord({ en, ko, type, ex, ex_ko }) {
  const id = (crypto.randomUUID && crypto.randomUUID()) || String(Date.now());
  state.myWords.unshift({ id, en: en.trim(), ko: ko.trim(), type, ex: ex.trim(), ex_ko: ex_ko.trim(), added: Date.now() });
  saveMyWords();
  invalidateMyDeck();
  renderMyWords();
  clearMyForm();
  toast("내 단어장에 추가했습니다.");
}

function renderMyWords() {
  const list = $("myList");
  list.textContent = "";
  $("myStudy").disabled = state.myWords.length === 0;
  if (!state.myWords.length) {
    const p = document.createElement("p");
    p.className = "muted small";
    p.style.marginTop = "16px";
    p.textContent = "아직 추가한 표현이 없습니다. 위에서 첫 표현을 추가해 보세요.";
    list.appendChild(p);
    return;
  }
  const head = document.createElement("p");
  head.className = "muted small";
  head.style.margin = "18px 0 0";
  head.textContent = `내 단어장 ${state.myWords.length}개 · 카드를 누르면 발음이 나옵니다.`;
  list.appendChild(head);

  const frag = document.createDocumentFragment();
  for (const word of state.myWords) {
    const row = document.createElement("div");
    row.className = "row";
    row.innerHTML = `
      <div class="row-main"><div class="row-en"></div><div class="row-ko"></div></div>
      <div class="row-side"><span class="row-badge"></span><button class="row-del" type="button" aria-label="삭제">✕</button></div>`;
    row.querySelector(".row-en").textContent = word.en;
    row.querySelector(".row-ko").textContent = word.ko + (word.ex ? ` · ${word.ex}` : "");
    row.querySelector(".row-badge").textContent = TYPES[word.type] || "단어";
    row.querySelector(".row-main").addEventListener("click", () => speak(word.en));
    row.querySelector(".row-del").addEventListener("click", () => removeMyWord(word.id));
    frag.appendChild(row);
  }
  list.appendChild(frag);
}

function removeMyWord(id) {
  const target = state.myWords.find((w) => w.id === id);
  state.myWords = state.myWords.filter((w) => w.id !== id);
  saveMyWords();
  invalidateMyDeck();
  if (target) delete state.srs[`my:${target.id}`];
  saveSrs();
  renderMyWords();
  renderHome();
  toast("삭제했습니다.");
}

/* ────────────────────────── 토스트 ────────────────────────── */

let toastTimer = null;
function toast(message) {
  const el = $("toast");
  el.textContent = message;
  el.classList.add("is-show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("is-show"), 2200);
}

/* ────────────────────────── 설정 ────────────────────────── */

function openSettings() {
  $("optTimer").checked = state.settings.timer;
  $("optSpeak").checked = state.settings.autoSpeak;
  $("optShuffle").checked = state.settings.shuffle;
  $("settingsSheet").hidden = false;
}
function closeSettings() {
  $("settingsSheet").hidden = true;
}

/* ────────────────────────── 이벤트 ────────────────────────── */

function bind() {
  $("settingsBtn").addEventListener("click", openSettings);
  document.querySelectorAll("[data-close-sheet]").forEach((el) => el.addEventListener("click", closeSettings));

  $("optTimer").addEventListener("change", (e) => {
    state.settings.timer = e.target.checked;
    $("timerToggle").setAttribute("aria-pressed", String(state.settings.timer));
    saveSettings();
    if (state.session?.active) startTimer();
  });
  $("optSpeak").addEventListener("change", (e) => {
    state.settings.autoSpeak = e.target.checked;
    saveSettings();
  });
  $("optShuffle").addEventListener("change", (e) => {
    state.settings.shuffle = e.target.checked;
    $("shuffleDecks").checked = state.settings.shuffle;
    saveSettings();
  });
  $("shuffleDecks").checked = state.settings.shuffle;
  $("shuffleDecks").addEventListener("change", (e) => {
    state.settings.shuffle = e.target.checked;
    $("optShuffle").checked = e.target.checked;
    saveSettings();
  });
  $("resetProgress").addEventListener("click", () => {
    if (!window.confirm("학습 기록을 모두 지울까요? 되돌릴 수 없습니다.")) return;
    state.srs = {};
    localStorage.removeItem(KEY.srs);
    renderHome();
    closeSettings();
    toast("학습 기록을 지웠습니다.");
  });

  $("startDaily").addEventListener("click", startDaily);
  $("startRandom").addEventListener("click", () => startRandomNew(20));

  $("studyBack").addEventListener("click", () => {
    if (state.session) state.session.active = false;
    showView("home");
  });
  $("timerToggle").addEventListener("click", () => {
    state.settings.timer = !state.settings.timer;
    $("timerToggle").setAttribute("aria-pressed", String(state.settings.timer));
    saveSettings();
    if (state.session?.active && !state.session.flipped) startTimer();
    toast(state.settings.timer ? "3초 타이머를 켰습니다." : "3초 타이머를 껐습니다.");
  });

  $("card").addEventListener("click", () => flipCard(false));
  $("card").addEventListener("keydown", (e) => {
    if (e.key === " " || e.key === "Enter") {
      e.preventDefault();
      flipCard(false);
    }
  });
  $("judgeOk").addEventListener("click", () => judge(true));
  $("judgeWrong").addEventListener("click", () => judge(false));
  $("speakFront").addEventListener("click", (e) => {
    e.stopPropagation();
    const entry = currentEntry();
    if (entry) speak(entry.item.en);
  });
  $("speakBack").addEventListener("click", (e) => {
    e.stopPropagation();
    const entry = currentEntry();
    if (entry) speak(entry.item.ex || entry.item.en);
  });

  $("summaryHome").addEventListener("click", () => showView("home"));
  $("summaryRetry").addEventListener("click", retryWrong);

  $("wrongStart").addEventListener("click", startWrongReview);

  let searchTimer = null;
  $("searchInput").addEventListener("input", (e) => {
    clearTimeout(searchTimer);
    const value = e.target.value;
    searchTimer = setTimeout(() => runSearch(value), 120);
  });

  let dupTimer = null;
  $("myEn").addEventListener("input", () => {
    if (state.dupEn !== normalizeKey($("myEn").value)) state.forceAdd = false;
    $("myError").hidden = true;
    clearTimeout(dupTimer);
    dupTimer = setTimeout(checkDuplicate, 200);
  });
  $("dupForce").addEventListener("click", () => {
    state.forceAdd = true;
    $("mySave").disabled = false;
    $("dupMsg").textContent = "중복이지만 내 단어장에도 저장합니다. 아래 버튼을 눌러 추가하세요.";
  });
  $("dupStudy").addEventListener("click", () => {
    const dup = state.duplicate;
    if (!dup) return;
    if (dup.kind === "my") {
      const idx = state.myWords.findIndex((w) => w.id === dup.item.id);
      if (idx >= 0) previewMy(idx);
    } else {
      previewItem(dup.deckId, dup.index);
    }
  });

  $("myForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const payload = {
      en: $("myEn").value.trim(),
      ko: $("myKo").value.trim(),
      type: $("myType").value,
      ex: $("myEx").value,
      ex_ko: $("myExKo").value,
    };
    const errors = validateMyWord(payload);
    if (errors.length) {
      const box = $("myError");
      box.textContent = errors[0];
      box.hidden = false;
      return;
    }
    if (!state.forceAdd) {
      await checkDuplicate();
      if (state.duplicate) return;
    }
    addMyWord(payload);
  });

  $("myStudy").addEventListener("click", async () => {
    if (!state.myWords.length) return;
    invalidateMyDeck();
    const deck = await loadDeck("my");
    state.session = {
      deckId: "my",
      title: "내 단어장",
      entries: deck.items.map((item, i) => ({ key: `my:${i}`, item, deckName: "내 단어장" })),
      idx: 0,
      ok: 0,
      wrong: 0,
      wrongEntries: [],
      startedAt: Date.now(),
      active: true,
      flipped: false,
    };
    showView("study");
    renderCard();
  });

  document.addEventListener("keydown", (e) => {
    if (state.view !== "study" || !state.session?.active) return;
    if (e.target.matches("input, textarea, select")) return;
    if (e.key === " " || e.key === "Enter") {
      e.preventDefault();
      flipCard(false);
    } else if (e.key === "ArrowRight" || e.key.toLowerCase() === "o") {
      e.preventDefault();
      judge(true);
    } else if (e.key === "ArrowLeft" || e.key.toLowerCase() === "x") {
      e.preventDefault();
      judge(false);
    } else if (e.key === "Escape") {
      state.session.active = false;
      showView("home");
    }
  });

  window.addEventListener("pagehide", () => {
    clearTimeout(saveTimer);
    try {
      localStorage.setItem(KEY.srs, JSON.stringify(state.srs));
    } catch {
      /* quota */
    }
  });
}

function previewMy(index) {
  const item = toDeckItem(state.myWords[index], index);
  state.session = {
    deckId: "my",
    title: "내 단어장",
    entries: [{ key: `my:${index}`, item, deckName: "내 단어장" }],
    idx: 0,
    ok: 0,
    wrong: 0,
    wrongEntries: [],
    startedAt: Date.now(),
    active: true,
    flipped: false,
  };
  showView("study");
  renderCard();
}

/* ────────────────────────── 시작 ────────────────────────── */

async function init() {
  bind();
  $("timerToggle").setAttribute("aria-pressed", String(state.settings.timer));
  try {
    await getManifest();
  } catch {
    toast("데이터를 불러오지 못했습니다. 인터넷 연결을 확인해 주세요.");
  }
  const hash = (location.hash || "#/home").replace("#/", "");
  showView(VIEWS.includes(hash) && hash !== "study" && hash !== "summary" ? hash : "home", { push: false });
  renderHome();

  if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
    navigator.serviceWorker.register("sw.js").catch(() => {});
  }
}

init();
