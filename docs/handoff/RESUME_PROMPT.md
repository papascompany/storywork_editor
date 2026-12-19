# 새 세션 시작 프롬프트 (2026-12-18 갱신 — PR #1~#68 · SCRIPT-KO-02 후속 · 저장 경로 후속 · 자동저장 경량화 반영)

> 새 Claude Code 세션을 열 때 **"🚀 프롬프트" 섹션부터 끝까지 그대로 복사 붙여넣기** 하세요.
> 이 파일은 세션 마무리 때마다 갱신됩니다 — 상단 날짜로 최신 여부 확인.

---

## 🚀 프롬프트 (이 줄 아래부터 끝까지 복사)

안녕하세요. **StoryWork**(PNG 1,260장 자산 기반 fabric.js v6 스토리보드 편집기) 개발을 이어서 진행합니다.

### 📁 프로젝트 위치 + 시작 순서 (고정)

```
/Users/yohan/Developer/claude/storywork
```

1. **로컬 상태부터 확인 (pull 전)** — 이 저장소는 원래 로컬에서 작업해 왔고, 2026-11-05~19 작업만
   **클라우드 세션**(브랜치 `claude/sharp-einstein-3ob2c6` → PR #1~#25 rebase 머지)에서 했다.
   로컬에 08월 이후 push 안 한 커밋·미커밋 변경이 남아 있을 수 있다:
   ```bash
   git status -sb
   git fetch origin && git log --oneline origin/main..HEAD
   ```
   - 미커밋 변경 → 지우지 말고 사용자에게 확인 후 커밋 또는 `git stash`
   - push 안 한 커밋 → pull 시 merge 가 생긴다. 내용 확인 후 사용자와 정리 방식 결정(rebase·force push 임의 금지)
   - 둘 다 비었으면 → `git checkout main && git pull`
2. `pnpm install` → 디스크 확인(`df -h /System/Volumes/Data`, 98%+ 면 **병렬 pnpm 절대 금지**·`turbo --concurrency=1`).
   원격 `claude/*` 브랜치는 머지 완료 — 지워도 됨. `data/poses/raw/`·`.env.local` 은 gitignored 라 pull 영향 없음
3. 문서 읽기 (이 순서, 핵심만):
   - `CLAUDE.md` — 프로젝트 SSOT (도메인·스택·모듈 규칙·마일스톤)
   - `docs/handoff/SESSION_HANDOFF_2026-11-28.md` — **최신 핸드오프: 완료 내역·미완 액션·함정**
     (직전 `SESSION_HANDOFF_2026-11-16.md` · 이전 누적 함정은 `SESSION_HANDOFF_2026-08-08.md` §5)
   - `docs/architecture/roadmap.md` — 작업 큐 (SW-BIZ (A) · MODE 섹션이 최신)
   - (시각 요약) `docs/reports/2026-12-18_progress_dashboard.html` · `docs/plan.html#status` — 브라우저로 열기
4. `git log --oneline -10` — 내가 만들지 않은 변경은 사용자 작업으로 보존

### ✅ 현재 상태 (2026-12-18 · PR #1~#68 머지 시점)

- **prod LLM 모델 Haiku 5.5 확정(PR #65)** — 켤 때 `STORYWORK_LLM_MODEL=claude-haiku-5-5` 를 `STORYWORK_LLM=1` 과 함께 등록
- **화자 1층 explicit 오귀속 12→1건(PR #66)** — 발화 문장 재사용 차단 · 새 근거 `continuation`(0.6) · 부정형·"깨물었다" 오탐 제외
- **다자 대화 화자 1층(PR #67)** — 1인칭 서술자 `detectNarrator` · 단락 넘는 화자 태그 · 주고받기 `alternation`(0.5).
  1층 화자 정확도 61.4 → **71.1%**(정밀도 91.2%) · light-novel 17.9/31.0 → 35.7/41.4% · 배치 품질(룰) 87.9 → 88.3%
- **자동저장 경량화(PR #68)** — 저장 중 올린 사진을 캔버스·페이지 저장소·로컬 초안에도 URL 로(새로고침 후 재업로드 없음).
  잘라낸 사진은 캔버스에서 제외. **prod 실측은 테스트 사진 업로드가 필요해 승인 대기**
- roadmap 163/221(73.8%) · M9 4/4 종결 · 완료됐는데 미체크였던 FOLLOWUP-05·08 · MKT-07 체크(12-18). M0-05 는 브랜치 보호만 남음

- **prod 장애 2건 수정(PR #38 · #39)** — 대본→콘티·PDF 출판 500(ai-script ESM require) · 랜딩 2MB 원본 폰트(이름 충돌).
  Aside 브라우저로 prod 직접 점검 → 보고 https://claude.ai/artifact/1buttjX7kH3xBza962kzKZ
- **Haiku 5.5 대응(PR #40)** — temperature 모델별 처리 · 관용 파싱. 전환은 env, 기본 sonnet-4-6
- **룰 감정 분류 결함 수정(PR #42)** — 85% "놀람" → 0. 감정이 분명한 어간만
- **비로그인 import 안내(PR #44)** — 대본 가져오기 첫 화면에 로그인 안내 + 입력 대본 보존(로그인 후 복원)
- **캐릭터 매핑 화자 누락 수정(PR #46)** — 매핑 목록을 콘티 분석 결과에서(지문 속 화자 포함). 분석은 판형 확인 → 매핑에서 1회
- **콘티 카드 중복 문장 수정(PR #48)** — 대사를 그대로 자른 룰 요약은 카드에서 숨김(LLM 요약은 표시)
- **모바일 진행 표시 수정(PR #50)** — 640px 미만은 현재 단계만 라벨, 360px 넘침·라벨 줄바꿈 해소(데스크톱 동일)
- **M9-04 저장 벤치(PR #52)** — 동시 편집 100, 평시 p95 71ms · 오류 0. 리포트 `docs/audit/2026-12-08_m9-04-save-bench.md`
- **저장 4.5MB 한도 대응(PR #53)** — 저장 전 크기 확인·경고·차단 + 드롭 사진 2400px 축소
- **사진 Storage 업로드(PR #54, ADR-0020)** — 공개 버킷 `user-images`(prod 생성 완료) · 작품엔 URL 만. 저장 요청 수 MB → 수 KB
- **사진 복원 검은 사각형 수정(PR #55)** — fromJson 이 `type:'Image'` 를 못 알아보던 문제. 기존 작품 피해 없음
- **사진 후속(PR #57)** — 업로드 용량 한도(무료 100MB) · 고아 사진 정리 cron(30일 유예) · 탈퇴 cron 의 출판 PDF 파기
- **M9-04 후속(PR #58·#59)** — 몰림 병목은 DB 풀이 아닌 Node CPU · 증분 저장(몰림 처리량 40→166건/초) · 불러온 작품 저장 시 새 작품이 생기던 버그 수정
- **저장 인증 왕복 3→1회(PR #61)** — `/api/projects/*` 는 라우트가 스스로 인증(미들웨어 생략). 새 라우트 규칙은 핸드오프 §⑲ ★
- **CONTI-01 후속(PR #62·#63)** — 콘티 카드 샷 라벨(LLM 활성 시 표시) · LLM 장면 메타로 R2~R4 첫 발화, 배치 품질 87.9→90.6%(Haiku 5.5, `pnpm adoption:llm` 캐시 재생 과금 0)
- ESM 수정 prod 재확인(12-02): 해당 6개 라우트 401(500 아님) · 머지 뒤 `ERR_REQUIRE_ESM` 0건

- **PERF-WEB-05** — 공개 6페이지 Lighthouse perf 전부 99. Pretendard 를 4단 조각(unicode-range)으로 나눠 화면 문구 조각(168KB)만 먼저 받고,
  로그인 폼은 정적 HTML 에 들어가게(`useSearchParams` 제거). 화면 문구를 크게 바꾸면 `python3 scripts/split-pretendard-web.py`

- **SCRIPT-KO-02 화자·청자(PR #34·#35)** — 평가셋 `data/eval/speaker/` 277개(휴먼 검수 전) + 1층 근거·신뢰도 +
  3층 Claude 폴백(저신뢰 대사만, 청자 판정). 화자 정확도 61.4% → **89.5%**, 청자 완전일치 73.6%. `pnpm speaker:eval`

- **AI-ACT-03 분석비 실측(PR #31·#32)** — 프롬프트 캐싱 실적용(주석만 있고 코드엔 없었음) · 사용량·분석비를
  `SceneDoc.meta.llmUsage`·`llmCostUsd` 에 기록 · `pnpm llm:cost`(기본 dry-run, `--live` 만 과금) · 모델 스위치
  `STORYWORK_LLM_MODEL`. **실측: 대본 1건당 평균 $0.0206**(코퍼스 21편, sonnet-4-6, 캐시 매 호출 적중) — `data/eval/llm-cost-baseline.json`

- **CONTI-01 장면 메타(PR #29)** — LLM 컨텍스트 확대 · view · 샷사이즈 규칙 · 묶음 병렬+타임아웃 ·
  `SceneDoc.meta.sceneMeta` 영속화 · 콘티 힌트로 확정 단계 LLM 재호출 차단. 로컬 실호출로 cameraAngle 217/217 부여 확인
  (prod 는 `STORYWORK_LLM` 꺼짐)

- **M9-01 Lighthouse 회귀 게이트(PR #27)** — CI 에서 공개 6페이지 하한 검사. perf 는 러너 노이즈로 거친 하한
  (min(baseline,90)−25, 3회 중간값). 점수를 올리면 `pnpm lighthouse:baseline` 으로 예산 갱신 커밋
- **Anthropic 키 등록 완료(11-28)** — `ANTHROPIC_API_KEY` 로컬 3곳 + Vercel prod. Console `storywork` 워크스페이스 월 $50.
  `AI_GATEWAY_API_KEY` 불필요(코드가 ANTHROPIC 키 직접 지원). **`STORYWORK_LLM` 은 꺼져 있음 — 켜기 = 과금 시작, 대표 결정**
- `pnpm.overrides.zod = 4.4.2` 고정(lighthouse 추가 시 zod 상향으로 web 타입 깨진 전례)
- 원격 `claude/eager-johnson-6rmo0m` · `claude/heuristic-dubinsky-735b19` 와 `stash@{0}` 는 대표 결정으로 보존

- main = prod(원격 기준 — 로컬 워킹트리는 위 1번으로 확인). 시작 시 `gh run list --branch main --limit 1` 로 최종 HEAD CI 확인
- **웹툰 트랙 코드 완료** — MODE-01~06 · LAYOUT-07/08. 이미지 내보내기(시퀀스 ZIP · 롱 이미지),
  화면 스크롤 품질 지표(`pnpm adoption:webtoon`), 인물 없는 세그먼트 중앙 정렬, 세그먼트당 말풍선 4.
  **웹툰 모드는 아직 닫혀 있다** — 개방은 대표님 결정(아래 액션 표 "신규")
- **서술 손실 버그 2건 수정**(SCRIPT-KO-05/06) — 200자 초과 서술 잘림 + 대사 섞인 단락의 행동 묘사
  전량 폐기(코퍼스 18.5%). 원고 글자가 배치에 돌아왔다
- **측정**: POD 223p · 채택률/대사 보존 100% · 품질 87.9% / 웹툰 264seg · 스크롤 종합 95.4%
- CI 액션 Node 24(checkout v7 · setup-node v7 · pnpm/action-setup v6) + Playwright apt 장애 폴백
- `.nvmrc` v24 · Playwright 1.64.1 · CI 러너 ubuntu-latest(26.04) · ESLint 의존성 매트릭스 룰 실동작(FOLLOWUP-01)
- 시각 회귀가 실제 화면을 비교(더미 env) · admin 웹폰트 실적용 + FCP −42% · web 폰트 preload 제거 · 쿠키 동의(분석 도구 켜질 때 노출)
- M9-03 PDF 이미지 SSRF 차단 · M9-02 키보드 E2E 5종(CI) + 단축키/포커스/복제 선택 버그 수정
- **M9-02 잔여 종결(11-19)**: 직접 구현 모달 5종 포커스 복귀 + Tab 트랩(`apps/web/lib/use-modal-focus.ts`, PR #23) ·
  RightPanel 은 사용자가 고른 탭 유지 — 선택 변경 시 자동 전환 제거(대표 결정, PR #24)
- 포즈 자산 수치 정본(ADR-0019): raw 1,260 · 태깅 대상 1,243 · 사이드카 1,058 · prod 1,262

### 🔴 대표님 액션 — 세션 시작 시 진행 여부부터 물을 것

1. ~~AI 키 등록~~ — ✅ 2026-11-28 `ANTHROPIC_API_KEY` 등록 완료
2. **`STORYWORK_LLM=1` 켜기 결정** — = 과금 시작(워크스페이스 한도 $50, 실측 1건당 ≈ $0.02 → 월 ≈ 2,400건).
   **모델은 Haiku 5.5 로 확정(2026-12-10)** — 켤 때 Vercel prod env 에 `STORYWORK_LLM_MODEL=claude-haiku-5-5` 도 함께 등록(코드 대응은 PR #40 완료).
   비용 재확인이 필요하면 `pnpm llm:cost -- --live --model claude-haiku-5-5`
3. **PERF-ADMIN-03 인증 저장** — `pnpm perf:admin:save-auth --env prod` (비번은 어시 취급 불가)
4. **prod 한글 PDF 육안 확인** — 편집기에서 publish 1회
5. **웹툰 프리셋 시드 재실행** — prod DB 쓰기(없는 행만 생성). 프리셋은 `isActive:false` 로 들어감 → 개방은 6번:
   ```bash
   set -a; source .env.local; set +a; pnpm tsx scripts/seed-formats.ts
   ```
6. **웹툰 모드 개방 결정** — 코드 준비 완료. 개방 = ① 모달 "준비 중" 해제 ② 서버 px 가드 해제
   (`projects/save` · `script/full-pipeline` · `script/compose`) ③ prod 프리셋 isActive(5번 시드 후).
   main 머지 = prod 배포
7. **FOLLOWUP-71 prod `중복` 17행 삭제** — 코드는 PR #8 로 완료, 데이터 삭제만 남음(휴먼 게이트)
8. **prod `DATABASE_URL` `connection_limit=3`** · **중복 작품 4개 정리** — 핸드오프 §2 7·8
9. **사진 경로 prod 실측**(테스트 사진 업로드 → 확인 → 삭제) · **main 브랜치 보호(M0-05)** — 핸드오프 §2 9·10

> 어시스턴트는 prod DB 변경 CLI(권한 분류기 차단)·키 발급·비밀번호·결제를 수행할 수 없음.
> 세션 시작 시 `.env.local` 키 존재 여부만 확인(값 출력 금지).

### 🎯 다음 코드 큐 — 키 없이 바로 착수 가능 (상세는 핸드오프 §3)

- ⏸ prod Speed Insights 실측(12-21 수집 재개 + 7일 뒤) · 키 없이 바로 할 코드 큐는 비었다 — 대표님 결정(웹툰 개방·LLM 활성 등) 대기
- ✅ ~~SCRIPT-KO-02 후속 explicit 오귀속·다자 대화~~ (PR #66·#67) · ~~CONTI-01 후속~~ (PR #62·#63) · ~~저장 경로·사진 후속~~ (PR #52~#61·#68) · ~~청자 → 말풍선 위치~~ (핸드오프 §㉕) · ~~잘라낸 사진·해상도 바뀐 사진 복원 크기~~ (§㉖) · ~~저장 인증 getClaims~~ (§㉗) · ~~화자 1층 잔여~~ (§㉘) · ~~성능 후속·로그인 next 오픈 리다이렉트~~ (§㉙) · ~~플랫폼별 웹툰 업로드 프리셋~~ (§㉚) · ~~LAYOUT-06 구도 균형~~ (§㉛) · ~~FOLLOWUP-18 글자·말풍선 복원~~ (§㉜)
- ⏸ LAYOUT-06 잔여(인물 1명 페이지·대사 밀도) · 웹툰 상한/화면 지표 상수 교정 — 실사용 로그(FOLLOWUP-60) 이후 · 🟢 정비 묶음(FOLLOWUP-14·61) 키 없이 가능 · 🟢 자동 배치 글자 크기 단위(pt↔px) 통일 — 결정 필요(§㉜)
- 🚦 AI-ACT-01 실 임베딩(Voyage/OpenAI 키) · Inngest 비동기 · onnxruntime-node(BUBBLE-02) · Upstash(SEC-RATE-01) · POSE3D-01 결제

### 🔧 핵심 환경 (반복 질문 방지)

- GitHub: `papascompany/storywork_editor` (PUBLIC, main). push = Vercel prod 자동배포
- Supabase prod: `wjpyeqckuxyfeytuzgon` — 다른 계정이라 MCP 접근 불가. **로컬 `.env.local` 이 prod DB 를 가리킴**(스크립트 실행 주의)
- 마이그레이션 이원화: 앱 스키마 `prisma/migrations/` · RLS/트리거 `supabase/migrations/`
- AI 키: `ANTHROPIC_API_KEY` 등록(11-28) · VOYAGE/OPENAI 미등록 — 검색은 mock 임베딩, LLM 경로는 `STORYWORK_LLM=1` 스위치(꺼짐),
  모델은 `STORYWORK_LLM_MODEL`(기본 `claude-sonnet-4-6`)
- 포즈 자산: `data/poses/raw/` 1,260 PNG(gitignored) + 25점 사이드카 1,058건(커밋됨) — 수치 정본 ADR-0019
- PDF 폰트: `packages/pdf-engine/assets/fonts/PretendardVariable.ttf` 커밋됨 — cwd 자동 발견, env 불필요
- 평가 자산: `data/eval/scripts/` 21편/217장면 + `data/eval/adoption-*.json`

### 📋 자주 쓰는 명령

```bash
# dev 서버는 preview MCP 사용 (.claude/launch.json: web=3000, admin=3001, storybook=6006)
# ⚠ 로컬 3000 은 다른 프로젝트가 쓰고 있을 수 있다 — prod 빌드 검증은 next start --port 3100
# Lighthouse 게이트 (web 을 더미 env 로 빌드·기동한 뒤) / 점수 개선 후 예산 갱신
pnpm lighthouse:gate --base-url http://localhost:3100
pnpm lighthouse:baseline --base-url http://localhost:3100
# 검증 (병렬 금지)
pnpm turbo run typecheck lint test --concurrency=1
# 채택률 + 배치 품질 재측정 (키·DB 불요, 결정론). --verbose 로 하위 페이지 상세
pnpm adoption:measure
# 웹툰(690px) 판형 + 화면 스크롤 품질 → data/eval/adoption-webtoon-baseline.json
pnpm adoption:webtoon
# LLM 분석비 측정 — 기본 dry-run(호출 없음). --live 는 과금(21편 ≈ $0.43) → 대표 승인 후
pnpm llm:cost
pnpm llm:cost -- --live --limit 21 --json data/eval/llm-cost-latest.json
# 화자·청자 귀속 채점 — 기본 1층 룰만(무료). --live 는 3층 Claude 포함(15편 ≈ $0.21, 승인 후)
pnpm speaker:eval -- --verbose
pnpm speaker:eval -- --live --json data/eval/speaker-llm-latest.json
# 키보드 E2E 로컬 실행 (web 을 더미 Supabase URL 로 빌드·기동한 뒤 — CI 시각 회귀 단계와 동일 조건)
#   env 값은 .github/workflows/ci.yml "Set dummy env for visual regression" 7개를 셸에 export 한 뒤
#   pnpm --filter @storywork/web build && pnpm --filter @storywork/web start  (셸 env 가 .env.local 보다 우선)
WEB_BASE_URL=http://localhost:3000 pnpm --filter @storywork/web exec playwright test e2e/keyboard.spec.ts --workers=1 --trace off
# push 후 CI 확인 (600초 타임아웃 — CI 는 ~11분이라 자주 놓친다. gh run view <id> 로 재확인)
# 연속 push 하면 앞선 run 은 concurrency 로 cancelled — 최종 HEAD 의 run 만 보면 된다
bash scripts/ci-watch.sh
```

### ⚠️ 함정 노트 (실측 누적 — 상세는 핸드오프 §5)

- **`pnpm add` 는 lockfile 을 재해석해 무관한 의존성을 올린다** — 추가 후 `git diff pnpm-lock.yaml` 확인(zod 상향 전례)
- **web 단독 빌드 전 전체 `pnpm build`** — 패키지 dist 가 오래되면 export 누락으로 실패
- **Lighthouse perf 는 공용 러너에서 ±25 흔들린다** — CI 게이트는 큰 퇴보만, 정밀 측정은 로컬
- **Claude Code 세션 env 의 `ANTHROPIC_BASE_URL` 에는 `/v1` 이 없다** — `@ai-sdk/anthropic` 이 404. `pnpm llm:cost` 는 처리됨,
  그 외 로컬 실호출은 `unset ANTHROPIC_BASE_URL` 후
- **"적용했다"는 주석을 믿지 말 것** — 프롬프트 캐싱이 주석에만 있고 요청엔 없었다(AI-ACT-03). 측정값(usage)으로 확인

- **"보존" 지표는 대사만 센다** — 서술 손실 버그 2건이 수개월간 안 잡혔다. 파서를 바꿀 때는
  원문 글자 대비 보존율을 직접 확인할 것
- **CI 가 `Temporary failure resolving 'azure.archive.ubuntu.com'` 로 실패하면 러너 apt 장애** —
  Playwright 설치 단계에 폴백이 있으니 재실행 1회로 확인. 코드 문제 아님
- **같은 브랜치에 열린 PR 이 있으면 다음 작업을 push 하지 말 것** — PR 에 섞이고 CI 가 취소된다.
  로컬 `wip/*` 에 커밋 → 머지 후 `checkout -B <branch> origin/main` + cherry-pick
- **직접 만든 모달은 `useModalFocus(open, ref, { onEscape })`** — 포커스 복귀·Tab 트랩(WCAG 2.4.3). Radix Dialog 는 자체 지원
- **새 필수 env 추가 시 `.github/workflows/ci.yml` "Set dummy env for visual regression" 에도** — 없으면 CI 의 web/admin 전 페이지 500
- **편집기 E2E 로그인은 `apps/web/e2e/support/fake-supabase.ts`** 로 — 프로덕션 코드에 인증 우회 금지
- `parse-novel` 은 "그날·다음날·한편…"으로 시작하는 단락을 장면 구분자로 빼낸다(테스트 문장 주의)

- **스키마 컬럼 추가는 "DB 먼저, 코드 나중"** — push=prod 자동배포라, 마이그레이션 미적용
  상태로 스키마 커밋을 push 하면 Prisma 가 select 없는 조회에도 새 컬럼을 나열해 **모든
  관련 조회가 P2022 로 죽는다**(08-09 실측 ~2.5h 장애). 순서: 마이그레이션 파일 커밋 →
  **prod deploy 실행·확인** → 스키마 소비 코드 push. additive 라도 예외 없다

- **품질 지표는 배치기의 목적함수와 독립이어야 변별력이 있다** — 배치기가 최소화하는 항을 그대로
  지표로 쓰면 순환 논증. 의존 축은 "높은 게 당연, **떨어지면 회귀**"로만 읽는다
- **의존 축이 낮으면 알고리즘이 아니라 입력(슬롯 좌표)을 의심하라** — 얼굴 가림 62.7%의 범인은
  배치 로직이 아니라 손으로 적은 프리셋 좌표 하나였다(157페이지 전부 영향)
- **캡션·다줄 텍스트는 줄당 개별 레이어로** — pdf-lib `drawText` 의 `\n` 은 페이지 기본
  lineHeight(24pt)로 렌더돼 박스를 넘친다
- **세션 종료 시 핸드오프+RESUME_PROMPT 갱신은 커밋과 한 세트** — 08-05 커밋 3건이 문서 없이 남아
  인계가 끊긴 전례
- **roadmap 작업 ID 는 전역 유일** — 신규 등록 전 `grep -n "\[XXX-NN\]" docs/architecture/roadmap.md`.
  중복 전수 점검은 `grep -o "\[[A-Z][A-Z0-9-]*-[0-9][0-9]*\]" docs/architecture/roadmap.md | sort | uniq -d`
- **pdf-lib `subset:true` + 한글 = 글리프 파괴** — 전체 임베드만 정상. fontkit 2.x 는 pdf-lib 비호환
- **ingest upsert 는 slug 안정성 전제** — 체계 변경 후 재적재는 전량 신규 insert 로 이중화.
  `ingest:dry` 선행, 사고 시 `scripts/cleanup-stale-poses.ts`
- **prod DB 변경 CLI 는 권한 분류기 차단** — 조사만 하고 실행 명령은 대표님께 전달
- macOS 파일명 NFD — 한글 폴더명 비교 전 NFC 정규화
- 실기 브라우저: 하이드레이션 전 클릭 유실 → `read_page` 후 ref 클릭
- UI 작업 SOP: `/ui-spec` → 동의 → 구현 → `/visual-check` → `/ci-watch`
- editor-* 패키지 React 의존 금지(editor-ui 만), canvas 인스턴스 useState 보관 금지, 직접 hex 금지(CSS 변수)
- 커밋 subject 소문자/한글 시작(commitlint), body ≤100자/줄, `Co-Authored-By` 유지

### 🚦 휴먼 게이트 (자동 진행 금지)

결제/플랜/가격 · DB 마이그레이션 실행/데이터 삭제 · 외부 API 키 발급/회전 · 새 런타임 의존성 추가 ·
breaking change push 는 보고 후

### 🎬 시작

위 내용 검토 후: ① `.env.local` 키 존재 여부 확인(값 출력 금지) ② 대표님 액션(2~7) 진행 결과와 웹툰 개방 결정
③ 다음 작업 선택을 확인하고 진행해 주세요. 키 없이 바로 할 코드 큐는 비었다 — **대표님 결정 항목**(웹툰 개방 · `STORYWORK_LLM` 활성 등)부터 확인(대표님 선택. 웹툰 개방 결정 시 개방이 우선. `STORYWORK_LLM` 을 켰다면 prod `SceneDoc.meta.llmCostUsd` 로 실사용 분석비부터 확인).
작업 흐름(11월 세션 방식): 기능 브랜치 → PR → CI green → rebase 머지(= prod 배포).
세션 종료 시 `docs/handoff/SESSION_HANDOFF_<날짜>.md` 신규 작성 + 이 파일 갱신을 잊지 말 것.
