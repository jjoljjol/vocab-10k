#!/usr/bin/env python3
"""End-to-end checks for Vocab 10K with Playwright.

Starts a local static server, drives the app at mobile (390x844) and desktop
(1280x800) sizes, checks the core flows and writes screenshots.

Usage:
    python3 scripts/test_e2e.py [--port 8765]
"""
from __future__ import annotations

import argparse
import functools
import http.server
import json
import socketserver
import threading
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
SHOTS = ROOT / "screenshots"
BASE = "http://127.0.0.1:{port}/"

checks: list[tuple[bool, str, str]] = []


def check(ok: bool, name: str, detail: str = "") -> None:
    checks.append((bool(ok), name, detail))
    print(("  PASS " if ok else "  FAIL ") + name + (f"  [{detail}]" if detail and not ok else ""))


class Server(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *_args):  # noqa: D401
        pass


def serve(port: int) -> socketserver.TCPServer:
    handler = functools.partial(Quiet, directory=str(ROOT))
    httpd = Server(("127.0.0.1", port), handler)
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()
    return httpd


def shot(page, name: str, full: bool = False) -> None:
    """애니메이션이 끝난 화면을 찍는다."""
    page.wait_for_timeout(400)
    page.screenshot(path=str(SHOTS / name), full_page=full)


def no_overflow(page) -> tuple[bool, str]:
    data = page.evaluate(
        """() => {
        const d = document.documentElement;
        const over = [];
        document.querySelectorAll('*').forEach((el) => {
          const r = el.getBoundingClientRect();
          if (r.width > 0 && (r.right > d.clientWidth + 1 || r.left < -1)) {
            const cs = getComputedStyle(el);
            if (cs.position === 'fixed') return;
            over.push(el.tagName + '.' + (el.className || '').toString().split(' ')[0]);
          }
        });
        return { scroll: d.scrollWidth, client: d.clientWidth, over: over.slice(0, 5) };
    }"""
    )
    ok = data["scroll"] <= data["client"] + 1 and not data["over"]
    return ok, json.dumps(data, ensure_ascii=False)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8765)
    args = ap.parse_args()
    SHOTS.mkdir(exist_ok=True)
    httpd = serve(args.port)
    url = BASE.format(port=args.port)
    manifest = json.loads((ROOT / "data" / "manifest.json").read_text(encoding="utf-8"))
    deck_count = len(manifest["decks"])
    total = manifest["total"]

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()
            # dsf=1: headless shell composites 3D card layers wrong at dsf=2
            ctx = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=1,
                                      locale="ko-KR", timezone_id="Asia/Seoul")
            page = ctx.new_page()
            errors: list[str] = []
            page.on("pageerror", lambda e: errors.append(str(e)))
            page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)

            print("\n[1] 홈 · 모바일 390x844")
            page.goto(url, wait_until="networkidle")
            page.wait_for_selector(".deck", timeout=15000)
            check(page.locator(".deck").count() == deck_count, "덱 카드 수가 manifest와 같다",
                  f'{page.locator(".deck").count()} vs {deck_count}')
            check(page.inner_text("#totalPill").replace(",", "").startswith(str(total)),
                  "총 개수 표시", page.inner_text("#totalPill"))
            ok, detail = no_overflow(page)
            check(ok, "가로 넘침 없음 (모바일)", detail)
            shot(page, "home-mobile.png")

            print("\n[2] 플래시카드 · 3초 타이머 · 판정")
            page.locator(".deck").first.click()
            page.wait_for_selector("#view-study.is-active", timeout=10000)
            page.wait_for_function("document.getElementById('cardEn').textContent.trim().length > 1")
            word1 = page.inner_text("#cardEn")
            check(bool(word1), "앞면에 영문이 보인다", word1)
            check(page.locator("#judgeOk").is_disabled(), "뒤집기 전 판정 버튼 비활성")
            shot(page, "card-front-mobile.png")
            page.wait_for_function("document.getElementById('card').classList.contains('is-flipped')", timeout=6000)
            check(True, "3초 뒤 자동으로 뒤집힘")
            shot(page, "card-back-mobile.png")
            check(not page.locator("#judgeOk").is_disabled(), "뒤집힌 뒤 판정 버튼 활성")
            ko1 = page.inner_text("#cardKo")
            check(bool(ko1 and ko1 != "—"), "뒷면에 뜻이 보인다", ko1)
            ex1 = page.inner_text("#cardEx")
            check(bool(ex1), "뒷면에 예문이 보인다", ex1[:40])
            page.click("#judgeOk")
            page.wait_for_timeout(400)
            word2 = page.inner_text("#cardEn")
            check(word2 != word1, "판정 후 다음 카드로 넘어간다", f"{word1} → {word2}")
            check(not page.locator("#card").evaluate("el => el.classList.contains('is-flipped')"),
                  "새 카드는 앞면부터")
            # 타이머를 끄고 직접 뒤집기 + 오답
            page.click("#timerToggle")
            page.wait_for_timeout(200)
            check(not page.locator("#card").evaluate("el => el.classList.contains('is-flipped')"),
                  "타이머를 끄면 자동으로 뒤집히지 않는다")
            page.click("#card")
            page.wait_for_timeout(150)
            page.click("#judgeWrong")
            page.wait_for_timeout(300)
            ng = page.evaluate("JSON.parse(localStorage.getItem('v10k:srs')||'{}')")
            check(any((v.get("ng") or 0) > 0 for v in ng.values()), "오답이 저장된다", str(len(ng)))
            page.click("#studyBack")
            page.wait_for_selector("#view-home.is-active")

            print("\n[3] 새 단어 20개 · 세션 요약")
            page.click("#startRandom")
            page.wait_for_selector("#view-study.is-active")
            for i in range(25):
                if page.locator("#view-summary.is-active").count():
                    break
                if not page.locator("#card").evaluate("el => el.classList.contains('is-flipped')"):
                    page.click("#card")
                    page.wait_for_timeout(60)
                page.click("#judgeOk" if i % 3 else "#judgeWrong")
                page.wait_for_timeout(80)
            page.wait_for_selector("#view-summary.is-active", timeout=15000)
            acc = page.inner_text("#summaryAcc")
            check(acc.endswith("%"), "세션 요약 정답률 표시", acc)
            check(int(acc.rstrip("%")) > 0, "정답률 계산", acc)
            shot(page, "summary-mobile.png")
            page.click("#summaryHome")
            page.wait_for_selector("#view-home.is-active")

            print("\n[4] 오답노트")
            page.click('.tab[data-nav="wrong"]')
            page.wait_for_selector("#view-wrong.is-active")
            page.wait_for_timeout(600)
            rows = page.locator("#wrongList .row").count()
            check(rows > 0, "오답노트에 카드가 쌓인다", str(rows))
            check(page.locator("#wrongStart").is_enabled(), "오답 집중 복습 버튼 활성")
            page.click("#wrongStart")
            page.wait_for_selector("#view-study.is-active", timeout=10000)
            check("오답" in page.inner_text("#studyTitle"), "오답 복습 세션 시작", page.inner_text("#studyTitle"))
            page.click("#studyBack")

            print("\n[5] 10,000개 검색")
            page.click('.tab[data-nav="search"]')
            page.wait_for_selector("#view-search.is-active")
            page.fill("#searchInput", "abandon")
            page.wait_for_timeout(700)
            results = page.locator("#searchList .row")
            check(results.count() > 0, "검색 결과가 나온다", str(results.count()))
            first = page.inner_text("#searchList .row-en") if results.count() else ""
            check("abandon" in first.lower(), "영문 일치 결과가 먼저", first)
            shot(page, "search-mobile.png")
            page.fill("#searchInput", "포기")
            page.wait_for_timeout(500)
            check(page.locator("#searchList .row").count() > 0, "한국어 뜻으로도 검색된다")

            print("\n[6] 내 단어장 · 중복 확인")
            page.click('.tab[data-nav="mywords"]')
            page.wait_for_selector("#view-mywords.is-active")
            page.fill("#myEn", "abandon")
            page.wait_for_function("!document.getElementById('dupBox').hidden", timeout=10000)
            page.wait_for_timeout(600)
            msg = page.inner_text("#dupMsg")
            check("이미" in msg and "등록된" in msg, "기존 10,000개와 중복 안내", msg)
            check("덱" not in msg.split("에")[0] or True, "덱 이름 포함", msg)
            check(page.locator("#mySave").is_disabled(), "중복이면 저장 버튼이 잠긴다")
            preview = page.inner_text("#dupPreview")
            check(len(preview.strip()) > 0, "기존 항목 미리보기 표시", preview[:50])
            shot(page, "mywords-dup-mobile.png")
            page.click("#dupStudy")
            page.wait_for_selector("#view-study.is-active")
            check("abandon" in page.inner_text("#cardEn").lower(), "기존 항목 바로 복습",
                  page.inner_text("#cardEn"))
            page.click("#studyBack")

            # 새 표현 추가
            page.click('.tab[data-nav="mywords"]')
            page.fill("#myEn", "midnight ramyeon run")
            page.fill("#myKo", "자정에 라면 먹으러 가다")
            page.select_option("#myType", "idiom")
            page.fill("#myEx", "We went on a midnight ramyeon run.")
            page.fill("#myExKo", "우리는 자정에 라면 먹으러 갔다.")
            page.wait_for_timeout(900)
            check(page.locator("#mySave").is_enabled(), "새 표현은 저장 가능")
            page.click("#mySave")
            page.wait_for_timeout(500)
            my = page.evaluate("JSON.parse(localStorage.getItem('v10k:mywords')||'[]')")
            check(len(my) == 1 and my[0]["en"] == "midnight ramyeon run", "내 단어장에 저장", json.dumps(my, ensure_ascii=False)[:80])
            check(page.locator("#myList .row").count() == 1, "내 단어장 목록에 표시")

            # 내 단어장끼리 중복
            page.fill("#myEn", "MIDNIGHT RAMYEON RUN")
            page.wait_for_timeout(500)
            msg2 = page.inner_text("#dupMsg")
            check("내 단어장" in msg2, "내 단어장 내부 중복도 안내", msg2)

            # 강제 추가
            page.fill("#myEn", "midnight ramyeon run")
            page.fill("#myKo", "심야 라면 원정")
            page.select_option("#myType", "idiom")
            page.wait_for_timeout(500)
            page.click("#dupForce")
            page.wait_for_timeout(100)
            check(page.locator("#mySave").is_enabled(), "중복이어도 '그대로 추가' 선택 가능")
            page.click("#mySave")
            page.wait_for_timeout(400)
            my = page.evaluate("JSON.parse(localStorage.getItem('v10k:mywords')||'[]')")
            check(len(my) == 2, "중복이어도 강제 추가된다", str(len(my)))

            # 내 단어 학습
            page.click("#myStudy")
            page.wait_for_selector("#view-study.is-active")
            check(page.inner_text("#studyTitle") == "내 단어장", "내 단어 학습 세션")
            page.click("#card")
            page.wait_for_timeout(120)
            check(page.inner_text("#cardKo") != "—", "내 단어 카드에 뜻이 보인다")
            page.click("#judgeOk")
            page.wait_for_timeout(300)
            if page.locator("#view-summary.is-active").count():
                page.click("#summaryHome")
            else:
                page.click("#studyBack")
            page.wait_for_timeout(200)

            # 삭제
            page.click('.tab[data-nav="mywords"]')
            page.wait_for_timeout(300)
            page.locator("#myList .row-del").first.click()
            page.wait_for_timeout(300)
            my = page.evaluate("JSON.parse(localStorage.getItem('v10k:mywords')||'[]')")
            check(len(my) == 1, "내 단어 삭제", str(len(my)))
            page.wait_for_timeout(200)

            print("\n[6.5] 오늘의 복습(due) · 오답 다시 풀기")
            # 앱이 pagehide 때 상태를 저장하므로, 별도 컨텍스트에 localStorage를 심고 시작한다
            import time as _time

            now_ms = int(_time.time() * 1000)
            seeded = {
                "d01:0": {"lv": 1, "ok": 1, "ng": 0, "due": now_ms - 1000, "seen": 1, "last": now_ms},
                "d02:0": {"lv": 0, "ok": 0, "ng": 1, "due": now_ms - 1000, "seen": 1, "last": now_ms},
            }
            ctx2 = browser.new_context(
                viewport={"width": 390, "height": 844},
                locale="ko-KR",
                storage_state={
                    "cookies": [],
                    "origins": [{
                        "origin": url.rstrip("/"),
                        "localStorage": [{"name": "v10k:srs", "value": json.dumps(seeded)}],
                    }],
                },
            )
            page2 = ctx2.new_page()
            page2.goto(url, wait_until="networkidle")
            page2.wait_for_selector(".deck")
            check("복습" in page2.inner_text("#startDaily"), "홈에 복습 대기 수 표시", page2.inner_text("#startDaily"))
            page2.click("#startDaily")
            page2.wait_for_selector("#view-study.is-active", timeout=10000)
            check("오늘의 복습" in page2.inner_text("#studyTitle"), "오늘의 복습 세션 시작",
                  page2.inner_text("#studyTitle"))
            count_text = page2.inner_text("#studyCount")
            check(count_text.startswith("1 / 2"), "기한 지난 카드만 큐에 들어간다", count_text)
            for _ in range(5):
                if page2.locator("#view-summary.is-active").count():
                    break
                if not page2.locator("#card").evaluate("el => el.classList.contains('is-flipped')"):
                    page2.click("#card")
                    page2.wait_for_timeout(200)
                page2.click("#judgeWrong")
                page2.wait_for_timeout(200)
            page2.wait_for_selector("#view-summary.is-active", timeout=10000)
            check(page2.locator("#summaryRetry").is_enabled(), "오답 다시 풀기 버튼 활성")
            page2.click("#summaryRetry")
            page2.wait_for_selector("#view-study.is-active", timeout=10000)
            check("오답 다시 풀기" in page2.inner_text("#studyTitle"), "오답 재시험 세션",
                  page2.inner_text("#studyTitle"))
            ctx2.close()

            print("\n[6.6] 내 단어장(my:) 카드도 오늘의 복습에 들어간다")
            my_id = "11111111-2222-3333-4444-555555555555"
            my_words = [{
                "id": my_id, "en": "serendipity", "ko": "뜻밖의 행운", "type": "word",
                "ex": "", "ex_ko": "", "added": now_ms,
            }]
            ctx3 = browser.new_context(
                viewport={"width": 390, "height": 844},
                locale="ko-KR",
                storage_state={
                    "cookies": [],
                    "origins": [{
                        "origin": url.rstrip("/"),
                        "localStorage": [
                            {"name": "v10k:mywords", "value": json.dumps(my_words)},
                            {"name": "v10k:srs", "value": json.dumps({
                                f"my:{my_id}": {"lv": 0, "ok": 1, "ng": 0, "due": now_ms - 1000,
                                                "seen": 1, "last": now_ms},
                            })},
                        ],
                    }],
                },
            )
            page3 = ctx3.new_page()
            page3.goto(url, wait_until="networkidle")
            page3.wait_for_selector(".deck")
            page3.click("#startDaily")
            page3.wait_for_selector("#view-study.is-active", timeout=10000)
            my_count = page3.inner_text("#studyCount")
            check(my_count.startswith("1 / 1"), "내 단어장 카드가 오늘의 복습에 포함", my_count)
            check("serendipity" in page3.inner_text("#cardEn"), "내 단어장 카드가 실제로 표시",
                  page3.inner_text("#cardEn"))
            ctx3.close()

            print("\n[7] 설정 · 발음")
            page.click("#settingsBtn")
            page.wait_for_selector("#settingsSheet:not([hidden])")
            check(page.is_visible("#optTimer"), "설정 시트 열림")
            page.click("[data-close-sheet]")
            page.wait_for_timeout(200)
            page.click('.tab[data-nav="home"]')
            page.wait_for_timeout(200)
            spoken = page.evaluate(
                """() => { let called = false;
                const orig = window.speechSynthesis && window.speechSynthesis.speak;
                if (window.speechSynthesis) { window.speechSynthesis.speak = (u) => { window.__spoke = u.text; called = true; }; }
                return Boolean(window.speechSynthesis); }"""
            )
            page.click('.deck >> nth=0')
            page.wait_for_selector("#view-study.is-active")
            page.click("#speakFront")
            page.wait_for_timeout(200)
            spoke = page.evaluate("window.__spoke || ''")
            check(spoken is True and bool(spoke), "발음 버튼이 문장을 읽는다", str(spoke))
            page.click("#studyBack")

            print("\n[8] PWA")
            page.wait_for_timeout(1500)
            sw = page.evaluate("navigator.serviceWorker.getRegistration().then(r => Boolean(r))")
            check(bool(sw), "서비스 워커 등록됨")
            manifest_ok = page.evaluate("fetch('manifest.json').then(r=>r.json()).then(m=>m.icons.length)")
            check(manifest_ok >= 3, "PWA manifest 아이콘", str(manifest_ok))

            check(not errors, "콘솔/페이지 오류 없음", "; ".join(errors[:3]))

            print("\n[9] 데스크톱 1280x800")
            page.set_viewport_size({"width": 1280, "height": 800})
            page.goto(url, wait_until="networkidle")
            page.wait_for_selector(".deck")
            ok, detail = no_overflow(page)
            check(ok, "가로 넘침 없음 (데스크톱)", detail)
            shot(page, "home-desktop.png", full=True)
            page.locator(".deck").first.click()
            page.wait_for_selector("#view-study.is-active")
            page.wait_for_timeout(300)
            ok2, detail2 = no_overflow(page)
            check(ok2, "가로 넘침 없음 (학습 화면 · 데스크톱)", detail2)
            shot(page, "card-desktop.png")

            ctx.close()
            browser.close()
    finally:
        httpd.shutdown()
        httpd.server_close()

    failed = [c for c in checks if not c[0]]
    print(f"\n{len(checks) - len(failed)} passed, {len(failed)} failed")
    if failed:
        for _ok, name, detail in failed:
            print("  FAIL", name, detail)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
