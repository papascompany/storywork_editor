#!/usr/bin/env python3
"""web 용 Pretendard Variable 을 글자 범위별 조각으로 나눈다 (PERF-WEB-05).

원본 한 파일(2.0MB)을 화면이 처음 그릴 때 내려받으면 시뮬레이션 4G 에서 10초가 넘게 걸리고,
폰트가 바뀌며 텍스트가 다시 그려지는 시점이 LCP 로 잡혔다(/login 12.7s, / 12.1s).
화면 UI 는 아래 조각을 font-family 스택 순서대로 쓰고, 브라우저는 unicode-range 에 걸린 조각만 받는다.

  1. ui  — 라틴 + web 화면 문구(소스 코드)에 쓰인 한글. 대부분의 페이지는 이 조각만 받는다
  2. sym — 문장부호·화살표·도형·원문자·전각 등 기호. 화면에 그 기호가 있을 때만 받는다
  3. ksx — KS X 1001 한글 2,350자. 화면 문구 밖 한글(공지 본문·사용자 입력)이 나올 때만 받는다
  4. 원본 — 그 밖의 음절(똠·햏 등). 편집기 캔버스는 지금처럼 원본을 직접 쓴다

출력: 조각 woff2 3개 + apps/web/app/fonts.ts 의 ui 조각 unicode-range(마커 사이)를 다시 쓴다.
sym 조각의 unicode-range 는 아래 SYM_RANGES 와 같은 고정값이라 fonts.ts 에 직접 적혀 있다.
화면 문구를 크게 바꿨으면 다시 실행한다 — 안 돌려도 깨지지 않고, 새 글자만 ksx 조각에서 온다.

사용(저장소 루트에서):
  python3 scripts/split-pretendard-web.py
"""

import re
from pathlib import Path

from fontTools import subset

ROOT = Path(__file__).resolve().parent.parent
SRC_FONT = ROOT / 'apps/web/public/fonts/PretendardVariable.woff2'
OUT_DIR = ROOT / 'apps/web/public/fonts'
FONTS_TS = ROOT / 'apps/web/app/fonts.ts'

# 화면 문구를 모을 소스 — 테스트·e2e·빌드 산출물은 뺀다
UI_SOURCES = [
    ROOT / 'apps/web/app',
    ROOT / 'apps/web/components',
    ROOT / 'apps/web/lib',
    ROOT / 'packages/shared-ui/src',
    ROOT / 'packages/editor-ui/src',
]
SKIP_PARTS = {'node_modules', '.next', '__tests__', 'e2e', 'dist'}

# 라틴 — ui 조각
LATIN_RANGES = [(0x0020, 0x007E), (0x00A0, 0x00FF)]

# 문장부호·통화·화살표·도형·원문자·CJK 기호·한글 호환 자모·전각 — sym 조각
# (subset-pretendard.py 의 EXTRA_RANGES 에서 라틴을 뺀 것. 바꾸면 fonts.ts 의 sym unicode-range 도 맞출 것)
SYM_RANGES = [
    (0x0131, 0x0131), (0x0152, 0x0153),
    (0x02C6, 0x02C6), (0x02DA, 0x02DA), (0x02DC, 0x02DC), (0x2000, 0x206F),
    (0x20A9, 0x20A9), (0x20AC, 0x20AC), (0x2100, 0x215F), (0x2190, 0x21FF),
    (0x2200, 0x22FF), (0x2460, 0x24FF), (0x25A0, 0x25FF), (0x2600, 0x26FF),
    (0x3000, 0x303F), (0x3131, 0x318E), (0x3200, 0x32FF), (0xFF01, 0xFF5E),
    (0xFFE0, 0xFFE6),
]

MARK_START = '// <ui-unicode-range:start> (scripts/split-pretendard-web.py 가 생성 — 손으로 고치지 말 것)'
MARK_END = '// <ui-unicode-range:end>'


def ksx1001_hangul() -> list[int]:
    # euc-kr 코덱은 KS X 1001 밖 음절도 8바이트 조합형으로 인코딩하므로 2바이트만 고른다
    return [cp for cp in range(0xAC00, 0xD7A4) if len(chr(cp).encode('euc-kr')) == 2]


def ui_hangul() -> list[int]:
    found: set[int] = set()
    for base in UI_SOURCES:
        for path in base.rglob('*'):
            if path.suffix not in {'.ts', '.tsx'} or SKIP_PARTS & set(path.parts):
                continue
            for ch in path.read_text(encoding='utf-8', errors='ignore'):
                cp = ord(ch)
                if 0xAC00 <= cp <= 0xD7A3:
                    found.add(cp)
    return sorted(found)


def to_unicode_range(cps: list[int]) -> str:
    """정렬된 코드포인트 → 'U+20-7E, U+AC00, …' (연속 구간은 묶는다)"""
    parts: list[str] = []
    start = prev = cps[0]
    for cp in cps[1:] + [-1]:
        if cp == prev + 1:
            prev = cp
            continue
        parts.append(f'U+{start:X}' if start == prev else f'U+{start:X}-{prev:X}')
        start = prev = cp
    return ', '.join(parts)


def write_subset(unicodes: list[int], dst: Path) -> int:
    options = subset.Options()
    options.flavor = 'woff2'
    options.layout_features = ['*']
    font = subset.load_font(str(SRC_FONT), options)
    subsetter = subset.Subsetter(options)
    subsetter.populate(unicodes=unicodes)
    subsetter.subset(font)
    subset.save_font(font, str(dst), options)
    return dst.stat().st_size


def rewrite_fonts_ts(unicode_range: str) -> None:
    text = FONTS_TS.read_text(encoding='utf-8')
    pattern = re.compile(re.escape(MARK_START) + r'.*?' + re.escape(MARK_END), re.S)
    if not pattern.search(text):
        raise SystemExit(f'{FONTS_TS} 에 마커가 없습니다: {MARK_START}')
    block = f"{MARK_START}\n          value: '{unicode_range}',\n          {MARK_END}"
    FONTS_TS.write_text(pattern.sub(lambda _: block, text), encoding='utf-8')


def main() -> None:
    latin = [cp for lo, hi in LATIN_RANGES for cp in range(lo, hi + 1)]
    sym = [cp for lo, hi in SYM_RANGES for cp in range(lo, hi + 1)]
    ui = ui_hangul()
    ksx = ksx1001_hangul()

    ui_size = write_subset(latin + ui, OUT_DIR / 'PretendardVariable.ui.woff2')
    sym_size = write_subset(sym, OUT_DIR / 'PretendardVariable.sym.woff2')
    ksx_size = write_subset(ksx, OUT_DIR / 'PretendardVariable.ksx.woff2')
    rewrite_fonts_ts(to_unicode_range(sorted(set(latin + ui))))

    print(f'ui  조각: 라틴 {len(latin)}자 + 한글 {len(ui)}자 → {ui_size / 1024:.0f}KB')
    print(f'sym 조각: 기호 {len(sym)}개 → {sym_size / 1024:.0f}KB')
    print(f'sym unicode-range: {to_unicode_range(sym)}')
    print(f'ksx 조각: 한글 {len(ksx)}자 → {ksx_size / 1024:.0f}KB')
    print(f'원본: {SRC_FONT.stat().st_size / 1024:.0f}KB (그 밖의 음절 · 편집기 캔버스)')


if __name__ == '__main__':
    main()
