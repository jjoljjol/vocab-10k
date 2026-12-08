/* Vocab 10K — pure logic.
 * No DOM here so the same code runs in the app and in the unit tests.
 */

export const TYPES = {
  word: "단어",
  idiom: "숙어",
  pattern: "구문",
};

export const SRS_INTERVALS_MS = [
  10 * 60 * 1000, // lv 0 → 10분
  24 * 60 * 60 * 1000, // lv 1 → 1일
  3 * 24 * 60 * 60 * 1000,
  7 * 24 * 60 * 60 * 1000,
  16 * 24 * 60 * 60 * 1000,
  35 * 24 * 60 * 60 * 1000,
  90 * 24 * 60 * 60 * 1000,
];

/** 부제목·대소문자·중복 공백을 무시하는 비교용 키. */
export function normalizeKey(text) {
  return String(text ?? "")
    .normalize("NFKC")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

/** data/index.json 의 배열 행을 키 → 행 맵으로. */
export function buildLookup(rows) {
  const map = new Map();
  for (const row of rows || []) {
    const key = normalizeKey(row[0]);
    if (key && !map.has(key)) map.set(key, row);
  }
  return map;
}

export function itemKey(deckId, index) {
  return `${deckId}:${index}`;
}

export function parseItemKey(key) {
  const [deckId, index] = String(key).split(":");
  return { deckId, index: Number(index) };
}

/** 다음 복습 상태. correct=true 면 간격을 늘리고, 틀리면 10분 뒤로 되돌린다. */
export function nextState(prev, correct, now = Date.now()) {
  const state = prev || { lv: 0, ok: 0, ng: 0, due: 0, seen: 0, last: 0 };
  const lv = Math.min(Math.max(state.lv || 0, 0), SRS_INTERVALS_MS.length - 1);
  if (correct) {
    const nextLv = Math.min(lv + 1, SRS_INTERVALS_MS.length - 1);
    return {
      ...state,
      lv: nextLv,
      ok: (state.ok || 0) + 1,
      seen: (state.seen || 0) + 1,
      due: now + SRS_INTERVALS_MS[nextLv],
      last: now,
    };
  }
  return {
    ...state,
    lv: 0,
    ng: (state.ng || 0) + 1,
    seen: (state.seen || 0) + 1,
    due: now + SRS_INTERVALS_MS[0],
    last: now,
  };
}

export function isDue(state, now = Date.now()) {
  return Boolean(state) && (state.due || 0) <= now;
}

export function isLearned(state) {
  return Boolean(state) && (state.ok || 0) > 0;
}

export function isMastered(state) {
  return Boolean(state) && (state.lv || 0) >= 4;
}

/** 덱 하나의 진도. keys 는 itemKey 목록. */
export function deckStats(srs, keys) {
  let seen = 0;
  let learned = 0;
  let mastered = 0;
  let wrong = 0;
  let due = 0;
  const now = Date.now();
  for (const key of keys) {
    const state = srs?.[key];
    if (!state) continue;
    if (state.seen) seen += 1;
    if (isLearned(state)) learned += 1;
    if (isMastered(state)) mastered += 1;
    if (state.ng) wrong += 1;
    if (isDue(state, now)) due += 1;
  }
  const total = keys.length;
  return {
    total,
    seen,
    learned,
    mastered,
    wrong,
    due,
    percent: total ? Math.round((learned / total) * 100) : 0,
  };
}

/** 오답노트에 남길 키: 한 번이라도 틀렸고 아직 mastered 가 아닌 항목. */
export function wrongKeys(srs) {
  return Object.entries(srs || {})
    .filter(([, s]) => (s.ng || 0) > 0 && !isMastered(s))
    .sort((a, b) => (b[1].ng || 0) - (a[1].ng || 0) || (b[1].last || 0) - (a[1].last || 0))
    .map(([key]) => key);
}

/**
 * 학습 큐 만들기.
 * mode: "all" 전부, "new" 아직 안 본 것 우선, "due" 복습 대기만, "wrong" 오답만
 */
export function buildQueue(keys, srs, mode = "all", now = Date.now()) {
  const list = [...keys];
  if (mode === "due") {
    return list.filter((k) => isDue(srs?.[k], now));
  }
  if (mode === "wrong") {
    return list.filter((k) => {
      const s = srs?.[k];
      return s && (s.ng || 0) > 0 && !isMastered(s);
    });
  }
  if (mode === "new") {
    const fresh = list.filter((k) => !srs?.[k]);
    const later = list.filter((k) => srs?.[k]);
    return [...fresh, ...later];
  }
  return list;
}

export function shuffle(list, rand = Math.random) {
  const arr = [...list];
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/** 내 단어장 항목 + 기존 10,000개에서 중복을 찾는다. */
export function findDuplicate({ lookup, myWords = [], en }) {
  const key = normalizeKey(en);
  if (!key) return null;
  for (const word of myWords) {
    if (normalizeKey(word.en) === key) {
      return { kind: "my", deckId: "my", deckName: "내 단어장", index: -1, item: word };
    }
  }
  const row = lookup?.get?.(key);
  if (!row) return null;
  return {
    kind: "deck",
    deckId: row[3],
    deckName: "",
    index: row[4],
    item: { en: row[1], ko: row[2] },
  };
}

/** 검색: 영문 완전일치 > 영문 시작 > 영문 포함 > 뜻 포함. */
export function searchIndex(rows, query, limit = 40) {
  const q = normalizeKey(query);
  if (!q) return [];
  const scored = [];
  for (const row of rows || []) {
    const en = row[0];
    const ko = String(row[2] || "").toLowerCase();
    let score = -1;
    if (en === q) score = 0;
    else if (en.startsWith(q)) score = 1;
    else if (en.includes(q)) score = 2;
    else if (ko.includes(q)) score = 3;
    if (score >= 0) scored.push({ row, score });
  }
  scored.sort((a, b) => a.score - b.score || a.row[0].length - b.row[0].length || a.row[0].localeCompare(b.row[0]));
  return scored.slice(0, limit).map((x) => x.row);
}

/** 내 단어 입력 검증. 오류 문자열 배열을 돌려준다. */
export function validateMyWord({ en, ko, type }) {
  const errors = [];
  const english = String(en ?? "").trim();
  const korean = String(ko ?? "").trim();
  if (!english) errors.push("영문을 입력해 주세요.");
  else if (english.length > 80) errors.push("영문은 80자 이내로 입력해 주세요.");
  if (!korean) errors.push("한국어 뜻을 입력해 주세요.");
  else if (korean.length > 120) errors.push("뜻은 120자 이내로 입력해 주세요.");
  if (!Object.prototype.hasOwnProperty.call(TYPES, type)) errors.push("유형을 선택해 주세요.");
  return errors;
}

/** 내 단어장 항목을 덱 항목과 같은 모양으로. */
export function toDeckItem(word, index) {
  return {
    id: `my-${word.id || index}`,
    type: word.type || "word",
    deck: "my",
    en: word.en,
    pos: TYPES[word.type] || "단어",
    ko: word.ko,
    ex: word.ex || "",
    ex_ko: word.ex_ko || "",
  };
}

export function formatInterval(state) {
  if (!state) return "새 카드";
  const lv = state.lv || 0;
  if (lv >= 6) return "90일";
  const days = SRS_INTERVALS_MS[lv] / (24 * 60 * 60 * 1000);
  if (days >= 1) return `${days}일`;
  return `${Math.round(SRS_INTERVALS_MS[lv] / 60000)}분`;
}
