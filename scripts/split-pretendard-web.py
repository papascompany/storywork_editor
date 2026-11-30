#!/usr/bin/env python3
"""web 용 Pretendard Variable 을 글자 범위별 조각으로 나눈다 (PERF-WEB-05).

원본 한 파일(2.0MB)을 화면이 처음 그릴 때 내려받으면 시뮬레이션 4G 에서 10초가 넘게 걸리고,
폰트가 바뀌며 텍스트가 다시 그려지는 시점이 LCP 로 잡혔다(/login 12.7s, / 12.1s).
화면 UI 는 아래 조각을 font-family 스택 순서대로 쓰고, 브라우저는 unicode-range 에 걸린 조각만 받는다.

  1. ui   — 라틴 + web 화면 문구(소스 코드)에 쓰인 한글. 대부분의 페이지는 이 조각만 받는다
  2. sym  — 문장부호·화살표·도형·원문자·딩뱃·전각 등 기호. 화면에 그 기호가 있을 때만
  3. ksx  — KS X 1001 한글 2,350자. 화면 문구 밖 한글(공지 본문·사용자 입력)이 나올 때만
  4. ext  — 그 밖에 원본이 가진 문자(라틴 확장·그리스·키릴 등). 거의 쓰이지 않는다
  5. rare — 원본 파일을 한글 음절 범위로만(fonts.ts 의 pretendardRare). KS X 밖 음절에서만 받는다.
     원본 전체(--font-pretendard)는 편집기 캔버스·말풍선 전용이라 화면 UI 스택에 넣지 않는다
     (2026-11-30 prod 실측: 범위가 넓은 원본이 스택에 있으면 앞 조각을 받는 동안 대체 후보로 원본까지 받았다)

출력: 조각 woff2 4개 + apps/web/app/fonts.ts 의 unicode-range 3곳(마커 사이)을 다시 쓴다.
화면 문구를 크게 바꿨으면 다시 실행한다 — 안 돌려도 깨지지 않고, 새 글자만 ksx 조각에서 온다.

사용(저장소 루트에서):
  python3 scripts/split-pretendard-web.py
"""

import re
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont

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

# 기호 — sym 조각 (원본이 가진 글자만 들어간다)
SYM_RANGES = [
    (0x0131, 0x0131), (0x0152, 0x0153), (0x02C6, 0x02C6), (0x02DA, 0x02DA),
    (0x02DC, 0x02DC), (0x2000, 0x206F), (0x20A9, 0x20A9), (0x20AC, 0x20AC),
    (0x2100, 0x215F), (0x2190, 0x23FF), (0x2460, 0x27BF), (0x2900, 0x297F),
    (0x2B00, 0x2BFF), (0x3000, 0x303F), (0x3131, 0x318E), (0x3200, 0x32FF),
    (0xFF01, 0xFF5E), (0xFFE0, 0xFFE6),
]

HANGUL_SYLLABLES = range(0xAC00, 0xD7A4)


def marker(name: str) -> tuple[str, str]:
    start = f'// <range:{name}:start> (scripts/split-pretendard-web.py 가 생성 — 손으로 고치지 말 것)'
    return start, f'// <range:{name}:end>'


def ksx1001_hangul() -> list[int]:
    # euc-kr 코덱은 KS X 1001 밖 음절도 8바이트 조합형으로 인코딩하므로 2바이트만 고른다
    return [cp for cp in HANGUL_SYLLABLES if len(chr(cp).encode('euc-kr')) == 2]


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


def rewrite_fonts_ts(ranges: dict[str, str]) -> None:
    text = FONTS_TS.read_text(encoding='utf-8')
    for name, value in ranges.items():
        start, end = marker(name)
        pattern = re.compile(re.escape(start) + r'.*?' + re.escape(end), re.S)
        if not pattern.search(text):
            raise SystemExit(f'{FONTS_TS} 에 마커가 없습니다: {start}')
        block = f"{start}\n      value: '{value}',\n      {end}"
        text = pattern.sub(lambda _, b=block: b, text)
    FONTS_TS.write_text(text, encoding='utf-8')


def main() -> None:
    cmap = set(TTFont(str(SRC_FONT)).getBestCmap())
    has = lambda cps: sorted(cp for cp in cps if cp in cmap)  # noqa: E731

    latin = has(cp for lo, hi in LATIN_RANGES for cp in range(lo, hi + 1))
    ui = has(ui_hangul())
    sym = has(cp for lo, hi in SYM_RANGES for cp in range(lo, hi + 1))
    ksx = has(ksx1001_hangul())
    taken = set(latin) | set(sym) | set(HANGUL_SYLLABLES)
    ext = sorted(cp for cp in cmap if cp not in taken)

    sizes = {
        'ui': write_subset(latin + ui, OUT_DIR / 'PretendardVariable.ui.woff2'),
        'sym': write_subset(sym, OUT_DIR / 'PretendardVariable.sym.woff2'),
        'ksx': write_subset(ksx, OUT_DIR / 'PretendardVariable.ksx.woff2'),
        'ext': write_subset(ext, OUT_DIR / 'PretendardVariable.ext.woff2'),
    }
    rewrite_fonts_ts({
        'ui': to_unicode_range(latin + ui),
        'sym': to_unicode_range(sym),
        'ext': to_unicode_range(ext),
    })

    print(f"ui  조각: 라틴 {len(latin)}자 + 한글 {len(ui)}자 → {sizes['ui'] / 1024:.0f}KB")
    print(f"sym 조각: 기호 {len(sym)}개 → {sizes['sym'] / 1024:.0f}KB")
    print(f"ksx 조각: 한글 {len(ksx)}자 → {sizes['ksx'] / 1024:.0f}KB")
    print(f"ext 조각: 기타 {len(ext)}자 → {sizes['ext'] / 1024:.0f}KB")
    print(f'원본: {SRC_FONT.stat().st_size / 1024:.0f}KB (희귀 음절 · 편집기 캔버스)')


if __name__ == '__main__':
    main()
