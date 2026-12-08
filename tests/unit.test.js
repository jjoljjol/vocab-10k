import {
  TYPES,
  buildLookup,
  buildQueue,
  deckStats,
  findDuplicate,
  formatInterval,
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
} from "../app-core.js";

const results = { passed: 0, failed: 0, failures: [], cases: [] };

function test(name, fn) {
  try {
    fn();
    results.passed += 1;
    results.cases.push({ name, ok: true });
  } catch (err) {
    results.failed += 1;
    results.failures.push({ name, message: String(err && err.message ? err.message : err) });
    results.cases.push({ name, ok: false });
  }
}

function eq(actual, expected, label = "") {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${label} expected ${e}, got ${a}`);
}
function ok(value, label = "") {
  if (!value) throw new Error(`${label} expected truthy, got ${value}`);
}

/* ── normalizeKey ─────────────────────────────── */
test("normalizeKey: 앞뒤 공백·대소문자 무시", () => {
  eq(normalizeKey("  Take   Off "), "take off");
});
test("normalizeKey: 빈 값", () => {
  eq(normalizeKey(null), "");
  eq(normalizeKey("   "), "");
});
test("normalizeKey: 유니코드 정규화", () => {
  eq(normalizeKey("cafe\u0301"), "café");
});

/* ── itemKey ──────────────────────────────────── */
test("itemKey / parseItemKey 왕복", () => {
  eq(itemKey("d03", 12), "d03:12");
  eq(parseItemKey("d03:12"), { deckId: "d03", index: 12 });
});

/* ── buildLookup & findDuplicate ───────────────── */
const indexRows = [
  ["abandon", "abandon", "버리다", "d03", 5],
  ["take off", "take off", "이륙하다", "d09", 12],
  ["look forward to", "look forward to", "기대하다", "d09", 40],
];
const lookup = buildLookup(indexRows);

test("findDuplicate: 기존 덱에서 찾기", () => {
  const dup = findDuplicate({ lookup, myWords: [], en: "  ABANDON " });
  ok(dup, "dup");
  eq(dup.kind, "deck");
  eq(dup.deckId, "d03");
  eq(dup.index, 5);
  eq(dup.item.ko, "버리다");
});
test("findDuplicate: 여러 단어 표현도 찾기", () => {
  const dup = findDuplicate({ lookup, myWords: [], en: "Take   Off" });
  ok(dup);
  eq(dup.deckId, "d09");
});
test("findDuplicate: 없으면 null", () => {
  eq(findDuplicate({ lookup, myWords: [], en: "zzzz-none" }), null);
});
test("findDuplicate: 빈 입력은 null", () => {
  eq(findDuplicate({ lookup, myWords: [], en: "   " }), null);
});
test("findDuplicate: 내 단어장을 먼저 확인", () => {
  const myWords = [{ id: "a1", en: "abandon", ko: "내 뜻", type: "word" }];
  const dup = findDuplicate({ lookup, myWords, en: "abandon" });
  eq(dup.kind, "my");
  eq(dup.deckName, "내 단어장");
  eq(dup.item.ko, "내 뜻");
});
test("findDuplicate: 색인 없이 내 단어장만 검사", () => {
  const myWords = [{ id: "a1", en: "Look Forward To", ko: "기대하다", type: "idiom" }];
  const dup = findDuplicate({ lookup: null, myWords, en: "look forward to" });
  ok(dup);
  eq(dup.kind, "my");
});

/* ── nextState / 간격 반복 ─────────────────────── */
const DAY = 24 * 60 * 60 * 1000;
test("nextState: 처음 맞히면 1일 뒤", () => {
  const s = nextState(undefined, true, 1000);
  eq(s.lv, 1);
  eq(s.ok, 1);
  eq(s.due, 1000 + DAY);
});
test("nextState: 연속 정답은 간격이 늘어난다", () => {
  let s = nextState(undefined, true, 0);
  s = nextState(s, true, 0);
  eq(s.lv, 2);
  eq(s.due, 3 * DAY);
  s = nextState(s, true, 0);
  eq(s.lv, 3);
  eq(s.due, 7 * DAY);
});
test("nextState: 틀리면 lv 0, 10분 뒤", () => {
  let s = nextState(undefined, true, 0);
  s = nextState(s, true, 0);
  const w = nextState(s, false, 5000);
  eq(w.lv, 0);
  eq(w.ng, 1);
  eq(w.due, 5000 + 10 * 60 * 1000);
  eq(w.ok, 2);
});
test("nextState: lv 상한", () => {
  let s = { lv: 6, ok: 9, ng: 0, due: 0, seen: 9, last: 0 };
  s = nextState(s, true, 0);
  eq(s.lv, 6);
  eq(s.due, 90 * DAY);
});
test("isMastered: lv 4 이상", () => {
  ok(!isMastered({ lv: 3 }));
  ok(isMastered({ lv: 4 }));
  ok(!isMastered(undefined));
});

/* ── deckStats ────────────────────────────────── */
test("deckStats: 진도율과 오답·복습 수", () => {
  const keys = ["d01:0", "d01:1", "d01:2", "d01:3"];
  const now = Date.now();
  const srs = {
    "d01:0": { lv: 4, ok: 4, ng: 0, due: now + DAY, seen: 4, last: now },
    "d01:1": { lv: 1, ok: 1, ng: 2, due: now - 1000, seen: 3, last: now },
    "d01:2": { lv: 0, ok: 0, ng: 1, due: now - 1000, seen: 1, last: now },
  };
  const st = deckStats(srs, keys);
  eq(st.total, 4);
  eq(st.seen, 3);
  eq(st.learned, 2);
  eq(st.mastered, 1);
  eq(st.wrong, 2);
  eq(st.due, 2);
  eq(st.percent, 50);
});
test("deckStats: 빈 덱", () => {
  const st = deckStats({}, []);
  eq(st.percent, 0);
  eq(st.total, 0);
});

/* ── wrongKeys ────────────────────────────────── */
test("wrongKeys: 틀린 것만, 많이 틀린 순", () => {
  const keys = wrongKeys({
    "a:0": { ng: 1, lv: 0 },
    "a:1": { ng: 3, lv: 1 },
    "a:2": { ng: 0, lv: 2 },
    "a:3": { ng: 5, lv: 4 }, // mastered → 제외
  });
  eq(keys, ["a:1", "a:0"]);
});

/* ── buildQueue ───────────────────────────────── */
const qkeys = ["a:0", "a:1", "a:2", "a:3"];
const qsrs = {
  "a:0": { lv: 2, ok: 2, ng: 0, due: Date.now() + DAY },
  "a:1": { lv: 0, ok: 0, ng: 1, due: Date.now() - 1000 },
  "a:2": { lv: 5, ok: 5, ng: 0, due: Date.now() - 1000 },
};
test("buildQueue: all", () => {
  eq(buildQueue(qkeys, qsrs, "all").length, 4);
});
test("buildQueue: due 는 기한 지난 카드만", () => {
  eq(buildQueue(qkeys, qsrs, "due"), ["a:1", "a:2"]);
});
test("buildQueue: new 는 안 본 카드 먼저", () => {
  eq(buildQueue(qkeys, qsrs, "new"), ["a:3", "a:0", "a:1", "a:2"]);
});
test("buildQueue: wrong 은 오답만", () => {
  eq(buildQueue(qkeys, qsrs, "wrong"), ["a:1"]);
});

/* ── searchIndex ──────────────────────────────── */
const searchRows = [
  ["abandon", "abandon", "버리다, 포기하다", "d03", 0],
  ["abandonment", "abandonment", "포기", "d07", 1],
  ["leave", "leave", "떠나다, 버리다", "d01", 2],
  ["give up", "give up", "포기하다", "d09", 3],
];
test("searchIndex: 완전일치가 먼저", () => {
  const rows = searchIndex(searchRows, "abandon");
  eq(rows[0][1], "abandon");
  eq(rows[1][1], "abandonment");
});
test("searchIndex: 한국어 뜻으로 검색", () => {
  const rows = searchIndex(searchRows, "포기");
  eq(rows.length, 3);
  ok(rows.some((r) => r[1] === "give up"));
});
test("searchIndex: 대소문자·공백 무시", () => {
  eq(searchIndex(searchRows, "  GIVE UP ")[0][1], "give up");
});
test("searchIndex: 빈 검색어", () => {
  eq(searchIndex(searchRows, "   "), []);
});
test("searchIndex: limit", () => {
  eq(searchIndex(searchRows, "a", 2).length, 2);
});

/* ── 내 단어 검증 ─────────────────────────────── */
test("validateMyWord: 정상 입력", () => {
  eq(validateMyWord({ en: "take for granted", ko: "당연하게 여기다", type: "idiom" }), []);
});
test("validateMyWord: 영문 누락", () => {
  ok(validateMyWord({ en: "  ", ko: "뜻", type: "word" }).length === 1);
});
test("validateMyWord: 뜻 누락", () => {
  ok(validateMyWord({ en: "a", ko: "", type: "word" }).length === 1);
});
test("validateMyWord: 잘못된 유형", () => {
  ok(validateMyWord({ en: "a", ko: "가", type: "noun" }).length === 1);
});
test("validateMyWord: 길이 제한", () => {
  ok(validateMyWord({ en: "a".repeat(81), ko: "가", type: "word" }).length === 1);
});

/* ── toDeckItem ───────────────────────────────── */
test("toDeckItem: 덱 항목 모양으로 변환", () => {
  const item = toDeckItem({ id: "x1", en: "hold on", ko: "기다리다", type: "idiom", ex: "Hold on.", ex_ko: "기다려." }, 0);
  eq(item.deck, "my");
  eq(item.type, "idiom");
  eq(item.pos, TYPES.idiom);
  eq(item.ex, "Hold on.");
  ok(item.id.includes("x1"));
});
test("toDeckItem: 예문이 없어도 된다", () => {
  const item = toDeckItem({ id: "x2", en: "test", ko: "시험", type: "word" }, 1);
  eq(item.ex, "");
  eq(item.pos, "단어");
});

/* ── shuffle / formatInterval ─────────────────── */
test("shuffle: 원소를 잃지 않는다", () => {
  const input = [1, 2, 3, 4, 5];
  const out = shuffle(input);
  eq(out.length, 5);
  eq([...out].sort(), [1, 2, 3, 4, 5]);
  eq(input, [1, 2, 3, 4, 5]);
});
test("formatInterval: 새 카드/일/분", () => {
  eq(formatInterval(undefined), "새 카드");
  eq(formatInterval({ lv: 1 }), "1일");
  eq(formatInterval({ lv: 3 }), "7일");
  eq(formatInterval({ lv: 0 }), "10분");
});

/* ── 출력 ─────────────────────────────────────── */
const summary = `${results.passed} passed, ${results.failed} failed`;
document.getElementById("out").textContent =
  results.cases.map((c) => `${c.ok ? "PASS" : "FAIL"}  ${c.name}`).join("\n") +
  `\n\n${summary}` +
  (results.failures.length ? "\n\n" + results.failures.map((f) => `FAIL ${f.name}: ${f.message}`).join("\n") : "");
document.getElementById("summary").textContent = summary;
document.title = `unit tests — ${summary}`;
window.__RESULTS__ = results;
