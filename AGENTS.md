# StoryWork — AI 스토리보드 편집기 (Master Spec)

> 이 문서는 **프로젝트의 단일 진실 원천(SSOT)** 입니다.
> 모든 서브에이전트, 휴먼 컨트리뷰터는 이 문서의 용어·아키텍처·계약(Contract)을 기준으로 작업합니다.
>
> - Claude Code·Codex 등 모든 도구가 따르는 **공통 규칙은 이 파일 한 곳**에 둔다. `CLAUDE.md` 는 Claude 전용 사항과 이 파일의 포인터만 담는다(2026-12-09 정리).
> - 코드 주석·문서의 `CLAUDE.md §N` 참조는 **이 파일의 같은 절 번호**를 가리킨다. 이 파일에서 뺀 절(§1.1·§1.2·§1.4·§4 엔티티 발췌·§5.3·§6 마일스톤 상세)의 원문은 [docs/claude-md-archive/CLAUDE-2026-12-09.md](docs/claude-md-archive/CLAUDE-2026-12-09.md).
> - **최신 Handoff(항상 여기부터): [docs/handoff/SESSION_HANDOFF_2026-11-28.md](docs/handoff/SESSION_HANDOFF_2026-11-28.md) · 새 세션 시작: [docs/handoff/RESUME_PROMPT.md](docs/handoff/RESUME_PROMPT.md)**

```bash
pnpm dev          # turbo run dev --parallel (web/admin)
pnpm build / lint / typecheck / test
pnpm test:e2e
```

---

## 1. 프로젝트 개요

**StoryWork** 는 1,000+개의 **PNG 포즈 라이브러리**(향후 SVG 병행), 관리자 등록 리소스(배경/미장센/소품/말풍선/워드효과/꾸미기), AI 대본 분석을 결합해 **fabric.js 기반 캔바급 온라인 스토리보드 편집기**를 제공하고, 완성된 페이지를 **POD(Print-On-Demand) PDF**로 출판하는 서비스다.

> **자산 포맷 정책 (요약)**
> - **1차(현재)**: PNG 마스터 — 투명 배경 RGBA. **raw 1,260장**(대부분 750×750) — 태깅 대상 1,243(`중복` 17 제외) · 25점 키포인트 사이드카 1,058(루트분) · prod DB 1,262행(적재 1,260 + 작품 참조 2). 수치 정본은 [ADR-0019](docs/architecture/decisions.md#adr-0019--포즈-자산-수치-정본-ssot-단일화-2026-08-07)
> - **2차(향후)**: SVG — 동일 `Resource(kind=pose)` 위에 `format='svg'` 분기, 같은 메타 스키마 공유
> - **라이선스**: 폴더 루트 `data/poses/raw/LICENSE.json` 1개로 전 자산 상속 (`holder=StoryWork`, `terms=all-rights`, 상업 사용 OK). 자산별 오버라이드는 사이드카로
> - **키포인트**: 사이드카 미보유 자산은 **최소 3점 자동 추정**(head/mouth/center). 손/발 등은 검수에서 점진 보강
> - **저해상도(750px) 처리**: `lowDpi` 태그 자동 부여 → `ai-layout` 가 페이지 1/2 이하 슬롯에만 배치. 풀샷 단독 페이지엔 고해상도 자산 우선
> 자세한 결정 근거는 [ADR-0011 / 0011a / 0011b / 0011c](docs/architecture/decisions.md#adr-0011--포즈-자산-포맷-png-우선-svg-추후).

- 사용자별 가치 제안(§1.1)·기능 도메인(§1.2)·수익 모델(§1.4)은 [archive](docs/claude-md-archive/CLAUDE-2026-12-09.md) 원문 · 사업화 작업 분해 [roadmap SW-BIZ](docs/architecture/roadmap.md) · 근거 [ADR-0016](docs/architecture/decisions.md)

### 1.3 비기능 요구사항(NFR)
- **반응형 우선**: 데스크톱(1280+) ↔ 태블릿(768+) ↔ 모바일(360+) 모두 1급 시민
- **모듈화**: 모든 편집기 기능은 `@storywork/editor-*` 패키지로 분리. 외부 프로젝트에서 재사용 가능
- **성능 예산**:
  - 편집기 초기 인터랙티브 ≤ **2.5s** (P75, 4G)
  - 캔버스 200 객체에서 60fps 유지(데스크톱), 30fps 이상(모바일)
  - PDF 16페이지 변환 ≤ **6s** (서버 사이드)
- **접근성**: WCAG 2.1 AA, 키보드 단독 편집 가능
- **국제화**: ko/en (i18n 디폴트로 적재, 번역은 점진)

---

## 2. 기술 스택 (확정)

| 레이어 | 선택 | 이유 |
|---|---|---|
| 프레임워크 | **Next.js 15 (App Router) + React 19 + TypeScript 5.6** | RSC + 서버 액션 + 풀스택 단일 코드베이스 |
| 캔버스 엔진 | **fabric.js v6** | 요구사항 명시. 레이어/그룹/PNG·SVG 모두 일급 지원 |
| 스타일 | **Tailwind CSS v4 + shadcn/ui + Radix Primitives** | 빠른 프로토타이핑 + 접근성 |
| 상태 | **Zustand + Immer + zundo(undo/redo)** | 캔버스 외부 상태에 가장 가벼움 |
| 폼/검증 | **React Hook Form + Zod** | 공용 스키마(서버/클라이언트) |
| 데이터 | **PostgreSQL (Supabase)** + **Prisma** | 마이그레이션·RLS·실시간 한 번에 |
| 스토리지 | **Supabase Storage**(PNG 마스터 + WebP 변환본 + 향후 SVG) + 서명 URL | S3 호환, CDN 내장 |
| 이미지 변환 | **sharp**(서버) — PNG → WebP/AVIF, 멀티 사이즈 파생본 | 모바일 트래픽/캔버스 텍스처 비용 절감 |
| 인증 | **Supabase Auth** (구독은 Stripe Customer 연동) | Auth+RLS 통합 |
| 결제 | **Stripe** (구독 + 일회성) | — |
| AI: 텍스트 | **Anthropic Claude (claude-sonnet-4-6, 캐시 활성)** | 대본 분석/태깅/추천 |
| AI: 이미지 | **nano-banana 2 (Gemini 2.5 Flash Image)** via 게이트웨이 | 사용자 보조 이미지 생성 |
| AI: 임베딩 | **voyage-3** 또는 OpenAI text-embedding-3 | 포즈/리소스 시맨틱 검색 |
| PDF | **@react-pdf/renderer** (벡터 우선) + **pdf-lib**(병합) + **Puppeteer**(폴백 래스터) | POD 인쇄 사양 |
| 큐/잡 | **Inngest** 또는 Supabase Edge + pg_cron | 분석/PDF 변환 비동기 |
| 모니터링 | **Sentry + PostHog + OpenTelemetry** | 에러/제품 분석/트레이싱 |
| 테스트 | **Vitest + Playwright + Storybook** | 단위/E2E/시각 회귀 |
| 모노레포 | **pnpm + Turborepo** | 모듈 분리 강제 |

> **결정 로그**: 대안과 트레이드오프는 [docs/architecture/decisions.md](docs/architecture/decisions.md) 참조.
>
> **[2026-12-09 package.json 대조]** 위 표는 채택 결정이고 도입 여부의 정본은 각 `package.json` 이다. 이 날짜 기준 어느 `package.json` 에도 선언되지 않은 것: zundo · @react-pdf/renderer · Puppeteer · Stripe · Sentry · PostHog · OpenTelemetry. 선언된 실제 범위: next ^15.3.0 · react ^19.0.0 · fabric ^6.9.1(`apps/web`·`editor-*`) — ⚠️ 루트 `package.json` dependencies 에는 fabric ^7.3.1 · sharp ^0.34.5 가 별도로 선언돼 있어 lockfile 에 fabric 6.9.1·7.3.1 이 공존한다 · tailwindcss ^4 · zustand ^5 · immer ^11(루트) · inngest ^3(`apps/workers`) · pdf-lib + sharp ^0.33(`pdf-engine`) · ai + @ai-sdk/anthropic(`ai-script`, 모델 교체는 env `STORYWORK_LLM_MODEL`).

---

## 3. 모노레포 구조

```
storywork/
├── apps/
│   ├── web/              # Next.js — 사용자 편집기 + 공개 페이지
│   ├── admin/            # Next.js — 관리자 콘솔 (separate auth)
│   ├── storybook/        # @storywork/storybook — 컴포넌트 Storybook
│   └── workers/          # Inngest 함수 (PDF, AI 잡)
├── packages/
│   ├── editor-core/      # @storywork/editor-core — fabric 추상 + 이벤트
│   ├── editor-layers/    # @storywork/editor-layers — 레이어 모델
│   ├── editor-pose/      # @storywork/editor-pose — 포즈 객체 (PNG 1차, SVG 어댑터 입점)
│   ├── editor-text/      # @storywork/editor-text — 텍스트/말풍선
│   ├── editor-bubble/    # @storywork/editor-bubble — 말풍선 모양 + 꼬리 자동 화자 추적
│   ├── editor-effects/   # @storywork/editor-effects — 워드효과/필터
│   ├── editor-template/  # @storywork/editor-template — 템플릿 적용/저장
│   ├── editor-history/   # @storywork/editor-history — undo/redo + 협업 OT 후크
│   ├── editor-export/    # @storywork/editor-export — PNG/PDF/JSON
│   ├── editor-ui/        # @storywork/editor-ui — 도구 패널·인스펙터 (헤드리스 옵션)
│   ├── ai-script/        # @storywork/ai-script — 대본 분석 에이전트
│   ├── ai-layout/        # @storywork/ai-layout — 자동 배치 알고리즘
│   ├── ai-recommend/     # @storywork/ai-recommend — 포즈/리소스 추천
│   ├── pdf-engine/       # @storywork/pdf-engine — POD PDF 빌더
│   ├── shared-schema/    # @storywork/schema — Zod + Prisma 공유 타입
│   ├── shared-ui/        # @storywork/ui — 디자인 시스템(shadcn 래핑)
│   └── shared-utils/     # @storywork/utils
├── prisma/               # 스키마 + 마이그레이션
├── docs/                 # 본 문서 + 모듈 명세
├── .claude/
│   ├── agents/           # 서브에이전트 정의
│   ├── commands/         # 슬래시 커맨드
│   └── settings.json     # 프로젝트 설정
├── SKILLS.md             # 스킬 카탈로그
├── AGENTS.md             # ← 본 문서 (공통 SSOT)
└── CLAUDE.md             # Claude Code 전용 사항 + 본 문서 포인터
```

### 3.1 모듈 의존성 규칙
- `editor-*` 패키지는 React/UI에 의존하지 **않는다**(`editor-ui` 제외). DOM/Node 양쪽에서 가져갈 수 있게 한다.
- `apps/web` 만 `editor-ui`를 알며, 모든 `editor-*`는 `apps/web`이 조립한다.
- `ai-*`, `pdf-engine` 은 서버에서 실행, 클라이언트는 워커 호출만.
- 단방향: `apps/* → packages/*`, `packages/* → packages/shared-*`. 역참조 금지(ESLint 룰).

자세한 모듈 명세는 [docs/modules/index.md](docs/modules/index.md).

---

## 4. 데이터 모델 (요약)

전체 ERD: [docs/data-schema/erd.md](docs/data-schema/erd.md)(포즈 사이드카 `PoseSidecar` 형식 포함). 핵심 엔티티 발췌(Format · Template · Resource · PoseMeta · Project/Page/SceneDoc · PublishJob · Showcase)의 원문은 [archive §4](docs/claude-md-archive/CLAUDE-2026-12-09.md).

> **계약**: `Page.fabricJson` 은 `editor-core` 가 정의하는 **Schema v1**. 마이그레이터는 `packages/shared-schema/src/editor/migrations/` 에 보관, 절대 in-place 수정 금지.

---

## 5. 핵심 아키텍처 결정

### 5.1 자동 배치 파이프라인 (대본 → 페이지)
```
대본 입력
  ↓ ai-script.analyze()        # 장면 분할 + 등장인물 + 감정 + 시점
SceneDoc
  ↓ ai-recommend.poseFor(scene) # 포즈 후보 K개 (임베딩 + 룰)
  ↓ ai-recommend.bgFor(scene)
  ↓ ai-layout.compose(scene, format, template?) # 슬롯 매핑 + 충돌 해소
fabricJson 초안
  ↓ editor-core 에서 후편집
```
- 각 단계는 **결정론적 시드**를 받고, 동일 입력 → 동일 출력 보장(테스트 가능).
- AI 결과는 항상 `confidence` + `alternatives[]` 를 포함시켜 사용자에게 다음 후보 노출.

### 5.2 편집기 코어 책임 분리
| 모듈 | 책임 | 비책임 |
|---|---|---|
| `editor-core` | fabric 인스턴스 수명, 좌표계, 이벤트 버스 | UI, 단축키 정의 |
| `editor-layers` | 레이어 트리, z-order, 그룹/잠금 | 렌더 |
| `editor-history` | command 패턴 + zundo, 외부 OT 어댑터 슬롯 | 영속화 |
| `editor-template` | 슬롯/스냅 그리드, 템플릿 인스턴싱 | AI |
| `editor-export` | PNG/JSON/PDF Job 트리거 | 사용자 인증 |

### 5.3 협업(향후)
- 원문(1단계 잠금+autosave · 2단계 Yjs)은 [archive §5.3](docs/claude-md-archive/CLAUDE-2026-12-09.md).

### 5.4 보안 / 권한
- Supabase RLS 로 owner/role 단위 접근 제어
- 관리자 콘솔은 **별도 도메인 + Service Role 게이트** + 2FA 강제
- 사용자 업로드는 ClamAV 람다 + MIME 화이트리스트 + EXIF 스트립

---

## 6. 개발 계획 (마일스톤)

> 모든 마일스톤은 **데모 가능한 vertical slice** 로 끝낸다. 가로 레이어를 한꺼번에 쌓지 않는다.

- 진행 상태·작업 분해의 정본은 [docs/architecture/roadmap.md](docs/architecture/roadmap.md)(오토파일럿 큐). 최초 마일스톤 계획(M0~M11 범위·DoD)의 원문은 [archive §6](docs/claude-md-archive/CLAUDE-2026-12-09.md).

---

## 7. 오토파일럿 협업 모델

본 프로젝트는 **Claude Code(코드 작성/리뷰) + Claude(디자인 비주얼/카피) + Cursor(IDE 보조 편집) + nano-banana 2(이미지 생성)** 를 조합해 진행한다.

### 7.1 도구 역할 분담
| 도구 | 1차 역할 | 2차 역할 |
|---|---|---|
| **Claude Code** | 코드 생성/리팩터, 모듈 설계, 문서 유지, 서브에이전트 오케스트레이션 | PR 작성, 테스트 생성 |
| **Claude(아티팩트/디자인)** | UI 시안, 디자인 비평, UX 카피 | 마케팅 카피 |
| **Cursor** | 휴먼이 직접 미세 편집, 인라인 리뷰 | 큰 파일 빠른 그렙 |
| **nano-banana 2** | 배경/소품/꾸미기 보조 이미지 생성, 썸네일 변환 | OG 이미지 자동 생성 |

### 7.2 오토파일럿 루프
- Claude Code 주도 — 절차는 `CLAUDE.md`(오토파일럿 루프)와 [docs/agents/orchestration.md](docs/agents/orchestration.md).

### 7.3 휴먼 게이트
다음 작업은 **반드시** 휴먼 승인 후 진행:
- 데이터 마이그레이션, 결제 연동 변경, 외부 API 키 발급, 프로덕션 배포, 가격/플랜 변경.

### 7.4 UI 피드백 워크플로우 (FOLLOWUP-53)

UI 작업 시 다음 SOP 를 반드시 준수한다 (2026-05-15 회고 기반):

1. **명세화** — 사용자 직관 표현("다닥다닥") → `/ui-spec <issue>` 로 측정값+제안 명세표 생성
2. **동의** — 사용자 동의 후 구현 시작 (추측 구현 금지)
3. **구현**
4. **시각 검증** — `/visual-check <route>` 로 AI 직접 screenshot 확인 후 push
5. **CI 확인** — `/ci-watch` 로 Actions green 확인 후 PR

3회 실패 시 즉시 멈추고 사용자 재확인 요청. 4px 변화는 push 하지 않는다.

전체 SOP: [docs/process/ui-feedback-workflow.md](docs/process/ui-feedback-workflow.md)

---

## 8. 코딩 가이드 (요약)
- TypeScript strict, `any` 금지(불가피하면 `// @ts-expect-error` + 사유)
- 함수형 우선, 클래스는 fabric 래퍼/명령 패턴에서만
- 커밋 컨벤션: Conventional Commits (`feat(editor-core): ...`)
- PR: 한 PR 한 관심사. 1,000줄 초과 시 분할 필수
- 테스트: 새 모듈은 ≥70% 라인 커버리지, 핵심 경로(자동 배치/PDF) E2E 필수
- i18n 키 누락 시 CI fail
- 보안 리뷰: 외부 입력 다루는 PR은 `security-review` 스킬 통과

---

## 9. 핵심 위험과 완화

| 위험 | 영향 | 완화 |
|---|---|---|
| fabric.js 캔버스 객체 200+ 시 모바일 성능 | 편집 끊김 | 가상 레이어, off-screen 스테이징, 변경 영역 dirty 트래킹 |
| AI 자동 배치 만족도 부족 | 핵심 가치 훼손 | 후보 K개 + 한 클릭 교체 UI, 사용자 피드백 학습 데이터 축적 |
| POD 인쇄소별 사양 차이 | 인쇄 사고 | 판형 프리셋 + 인쇄소 프리플라이트 프로필 등록제 |
| PNG 마스터 해상도 부족 → 인쇄 흐림 | 인쇄 품질 저하 | 적재 시 `lowDpi` 자동 태깅 → `ai-layout` 슬롯 매칭 시 페이지 1/2 이하만 허용. 인스펙터 경고 + preflight 재검 (ADR-0011a) |
| 사용자 업로드 PNG 악성/위장 | XSS·서버 측 RCE | 매직바이트(PNG signature) 검증, EXIF strip, sharp 재인코딩(re-encode), MIME 화이트리스트 |
| 사용자 SVG 악성 코드(향후) | XSS | DOMPurify + SVG 새니타이저, `<script>`/외부 ref 차단 |
| PNG 색상 변경 불가능(SVG 와의 차이) | 일관된 룩 어려움 | 사이드카 `tintMaskUrl` 또는 fabric 필터(`BlendColor`)로 보조. 색 슬롯 강조 자산은 SVG 권장(향후) |
| 1,000개 포즈 라이선스/일관성 | 법적/품질 리스크 | 사이드카 `license` 필드 강제, 누락 시 적재 거부 + 검수 큐 |
| **Tailwind v4 monorepo utility 사일런트 누락** (2026-05-17 회고) | spacing/padding utility 자체가 CSS 에 없음 → 모든 UI 작업 무효 | `packages/shared-ui/src/styles/globals.css` `@source` directive 로 monorepo 모든 source 경로 명시 + FOLLOWUP-55 CI sanity check |
| **Layer 밖 universal CSS reset** (`* { padding: 0 }`) | Tailwind utility cascade 덮어씀 → utility 작동 안 함 | Tailwind v4 preflight 가 layer base 에서 제공하므로 외부 universal reset 금지 + FOLLOWUP-57 ESLint 룰 |
| **Vercel Hobby Plan + private repo + collaborator** | 모든 deploy BLOCKED, prod 가 옛 빌드 그대로 (13일 spacing 실패의 진짜 원인 중 하나) | repo public 유지 또는 Pro plan 업그레이드. visibility 변경 시 plan 호환성 사전 확인 |
| **turbo-ignore HEAD~1 skip** | shared 변경 commit 이 BLOCKED 후 후속 commit 만 새 빌드되면 app 자동 skip | app entry CSS/code 에 trivial 변경 commit 으로 force trigger. CI 모니터링으로 admin/web 양쪽 빌드 상태 자동 확인 |

---

## 10. 추가 문서 목차
- [SKILLS.md](SKILLS.md) — 본 프로젝트에서 쓰는 Skill/Subagent 카탈로그
- [docs/architecture/decisions.md](docs/architecture/decisions.md) — ADR
- [docs/architecture/roadmap.md](docs/architecture/roadmap.md) — 작업 분해 (오토파일럿 큐)
- [docs/modules/index.md](docs/modules/index.md) — 모듈별 상세 명세
- [docs/data-schema/erd.md](docs/data-schema/erd.md) — ERD 및 Prisma 스키마 초안
- [docs/agents/orchestration.md](docs/agents/orchestration.md) — 에이전트 협업 시퀀스
- [docs/claude-md-archive/CLAUDE-2026-12-09.md](docs/claude-md-archive/CLAUDE-2026-12-09.md) — 2026-12-09 정리 전 원본 사양 전문(변경 이력 `_Last updated_` 포함)
