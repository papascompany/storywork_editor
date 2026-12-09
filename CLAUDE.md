# StoryWork — Claude Code 지침

@AGENTS.md

> **공통 규칙·사양(SSOT)은 [AGENTS.md](AGENTS.md) 다 — 위 `@AGENTS.md` import 로 매 세션(서브에이전트 포함) 로드된다.** Codex 등 다른 도구도 같은 파일을 읽으므로 공통 규칙은 그 한 곳에만 둔다. 이 파일에는 Claude Code 전용 사항만 둔다.
> 코드 주석·문서의 `CLAUDE.md §N` 참조는 **AGENTS.md 의 같은 절 번호**를 가리킨다. 2026-12-09 분리 전 원본 전문: [docs/claude-md-archive/CLAUDE-2026-12-09.md](docs/claude-md-archive/CLAUDE-2026-12-09.md)
>
> **최신 Handoff(항상 여기부터): [docs/handoff/SESSION_HANDOFF_2026-11-28.md](docs/handoff/SESSION_HANDOFF_2026-11-28.md) · 새 세션 시작: [docs/handoff/RESUME_PROMPT.md](docs/handoff/RESUME_PROMPT.md)**

- GitHub: `papascompany/storywork_editor` · 작업 큐: [docs/architecture/roadmap.md](docs/architecture/roadmap.md) · 서브에이전트 `.claude/agents/` · 슬래시 커맨드 `.claude/commands/`

---

## 오토파일럿 루프 (Claude Code 주도)
```
1. orchestrator 가 docs/architecture/roadmap.md 의 다음 미완 작업을 픽
2. 작업을 적절한 subagent 에 위임 (architect / editor-engineer / pose-curator / ...)
3. 작업 산출물(코드+테스트+문서) 을 simplify 스킬로 1회 셀프 리뷰
4. PR 생성 → 휴먼 리뷰 또는 ultrareview
5. 머지 후 roadmap.md 체크박스 업데이트, 다음 픽
```
- 각 서브에이전트의 시스템 프롬프트는 `.claude/agents/*.md` 에 고정.
- 오토파일럿은 `loop` 스킬을 사용하지 않고 명시적 트리거(슬래시 커맨드)로만 진행한다(폭주 방지).

에이전트 협업 시퀀스: [docs/agents/orchestration.md](docs/agents/orchestration.md) · 스킬 카탈로그: [SKILLS.md](SKILLS.md)
