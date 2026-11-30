// ─────────────────────────────────────────────
// fonts.ts — Pretendard Variable 폰트 정의
//
// next/font/local 을 사용해 셀프 호스팅.
//  - pretendard     원본 전체(2.0MB) — 편집기 캔버스 텍스트·말풍선(`--font-pretendard`), 조각에 없는 음절
//  - pretendardUi   화면 UI 조각(라틴 + 화면 문구 한글) — 대부분의 페이지는 이것만 받는다
//  - pretendardSym  기호 조각(문장부호·화살표·도형·원문자·전각) — 그 기호가 화면에 있을 때만
//  - pretendardKsx  KS X 1001 한글 조각 — 화면 문구 밖 한글이 나올 때만 받는다
// 화면 UI 스택은 globals.css 의 `--web-font-sans`(ui → sym → ksx → 원본). 조각 재생성: scripts/split-pretendard-web.py
// PERF-WEB-05: 원본 하나를 처음부터 받으면 시뮬레이션 4G 에서 10초+ 걸려 LCP 가 12.7s 로 잡혔다
// ─────────────────────────────────────────────

import localFont from 'next/font/local'

/**
 * Pretendard Variable — 한/영 균형 가변 폰트.
 * weight 축: 100~900
 * CSS 변수: --font-pretendard
 */
export const pretendard = localFont({
  src: [
    {
      path: '../public/fonts/PretendardVariable.woff2',
      // 가변 폰트이므로 weight 범위 지정
      weight: '100 900',
      style: 'normal',
    },
  ],
  variable: '--font-pretendard',
  display: 'swap',
  // preload 끔 — preload 된 웹폰트는 Chrome 이 잠시 렌더를 막아 FCP 를 늦춘다(admin PERF-ADMIN-04 와 동일 원인).
  // 실측(로컬 cold): 랜딩 FCP p75 400→284ms · /login 252→148ms (브로드밴드). CSS 에서 바로 발견되므로
  // 폰트 적용 시점은 거의 같다. web 은 편집기에 사용자가 임의 한글을 입력하므로 서브셋은 하지 않는다.
  preload: false,
  fallback: [
    'Pretendard',
    'Noto Sans KR',
    '-apple-system',
    'BlinkMacSystemFont',
    'system-ui',
    'sans-serif',
  ],
})

/**
 * 화면 UI 조각 — 라틴 + web 화면 문구에 쓰인 한글.
 * unicode-range 에 걸린 글자가 화면에 있을 때만 받는다. fallback 을 끄는 이유: next/font 가 붙이는
 * 자동 fallback 폰트가 스택 중간에 끼면 조각에 없는 한글이 다음 조각으로 넘어가지 못한다.
 */
export const pretendardUi = localFont({
  src: [
    { path: '../public/fonts/PretendardVariable.ui.woff2', weight: '100 900', style: 'normal' },
  ],
  variable: '--font-pretendard-ui',
  display: 'swap',
  preload: true,
  adjustFontFallback: false,
  declarations: [
    {
      prop: 'unicode-range',
      // <ui-unicode-range:start> (scripts/split-pretendard-web.py 가 생성 — 손으로 고치지 말 것)
      value:
        'U+20-7E, U+A0-FF, U+AC00-AC01, U+AC04, U+AC08, U+AC10-AC12, U+AC14-AC15, U+AC19, U+AC1C-AC1D, U+AC24, U+AC2D, U+AC31, U+AC70, U+AC74, U+AC77-AC78, U+AC80, U+AC83, U+AC8C, U+AC9F-ACA0, U+ACA8-ACA9, U+ACAC, U+ACB0, U+ACB9, U+ACBD, U+ACC4, U+ACE0, U+ACE7-ACE8, U+ACF3, U+ACF5, U+ACFC-ACFD, U+AD00, U+AD04, U+AD11, U+AD1C, U+AD34, U+AD50, U+AD6C-AD6D, U+AD74-AD75, U+AD81, U+AD8C, U+ADC0, U+ADDC, U+ADE0, U+ADF8, U+ADFC, U+AE00, U+AE08-AE09, U+AE0B, U+AE30, U+AE34, U+AE38, U+AE40, U+AE45, U+AE4C, U+AE5C, U+AED8, U+AF2C-AF2D, U+AFB8, U+AFBC, U+AFC0, U+AFC7-AFC8, U+B00C, U+B010, U+B044, U+B04A, U+B04C, U+B054, U+B05D, U+B07C, U+B08C, U+B098-B099, U+B09C, U+B0A0, U+B0A8, U+B0AD, U+B0B4, U+B0B8, U+B0BC, U+B0C5, U+B0C8, U+B108, U+B10C, U+B110, U+B113, U+B118, U+B123-B124, U+B12C, U+B144, U+B178, U+B17C, U+B180, U+B192-B193, U+B204, U+B208, U+B20C, U+B215, U+B274, U+B290, U+B294, U+B298, U+B2A5-B2A6, U+B2C8, U+B2CC, U+B2D0, U+B2D8-B2D9, U+B2DD, U+B2E4-B2E5, U+B2E8, U+B2EB-B2EC, U+B2F4-B2F5, U+B2F9, U+B2FF-B300, U+B311, U+B313, U+B354-B355, U+B358, U+B364, U+B36E, U+B370-B371, U+B378, U+B3C4-B3C5, U+B3CC, U+B3D9, U+B3FC, U+B410, U+B418, U+B41C, U+B420, U+B428-B429, U+B450, U+B454, U+B458, U+B465, U+B46C, U+B4A4, U+B4C8, U+B4DC-B4DD, U+B4E0, U+B4E4, U+B4EF, U+B4F1, U+B514, U+B529, U+B530, U+B54C, U+B5A0, U+B5A4, U+B5A8, U+B5BB, U+B610, U+B6AB, U+B6F0, U+B6F4, U+B700, U+B72C, U+B744, U+B760, U+B77C-B77D, U+B780, U+B784, U+B78C, U+B791, U+B798-B799, U+B79C, U+B7A8-B7A9, U+B7B5, U+B7C9, U+B7EC, U+B7F0, U+B7F4, U+B7FC, U+B807-B809, U+B80C, U+B824-B825, U+B828, U+B82C, U+B835, U+B838-B839, U+B840, U+B85C-B85D, U+B860, U+B864, U+B86D, U+B86F, U+B871, U+B8B0, U+B8CC, U+B8E8, U+B8F0, U+B8F9, U+B958, U+B960, U+B974, U+B978, U+B97C, U+B984-B985, U+B98E, U+B9AC-B9AD, U+B9B0, U+B9B4, U+B9BC-B9BD, U+B9BF, U+B9C1, U+B9C8-B9C9, U+B9CC, U+B9CE, U+B9D0, U+B9DD-B9DE, U+B9E1, U+B9E4, U+B9E8, U+B9F5, U+B9F7, U+BA38, U+BA3C, U+BA54, U+BA70-BA71, U+BA74, U+BA78, U+BA85, U+BA87, U+BAA8-BAA9, U+BAB0, U+BAB8, U+BABB, U+BB34, U+BB36, U+BB38, U+BB3B-BB3C, U+BBA4, U+BBAC, U+BBC0, U+BBF8-BBF9, U+BBFC, U+BBFF-BC00, U+BC0B, U+BC0D, U+BC0F, U+BC11, U+BC14-BC16, U+BC18, U+BC1B-BC1D, U+BC29, U+BC30-BC31, U+BC34, U+BC43, U+BC84, U+BC88, U+BC8C, U+BC94-BC95, U+BCA0-BCA1, U+BCA4, U+BCA8, U+BCC0, U+BCC4, U+BCD1, U+BCF4-BCF5, U+BCF8, U+BD80-BD81, U+BD84, U+BD88, U+BD99, U+BDF0, U+BE0C, U+BE14, U+BE44, U+BE48, U+BE4C, U+BE57, U+BE59, U+BE60-BE61, U+BE68, U+BFD0, U+C058, U+C068, U+C0AC-C0AD, U+C0B0, U+C0B4, U+C0BC-C0BD, U+C0C1, U+C0C8-C0C9, U+C0DD, U+C0F7, U+C11C-C11E, U+C120, U+C124, U+C131, U+C138-C139, U+C13C, U+C140, U+C14B, U+C154, U+C158, U+C15C, U+C168, U+C178, U+C18C-C18D, U+C190, U+C194, U+C1A1, U+C1C4, U+C1E0, U+C1FC, U+C218, U+C21C, U+C228, U+C22B, U+C26C, U+C2A4, U+C2AC, U+C2B5, U+C2B9, U+C2DC-C2DD, U+C2E0, U+C2E4, U+C2EC-C2ED, U+C2F1, U+C2F6, U+C2F8, U+C308, U+C313, U+C368, U+C378, U+C4F0, U+C4F4, U+C4F8, U+C528-C529, U+C544-C545, U+C548-C54A, U+C54C, U+C555, U+C558-C559, U+C55E, U+C560-C561, U+C564, U+C568, U+C571, U+C575, U+C57C-C57D, U+C591, U+C5B4-C5B5, U+C5B8, U+C5BC, U+C5C5-C5C8, U+C5CE, U+C5D0, U+C5D4, U+C5D8, U+C5EC-C5ED, U+C5F0, U+C5F4, U+C600-C601, U+C605-C606, U+C608, U+C610, U+C624, U+C628, U+C62C, U+C62E, U+C634-C635, U+C640, U+C644, U+C654-C655, U+C65C, U+C678, U+C67C, U+C694, U+C6A9, U+C6B0, U+C6B4, U+C6B8, U+C6C0, U+C6C3, U+C6CC, U+C6D0, U+C6D4, U+C6E0, U+C6E8, U+C6F9, U+C704, U+C708, U+C720-C721, U+C728, U+C73C, U+C740, U+C744, U+C74C, U+C751, U+C758, U+C774-C775, U+C778, U+C77C-C77D, U+C783-C785, U+C788-C78A, U+C790-C791, U+C794, U+C798, U+C7A0-C7A1, U+C7A5-C7A6, U+C7AC-C7AD, U+C7C1, U+C800-C801, U+C804, U+C808, U+C810-C811, U+C815, U+C81C-C81D, U+C820, U+C838, U+C84C, U+C870-C871, U+C874, U+C878, U+C881, U+C885, U+C88B-C88C, U+C8FC, U+C900, U+C904, U+C90C, U+C911, U+C988-C989, U+C98C, U+C990, U+C998, U+C99D, U+C9C0-C9C1, U+C9C4, U+C9C8, U+C9D0-C9D1, U+C9D5, U+C9DD, U+C9E7, U+C9F1, U+C9F8, U+CABD, U+CC28-CC29, U+CC2E, U+CC30, U+CC38, U+CC3D-CC3E, U+CC44-CC45, U+CC98, U+CC9C, U+CCA0, U+CCA8-CCA9, U+CCAB, U+CCAD, U+CCB4, U+CCD0, U+CD08, U+CD1D, U+CD5C, U+CD94-CD95, U+CD98, U+CD9C, U+CDA4, U+CDA9, U+CDB0, U+CDE8, U+CE20-CE21, U+CE35, U+CE58-CE59, U+CE5C, U+CE68-CE69, U+CE6D, U+CE74, U+CE78, U+CE90, U+CE94, U+CEA1, U+CEE4, U+CEE8, U+CEEC, U+CEF4, U+CEF7, U+CF00, U+CF08, U+CF1C, U+CF54, U+CF58, U+CF5C, U+CFE0, U+CFFC, U+D000, U+D050, U+D06C, U+D070, U+D074, U+D07C, U+D0A4, U+D0B7, U+D0B9, U+D0C0-D0C1, U+D0C4, U+D0C8, U+D0D0, U+D0DC-D0DD, U+D0EC-D0ED, U+D130, U+D134, U+D140, U+D14C-D14D, U+D150, U+D154, U+D15C-D15D, U+D1A0-D1A1, U+D1A4, U+D1B1, U+D1B5, U+D1F4, U+D22C, U+D230, U+D234, U+D284, U+D295, U+D29C, U+D2B8-D2B9, U+D2BC, U+D2C0, U+D2F0-D2F1, U+D2F4, U+D2F8, U+D300-D301, U+D305, U+D30C, U+D310, U+D314, U+D31D, U+D328-D329, U+D32C, U+D338, U+D37C, U+D398-D399, U+D3B8, U+D3BC, U+D3C9, U+D3EC-D3ED, U+D3F0, U+D3F4, U+D3FC, U+D45C, U+D478, U+D480, U+D488, U+D48B, U+D48D, U+D4E8, U+D504, U+D508, U+D50C, U+D514, U+D53C-D53D, U+D540, U+D544, U+D551, U+D558-D559, U+D55C, U+D560, U+D568-D569, U+D56D, U+D574-D575, U+D578, U+D584, U+D588-D589, U+D5A5, U+D5C8, U+D5D8, U+D5E4, U+D5EC, U+D604, U+D611, U+D614-D615, U+D61C, U+D638, U+D63C, U+D640, U+D648, U+D64D, U+D654-D655, U+D658, U+D65C, U+D669, U+D68C-D68D, U+D69F, U+D6A8, U+D6C4-D6C5, U+D6D1, U+D720, U+D749, U+D750, U+D754, U+D758, U+D761, U+D76C, U+D770, U+D788, U+D78C, U+D790, U+D798, U+D7A3',
      // <ui-unicode-range:end>
    },
  ],
})

/** 기호 조각 — unicode-range 는 scripts/split-pretendard-web.py 의 SYM_RANGES 와 같아야 한다 */
export const pretendardSym = localFont({
  src: [
    { path: '../public/fonts/PretendardVariable.sym.woff2', weight: '100 900', style: 'normal' },
  ],
  variable: '--font-pretendard-sym',
  display: 'swap',
  preload: false,
  adjustFontFallback: false,
  declarations: [
    {
      prop: 'unicode-range',
      value:
        'U+131, U+152-153, U+2C6, U+2DA, U+2DC, U+2000-206F, U+20A9, U+20AC, U+2100-215F, U+2190-22FF, U+2460-24FF, U+25A0-26FF, U+3000-303F, U+3131-318E, U+3200-32FF, U+FF01-FF5E, U+FFE0-FFE6',
    },
  ],
})

/** KS X 1001 한글 2,350자 조각 — 화면 문구 밖 한글(공지 본문·사용자 입력)이 나올 때만 받는다 */
export const pretendardKsx = localFont({
  src: [
    { path: '../public/fonts/PretendardVariable.ksx.woff2', weight: '100 900', style: 'normal' },
  ],
  variable: '--font-pretendard-ksx',
  display: 'swap',
  preload: false,
  adjustFontFallback: false,
  declarations: [{ prop: 'unicode-range', value: 'U+AC00-D7A3' }],
})
