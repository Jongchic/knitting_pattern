# 뜨개 배색 미리보기 웹앱 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 칸 차트 도안(PDF·사진)을 브라우저 안에서 분석해 범례 기준 색 그룹으로 나누고, 그룹별 색을 고르면 편물처럼 보이는 미리보기를 보여 주는 정적 웹앱.

**Architecture:** 빌드 도구 없는 정적 사이트(HTML + ES 모듈). 이미지 처리 순수 함수(`src/core/*`)와 화면(`src/ui/*`)을 나눈다. 순수 함수는 브라우저 테스트 페이지(`tests/test.html`)에서 합성 이미지로 검증하고, 실제 도안 정답 비교는 저장소 밖 로컬 파일로 한다.

**Tech Stack:** Vanilla JS (ES2022 modules), Canvas 2D, pdf.js `pdfjs-dist@4.10.38` (jsDelivr CDN ESM), localStorage. 로컬 서버는 `python3 -m http.server`.

**Spec:** `docs/specs/2026-12-16-knit-colorwork-design.md`

## Global Constraints

- 정적 파일만. 서버 코드, API 호출, 분석 결과/도안 파일의 외부 전송 금지 (CDN에서 라이브러리를 *받는* 것만 허용).
- 모든 이미지 처리는 브라우저 Canvas에서.
- 유료 도안 PDF와 그로부터 만든 정답 데이터는 저장소에 넣지 않는다: `tests/fixtures-local/`은 `.gitignore`.
- 휴대폰 세로 화면(폭 375px)에서 쓸 수 있어야 한다.
- 편물 코 비율 가로:세로 ≈ 4:3, 타원 테두리 = 채움색 × 0.72 밝기, 코 사이 틈 = 바탕 그룹 색 × 0.55 밝기, 그라데이션/질감 없음.
- 저장은 그 기기의 localStorage에만. 원본 이미지는 저장하지 않고 분석 결과(격자, 그룹)만 저장.
- UI 문구는 한국어.

## Review Focus

1. **22쪽짜리 PDF를 휴대폰에서 열 때 메모리 부족** — 썸네일은 저해상도(긴 변 240px)로만 그리고, 고해상도는 고른 쪽만 렌더. → Task 6 테스트 `renders thumbnails at <=240px`.
2. **아이폰 사진의 EXIF 회전** — 세로로 찍은 사진이 눕혀져 들어오면 모서리·격자가 다 틀린다. `createImageBitmap(file, {imageOrientation: 'from-image'})` 사용. → Task 6 테스트 `loadImageFile respects orientation option`.
3. **범례 색끼리 매우 가까운 경우 (샘플 도안 1 B 연회색 vs E 흰색, 조명 보정 후)** — 임계값 판정 전에 반드시 "가장 가까운 그룹"을 고른다. → Task 2 테스트 `close grays go to nearest group`.
4. **localStorage 용량 초과·사생활 보호 모드** — 저장 실패해도 앱은 계속 동작하고 "이 기기에 저장하지 못했어요" 안내. → Task 7 테스트 `saveProjects returns false on quota error`.
5. **차트가 아닌 파일·암호 걸린 PDF·깨진 파일** — 멈추지 않고 "이 파일을 열 수 없어요" 안내. → Task 6 테스트 `loadPdf rejects garbage with PdfOpenError`.

---

## 파일 구조

```
index.html                 앱 진입점, 단계별 화면 컨테이너
styles.css                 레이아웃 (모바일 우선, 768px 이상 2열)
src/core/color.js          색 변환·거리·중앙값
src/core/classify.js       칸 → 그룹 분류, 군집 대체, 바탕 처리, 그룹 합치기
src/core/grid.js           차트 영역 제안, 격자 칸 수 검출, 칸 색 샘플링
src/core/legend.js         범례 견본 색 추출
src/core/warp.js           호모그래피, 원근 펴기, 사진 모서리 제안
src/core/lighting.js       밝기 고르기·화이트밸런스
src/core/raster.js         파일→캔버스, PDF 로드/렌더, 쪽 점수
src/core/project.js        프로젝트 모델, localStorage 저장
src/core/presets.js        빠른 배색 팔레트와 적용
src/render/chart.js        차트 보기 그리기
src/render/knit.js         편물 보기 그리기, PNG 내보내기
src/ui/app.js              단계 전환, 상태
src/ui/step-open.js        파일 열기·쪽 고르기
src/ui/step-region.js      사각형/네 모서리 지정, 격자 조정
src/ui/step-legend.js      범례 지정, 기타 칸 검토
src/ui/step-color.js       배색 화면(그룹 색, 합치기, 칸 칠하기, 내보내기)
tests/test.html            테스트 러너 페이지
tests/harness.js           test/assert 최소 구현
tests/synthetic.js         합성 차트/사진 생성기
tests/*.test.js            모듈별 테스트
tests/fixtures-local/      (gitignore) 실제 PDF + 정답 JSON
.claude/launch.json        로컬 서버 실행 설정
```

## 공통 타입 (모든 태스크가 따른다)

```js
// RGB = [r, g, b] (0–255 정수)
// Rect = { x, y, w, h }  (픽셀, 이미지 좌표)
// Point = { x, y }
// Group = { id: string, name: string, source: RGB, color: '#rrggbb' }
// CellValue: 0 이상 = groups 배열 인덱스, OTHER = -1, OUTSIDE = -2
// Chart = { id, name, cols, rows, cells: number[] /* 길이 cols*rows, 행 우선, 0행 = 차트 맨 위 */,
//           otherColors: { [cellIndex]: RGB } }
// Project = { id, name, groups: Group[], charts: Chart[], activeChartId, updatedAt }
export const OTHER = -1, OUTSIDE = -2;   // src/core/classify.js 에서 export
```

---

### Task 0: 환경 준비와 테스트 러너

**사전 조건 (사람이 해야 함):** 이 Mac에는 Xcode Command Line Tools가 없어 `git`·`python3`가 동작하지 않는다. 사용자가 터미널에서 `xcode-select --install`을 실행해 설치를 마쳐야 한다(비밀번호·동의 필요).

**Files:**
- Create: `.gitignore`, `.claude/launch.json`, `tests/test.html`, `tests/harness.js`, `tests/smoke.test.js`

**Interfaces:**
- Produces: `test(name: string, fn: () => void|Promise<void>)`, `assert(cond, msg)`, `assertEqual(actual, expected, msg)` (깊은 비교, JSON 기준), `assertClose(a: number, b: number, tol: number, msg)` — `tests/harness.js`. `tests/test.html`은 `tests/*.test.js`를 import 목록으로 불러 실행하고 `#summary`에 `"N passed, M failed"`를 쓴다. 실패 항목은 `#failures`에 이름과 메시지.

- [ ] **Step 1:** `git init`, `.gitignore`에 `tests/fixtures-local/`, `.DS_Store`.
- [ ] **Step 2:** `.claude/launch.json`: name `"static"`, runtimeExecutable `"python3"`, runtimeArgs `["-m","http.server","8000"]`, port `8000`.
- [ ] **Step 3:** 하네스와 러너 작성, `smoke.test.js`에 `test('harness works', () => assertEqual({a:[1]}, {a:[1]}))` 하나와 일부러 실패하는 테스트 하나.
- [ ] **Step 4:** preview_start `static` → `http://localhost:8000/tests/test.html`. Expected: `1 passed, 1 failed`.
- [ ] **Step 5:** 실패 테스트 삭제 후 Expected: `1 passed, 0 failed`. 커밋 `"chore: scaffold test runner"`.

---

### Task 1: 색 유틸리티

**Files:** Create `src/core/color.js`, Test `tests/color.test.js`

**Interfaces:**
- Produces: `hexToRgb(hex) -> RGB`, `rgbToHex(RGB) -> string`, `rgbToLab(RGB) -> [L,a,b]` (sRGB D65), `deltaE(RGB, RGB) -> number` (CIE76, Lab 유클리드), `medianColor(data: Uint8ClampedArray, width, rect: Rect) -> RGB` (채널별 중앙값, 알파 무시), `shade(hex, factor) -> hex` (각 채널 × factor, 반올림).

- [ ] **Step 1: 실패하는 테스트**
```js
test('hex roundtrip', () => assertEqual(rgbToHex(hexToRgb('#4a4e78')), '#4a4e78'));
test('lab of white', () => { const [L,a,b]=rgbToLab([255,255,255]); assertClose(L,100,0.5); assertClose(a,0,0.5); assertClose(b,0,0.5); });
test('deltaE black-white ~100', () => assertClose(deltaE([0,0,0],[255,255,255]),100,0.5));
test('median ignores outliers', () => { /* 4x4 이미지: 15픽셀 [10,20,30], 1픽셀 [255,0,0] */ assertEqual(medianColor(data,4,{x:0,y:0,w:4,h:4}),[10,20,30]); });
test('shade', () => assertEqual(shade('#c8c8c8',0.5),'#646464'));
```
- [ ] **Step 2:** 실행 → 실패 확인 (import 에러).
- [ ] **Step 3:** 구현.
- [ ] **Step 4:** 실행 → 모두 PASS.
- [ ] **Step 5:** 커밋 `"feat: color utilities"`.

---

### Task 2: 칸 분류

**Files:** Create `src/core/classify.js`, Test `tests/classify.test.js`

**Interfaces:**
- Consumes: `deltaE`, `rgbToHex` (Task 1)
- Produces:
  - `export const OTHER = -1, OUTSIDE = -2, OTHER_DELTA_E = 25`
  - `classifyCells(colors: RGB[], groups: Group[], threshold = OTHER_DELTA_E) -> { cells: number[], otherColors: {[i]: RGB} }` — 각 칸은 deltaE가 가장 작은 그룹. 그 최소값 > threshold면 OTHER, 색을 otherColors에 저장.
  - `clusterGroups(colors: RGB[], mergeDeltaE = 12, minShare = 0.01) -> Group[]` — 범례 없을 때. 탐욕 군집(첫 색을 중심으로, 중심과 mergeDeltaE 이하면 합류, 중심은 소속 색 평균으로 갱신). 전체 칸의 minShare 미만인 군집은 버린다(이후 classify에서 OTHER가 됨). 그룹 순서는 칸 수 내림차순, 이름 `그룹 1…`, `color` = `source`의 hex.
  - `resolveAsBackground(chart: Chart, index: number) -> Chart` — 칸을 상하좌우 이웃(OTHER·OUTSIDE 제외) 중 최빈 그룹으로. 이웃이 없으면 차트 전체 최빈 그룹. otherColors에서 제거. 새 객체 반환.
  - `mergeGroups(project: Project, keepIdx: number, dropIdx: number) -> Project` — 모든 차트의 dropIdx 칸을 keepIdx로, dropIdx보다 큰 인덱스는 1씩 당김, groups에서 제거.
  - `dominantGroup(chart: Chart) -> number` — OTHER/OUTSIDE 제외 최빈 그룹.

- [ ] **Step 1: 실패하는 테스트**
```js
const G = (hex,i)=>({id:'g'+i,name:'그룹 '+(i+1),source:hexToRgb(hex),color:hex});
test('nearest group', () => assertEqual(classifyCells([[250,250,250],[90,90,90]],[G('#ffffff',0),G('#5f5f5f',1)]).cells,[0,1]));
test('close grays go to nearest group', () => assertEqual(classifyCells([[214,214,214],[246,246,246]],[G('#d6d6d6',0),G('#ffffff',1)]).cells,[0,1]));
test('far color becomes OTHER', () => { const r=classifyCells([[230,120,40]],[G('#ffffff',0),G('#000000',1)]); assertEqual(r.cells,[OTHER]); assertEqual(r.otherColors[0],[230,120,40]); });
test('cluster fallback finds 3 groups and drops rare', () => { /* 100칸: 60 흰, 30 남색, 9 초록, 1 주황 */ assertEqual(clusterGroups(cols).length, 3); });
test('resolveAsBackground uses neighbor majority', () => { /* 3x3, 가운데 OTHER, 이웃 3개 0, 1개 1 */ assertEqual(resolveAsBackground(ch,4).cells[4],0); });
test('mergeGroups reindexes', () => { /* groups 3개, cells [0,1,2] */ const p=mergeGroups(proj,0,1); assertEqual(p.charts[0].cells,[0,0,1]); assertEqual(p.groups.length,2); });
```
- [ ] **Step 2:** 실행 → FAIL.
- [ ] **Step 3:** 구현.
- [ ] **Step 4:** 실행 → PASS.
- [ ] **Step 5:** 커밋 `"feat: cell classification and group ops"`.

---

### Task 3: 합성 이미지 생성기 + 격자

**Files:** Create `tests/synthetic.js`, `src/core/grid.js`, Test `tests/grid.test.js`

**Interfaces:**
- Produces (테스트용) `tests/synthetic.js`:
  - `makeChartCanvas({cols, rows, cell=12, palette: string[], cells: number[], line='#888888', lineW=1, margin=40, page={w,h}|null, extras=true}) -> { canvas, rect: Rect }` — 흰 바탕 위에 격자 차트를 그림. `extras`면 차트 오른쪽에 숫자 글씨, 아래쪽에 작은 텍스트 블록, 차트 위에 빨간 2px 반복 테두리(격자선 위)를 그린다. `rect`는 차트 바깥 테두리.
  - `randomCells(cols, rows, nColors, seed) -> number[]` (결정적 의사난수)
- Produces `src/core/grid.js`:
  - `sampleCells(img: ImageData, rect: Rect, cols, rows) -> RGB[]` — 각 칸 가운데 50%×50% 영역의 `medianColor`. 행 우선, 0행=위.
  - `detectGrid(img: ImageData, rect: Rect) -> { cols, rows }` — 아래 알고리즘.
  - `suggestChartRect(img: ImageData) -> Rect|null` — 아래 알고리즘.

`detectGrid` 알고리즘 (칸 색이 같은 이웃 칸 사이에도 격자선이 있다는 점을 이용):
```
gray = 휘도. 열 프로파일 P[x] = Σ_y |gray[x+1,y] - gray[x-1,y]| (rect 안)
P에서 평균을 빼고 자기상관 A[k], k ∈ [4, rect.w/3]
period = A가 최대인 k (첫 번째 국소 최대 중 A[k] >= 0.6*max 인 가장 작은 k → 배수 주기 방지)
cols = round(rect.w / period). rows도 같은 방식.
```
`suggestChartRect` 알고리즘: 긴 변 600px로 축소 → 종이색(가장자리 픽셀 중앙값)에서 deltaE > 15인 픽셀 마스크 → 8방향 연결 성분 → 넓이가 가장 큰 성분의 경계 사각형을 원래 좌표로 환산. 성분 넓이가 이미지의 1% 미만이면 null.

- [ ] **Step 1: 실패하는 테스트**
```js
test('sampleCells reads exact colors', () => { const cells=randomCells(24,34,5,1); const {canvas,rect}=makeChartCanvas({cols:24,rows:34,palette:P5,cells}); /* sample → classify against P5 */ assertEqual(classified, cells); });
test('sampling ignores red repeat border', () => { /* 위와 같지만 extras:true, 빨간 테두리 위 칸도 정답 */ });
test('detectGrid 24x34', () => assertEqual(detectGrid(img, rect), {cols:24, rows:34}));
test('detectGrid 20x46 with long flat stripes', () => { /* 줄무늬식: 행마다 단색 줄무늬 */ assertEqual(detectGrid(img, rect), {cols:20, rows:46}); });
test('detectGrid with cell=7px', () => assertEqual(detectGrid(img7, rect7), {cols:24, rows:34}));
test('suggestChartRect finds chart not text', () => { const r=suggestChartRect(pageImg); ['x','y','w','h'].forEach(k=>assertClose(r[k],rect[k],4)); });
```
- [ ] **Step 2:** 실행 → FAIL.
- [ ] **Step 3:** 구현.
- [ ] **Step 4:** 실행 → PASS.
- [ ] **Step 5:** 커밋 `"feat: grid detection and cell sampling"`.

---

### Task 4: 범례 견본 추출

**Files:** Create `src/core/legend.js`, Test `tests/legend.test.js`

**Interfaces:**
- Consumes: `medianColor`, `deltaE`
- Produces: `extractLegendSwatches(img: ImageData, rect: Rect) -> RGB[]` — rect 안에서 종이색과 deltaE > 8 이거나 테두리로 둘러싸인 **정사각형에 가까운 칸(가로세로비 0.6–1.6, 변 ≥ 6px)** 을 연결 성분으로 찾는다. 흰 견본(테두리만 있는 칸)은 테두리 안쪽 색을 쓴다. 위→아래, 왼→오른 순서. 글자(가는 획, 정사각형 아님)는 제외. 서로 deltaE < 3인 견본은 하나로.
- 그룹 생성은 호출자가: `swatches.map((s,i)=>({id, name:'그룹 '+(i+1), source:s, color:rgbToHex(s)}))`.

- [ ] **Step 1: 실패하는 테스트**
```js
test('5 swatches incl. outlined white, text ignored', () => { /* 세로로 견본 5개(진회,연회,검정,중회,흰색 테두리)+ 옆에 'Color A' 같은 글자 + 빨간 테두리 사각형 견본('Pattern repeat': 안쪽 흰색) */ const s=extractLegendSwatches(img,rect); assertEqual(s.length,5); assert(deltaE(s[4],[255,255,255])<5); });
```
(빨간 테두리 견본은 안쪽이 흰색이라 흰 견본과 deltaE<3로 합쳐지므로 5개가 된다. 이 동작이 의도다.)
- [ ] **Step 2:** FAIL 확인. **Step 3:** 구현. **Step 4:** PASS. **Step 5:** 커밋 `"feat: legend swatch extraction"`.

---

### Task 5: 원근 펴기와 조명 보정

**Files:** Create `src/core/warp.js`, `src/core/lighting.js`, Test `tests/warp.test.js`; Modify `tests/synthetic.js`

**Interfaces:**
- Produces `tests/synthetic.js`: `makePhoto(srcCanvas, corners: Point[4] /* TL,TR,BR,BL 목적지 */, {outW, outH, lightFrom=0.55, lightTo=1.0, bg='#6b5a48'}) -> canvas` — 원본을 corners로 원근 변환해 탁자색 바탕 위에 놓고, 왼쪽 위→오른쪽 아래로 밝기를 lightFrom→lightTo 곱함, 색온도를 따뜻하게([1.0,0.95,0.85] 곱).
- Produces `src/core/warp.js`:
  - `solveHomography(src: Point[4], dst: Point[4]) -> number[9]` (8×8 가우스 소거, h33=1)
  - `applyHomography(H, p: Point) -> Point`
  - `warpPerspective(img: ImageData, corners: Point[4] /* TL,TR,BR,BL in img */, outW, outH) -> ImageData` — 출력 픽셀마다 역매핑 + 쌍선형 보간.
  - `suggestCorners(img: ImageData) -> Point[4]` — 긴 변 600px로 축소, 휘도 Otsu 이진화, 밝은 쪽 최대 연결 성분, 그 성분에서 x+y 최소(TL), x−y 최대(TR), x+y 최대(BR), x−y 최소(BL). 원래 좌표로 환산.
  - `outputSizeFor(corners) -> {w, h}` — 마주보는 변 길이의 최댓값.
- Produces `src/core/lighting.js`: `normalizeLighting(img: ImageData) -> ImageData` — 1/16 축소 → 채널별 7×7 최댓값 필터 → 5×5 박스 블러 → 쌍선형 확대 = 배경 추정 B. 출력 = clamp(pixel / B × 255). (종이를 흰색으로 맞추므로 화이트밸런스도 함께 된다.)

- [ ] **Step 1: 실패하는 테스트**
```js
test('homography maps corners', () => { const H=solveHomography(S,D); S.forEach((p,i)=>{const q=applyHomography(H,p); assertClose(q.x,D[i].x,1e-6); assertClose(q.y,D[i].y,1e-6);}); });
test('suggestCorners within 6px', () => { /* makePhoto with known corners */ suggestCorners(img).forEach((p,i)=>{assertClose(p.x,C[i].x,6);assertClose(p.y,C[i].y,6);}); });
test('synthetic photo → exact cells after warp+lighting', () => {
  /* 24x34 차트 페이지 → makePhoto(기울기 ~15°, 밝기 0.55→1.0) → warpPerspective(정답 모서리) → normalizeLighting
     → suggestChartRect → detectGrid == {24,34} → sampleCells → classify(범례 = 원본 팔레트) == 정답 cells */ });
test('lighting evens a gradient', () => { /* 흰 종이 × 0.55→1.0 그라데이션 → 정규화 후 모든 픽셀 휘도 ≥ 240 */ });
```
- [ ] **Step 2:** FAIL. **Step 3:** 구현. **Step 4:** PASS. **Step 5:** 커밋 `"feat: perspective warp and lighting normalization"`.

---

### Task 6: 파일 읽기 (PDF·사진)

**Files:** Create `src/core/raster.js`, Test `tests/raster.test.js`

**Interfaces:**
- Produces:
  - `class PdfOpenError extends Error`, `class ImageOpenError extends Error`
  - `loadPdf(data: ArrayBuffer) -> Promise<{ pageCount, renderPage(i /*0-based*/, maxSide: number) -> Promise<HTMLCanvasElement> }>` — pdf.js는 `https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.min.mjs`에서 동적 import, worker는 같은 버전 `pdf.worker.min.mjs`. 열기 실패(암호 포함) 시 PdfOpenError.
  - `THUMB_MAX = 240`, `PAGE_MAX = 2400` — 썸네일과 분석용 렌더의 긴 변 상한.
  - `loadImageFile(file: Blob, opts = {imageOrientation:'from-image'}) -> Promise<HTMLCanvasElement>` — `createImageBitmap(file, opts)`; 실패 시 ImageOpenError. 긴 변을 PAGE_MAX로 축소.
  - `scorePage(canvas) -> number` — `suggestChartRect` 후 `detectGrid`; cols≥5 && rows≥5면 cols*rows, 아니면 0.
  - `toImageData(canvas) -> ImageData`

- [ ] **Step 1: 실패하는 테스트**
```js
test('loadPdf rejects garbage with PdfOpenError', async () => { let e; try{await loadPdf(new TextEncoder().encode('hello').buffer)}catch(x){e=x} assert(e instanceof PdfOpenError); });
test('renders thumbnails at <=240px', async () => { /* tests/fixtures-local/sample-1.pdf 있으면: renderPage(8,THUMB_MAX) 긴 변 ≤ 240; 없으면 skip */ });
test('loadImageFile respects orientation option', async () => { /* createImageBitmap을 감싸는 spy로 opts.imageOrientation==='from-image' 확인 */ });
test('scorePage: chart page > text page', () => { /* 합성 차트 페이지 점수 > 0, 글자만 있는 페이지 0 */ });
```
`harness.js`에 `skip(msg)` 추가 (Task 0 하네스 확장; 요약에 `"K skipped"` 표시).
- [ ] **Step 2:** FAIL. **Step 3:** 구현. **Step 4:** PASS. **Step 5:** 커밋 `"feat: pdf and image loading"`.

---

### Task 7: 프로젝트 모델과 저장

**Files:** Create `src/core/project.js`, `src/core/presets.js`, Test `tests/project.test.js`

**Interfaces:**
- Produces `project.js`:
  - `newProject(name) -> Project`, `addChart(project, chart: Omit<Chart,'id'>) -> Project`, `setGroupColor(project, idx, hex) -> Project`, `resetColors(project) -> Project` (color = source hex), `setCell(project, chartId, index, value) -> Project`, `addGroup(project, hex) -> Project` (그룹 나누기 = 새 그룹 + 칸 칠하기)
  - `STORAGE_KEY = 'knit-colorwork:v1'`, `saveProjects(projects: Project[], storage = localStorage) -> boolean` (예외 시 false), `loadProjects(storage = localStorage) -> Project[]` (없거나 깨지면 [])
- Produces `presets.js`: `PRESETS: {name: string, colors: string[] /* 6색, 밝은→어두운 */}[]` — `도안 사진 배색 예시` (`#f0eadc #a9c8de #8c7b6b #c6423a #4a4e78 #2e2a26`), `라일락·브라운` (`#f2e9d7 #c4b4da #d9823b #b08a5a #5a3d2e #2b211b`), `숲` (`#eef0e2 #c9d6a3 #97a86b #6b7f4a #3f4f35 #23291e`); `applyPreset(project, preset) -> Project` — 그룹을 source 명도(Lab L) 내림차순 정렬해 팔레트를 순서대로 배정. 그룹이 6개보다 많으면 팔레트를 순환.

- [ ] **Step 1: 실패하는 테스트**
```js
test('save/load roundtrip', () => { const s=memStorage(); assert(saveProjects([p],s)); assertEqual(loadProjects(s),[p]); });
test('saveProjects returns false on quota error', () => assertEqual(saveProjects([p],{setItem(){throw new DOMException('x','QuotaExceededError')}}),false));
test('loadProjects tolerates garbage', () => assertEqual(loadProjects(memStorage({[STORAGE_KEY]:'{oops'})),[]));
test('applyPreset maps by lightness', () => { /* groups source: 검정, 흰색 → 흰색 그룹이 팔레트[0] */ });
```
- [ ] **Step 2:** FAIL. **Step 3:** 구현. **Step 4:** PASS. **Step 5:** 커밋 `"feat: project model, persistence, presets"`.

---

### Task 8: 차트 보기·편물 보기 그리기

**Files:** Create `src/render/chart.js`, `src/render/knit.js`, Test `tests/render.test.js`

**Interfaces:**
- Consumes: `shade`, `dominantGroup`, `OTHER`, `OUTSIDE`
- Produces:
  - `drawChart(canvas, chart, groups, {cell=10}) -> void` — 그룹 색으로 칸 채움, 0.5px 회색 격자선; OTHER는 otherColors 색 + 대각선 두 줄(X); OUTSIDE는 그리지 않음(투명).
  - `knitRepeats(cols) -> number` — cols ≤ 40 → 3, ≤ 80 → 2, 그 외 1.
  - `drawKnit(canvas, chart, groups, {stitchW=10}) -> void` — stitchH = stitchW×0.75. 각 칸(OUTSIDE 제외)의 사각형을 `shade(dominant색,0.55)`로 칠한 뒤, 두 다리를 그림: 중심 (cx ± 0.22W, cy), 회전 ∓0.55rad, 타원 반지름 (0.26W, 0.78H), 채움 = 칸 그룹 색(OTHER는 otherColors), 테두리 0.7px = `shade(채움,0.72)`. 위쪽 행부터가 아니라 **아래 행부터 위로** 그려 위 코가 아래 코를 덮게 한다(시안과 같음). 가로로 `knitRepeats` 회 이어 붙임. devicePixelRatio 반영.
  - `exportPng(canvas, filename) -> void` — `canvas.toBlob` → `<a download>`.

- [ ] **Step 1: 실패하는 테스트**
```js
test('knit pixel at stitch center = group color', () => { /* 2x2 차트, 그룹 색 #c6423a, (0,0) 칸 왼쪽 다리 중심 픽셀 deltaE < 3 */ });
test('gap color = dominant shaded 0.55', () => { /* 코 사이 틈 위치 픽셀 = shade(dominant,0.55) ±3 */ });
test('OUTSIDE not drawn', () => { /* 해당 칸 중심 알파 0 */ });
test('repeats', () => assertEqual([knitRepeats(24),knitRepeats(60),knitRepeats(200)],[3,2,1]));
```
- [ ] **Step 2:** FAIL. **Step 3:** 구현. **Step 4:** PASS. **Step 5:** 커밋 `"feat: chart and knit renderers"`.

---

### Task 9: 앱 뼈대와 "열기" 단계

**Files:** Create `index.html`, `styles.css`, `src/ui/app.js`, `src/ui/step-open.js`

**Interfaces:**
- Consumes: `loadPdf`, `loadImageFile`, `scorePage`, `THUMB_MAX`, `PAGE_MAX`, `loadProjects`, `saveProjects`
- Produces: `app.js`의 `state = { projects, project, source: { kind:'pdf'|'image', pdf?, pageIndex?, canvas? } }`, `goTo(step: 'open'|'region'|'legend'|'color')`, `update(mutator: (project)=>Project)` (저장 포함, 실패 시 상단 안내 `이 기기에 저장하지 못했어요` 한 번 표시).
- 화면: 첫 화면에 `도안 열기` 버튼(`<input type=file accept="application/pdf,image/*">`), 휴대폰에선 `사진 찍기`(`capture="environment"`). 이전 프로젝트 목록(이름, 수정일). PDF면 썸네일 격자, `scorePage>0`인 쪽을 앞에 `차트 있음` 표시와 함께. 이미지면 바로 region 단계(사진 모드).
- 오류: PdfOpenError/ImageOpenError → `이 파일을 열 수 없어요. PDF나 사진 파일인지 확인해 주세요.`

- [ ] **Step 1:** 구현.
- [ ] **Step 2: 확인** — preview `http://localhost:8000/`, `tests/fixtures-local/sample-1.pdf` 열기. Expected: 썸네일 11개, 9·10쪽이 앞에 `차트 있음`. 텍스트 파일 열기 → 위 오류 문구.
- [ ] **Step 3:** resize_window mobile → 썸네일 2열, 가로 스크롤 없음.
- [ ] **Step 4:** 커밋 `"feat: app shell and open step"`.

---

### Task 10: "영역" 단계 — 사각형·네 모서리·격자 조정

**Files:** Create `src/ui/step-region.js`

**Interfaces:**
- Consumes: `suggestChartRect`, `detectGrid`, `suggestCorners`, `warpPerspective`, `outputSizeFor`, `normalizeLighting`, `toImageData`
- Produces: 다음 단계로 `{ img: ImageData, rect: Rect, cols, rows }` 전달 (`state.region`).
- 사진 모드: 먼저 네 모서리 점(손가락으로 끌 수 있는 원, 지름 28px) → `펴기` → 펴진 이미지에 normalizeLighting → 사각형 단계.
- 사각형 단계: 제안 사각형(모서리 핸들 4개) 위에 격자 겹쳐 그림. `가로 칸 수`/`세로 단 수` 숫자 입력 + −/+ 버튼, 바뀌면 즉시 겹침 다시 그림. 확대(핀치·휠). Pointer Events만 사용(마우스·터치 공통).
- 한 쪽에 차트가 여러 개면: 다음 단계 뒤 `이 쪽에서 차트 하나 더` 버튼으로 다시 이 단계.

- [ ] **Step 1:** 구현.
- [ ] **Step 2: 확인** — 샘플 도안 1 9쪽: 제안 사각형이 Chart A를 감싸고 격자 겹침이 24×34. 사각형을 Chart B로 옮기면 5×34.
- [ ] **Step 3: 확인** — 합성 사진(`tests/synthetic.js`의 makePhoto로 만든 PNG를 `tests/fixtures-local/photo-sample-1.png`로 저장하는 버튼을 test.html에 둔다) 열기 → 모서리 제안이 종이 모서리 근처, 펴기 후 반듯.
- [ ] **Step 4:** 모바일 크기에서 모서리 끌기 동작 확인. 커밋 `"feat: region step with perspective and grid overlay"`.

---

### Task 11: "범례" 단계와 "배색" 단계

**Files:** Create `src/ui/step-legend.js`, `src/ui/step-color.js`

**Interfaces:**
- Consumes: `extractLegendSwatches`, `sampleCells`, `classifyCells`, `clusterGroups`, `resolveAsBackground`, `mergeGroups`, `addChart`, `setGroupColor`, `resetColors`, `setCell`, `addGroup`, `applyPreset`, `PRESETS`, `drawChart`, `drawKnit`, `exportPng`
- 범례 단계: 같은 쪽 또는 다른 쪽(쪽 선택 가능)에서 범례 사각형 지정 → 견본 목록 미리보기(색 칸 + 이름 입력, 기본 `그룹 N`). 이미 프로젝트에 그룹이 있으면(두 번째 차트) 이 단계는 `기존 그룹 사용`이 기본. `범례 없음` 선택 → clusterGroups.
- 기타 칸 검토: OTHER 칸이 있으면 차트 위에 강조, 칸(또는 같은 색 기타 칸 묶음) 선택 → `그룹 N에 넣기` / `무늬 아님(바탕으로)`. `차트 밖으로` 버튼은 OUTSIDE 지정(무늬가 아닌 영역이면 무엇이든, 같은 색 기타 칸 전체에 한 번에 적용).
- 배색 단계: 그룹 목록(색 견본 `<input type=color>`, 이름, 칸 수), `빠른 배색` 버튼들(PRESETS + `원래 차트 색`), 차트 보기 + 편물 보기(768px 이상 좌우, 미만 위아래), 차트 탭(차트 여러 개일 때), `그룹 합치기`(두 그룹 선택), `칸 칠하기` 모드(그룹 고르고 차트 칸 탭), `새 그룹`, `이미지로 저장`.

- [ ] **Step 1:** 구현.
- [ ] **Step 2: 확인 (샘플 도안 1)** — 9쪽 Chart A + 범례 → 그룹 5개, 기타 0칸. `도안 사진 배색 예시` 누르면 편물 보기가 크림/하늘/빨강 계열로 바뀜.
- [ ] **Step 3: 확인 (샘플 도안 2)** — 4쪽 범례로 그룹 4개 → 9쪽(앞판 M) 차트 추가 → 기타 칸에 주황·하늘·빨강·노랑과 작은 표시의 회색 칸 8개(9쪽은 넓은 회색 바깥 영역 없이 흰 종이) → `차트 밖으로`로 회색 칸 처리 후 편물 보기에서 그 칸이 안 그려짐.
- [ ] **Step 4:** 새로고침 후 프로젝트 목록에서 다시 열면 배색 유지. `이미지로 저장`이 PNG 내려받음.
- [ ] **Step 5:** 커밋 `"feat: legend, review, and colorwork steps"`.

---

### Task 12: 실제 도안 정답 테스트

**Files:** Create `tests/fixtures.test.js`; Local only `tests/fixtures-local/{sample-1.pdf, sample-2.pdf, truth.json}`

**Interfaces:**
- `truth.json` 형식: `{ "<name>": { file, page /*0-based*/, rect: Rect /* PAGE_MAX 렌더 기준 */, cols, rows, legendRect: Rect, legendPage, cells: number[] } }` — 대상 `sample-1-A`(page 8, 24×34), `sample-1-B`(page 8, 5×34), `sample-2-guide`(page 3, 20×46).

- [ ] **Step 1: 정답 만들기** — 앱으로 각 차트를 분석한 뒤, 차트 보기를 원본 페이지 자른 이미지와 나란히 놓고(test.html의 `비교 보기` 도우미) **칸마다 눈으로 대조**해서 틀린 칸을 고친 결과를 truth.json에 저장. 대조는 행 단위로 기록(어느 행까지 확인했는지 주석이 아닌 별도 `checkedRows` 필드).
- [ ] **Step 2: 테스트** — 각 항목: PDF 렌더(PAGE_MAX) → `sampleCells(rect, cols, rows)` → 범례 견본으로 classify → `cells`와 100% 일치. 그리고 `detectGrid(rect)`가 `{cols, rows}`와 일치. 합성 사진: `sample-1-A` 페이지 → makePhoto → 정답 모서리로 펴기 → normalizeLighting → 같은 비교(rect는 펴진 좌표로 환산). 파일이 없으면 skip.
- [ ] **Step 3:** 실행. Expected: 모두 PASS (fixtures 없는 환경에서는 skipped).
- [ ] **Step 4:** 커밋 `"test: real pattern ground-truth checks (fixtures local only)"` — truth.json은 커밋하지 않음 확인(`git status`에 안 보여야 함).

---

### Task 13: 배포 안내

**Files:** Create `README.md`

- [ ] **Step 1:** README(한국어): 로컬 실행(`python3 -m http.server 8000`), 테스트 페이지, GitHub Pages 배포 절차(저장소 Settings → Pages → main 브랜치 / root), 도안 파일과 정답 데이터는 저장소에 넣지 말 것.
- [ ] **Step 2:** 전체 테스트 실행 → `0 failed`. 모바일 크기로 샘플 도안 1 처음부터 끝까지 한 번 통과.
- [ ] **Step 3:** 커밋 `"docs: readme and deploy guide"`.
