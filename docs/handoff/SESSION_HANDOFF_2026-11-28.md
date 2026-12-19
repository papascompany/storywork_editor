# 세션 핸드오프 — 2026-11-24 ~ 12-18 (로컬 세션 복귀 · PR #26~#68)

> 이전: [SESSION_HANDOFF_2026-11-16.md](SESSION_HANDOFF_2026-11-16.md) (PR #1~#25 · 클라우드 세션) ·
> 누적 함정: [SESSION_HANDOFF_2026-08-08.md](SESSION_HANDOFF_2026-08-08.md) §5

## 0. 한 줄 상태

로컬 모노레포로 복귀. **M9-01 Lighthouse 회귀 게이트(PR #27)** + **Anthropic API 키 등록**(로컬 3곳 + Vercel prod) +
**CONTI-01 장면 메타(PR #29)** + **AI-ACT-03 프롬프트 캐싱 실적용·분석비 실측(PR #31·#32)** — 대본 1건당 평균 **$0.0206** +
**SCRIPT-KO-02 화자·청자 평가셋 + Claude 폴백(PR #34·#35)** — 화자 정확도 61.4% → **89.5%** +
**PERF-WEB-05** — 공개 6페이지 Lighthouse perf 전부 99(`/login` 75→99) +
**prod 장애 2건 수정(PR #38 · #39)** — Aside 로 prod 를 직접 점검하다 발견 + **Haiku 5.5 대응(PR #40)** +
**감정 분류 결함 수정(PR #42)** + **비로그인 import 안내(PR #44)** + **캐릭터 매핑 화자 누락 수정(PR #46)** + **콘티 카드 중복 문장 수정(PR #48)** + **모바일 진행 표시(PR #50)** +
**M9-04 저장 벤치(PR #52)** + **저장 4.5MB 한도 대응(PR #53)** + **사진 Storage 업로드(PR #54)** + **사진 복원 검은 사각형 수정(PR #55)** +
**사진 후속(#57)** + **증분 저장(#59)** + **저장 인증 왕복 3→1회(#61)** + **콘티 카드 샷 라벨(#62)** + **LLM 장면 메타 분할·배치 측정(#63, 87.9→90.6%)** +
**prod LLM 모델 Haiku 5.5 확정(#65)** + **화자 1층 explicit 오귀속 12→1(#66)** + **다자 대화 화자 1층(#67, 1층 화자 61.4→71.1%)** +
**자동저장 경량화(#68)**. M9 안정화 4/4 종결 · roadmap 163/221(73.8%) · 시각 요약 `docs/reports/2026-12-18_progress_dashboard.html`.
prod LLM 경로는 `STORYWORK_LLM` 스위치가 꺼져 있어 실사용 호출·과금 없음(측정용 로컬 호출 약 $0.67 만 사용).

## 1. 완료

### ① 로컬 상태 정리 (11-24)
- 로컬 워킹트리 clean · push 안 한 커밋 없음 → `main` pull
- `stash@{0}` "lint-staged automatic backup (92f5f29)"(2026-05-06) — 내용은 이미 main(3e9026a)에 있음. **대표 결정으로 보존**
- 원격 `claude/sharp-einstein-3ob2c6` 삭제(main 19084bf 와 트리 동일)
- 원격 `claude/eager-johnson-6rmo0m`(main 에 없는 커밋 1건 1600230) · `claude/heuristic-dubinsky-735b19`
  (main 에 없는 커밋 **0건**) — **대표 결정으로 보존**
- **FOLLOWUP-71 코드는 이미 완료**(PR #8, NFC 정규화). 남은 건 prod `중복` 17행 삭제뿐 = 휴먼 게이트

### ② M9-01 Lighthouse 회귀 게이트 — [#27](https://github.com/papascompany/storywork_editor/pull/27)
- `scripts/lighthouse-gate.ts` + `tests/lighthouse/budgets.json` + CI 단계(키보드 E2E 다음)
- 대상: 더미 env 에서 200 인 공개 6페이지 `/` `/login` `/signup` `/features` `/notices` `/legal/terms`
- 하한: a11y/BP/SEO = 90 이상이면 90 고정·미달이면 baseline−5. **performance = min(baseline,90)−25 + CI 3회 중간값**
  — 공용 러너에서 코드 변경 없이 `/signup` 96→71, `/features` 94→88 흔들림 실측(첫 시도 90 고정은 오탐)
- 감사 전 전 페이지 응답 확인 → 3xx/4xx/5xx·연결 실패면 중단(시각 회귀 500 비교 전례 방지)
- 겸사: lighthouse 추가 시 lockfile 재해석이 zod 4.4.2→4.6.7 로 올려 web `zodResolver` 타입 깨짐
  → **`pnpm.overrides.zod = "4.4.2"`** 고정
- 후속 등록: **[PERF-WEB-05]** `/login` perf 75(LCP 12.7s) · `/` perf 88(TBT 493ms)

### ③ Anthropic API 키 등록 (11-28, 대표 실행 · 어시 검증)
- Ultra 플랜 월 $200 API 크레딧을 쓰는 Console 조직에 **`storywork` 워크스페이스 신설, 월 한도 $50**
- `ANTHROPIC_API_KEY` → `.env.local` 3곳(루트·apps/web·apps/admin) 동일 키 1개씩 + Vercel production(Sensitive)
- 검증: 형식 `sk-ant-` 106자 ×3 동일 · `/v1/models` HTTP 200. Vercel 값은 Sensitive 라 읽기 불가(같은 명령으로 입력)
- 코드는 `AI_GATEWAY_API_KEY ?? ANTHROPIC_API_KEY` 로 직접 지원(`packages/ai-script/src/llm/enhance.ts`) →
  **`AI_GATEWAY_API_KEY` 는 더 이상 필요 없음**
- 크레딧 정책(공식 문서 확인): API·Agent SDK·Playground 에 사용 가능, 상업 용도 제한 없음, 양도·판매 불가,
  포함 크레딧 우선 소진, **조직 내 모든 키·워크스페이스가 잔액 공유**(Storige prod 키 포함), 미사용분은 주기마다 소멸,
  다른 크레딧이 없으면 소진 시 요청 중단(자동 충전 꺼짐). 콘솔의 "$200,000" 은 조직 지출 상한값이지 잔액이 아님

### ④ CONTI-01 장면 메타 실가동·영속화 — [#29](https://github.com/papascompany/storywork_editor/pull/29)
- LLM 보강 컨텍스트 확대(장면당 100자 → 장면 원문 600자) + `view` 추가 + cameraAngle 을 샷사이즈(CU/MS/WS)로 정의
  — 룰 파서는 cameraAngle 을 채우지 않아 page-split R2~R4 가 지금껏 한 번도 발화하지 않았다
- 20장면 묶음 병렬(동시 4) + 호출당 40s 타임아웃, 부분 실패 허용 · analyze 라우트 `maxDuration = 60`
- `SceneDoc.meta.sceneMeta` + `metaSource` 저장(마이그레이션 없음, `ai-script/src/scene-meta.ts`) → 콘티 시트 `shotLabel`
- 마법사가 미리보기 메타를 full-pipeline `sceneMetaHints` 로 되돌려 확정 단계 LLM 재호출 차단.
  기존 구조였다면 LLM 활성 시 미리보기 1회 + 확정 4회(미사용 분석 대안 3회 포함) 호출이었다 → `maxAlternatives` 0
- 마법사 `llmEnabled:false` 하드코딩 제거 — env 가 결정
- **제외**: Inngest 비동기(prod Inngest 키 없음 = 휴먼 게이트) · ContiBoard 샷 라벨 UI(UI SOP 대상)
- **미검증 → ⑤에서 일부 검증**: 로컬 실호출에서 cameraAngle 217/217 부여·분포 확인. page-split R2~R4 발화 빈도와 배치 품질 영향은 미측정

### ⑤ AI-ACT-03 프롬프트 캐싱 실적용 + 분석비 실측 — [#31](https://github.com/papascompany/storywork_editor/pull/31) · [#32](https://github.com/papascompany/storywork_editor/pull/32)
- **발견**: `enhance.ts` 주석은 프롬프트 캐싱을 적용했다고 했지만 요청에 `cacheControl` 이 없었다 →
  시스템 프롬프트를 system 메시지 + `cacheControl: ephemeral` 로 전송(`allowSystemInMessages: true` 로 경고 끔)
- 묶음별 usage 합산 → `AnalyzeResult.llmUsage` · `llm/cost.ts` 단가표(sonnet-4-6 / 5 / 5-5) · `llmUsageMeta`
- prod 기록: analyze · full-pipeline 라우트가 LLM 호출 시 `SceneDoc.meta.llmUsage`·`llmCostUsd` 와 로그에 남김
- 모델 스위치 `STORYWORK_LLM_MODEL` env(기본 `claude-sonnet-4-6`, 비기본 모델은 파일 캐시 키 분리)
- 측정 스크립트 `pnpm llm:cost` — 기본 dry-run(호출 없음), `--live` 일 때만 과금, `--model` 로 모델 비교
- **실측(대표 승인, 코퍼스 21편/217장면, 대본당 호출 1회)**: 1건당 평균 $0.0206 · 중앙 $0.0201 · 최대 $0.0271.
  캐시 접두 1,820 토큰(최소 1,024 초과)이 매 호출 적중 — 같은 대본 $0.0251(콜드) → $0.0188(웜).
  1,000건 ≈ $21, 월 한도 $50 ≈ 2,400건. cameraAngle medium 105 · wide 68 · closeup 42 · low-angle 2.
  리포트 `data/eval/llm-cost-baseline.json`

### ⑥ SCRIPT-KO-02 한국어 화자·청자 평가셋 + 3층 Claude 폴백 — [#34](https://github.com/papascompany/storywork_editor/pull/34) · [#35](https://github.com/papascompany/storywork_editor/pull/35)
- **평가셋** `data/eval/speaker/*.json` 15편 / 대사 277개 — PDNC 부분집합(화자·청자·인용 유형·별칭). 대사 목록은 파서 출력 그대로라
  채점이 1:1(`pnpm speaker:eval -- --init`). 라벨은 에이전트 3명이 원문만 보고 1차로 붙임 — **휴먼 검수 전**
- **1층 근거·신뢰도**: `AnalyzedLine.speakerSource` · `speakerConfidence` → 3층 대상 선별 기준
- **3층** `ai-script/src/llm/speaker.ts`: 저신뢰 대사가 있을 때만 대본당 1회, 확신 화자 유지·저신뢰만 교체·모든 대사에 청자.
  analyze 에서 메타 보강과 병렬. `STORYWORK_LLM_SPEAKER=0` 으로 화자 폴백만 끔. LLM 공용 도구는 `llm/shared.ts`
- **채점**: 1층 61.4% → 룰+Claude **89.5%**, 맥락 추론 대사 39.0% → 83.1%, 청자 완전일치 0 → 73.6%. 15편 $0.213
- 코드 1,289줄이라 PR 2개로 분할(1,000줄 규칙). 테스트로 청자 필터 버그 1건 발견·수정
- ⚠ 평가셋도 Claude 계열 라벨 → 같은 계열 판단이 겹쳐 점수가 높게 나왔을 수 있음. light-novel 69~71% 가 약점

### ⑦ PERF-WEB-05 Lighthouse 90 달성
- 원인 ① Pretendard 원본 2.0MB 한 파일 → 시뮬레이션 4G 에서 폰트 교체 시점이 LCP(12.7s) ② 로그인 폼이 `useSearchParams` 로 클라이언트 렌더 전환 → 정적 HTML 에 폼 없음
- 수정: 폰트 4단 조각(`scripts/split-pretendard-web.py`, 화면 문구 168KB 만 먼저) · `?next=` 는 제출 시 읽기(`lib/safe-next-path.ts`)
- 결과: 공개 6페이지 perf 전부 99, `/login` LCP 0.91s. 예산 하한 갱신. 편집기 캔버스는 원본 폰트 그대로

### ⑧ prod 점검(Aside 브라우저) · 장애 2건 · 모델 대응 — #38 · #39 · #40 (11-30)
- **장애 ① 대본→콘티·PDF 출판 500** — web `next.config` 가 ai-script(ESM)를 externals 로 빼 런타임 `require()` →
  Vercel 이 `ERR_REQUIRE_ESM` 거부. analyze · full-pipeline · compose · recommend · publish 5개 라우트. **publish 는 CONTI-01(11-28)부터**.
  로컬 Node 26 은 허용해 로컬·CI 통과 → 번들 포함 + CI 단계 `scripts/check-route-modules.cjs`(`--no-experimental-require-module`)
- **장애 ② 랜딩이 2MB 원본 폰트를 계속 받음** — next/font 원본 이름 `pretendard` ≡ 설치 글꼴 기대한 `Pretendard`(대소문자 무시) →
  조각에 없는 ✦·✓·이모지마다 원본 다운로드. 원본 변수 `pretendardFull`, UI 스택 끝 `pretendardRare`(한글만), 기호 조각 확장 + 확장 조각.
  prod 실측 랜딩 폰트 2.3MB → 275KB
- **Haiku 5.5** — Claude 5 세대는 `temperature: 0` 400 → `samplingOptions`. 관용 파싱(null·목록 밖 값). 대본당 ≈ $0.0014~0.002,
  화자 86.3%(Sonnet 89.5%). 기본 모델은 sonnet-4-6 그대로
- 점검 보고(캡처): https://claude.ai/artifact/1buttjX7kH3xBza962kzKZ (비공개)
- **감정 분류 결함 → 수정·배포(PR #42)**: 룰 감정 키워드에 `'어'`·`'아'` 한 글자 → 코퍼스 217장면 중 184(85%)가 "놀람".
  감정이 분명한 어간으로 교체 → 놀람 0 · 중립 166 · 기쁨 22 · 평온 14. 배치 품질 87.9% 그대로. prod 콘티에서 배지 사라짐 확인. 그 밖: 비로그인은 3단계 뒤에야 로그인 안내 · 캐릭터 매핑 화자 누락(은채) · 콘티 카드 문장 중복 ·
  **Preview 배포는 Supabase env 없어 전 페이지 실패**(검증 불가 — prod 에서만 확인 가능)

### ⑨ 비로그인 import 안내 · ESM 수정 prod 재확인 · 브랜치 정리 — #44 (12-01 ~ 12-02)
- **비로그인 안내(PR #44)** — `/editor/import` 첫 화면(진행 표시 아래)에 호박색 안내 + [로그인]·[회원가입].
  로그인 여부는 서버(`page.tsx`)에서 확인해 첫 렌더부터 표시. 버튼을 누르면 입력 대본·판형을 localStorage `sw-import-draft`(24h, 1회용)에
  저장 → 돌아오면 복원. 회원가입 인증 메일도 `?next=` 를 실어 돌아오게(`signup/page.tsx`). 비로그인이 이 화면에 오는 건 **데모 모드에서만**
- prod 확인: 비로그인 데스크톱·모바일 표시 · 로그인 이동 시 저장 → 복원 후 삭제 · 로그인 사용자는 안내 없음.
  **미확인**: 회원가입 → 인증 메일 → 복귀(실 메일 필요, 코드·테스트로만 검증). 모바일 진행 표시 라벨 줄바꿈은 PR #50 에서 수정(§⑫)
- **ESM 수정(PR #38) prod 재확인(12-02)** — ai-script·pdf-engine 를 쓰는 6개 라우트(analyze · full-pipeline · compose · recommend ·
  publish · preflight)에 비로그인 POST → 전부 **401**(모듈 로드 실패면 500). Vercel 런타임 오류(7일): 마지막 `ERR_REQUIRE_ESM` 은
  11-30 06:31:46Z, PR #38 머지 06:34:10Z — **머지 뒤 0건**. 로그인 상태 analyze 200 도 12-02 화면 점검(Aside)에서 확인
- **브랜치 정리** — 로컬 `wip/script-ko-02-full`(2ad480b, reflog 복구 가능) 삭제. `claude/jovial-roentgen-363ebe`(Desktop 세션 worktree)·
  `claude/heuristic-dubinsky-735b19`·`stash@{0}` 보존. 보존하기로 했던 원격 `claude/eager-johnson-6rmo0m` 은 이미 없음(이 세션이 지운 것 아님)

### ⑩ 캐릭터 매핑 화자 누락 — #46 (12-03 ~ 12-04)
- **원인** — 매핑 목록은 클라이언트 정규식 `extractSpeakers`(`이름: 대사` 줄만 인식)로, 콘티는 서버 ai-script 분석으로 화자를 찾았다.
  지문으로만 말하는 화자(`"어떤 사람인데?" 은채가 물었다.`)가 매핑에서 빠짐
- **수정** — 정규식 삭제, 매핑 목록 = 콘티 분석 결과 `characters`(언급 많은 순, 최대 10). 분석 시점을 **판형 확인 → 캐릭터 매핑**으로 앞당기고
  매핑 → 콘티는 같은 결과 재사용(분석 1회 그대로). 재분석해도 고른 매핑은 이름으로 유지. 판형 확인에 분석 중·오류 표시 추가
- 영향: 비로그인(데모 모드)은 로그인 필요 오류를 판형 확인에서 본다(첫 화면 안내는 PR #44)
- prod 확인(Aside, 로그인): 「책방에 비」 → 매핑 **재혁 · 소연 · 은채**, analyze 호출 1회(매핑 → 콘티 재호출 없음).
  **미확인**: 비로그인 판형 확인 오류 표시는 테스트로만

### ⑪ 콘티 카드 중복 문장 — #48 (12-04)
- **원인** — 룰 파서의 `summary` 는 컷 대사를 이어 붙여 80자에서 자른 문자열(소설형 `buildSummary`, 대본형 `allText.slice(0, 80)`).
  카드의 요약 문단과 바로 아래 대사 목록이 같은 문장을 반복했다. 1번 컷만이 아니라 **모든 카드**
- **수정** — `ContiBoard` `isEchoSummary`: 공백 정규화·끝 `…` 제거한 요약이 대사 앞부분과 같으면(또는 비면) 카드에서 숨김.
  LLM 이 따로 쓴 요약은 계속 보인다. `summary` 데이터(LLM 보강 대체 입력·DB)는 그대로
- prod 확인(Aside, 로그인): 「책방에 비」 콘티 카드에 요약 문단 없이 대사만. 로컬 룰 판정 소설형 9/9 · 대본형 1/1 숨김
- 후속 여지: LLM 을 켜면 요약이 실제 요약이 되어 다시 보인다. 룰 요약을 아예 다른 방식(첫 지문 등)으로 바꿀지는 미결

### ⑫ 모바일 진행 표시 라벨 줄바꿈 — #50 (12-07)
- **증상(prod 측정)** — 360px 에서 진행 표시 줄 322px 에 내용 340px(18px 넘침, '미리보기' 잘림), 라벨 2줄·'캐릭터 매핑' 3줄(줄 높이 48px).
  390px 도 라벨 모두 2줄
- **수정(A안, `/ui-spec` 동의)** — `ScriptImporterShell` 진행 표시를 `ol`/`li` + `aria-current="step"` 로.
  640px 미만은 현재 단계만 라벨 표시(나머지 `sr-only sm:not-sr-only`), 연결선은 형제 요소 `flex-1`(sm 이상 `w-4`), 라벨 `whitespace-nowrap`. 데스크톱 동일
- prod 확인(Aside): 360px 322/322 · 390px 352/352 · 768·1440px 640/640, 모두 높이 24px(한 줄). 모바일은 '대본 입력' 라벨만, 768px 이상은 5개 전부
  **미확인**: 2단계 이후 ✓ 상태는 단위 테스트로만. preview 배포는 Supabase env 없어 500 이라 머지 후 prod 에서만 확인
- ★ Aside 측정 함정: 이전 탭이 남아 있으면 `setViewportSize` 가 다른 탭에 걸려 모든 폭이 데스크톱 값으로 나온다 — 측정값에 `innerWidth` 를 함께 찍을 것

### ⑬ M9-04 저장 경로 부하 벤치 — #52 (12-08)
- "동시 편집 100" = 사용자 100명이 각자 작품을 autosave(30초 디바운스)하는 `POST /api/projects/save`. 협업(Yjs)은 아직 없음
- CI `Bench` 워크플로(`.github/workflows/bench.yml`) — 빈 Postgres + web production 빌드 + 다중 사용자 가짜 Supabase. `pnpm bench:save`. prod 무영향
- 결과: 평시 p95 **71ms**, 6배 빈도도 p95 80ms, 오류 0/3,652. 100명이 같은 순간 저장하면 초당 약 35건에서 막혀 p95 2.8초.
  저장 시간은 페이로드에 비례(약 0.15ms/KB). 리포트 `docs/audit/2026-12-08_m9-04-save-bench.md`
- 발견: **큰 작품은 Vercel 요청 본문 4.5MB 한도로 저장이 조용히 실패** → §⑭

### ⑭ 저장 4.5MB 한도 대응 — #53 (12-08)
- 저장 전 JSON 크기 확인: 3.5MB 초과 경고, 4.3MB 초과면 전송하지 않고 안내. 서버 413 은 용량 안내 문구로. 저장 버튼에 '저장 실패' 상태
- 드롭한 사진을 긴 변 2400px 로 줄이고 PNG(투명)/JPEG 로 재인코딩(`image-downscale.ts`) — 원본 10MB 가 base64 로 실려 사진 한 장으로
  한도를 넘던 문제, WebP 사진이 PDF 에 안 들어가던 문제 함께 해결

### ⑮ 드롭한 사진 Storage 업로드 — #54 (12-09) · ADR-0020
- 근본 해결: 작품에는 사진 URL 만. 공개 읽기 버킷 `user-images`(경로 `{userId}/{uuid}.png|jpg`, 파일당 5MB, PNG/JPEG 만, 쓰기는 service role 만)
- `POST /api/uploads/image` — 로그인·탈퇴 확인, 매직바이트 검사, sharp 재인코딩(EXIF 제거·회전 반영·긴 변 4096), 4MB · 분당 30회
- 드롭 시 업로드(`useImageDrop`), 저장 직전 작품 안에 남은 data URL 도 업로드 후 치환(`replaceDataImages`, 같은 사진은 1회).
  업로드 실패·비로그인이면 data URL 로 폴백(앱은 깨지지 않음)
- 탈퇴 완전 삭제 cron 이 DB 파기 전에 사진 폴더부터 지움(`purge-user-images.ts`). 실패 시 DB 파기를 미루고 다음 실행 재시도
- **prod 버킷은 대표님이 SQL Editor 로 생성**(`supabase/migrations/20261209000000_user_images_bucket.sql`). Public · 5MB · png/jpeg 확인
- prod 확인(Aside, 저장 API 차단): 업로드 200 → 공개 URL, JPEG 2400×1600 · EXIF 없음, PNG 투명 유지, `cors` fetch 성공,
  `Cache-Control: max-age=31536000`. 사진 2장 작품 저장 요청 **6~8KB**(data URL 이면 자동저장 초안 약 540KB). 테스트 사진 7장은 확인 후 삭제
- 후속: 캔버스에서 지운 사진의 고아 파일 정리 · 사용자별 업로드 용량 한도 · 탈퇴 cron 이 `storywork/pdfs/{userId}` PDF 를 안 지움(기존 누락) ·
  레거시 작품은 캔버스 객체가 data URL 을 그대로 들고 있어 로컬 자동저장이 무거울 수 있음

### ⑯ 저장된 작품을 열면 드롭한 사진이 검은 사각형 — #55 (12-09)
- **원인** — fabric v6 은 이미지를 `"type":"Image"` 로 직렬화하는데 `fromJson` 은 소문자 `'image'` 만 이미지로 복원했다.
  포즈는 `kind === 'pose'` 로 통과해 안 드러났고, 드롭한 사진(`kind: 'prop'`)은 Rect 로 복원 → 저장된 `fill: rgb(0,0,0)` 로 검게,
  다시 저장되면 `src` 가 빠져 **사진이 영구히 사라짐**
- 발견 경위: §⑮ prod 확인 중 겹친 사진 뒤 검은 영역 → React fiber 로 fabric 인스턴스를 찾아 객체를 읽으니 이전 테스트 사진들이 같은 크기 `rect` 로 남아 있었다
- **수정** — type 비교 대소문자 무시. 이미지 로드 실패 시 자리표시 Rect 는 옅은 회색(`IMAGE_PLACEHOLDER_FILL`), 주소는 `meta.src` 에 보존(다음 복원 때 재시도, PDF 도 `meta.src` 를 읽음).
  회귀 테스트 `packages/editor-core/__tests__/restore-image.test.ts` 5개(수정 전 3개 실패 확인)
- 영향: prod DB 읽기 전용 집계 — 작품 페이지에 `prop` 레이어 0개라 기존 작품 피해 없음. PDF 는 `kind` 기준이라 무관
- prod 확인(Aside, 저장·업로드 차단): 드롭 후 새로고침해도 `image` 로 복원. 테스트 프로젝트(`storywork:project:4e14991a…`)는 확인 후 삭제

### ⑰ 사진 후속 — 업로드 용량 한도 · 고아 파일 정리 · 탈퇴 PDF 파기 (12-09)
- 대표 결정: 무료 한도 **100MB**(구독은 `uploadQuotaMb`, 큰 쪽) · 고아 유예 **30일**
- 한도: 업로드 API 가 재인코딩 뒤 `storage.objects` 합계로 확인 → 413 `quota_exceeded`. 드롭은 사진을 넣지 않고 안내,
  저장 시 남은 data URL 은 업로드를 멈추고 안내 1회. 조회 실패는 업로드를 막지 않음(로그)
- 고아 정리: `GET /api/cron/purge-orphan-images`(매일 18:30 UTC, 1회 최대 1000개, `?dryRun=1` 지원).
  참조는 `Page.fabricJson`·`Template.fabricJson`·`Project.settings` 전체에서 정규식으로 추출. 주소를 담은 문서가 있는데
  추출 0건이면 지우지 않고 500(주소 형식 변경 대비)
- 탈퇴 cron: `purgeUserPdfs` 추가(사진 → PDF → DB 순, 실패 시 DB 파기 연기)
- prod 읽기 전용 확인: 같은 SQL 문법·정규식 추출 정상(59ms), 현재 `user-images`·`pdfs/` 파일 0개 · 구독 0행 → 기존 데이터 영향 없음

### ⑱ M9-04 후속 — 인증 지연·몰림 병목 측정(#58) · 증분 저장 (12-09)
- 측정(#58, CI 러너): 인증 50ms 면 평시 p50 57→208ms(요청당 인증 3회 순차). 몰림 처리량은 연결 풀 3·기본·20 에서 34·34.5·27건/초 —
  병목은 DB 풀이 아니라 Node CPU(본문 파싱·검증). prod `connection_limit` 명시는 권고만(대표 결정)
- **증분 저장**: 클라이언트가 바뀐 페이지만 `incremental: { baseRevision, pageCount }` 와 함께 보낸다. 서버는 트랜잭션 안에서
  `updateMany(where updatedAt = baseRevision)` 로 버전을 확인해 바뀐 페이지 upsert · pageCount 이후 삭제. 버전이 다르면 409 → 클라이언트가 전체 저장으로 재시도.
  응답 `savedAt` = 저장된 `Project.updatedAt`(신규 생성도 명시) = 다음 기준 버전
- 기준선(`save-sync.ts`)은 **서버에서 불러온 순간의 응답 · 저장에 성공한 페이로드**로만 만든다(localStorage 초안 금지 — 저장 안 된 편집이 전송에서 빠질 수 있음).
  비교는 페이지 JSON 문자열 전체(해시 충돌 회피)
- **함께 고친 버그**: 저장된 작품을 `?projectId=` 로 열어 저장하면 `serverProjectId` 가 null 이라 **새 작품이 생겼다**.
  이제 불러온 작품 id 로 갱신. prod 읽기 전용 집계 — 작품 4개가 모두 한 사용자·같은 제목(이 버그로 생긴 중복으로 보임, 정리는 데이터 삭제라 대표 결정)
- 벤치에 `burst-100-incremental` 시나리오 추가(같은 몰림, 바뀐 페이지 1장)

### ⑲ 저장 인증 왕복 3회 → 1회 — #61 (12-09)
- 미들웨어가 `/api/projects(/*)` 는 Supabase 를 부르지 않고 통과. 이 경로 route.ts 5개가 모두 `getUser()` → 401 · Prisma User → `guardDeletedUser` 403(실패 시 500 = fail-closed)을 데이터 접근 전에 한다.
  미들웨어 탈퇴 확인(REST)은 fail-open 이라 더 약했다. 페이지(`/editor`·`/mypage`) 보호·데모 모드·탈퇴 리다이렉트는 그대로
- 동작 차이: 미인증·탈퇴자의 API 호출이 `/login`·`/goodbye` 리다이렉트 대신 401·403 JSON
- 독립 보안 검토 GO + 발견 2건 반영: preflight·publish 의 `req.json()` 을 인증 뒤로 이동, 라우트 감사 테스트 강화
- ★ **`/api/projects` 아래 새 라우트는 반드시 `export async function METHOD` 안에서 `getUser` → 401 → `guardDeletedUser(dbUser)` 를 데이터·body 접근보다 먼저** — `__tests__/middleware.test.ts` 감사가 막는다(route group 포함)
- 벤치(인증 지연 50ms): 평시 p50 208→98ms, p95 224→116ms

### ⑳ 콘티 카드 샷 라벨 — CONTI-01 후속 (12-10)
- `/ui-spec` 명세 동의 후 구현: 컷 번호 오른쪽에 각진 칩(CU·MS·WS·BEV·LA, 고정폭 11px), hover·스크린리더용 한글 풀이(클로즈업·미디엄 샷·와이드 샷·부감·앙각)
- 약어는 출판 PDF 콘티 시트 `cameraAngleToShotLabel` 과 같다 — 클라이언트는 ai-layout 을 가져오지 않고 `SHOT_LABELS` 로 복제, 일치는 테스트가 확인
- ⚠️ 룰 분석은 `cameraAngle` 을 채우지 않아 **prod 는 `STORYWORK_LLM=1` 전까지 라벨이 안 보인다**(값 없으면 숨김). 확인은 Storybook `Shot labels` 스토리

### ㉑ LLM 장면 메타의 분할 규칙·배치 품질 영향 — CONTI-01 후속 (12-10)
- 대표 승인으로 Haiku 5.5 실호출 **$0.0278**. 룰 분석은 217장면 그룹이 전부 R1 → LLM 메타면 183그룹 중 R2 24 · R3 8 · R4 28 발화
- 배치 품질 종합 87.9 → 90.6%(장면 메타만 90.1%), 구도 균형 62.8 → 73.2%, 얼굴 가림 회피 100 → 99.2%(작은 회귀), 쪽수 223 → 213, 채택률 100% 유지
- `pnpm adoption:measure -- --llm`(+ `--model`) 추가, `pnpm adoption:llm` = Haiku 5.5 재생. 응답 캐시 `data/eval/llm-cache` 커밋 → **재측정 과금 0**·결과 동일 확인
- 리포트 [docs/audit/2026-12-10_conti-01-llm-split-measure.md](../audit/2026-12-10_conti-01-llm-split-measure.md) · `data/eval/adoption-llm-haiku.json`

### ㉒ 화자 1층 explicit 오귀속 12건 → 1건 — SCRIPT-KO-02 후속 (12-10)
- **원인 ① 발화 문장 재사용**: 한 단락에서 `"가" 리안이 외쳤다. 세라가 손을 들었다. "나"` 의 "리안이 외쳤다"를 "가"의 화자로 쓴 뒤
  "나"의 선행 창에서 다시 읽어 "나"도 리안(explicit 0.95)으로 확정 → 3층이 다시 보지 않음. **② 부정형** "대답하지 않았다" ·
  **③ "깨물었다"** 의 '물었다'를 발화동사로 읽음
- **수정** `ai-script/src/parsers/ko-speech.ts`: 앞 인용이 후행 발화동사로 쓴 문장은 다음 인용의 선행 창에서 제외 →
  그 뒤 행동 주체(action) · 없으면 새 근거 **`continuation`(같은 화자가 이어 말함, 신뢰도 0.6 → 3층 재검토 대상)** ·
  발화동사 뒤 `지 않/못/말` 제외 · `(?<!깨)물었다`
- **채점(1층 룰, 과금 0)**: 화자 정확도 61.4 → **62.5%** · 정밀도 90.4 → **93.0%** · explicit 근거 정확도 89.8 → **98.9%**
  (오답 12 → 1). 확신(≥0.65)인데 틀린 대사 13 → 2 — 나머지는 continuation(14/20 정답)으로 내려가 3층이 다시 본다.
  배치 품질(룰) 87.9 → 88.1%(구도 62.8 → 63.3). 기준선 `data/eval/speaker-baseline.json` 갱신
- 남은 explicit 오답 1건(light-novel-01 q017): 단락 첫 문장 "하린이 소리쳤다."가 앞 단락 인용의 태그인데 뒤 인용에 붙음 —
  앞/뒤 어느 인용의 태그인지 문장만으로는 모호해 그대로 둠. 3층 포함 재채점(`--live`, 과금)은 하지 않음

### ㉓ 다자 대화 화자 1층 개선 — 1인칭 서술자 · 단락 넘는 태그 · 주고받기 교대 — SCRIPT-KO-02 후속 (12-15)
- **원인**: 라이트노벨(1인칭 · 한 줄 한 문장 · 태그 없는 주고받기)에서 1층이 대부분 화자를 비워 둠 — 17.9% · 31.0%
- **수정** `ai-script/src/parsers/ko-speech.ts` · `parse-novel.ts`
  - `detectNarrator`: 서술에 "나는/내가" 3회 이상이면 1인칭. 인용 속 호격("서준아")으로 불리고 서술 주어로는 안 나오는
    이름이 하나면 그 이름, 아니면 `'나'`. "나는 소리쳤다" → 서술자(explicit), 마지막 행동 주체가 '나'면 서술자(action)
  - 단락 첫 문장이 화자 태그("하린이 소리쳤다.")이고 앞 단락이 화자 없는(저신뢰) 인용으로 끝나면 그 인용에 붙이고,
    이 단락 인용의 선행 창에서는 뺀다(§㉒에 남았던 explicit 오답 1건 해소)
  - 주고받기: 바로 앞 인용과 사이에 서술이 없으면 직전 화자의 상대(그 이전 다른 화자, 없으면 서술자) — `alternation`(0.5, 3층 재검토)
  - "작게/낮게… 불렀다" 발화동사 추가
- **채점(1층 룰, 과금 0)**: 화자 정확도 62.5 → **71.1%** · 귀속률 67.1 → 78.0% · 정밀도 93.0 → 91.2%.
  implicit 40.9 → 52.6%. light-novel 17.9 → 35.7% · 31.0 → 41.4%. alternation 17/25(68%) — 저신뢰라 LLM 켜면 3층이 다시 본다.
  배치 품질(룰) 88.1 → 88.3%(구도 63.3 → 64.4). 기준선 `data/eval/speaker-baseline.json` 갱신
- 주의: 이름을 못 정한 1인칭 작품은 화자가 `'나'` — 배치기는 한 인물로 다루지만 캐릭터 매핑 목록(이름 필터)에는 안 나온다.
  남은 라이트노벨 오답은 대부분 장면 첫 인용(앞에 기준 화자가 없음)과 3인 이상 교대 — 룰보다 3층 몫

### ㉔ 자동저장 경량화 — 올린 사진을 편집기 상태에도 URL 로 (12-17)
- **원인**: 저장 직전 `replaceDataImages` 가 서버로 보내는 사본만 data URL → 업로드 URL 로 바꿨다. 캔버스 객체·페이지 저장소·
  로컬 초안(`sw-editor-autosave-v1`, `storywork:project:<id>`)은 data URL 을 그대로 들고 있어 ① 로컬 초안이 사진 크기만큼 무겁고
  (2장 ≈ 540KB) ② 업로드 캐시는 메모리라 **새로고침하면 같은 사진을 다시 올렸다**(고아 파일 → 30일 뒤 cron 정리)
- **수정** `apps/web/components/editor/hooks/swap-uploaded-images.ts`: 업로드 성공분(`replacements`)을 페이지 저장소 전 페이지 ·
  로컬 자동저장 초안 · 캔버스 사진 객체(`setSrc`, EditorShell 콜백 `onImagesUploaded`)에 되돌려 쓴다.
  서버가 해상도를 줄였으면 화면 크기(scaled)를 유지하게 scale 보정. 잘라낸(crop) 사진은 캔버스에서는 바꾸지 않음(잘린 영역 어긋남 방지)
- 검증: web 테스트 787(새 10개) · typecheck · lint. **브라우저 실측은 못 함** — 실제 업로드(로그인 + prod Storage 쓰기)가 필요해
  로컬 더미 env 로는 재현 불가. prod 확인은 테스트 사진 업로드가 따르므로 대표 승인 후
- ~~남은 위험: 잘라낸 사진은 캔버스에 data URL 이 남음~~ → §㉖ 에서 해소(+ 해상도가 바뀐 사진 복원 크기 결함 수정)

### ㉕ 청자 → 말풍선 위치 — SCRIPT-KO-02 후속 (12-18)
- **해석**: 만화 관행상 꼬리는 늘 화자를 가리킨다. 그래서 청자는 꼬리 끝이 아니라 **말풍선을 화자의 어느 쪽에 둘지**를 정한다 —
  대화 상대 쪽(둘 사이)에 두면 시선이 화자 → 청자로 이어진다
- **수정** `ai-layout/src/bubble-cost.ts`: 비용 5항 `addresseeSide`(가중치 0.5). 청자 입 위치(여럿이면 평균)가 화자와 가로로 0.05 이상
  떨어져 있을 때, 말풍선 중심이 화자 입에서 반대쪽으로 갈수록 0 → 1(판형 폭 0.25에서 최대). 청자가 없거나 지면에 없으면 0.
  `assignBubblesByCost` 의 대사에 `addressees` 를 받고 단일 장면(slot-assign)·다장면 페이지(compose, 장면별 앵커 키) 양쪽에 연결
- 검증: ai-layout 테스트 283(새 6개) · typecheck · lint. 배치 품질(룰) 88.3% **그대로** — 룰 경로엔 청자가 없어 배치가 바뀌지 않는다
- **효과 미측정**: 청자는 3층 LLM 만 채운다. 코퍼스에 화자 폴백을 돌린 측정이 없어(과금) 실제로 몇 개 말풍선이 옮겨지는지는
  `STORYWORK_LLM=1` 이후 또는 승인된 측정 뒤에 확인

### ㉖ 잘라낸 사진 · 해상도가 바뀐 사진 복원 크기 — 자동저장 경량화 후속 (12-18)
- **조사 결과**: 편집기에는 사진 자르기 기능이 없고(`cropX` 를 쓰는 코드 0) 저장 JSON 도 crop 을 복원하지 않는다 →
  §㉔ "잘라낸 사진" 위험은 이론상의 경우였다. 대신 **실제 결함**을 찾았다: 업로드 때 해상도가 바뀌면
  (서버 긴 변 4096px 축소 · 4MB 초과 시 클라이언트 0.75배 축소) URL 로 바뀐 서버 사본·페이지 저장소·로컬 초안을 다시 열 때
  저장된 `scaleX` 가 새(작은) 원본에 곱해져 **사진이 작게 보였다**
- **수정**
  - `editor-core/src/serialize/fromJson.ts` `imageScaleFor`: 편집기가 저장한 사진(toJson 이 저장 당시 픽셀 width/height 기록)인데
    불러온 파일 해상도가 다르면 저장 당시 화면 크기가 되게 scale 보정. 픽셀 크기가 없는 레이어(자동 배치 포즈 — `scaleX:1` +
    슬롯 크기)는 그대로(일반 보정을 쓰면 포즈가 슬롯 비율로 늘어나므로 조건을 좁힘)
  - `swap-uploaded-images.ts`: 잘라낸 사진도 건너뛰지 않고 교체 전후 원본 크기 비율로 crop 좌표·크기 환산(방어적 — 자르기 기능이 생길 때 대비)
- 검증: editor-core 125 · web 788 테스트 · typecheck · lint. 브라우저 실측은 §㉔ 와 같은 이유로 못 함(실제 업로드 필요)

### ㉗ 저장 인증을 getClaims 로 — 남은 Auth 서버 왕복 1회 제거 (12-19)
- 확인: prod Supabase JWKS = ES256(EC) 1개, 실제 로그인 토큰 헤더 `alg=ES256` + `kid` (Aside 로 헤더만 읽음, 토큰 값 비출력)
  → `getClaims()` 가 JWKS(캐시)로 **로컬 검증**, Auth 서버 왕복 없음. 대칭 키 토큰이면 내부에서 `getUser` 로 폴백
- 적용: `/api/projects/save` 만(자동저장이 가장 자주 부르는 경로). 나머지 `/api/projects/*` 4개는 `getUser` 유지
- 트레이드오프: 로그아웃·세션 취소가 토큰 만료(기본 1시간)까지 저장 라우트에 반영되지 않음. 탈퇴자는 `guardDeletedUser`(DB)가 그대로 막음
- `__tests__/middleware.test.ts` 감사가 `getUser`·`getClaims` 둘 다 인정. 검증: web 789 테스트(새 401 테스트 1) · typecheck · lint

### ㉘ 화자 1층 잔여 — 인용 뒤 같은 줄 행동 · 앞 단락 서술 · 뒤에서 채우는 주고받기 — SCRIPT-KO-02 후속 (12-19)
- **원인 분석**: 무귀속 61건 대부분은 이름 태그가 없는 게 아니라 단서를 안 쓰던 것 —
  ① `"학생, 아직도 여기 다녀?" 할머니가 웃었다.` 처럼 인용 **바로 뒤 같은 줄** 행동 주체 ② 앞 단락이 서술로 끝나고 인용으로 시작하는 단락
  ③ 뒤 인용의 화자는 정해졌는데 앞 인용이 비어 있는 주고받기
- **수정** `ai-script/src/parsers/ko-speech.ts` · `parse-novel.ts`
  - 같은 줄 뒤 첫 문장의 행동 주체 → `action`. 줄바꿈 뒤 문장은 듣는 쪽 반응일 때가 많아 제외(`"물러나 있어."` ⏎ `나는 발이 움직이지 않았다.`),
    "더 묻지 않았다"·"말이 없었다" 같은 침묵 반응도 제외(유일한 회귀 1건을 이것으로 해소)
  - 단락 첫 인용 앞·뒤 서술이 모두 없으면 앞 단락 **마지막 문장**의 행동 주체 → `action`
  - `backfillAlternation`: 화자 없는 인용 바로 뒤 인용의 화자가 정해지면 앞 인용은 그 상대(앞쪽 마지막 다른 화자, 없으면 서술자) → `alternation`(0.5)
- **채점(1층 룰, 과금 0)**: 화자 정확도 71.1 → **76.2%**(197 → 211/277) · 귀속률 78.0 → 82.7% · 정밀도 91.2 → **92.1%** ·
  action 근거 95.1 → 96.2%(58 → 76건). **기준선 대비 새로 틀린 대사 0건**, 고쳐진 대사 14건. daily-novel 5편 83~100%.
  light-novel 35.7/41.4 → 35.7/44.8% — 남은 오답은 이름 없는 첫 등장("검은 코트를 입은 남자")·3인 교대로 3층 몫.
  기준선 `data/eval/speaker-baseline.json` 갱신
- 배치 품질(룰) 88.3 → 88.2%(구도 64.4 → 63.7%, 화자가 더 많이 정해지며 배치가 달라짐) · 채택률·대사 보존 100% 유지

### ㉙ 성능 후속 3건 — Speed Insights · admin 폰트 · 로그인 next 오픈 리다이렉트 (12-19)
- **prod Speed Insights 실측: 못 함** — Vercel 대시보드(Aside, 읽기만) 기준 web 최근 7일 데이터 없음. 무료 등급은 보관 7일뿐이고
  "free 프로젝트 수집 12-21 까지 일시 중지" 공지. Plus 업그레이드는 유료라 하지 않음 → **12-21 재개 후 7일 쌓인 뒤 재확인**(PERF-WEB-04)
- **admin 폰트 조각화: 하지 않기로 결론** — admin 화면 문구 한글 577자 → UI 조각 141KB(현재 KS X 서브셋 518KB).
  로그인처럼 UI 문구만 있는 화면은 518→141KB 이지만, DB 내용(리소스·태그·문의·사용자)이 나오는 화면은 KS X 조각(≈400KB)까지
  받아 541KB + 요청 1회로 오히려 늘어난다. 운영자 소수·데스크톱·preload 꺼짐·swap 이라 이득이 작다
- **보안 결함 수정(기존 결함)**: 로그인 후 이동 `?next=` 검증이 앞 글자(`/`, `//`)만 봐서 `next=/%5Cevil.com`(백슬래시)·
  `%2F%09%2Fevil.com`(탭)·`/.//evil.com` 이 **외부 사이트로 리다이렉트**됐다 — 브라우저가 `\` 를 `/` 로 바꾸고 탭·줄바꿈을 지움(Node URL 로 재현).
  web `lib/safe-next-path.ts` `sanitizeNextPath`: WHATWG URL 로 풀어 같은 사이트인지 확인 + 정규화 결과가 `//` 면 차단.
  web 로그인·회원가입·**OAuth 콜백**(`auth/callback/route.ts`, 통일) · admin 로그인(`src/lib/safe-next-path.ts`, 앱 간 import 금지라 복제) 적용
- 검증: web 792 · admin 391 테스트(새 우회 경로 테스트) · typecheck · lint. 실제 로그인 리다이렉트 브라우저 확인은 비밀번호 입력이 필요해 못 함

### ㉚ 플랫폼별 웹툰 업로드 프리셋 (12-19)
- **공식 규격 확인**(Aside, 읽기만):
  네이버 고객센터 「도전만화 등록 방법」 — 가로 690px 만 · 세로 제한 없음 · 파일당 5MB · 합계 50MB · jpg·gif 만.
  카카오페이지 파트너 가이드 「이미지 상품 등록」 — 권장 720×1100 · 세로 4200px 초과 시 업로드 실패 · 개별 5MB · jpg·jpeg·png
  (원본 URL 접속 불가, 색인된 공식 본문 기준). **카카오웹툰은 공개 규격 없음** → 프리셋 없음. 제3자 도구의 "네이버 세로 1280" 은 공식 아님
- **구현**: 다운로드 메뉴(데스크톱·모바일)에 "플랫폼 업로드용" — 네이버 도전만화(690 · 한 장 1280 · JPG · 5MB, 합계 50MB 넘으면 경고) ·
  카카오페이지(720 · 1100 · JPG · 5MB). 판형 폭이 다르면 업로드 폭으로 배율 조정(690 판형 → 카카오 720 은 약 4% 확대),
  높이 상한은 출력 px 가 넘지 않게 판형 단위로 내림 환산. `editor-export` `exportWebtoon` `maxFileBytes` 추가(jpeg/webp 만,
  넘으면 품질 0.1씩 최저 0.5까지 재인코딩, 그래도 넘으면 그대로 두고 web 이 경고 토스트). 규격 정의는 `webtoonExport.ts`
  `WEBTOON_PLATFORM_PRESETS` 한 곳
- 검증: editor-export 62(용량 상한 3 신규, node-canvas 실 JPEG) · web 797(프리셋 5 신규) · typecheck · lint.
  **화면 확인 못 함** — 웹툰 판형 생성이 아직 막혀 있어(px 400) prod 에 메뉴를 열 웹툰 작품이 없다. 웹툰 개방 때 실제 업로드로 확인 필요

### ㉛ LAYOUT-06 구도 균형 — 전경 묶음 재중앙화 (12-20)
- **진단**: 구도 균형 63.7% 는 인물 수로 갈렸다 — 인물 0명(wide 캡션 페이지 57쪽) 36.7%(캡션이 격자 왼쪽 열·하단으로 밀림:
  빈 `pose-small` 얼굴 영역·빈 `bubble` 슬롯이 가운데 후보를 막고 얼굴 회피 축소가 동률이면 왼쪽) · 인물 1명(57쪽) 44.1%
  (1on1 `pose-left` 칸만 참) · 인물 2명(109쪽) 88.1%
- **수정**: `ai-layout/src/recenter.ts` `recenterForeground` — compose 끝에서 배경 뺀 전경을 **묶음째** 평행이동해 무게중심을
  가운데로. 상대 배치 보존 → 겹침·얼굴 가림·읽기 순서·화자 근접 불변, 수용량 경로 무변경 → 페이지 수 불변.
  **레이어별 안전선 보호**(이동으로 safeMm 밖에 새로 나가지 않음 — 묶음 여백 규칙은 말풍선을 재단선 2mm 까지 밀어 폐기).
  인쇄만: 가로 모든 페이지 · 세로 인물 없는 페이지만(인물 페이지 세로 이동은 92.8% 까지 오르지만 대화 페이지가 위 5mm·아래 29mm 로
  붙어 보기 나빠 채택 안 함). 웹툰은 종전 LAYOUT-07 그대로(측정 바이트 동일)
- **결과**: 구도 균형 63.7 → **86.4%** · 종합 88.2 → 92.8% · 인물 0명 → 100% · 인물 1명 → 69.5% · 페이지 223·채택률·대사 보존·
  시선 흐름·얼굴 가림 100% 불변 · 안전선 밖 텍스트 0. 리포트·전후 그림 `docs/eval/layout-quality-2026-12-20.md`
- 검증: ai-layout 289(재중앙화 5 + 서술 페이지 회귀 가드 1 — 변경 전 코드에서 실패 확인) · 의존 패키지 typecheck·lint·test

### ㉜ FOLLOWUP-18 다시 연 작품의 글자·말풍선 복원 (12-20)
- **결함(기존, prod 재현)**: `editor-core/src/serialize/fromJson.ts` 가 이미지가 아닌 레이어를 **전부 Rect** 로 복원했다 —
  저장한 작품을 다시 열거나 새로고침·자동 배치 페이지를 열면 텍스트·캡션·말풍선의 **글자가 사라지고 글자색으로 칠한 사각형**만
  남았다(텍스트 복원 경로가 처음부터 없었다). prod 편집기에 시험 작품을 localStorage 로 넣어 화면으로 확인(백업·복원)
- **수정**: 허용 목록 type(textbox·i-text·text·rect·circle·ellipse·triangle·line·polyline·polygon·path·group, 그룹 안 사진)은
  저장된 fabric 속성 그대로 `util.enlivenObjects` 로 되살린다 — 글꼴·자간·줄간격·정렬·부분 서식(styles)·그림자·그라데이션·
  둥근 모서리·점선·합성 방식·그룹 자식. 위치는 mm 정본, 사각형·텍스트 상자 너비는 mm(자동 배치 레이어는 px 너비가 없다),
  자동 배치 텍스트는 한글 음절 줄바꿈. 모르는 type·그룹 안 모르는 자식은 종전처럼 Rect. 원형 키(`__proto__` 등) 제거,
  그룹 안 사진은 익명 CORS. `toJson` 에 커스텀 속성 보존 목록 `PRESERVED_CUSTOM_PROPS`(`_bubbleMeta` — 다시 연 말풍선을 말풍선으로 인식)
- 결과: 왕복 후 fabric 속성 차이 0(이전: 텍스트 21개 속성 유실)
- **남은 것(별도 결정)**: ① 자동 배치 글자 크기 단위 — compose·PDF 는 pt(14), 편집기 캔버스는 px(@300dpi)로 읽어 화면에서 약 1/4 크기.
  단위 통일은 기존 작품 해석이 바뀌는 결정 ② 다시 연 말풍선의 화자 꼬리 추적 재연결 ③ `cmykFill` 은 아직 쓰는 코드 없음
- 검증: editor-core 133(복원 8 — 변경 전 코드에서 4 실패 확인) · 의존 패키지 typecheck·lint·test 79/79

### ㉝ FOLLOWUP-14·61 정비 — admin 부팅 env 검증 · src 산출물 검사 (12-20)
- **FOLLOWUP-14**: web 은 FOLLOWUP-70-5 로 이미 부팅 검증. admin `src/env.ts` 는 어디서도 import 되지 않아 **검증이 한 번도 안 돌았다**.
  `apps/admin/instrumentation.ts` 추가(Node 런타임만) + preview 제외 + 2FA 제거 후 읽는 코드가 없는 `ADMIN_JWT_SECRET`(32자 이상) 필수 해제 —
  안 쓰는 변수 하나로 관리자 콘솔이 멈추지 않게. Vercel admin production 에 필수 6개 변수 존재 확인(이름만, 값 미열람). 머지 후 admin prod 부팅 확인 필요
- **FOLLOWUP-61**: 로컬에 5월 5일 산출물 `packages/shared-schema/src/editor/v1.{js,js.map,d.ts,d.ts.map}` 가 남아 있었고,
  vitest 가 `import './editor/v1.js'` 를 그 파일로 풀어 **웹툰 `unit` 을 지우는 옛 스키마로 로컬 테스트가 돌았다**(CI 는 정상 — gitignore 라 없음).
  `scripts/check-src-artifacts.mjs`(같은 이름 .ts/.tsx 옆 .js·.d.ts 산출물 → 실패, 지우지 않고 목록만) 를 turbo lint·typecheck·test 앞 루트 태스크로 연결.
  산출물을 치운 상태의 전체 검증 80/80 통과(이전 로컬 결과가 실패를 가리진 않았음)

## 2. 🔴 대표님 액션 (잔여)

| # | 액션 | 비고 |
|---|---|---|
| 1 | **`STORYWORK_LLM=1` 켜기 결정** | = 과금 시작($50 한도 내). 실측 1건당 장면 메타 ≈ $0.021 + 화자 폴백 ≈ $0.014 = **≈ $0.035**. 켜는 법: Vercel prod env 추가 후 재배포 |
| 1-c | **화자 평가셋 휴먼 검수** | `data/eval/speaker/*.json` 277개 — 확인 후 `reviewed:true`. 그 전 정확도 수치는 잠정 |
| 1-a | ~~모델 교체 코드 대응~~ | ✅ PR #40 — `STORYWORK_LLM_MODEL=claude-haiku-5-5`(+ 화자만 `STORYWORK_LLM_SPEAKER_MODEL`)로 전환 가능. Haiku 화자 86.3% vs Sonnet 89.5% |
| 1-b | ~~모델 교체 결정~~ | ✅ 2026-12-10 대표님 확정: **`claude-haiku-5-5`** (화자 86.3% vs Sonnet 89.5%, 대본당 ≈ $0.0014~0.002, R2~R4 측정도 Haiku — §㉑). **남은 것: Vercel prod env `STORYWORK_LLM_MODEL=claude-haiku-5-5` 등록(외부 설정, 승인 후)** — `STORYWORK_LLM=1`(2번 항목 결정)과 함께 켜야 효과 |
| 2 | 웹툰 프리셋 시드 | `set -a; source .env.local; set +a; pnpm tsx scripts/seed-formats.ts` — prod DB 쓰기, 없는 행만 생성. **프리셋은 `isActive:false` 로 들어가 웹툰 모드를 열지 않음** |
| 3 | PERF-ADMIN-03 인증 저장 | `pnpm perf:admin:save-auth --env prod` (headed 브라우저 로그인) |
| 4 | prod 한글 PDF 육안 확인 | 편집기에서 publish 1회 |
| 5 | 웹툰 모드 개방 결정 | 11-16 핸드오프 §3 참조 |
| 6 | FOLLOWUP-71 prod 17행 삭제 | 데이터 삭제 = 휴먼 게이트 |
| 7 | prod `DATABASE_URL` 에 `connection_limit` 명시 여부 | 권고 `3` — 처리량 손해 없이 Supabase 풀러 한도 절약(§⑱). Vercel env 변경 |
| 9 | 사진 경로 prod 실측 | 테스트 사진 1장 업로드 → 저장 → 새로고침 후 재업로드 없음·초안 크기 확인(§㉔) → 테스트 사진·작품 삭제. Storage 쓰기·삭제라 승인 후 |
| 10 | main 브랜치 보호(M0-05) | CI 는 가동 중이나 GitHub 브랜치 보호 미설정(API 404). 저장소 설정 변경 |
| 8 | 중복 작품 정리 | prod 작품 4개가 한 사용자·같은 제목 — 불러온 작품 저장 시 새 작품이 생기던 버그(§⑱, #59 수정)의 흔적으로 보임. 삭제 = 휴먼 게이트 |

## 3. 다음 코드 큐 (2026-12-18 정리)

**완료 요약**: CONTI-01(#29·#62·#63) · AI-ACT-03(#31·#32) · SCRIPT-KO-02(#34·#35·#66·#67) · PERF-WEB-05 · prod 장애 2건(#38·#39) ·
감정 결함(#42) · 비로그인 안내(#44) · 매핑 화자(#46) · 콘티 카드(#48) · 모바일 진행 표시(#50) · M9-04 와 저장 경로 후속(#52~#61, #68)

**키·결정 없이 바로 가능**
- ✅ ~~청자 → 말풍선 위치~~ (§㉕) — 꼬리는 화자, 말풍선은 청자 쪽. 효과 측정은 LLM 활성 후
- ✅ ~~화자 1층 잔여~~ (§㉘) — 1층 화자 71.1 → 76.2%. 남은 라이트노벨 오답(이름 없는 첫 등장·3인 교대)은 3층 몫
- ✅ ~~잘라낸 사진의 data URL~~ (§㉖) — 해상도가 바뀐 사진 복원 크기 결함도 함께 수정
- ✅ ~~남은 인증 1회 `getClaims`~~ (§㉗) — ES256 확인, 저장 라우트 적용
- ✅ ~~성능 후속~~ (§㉙) — admin 폰트 조각화는 안 하기로 · 로그인 `next` 오픈 리다이렉트 수정. ⏸ Speed Insights 는 12-21 수집 재개 + 7일 뒤
- ✅ ~~플랫폼별 웹툰 분할 높이 프리셋~~ (§㉚) — 네이버 도전만화·카카오페이지. 화면·실업로드 확인은 웹툰 개방 때

- ✅ ~~LAYOUT-06 구도 균형~~ (§㉛) — 63.7 → 86.4%. 잔여(인물 1명 페이지·대사 밀도)는 실사용 로그 후
- ✅ ~~FOLLOWUP-18~~ (§㉜) — 다시 연 작품의 글자·말풍선이 사각형으로 바뀌던 결함 수정. 🟢 후속: 자동 배치 글자 크기 단위(pt↔px) 통일 결정

**결정·외부 설정 대기 (🚦)**
- 🚦 `STORYWORK_LLM=1` + `STORYWORK_LLM_MODEL=claude-haiku-5-5` — 켜면 샷 라벨·R2~R4·3층 화자/청자가 prod 에서 동작
- 🚦 Preview 배포 env(Supabase) · `connection_limit=3` · main 브랜치 보호
- 🚦 AI-ACT-01 실 임베딩(Voyage/OpenAI 키) · Inngest 비동기(prod 키) · onnxruntime-node(BUBBLE-02) · Upstash(SEC-RATE-01)
- ⏸ M7 결제 · COMMS · COMMERCE-EXT · LEGAL-OPS 잔여 3 — 결제·법무 = 휴먼 게이트

## 4. 환경/함정 노트 (신규 ★)

- ★ **로컬 포트 3000 은 다른 프로젝트(Storige vite)가 쓰고 있을 수 있다** — apps/web `start` 는 `--port 3000`
  하드코딩이라 PORT env 무시. 로컬 prod 검증은 preview 구성 `web-prod-dummy`(더미 env · 3100, `.claude/launch.json`).
  단 `scripts/visual-regression.ts` 는 3000 고정이라 로컬 시각 회귀는 3000 이 비어 있어야 한다
  남의 프로세스는 건드리지 말 것(첫 시도의 HTTP 200 은 Storige 서버였음)
- ★ **web 단독 빌드 전 전체 `pnpm build`** — editor-export dist 가 오래되면 `createStoreZip` 누락으로 빌드 실패
- ★ **`pnpm add` 는 lockfile 을 재해석해 무관한 의존성을 올린다** — 루트 devDep 추가 후 zod 가 올라갔다.
  추가 후 `git diff pnpm-lock.yaml` 로 의도 밖 변경 확인
- ★ **Lighthouse performance 는 공용 러너에서 ±25 흔들린다** — 정밀 추적은 로컬 실측(PERF-WEB-05)으로
- ★ 셸은 zsh — `PIPESTATUS` 없음, `--include=*.ts` 는 따옴표 필요
- ★ 클립보드로 키를 붙일 때 다른 텍스트가 들어간 전례 — 등록 명령은 `sk-ant-` 접두 검사 후 쓰기
- ★ **Claude Code 세션 env 의 `ANTHROPIC_BASE_URL` 은 `/v1` 이 없다** — `@ai-sdk/anthropic` 은 이 변수를 기본 baseURL 로
  읽고 `/v1` 을 기대해 404. `pnpm llm:cost` 는 무시하도록 처리됨. 다른 경로에서 로컬 실호출할 때는 `unset ANTHROPIC_BASE_URL`
- ★ **화면 폰트는 조각(unicode-range)** — 화면 문구를 크게 바꾸면 `python3 scripts/split-pretendard-web.py` 재실행.
  렌더 중 `useSearchParams()` 는 페이지를 클라이언트 렌더로 넘긴다(정적 HTML 에서 내용이 빠짐) — 이벤트 시점에 읽을 것
- ★ **로컬 Node 는 `require(esm)` 를 허용해 Vercel 런타임과 다르다** — ESM 패키지를 next externals 로 빼지 말 것.
  CI `check-route-modules.cjs` 가 막는다
- ★ **CSS 글꼴 이름은 대소문자 무시** — next/font 변수 이름이 @font-face 이름이 된다(`pretendard` ≡ `Pretendard`)
- ★ **prod 화면 점검은 Aside** — 대표님이 Aside 에서 로그인한 뒤로는 REPL 탭도 로그인 상태다. 비로그인 화면은 앱 내장 브라우저
  (로그인 정보 없음)나 쿠키 없는 curl 로 확인. 로그인 흐름은 대표님이 로그인한 탭에 `attachBrowserTab`.
  긴 캡처는 `aside repl --json` 으로 받아야 출력이 안 잘린다
- ★ **라이브 LLM 측정은 과금** — `pnpm llm:cost` 는 `--live` 없이는 호출하지 않는다. 실행 전 대표 승인
- ★ **fabric v6 직렬화 type 은 클래스 이름(`Image` · `Rect`)이고, 실행 중 객체의 `.type` 은 소문자(`image`)다** —
  저장된 JSON 을 읽는 코드는 대소문자 무시로 비교할 것(PR #55)
- ★ **Aside 로 prod 편집기를 테스트하면 localStorage 에 흔적이 남는다** — 초안은 `sw-editor-autosave-v1` 말고도
  `storywork:project:<id>` · `storywork:project-index` 에 저장된다. 테스트 전 localStorage **전체**를 백업하고 끝나면 통째로 되돌릴 것.
  스크립트가 중간에 죽어도 복원되게 `try/finally` 로
- ★ Aside REPL: `page` 는 `openTab` 전엔 null · `addInitScript` 없음. fabric 인스턴스는 React fiber 를 따라가 `_fabricCanvas` 로 찾는다
