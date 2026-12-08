# Vocab 10K

단어·숙어·구문 **10,000개**를 **3초 플래시카드**와 **간격 반복**으로 외우는 웹앱(PWA).
회원가입·서버 없이 학습 기록은 브라우저(localStorage)에만 저장됩니다.

- 앱: https://jjoljjol.github.io/vocab-10k/
- 가이드: https://jjoljjol.github.io/vocab-10k/guide.html

## 데이터 구성

| 구분 | 개수 | 덱 |
|---|---|---|
| 단어 | 7,600 | 초등 기초 · 중학 필수 · 수능 기본 · 수능 심화 · 토익·비즈니스 · 토플·학술 · GRE·고급 · 시사·일반 |
| 숙어·구동사 | 1,329 | 숙어·구동사 1 · 2 |
| 구문·패턴 | 1,071 | 구문·패턴 1 · 2 |
| **합계** | **10,000** | 12개 덱 |

각 항목은 `{ id, type, deck, en, pos, ko, ex, ex_ko }` 구조입니다.
출처와 라이선스는 [`data/CREDITS.md`](data/CREDITS.md)를 보세요.

## 기능

- 3초 카운트다운 플래시카드 (자동 공개 ON/OFF, 카드 탭으로 뒤집기)
- 카드별 간격 반복(10분 → 1·3·7·16·35·90일)과 오답노트 집중 복습
- Web Speech API 발음 재생, 카드 전환 시 자동 발음
- 덱별 진도율, 10,000개 전체 검색
- **내 단어장**: 직접 추가·삭제, 기존 10,000개와의 중복 즉시 확인 및 미리보기
- PWA: 홈 화면 설치, 오프라인 캐시
- 다크 모드, 모바일·데스크톱 반응형

## 파일 구조

```
index.html  styles.css  app.js  app-core.js   앱 (app-core.js = DOM 없는 순수 로직)
manifest.json  sw.js                          PWA
guide.html  about.html  privacy.html  terms.html
data/manifest.json                            덱 목록
data/deck_d01.json … deck_d12.json            덱별 항목 (500~1,000개)
data/index.json                               검색·중복 확인용 경량 색인 (10,000행)
data/credits.tsv                              예문별 Tatoeba 출처
sources/idioms/*.tsv  sources/patterns/*.tsv  숙어·구문 원본 (탭 구분: en ko pos ex ex_ko)
scripts/build_data.py                         데이터 빌드
scripts/validate_data.py                      데이터 검증
scripts/test_unit.py  tests/unit.html         app-core 단위 테스트 (36개)
scripts/test_e2e.py                           Playwright E2E 47개 + 스크린샷
```

## 개발

```bash
# 데이터 검증 (총 10,000개, 중복 0, 빈 필드 0, JSON/index 정합성)
python3 scripts/validate_data.py

# app-core 단위 테스트 (헤드리스 Chromium)
python3 scripts/test_unit.py

# E2E: 모바일 390×844 / 데스크톱 1280×800, 스크린샷은 screenshots/
python3 scripts/test_e2e.py

# 데이터 재빌드 (원본 단어 팩 필요: studiojin-dev/dasi-public 의 en-ko-core)
python3 scripts/build_data.py --words ../dasi-public/en-ko-core/words.jsonl \
    --attribution ../dasi-public/en-ko-core/attribution.tsv
```

> 최소한의 리눅스 환경에서 Chromium이 시스템 라이브러리를 못 찾으면
> `PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS` 대신 필요한 libdeb 패키지를 받아
> `LD_LIBRARY_PATH`로 지정해 실행하면 됩니다.

## 라이선스

- 코드: MIT (`LICENSE`)
- 데이터: CC BY-SA 4.0 (`data/CREDITS.md`)
