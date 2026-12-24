# 도안 직접 만들기 1단계 Implementation Plan

> **For agentic workers:** 이 계획은 task 단위로 실행한다. 각 task는 테스트를 먼저 쓰고 구현한다. **커밋은 하지 않는다**(사용자가 따로 요청할 때만 한다). 테스트 자료는 합성 격자만 쓴다. `tests/fixtures-local/`의 도안에서 나온 값은 문서·테스트에 넣지 않는다.

**Goal:** 도안 파일 없이 빈 격자에서 새 도안을 만들고, 채우기·크기 바꾸기로 옷 한 판을 그려, 기존 배색 화면에서 그대로 배색을 바꿔 본다.

**Architecture:**
- 직접 만든 도안은 기존 차트·그룹 구조를 그대로 쓴다. 저장 형식은 바뀌지 않는다.
- 새 순수 함수는 `src/core/draw-ops.js`에 둔다. 화면은 기존 열기 화면(`step-open.js`)과 배색 화면(`step-color.js`)에 연결한다.
- 입력 칸(이름, 코 수, 단 수)은 `src/ui/pattern-form.js` 하나를 '새 도안 만들기'와 '빈 차트 더하기'가 함께 쓴다.

**Tech Stack:** 빌드 없는 ES 모듈, 자체 테스트 하네스(`tests/harness.js`, 모듈 목록은 `tests/index.js`), headless Chrome 러너(`bash scripts/run-tests.sh`).

**Spec:** `docs/specs/2026-12-23-pattern-maker.md`

> **실행 중 달라진 점 (2026-12-23):**
> - 크기 바꾸기 패널을 `src/ui/resize-panel.js`로 분리했다(`RESIZE_LABEL`도 거기서 정의).
> - `DEFAULT_GROUPS` 상수는 두지 않고 `defaultGroups()` 함수만 냈다.
> - `drawBoldLines`는 `range` 가장자리에 걸친 선도 긋는다(칸 하나를 다시 칠한 뒤 옆의 굵은 선을 살리려고).
> - 크기 바꾸기는 한도 검사를 "지워져요" 질문보다 먼저 한다. 수가 숫자가 아니면 "몇 칸인지 1 이상의 숫자로 넣어 주세요."를 보인다.
> - '빈 차트 더하기'도 '새 도안 만들기'처럼 열려 있던 파일을 놓는다(`releaseSource`). 계획에는 없었고 검토 때 더했다.
> - Task 3·4의 테스트는 한 파일에 함께 먼저 쓰고 구현했다.
> - 아래 Task 본문은 처음 계획 그대로 둔다(틀렸던 `otherColors` 예시 값 하나만 고쳤다).

## Global Constraints

- 저장 형식(`pickProject`, `pickChart`, `validChart`, `validProject`)은 고치지 않는다. 예전 저장본이 그대로 열려야 한다.
- 격자 크기 한도는 `GRID_MIN = 2`, `GRID_MAX = 200`. 만들기와 크기 바꾸기에서만 검사한다. `validChart`에는 넣지 않는다(분석으로 만든 더 큰 차트가 걸리면 안 된다).
- 빈 칸은 그룹 0(바탕색)이다. `-1`(기타)을 만들지 않는다.
- 기본 그룹: `{ id: 'g0', name: '바탕색', source: [240, 234, 220], color: '#f0eadc' }`, `{ id: 'g1', name: '무늬색', source: [74, 78, 120], color: '#4a4e78' }`.
- 10칸 굵은 선: `BOLD_EVERY = 10`. 세로선은 왼쪽에서, 가로선은 **아래에서** 10칸마다 센다. 차트 바깥 테두리에는 긋지 않는다. '차트 밖' 칸 위에도 긋는다. 모든 차트(분석한 차트 포함)에 보인다.
- 화면 문구는 한국어로 쓰고 기존 말투(“~해요”)를 따른다. `window.confirm`/`alert`는 쓰지 않는다(기존 화면은 줄 안에서 묻는다).
- 기존 테스트가 모두 통과해야 한다. 기존 테스트의 기대값을 바꿔야 하면 이유를 보고한다.
- 주석은 기존 코드처럼 영어로, "왜"를 적는다.

## Review Focus

- **열려 있던 PDF:** 썸네일이 떠 있는 상태에서 '새 도안 만들기'를 하면 `state.source`가 `null`이어야 한다. 남아 있으면 배색 화면에 엉뚱한 파일의 쪽 선택과 사진 고르기가 뜬다.
- **전부 '차트 밖':** 채우기나 줄이기로 모든 칸이 `-2`가 된 차트에서 편물 보기와 이미지 저장이 예외 없이 동작한다.
- **크기 바꾼 뒤 되돌리기:** 되돌리면 `cols`·`rows`·`cells`가 함께 돌아가고, 확대 상한과 무늬 반복 버튼 상태가 새 크기에 맞는다.
- **`otherColors` 키:** 분석한 차트(기타 칸이 있는 차트)를 왼쪽·위에서 늘리거나 줄여도 기타 칸의 색이 같은 칸을 따라간다.
- **한도 밖 입력:** 빈 값, 소수, 1, 201, 글자를 넣으면 만들어지지 않고 안내가 보인다. 크기 바꾸기가 한도를 넘으면 아무것도 바뀌지 않는다.

---

### Task 1: 순수 함수 (`src/core/draw-ops.js`)

**Files:**
- Create: `src/core/draw-ops.js`
- Test: `tests/draw-ops.test.js` (그리고 `tests/index.js`에 등록)

**Interfaces (Produces):**
- `GRID_MIN = 2`, `GRID_MAX = 200`
- `parseGridSize(text): number | null`: 앞뒤 공백을 뗀 문자열이 `GRID_MIN`~`GRID_MAX`의 정수면 그 수, 아니면 `null`. (`'40'`→40, `' 12 '`→12, `''`·`'1'`·`'201'`·`'3.5'`·`'abc'`·`'1e2'`→null)
- `DEFAULT_GROUPS`: 위 Global Constraints의 두 그룹(매번 새 객체를 돌려주는 함수 `defaultGroups()`로 낸다).
- `blankChart(name, cols, rows): { name, cols, rows, cells, otherColors }`: `cells`는 길이 `cols*rows`, 모두 0. `otherColors`는 `{}`.
- `newMadeProject(name, cols, rows): project`: `newProject(name)`에 `defaultGroups()`와 `addChart(…, blankChart('차트 1', cols, rows))`를 한 결과. `activeChartId`가 그 차트다.
- `fillCells(chart, index): number[]`: `index` 칸과 상하좌우로 이어진, 값이 같은 칸 번호 전부(자기 포함, 오름차순일 필요 없음). `index`가 범위 밖이면 `[]`. 재귀를 쓰지 않는다(4만 칸에서 호출 한도).
- `resizeChart(chart, edge, delta): chart`: `edge`는 `'top' | 'bottom' | 'left' | 'right'`, `delta`는 0이 아닌 정수(양수: 더하기, 음수: 빼기).
  - 결과의 `cols`/`rows`가 `GRID_MIN`~`GRID_MAX`를 벗어나거나 `delta`가 0·정수 아님이면 **같은 객체**를 돌려준다.
  - 더한 칸은 0. 남는 칸은 같은 자리의 값을 유지한다.
  - `otherColors`의 키는 칸 번호다. 남는 칸의 키를 새 번호로 옮기고, 사라진 칸의 키는 버린다.
  - `id`, `name`, `repeat` 등 나머지 필드는 그대로 둔다.
- `resizeLoses(chart, edge, delta): boolean`: 빼는 경우에, 사라지는 칸 중 값이 0도 `-2`(차트 밖)도 아닌 칸이 하나라도 있으면 true. 더하는 경우는 false.
- `resizeProjectChart(project, chartId, edge, delta): project`: 해당 차트에 `resizeChart`를 적용하고 `updatedAt`을 갱신한다. 바뀐 것이 없으면 **같은 project 객체**를 돌려준다.

- [ ] **Step 1: 실패하는 테스트 작성** (`tests/draw-ops.test.js`). 최소한 다음을 단언한다.
  - `parseGridSize`: 위 괄호 안의 모든 예.
  - `newMadeProject('내 도안', 3, 2)`: 그룹 2개(이름·색이 위 값), 차트 1개(`cols 3, rows 2, cells [0,0,0,0,0,0]`), `saveProjects`→`loadProjects`(메모리 storage)를 거쳐도 같은 차트가 나온다.
  - `fillCells`: 3×3에서 `[0,0,1, 0,1,1, 0,0,0]`의 index 0 → `{0,1,3,6,7,8}`; index 2 → `{2,4,5}`; 대각선으로만 닿은 칸은 포함되지 않는다; index −1과 9 → `[]`; 200×200 한 가지 값 → 길이 40000(예외 없음).
  - `resizeChart`: 2×2 `[1,2,3,4]`(값은 그룹 번호로 유효한 범위의 project가 아니어도 되는 순수 검사)에 대해
    - `('right', 1)` → cols 3, `[1,2,0, 3,4,0]`
    - `('left', 1)` → `[0,1,2, 0,3,4]`
    - `('top', 1)` → rows 3, `[0,0, 1,2, 3,4]`
    - `('bottom', 1)` → `[1,2, 3,4, 0,0]`
    - 3×2 `[1,2,3, 4,5,6]`에 `('left', -1)` → cols 2, `[2,3, 5,6]`; `('top', -1)`은 rows가 1이 되어 한도 밖이므로 같은 객체.
    - `otherColors`: 3×2에서 `{ 4: [1,2,3] }`(가운데 아래 칸)에 `('left', 1)` → 키 `6`; `('left', -1)` → 키 `2`(`('right', -1)`이면 키 `3`); `('right', -2)`는 cols 1로 한도 밖 → 같은 객체; 4×2에서 키가 사라지는 열에 있으면 버려진다.
    - `delta` 0, 1.5 → 같은 객체. 200×2에 `('right', 1)` → 같은 객체.
    - `id`, `name`, `repeat`가 유지된다.
  - `resizeLoses`: 3×2 `[0,0,1, 0,-2,0]`에서 `('right', -1)` → true, `('left', -1)` → false, `('bottom', 1)` → false.
  - `resizeProjectChart`: 바뀌면 새 project이고 다른 차트는 같은 객체; 한도 밖이면 같은 project 객체.
- [ ] **Step 2:** `bash scripts/run-tests.sh` 로 새 테스트가 실패하는지 확인.
- [ ] **Step 3:** `src/core/draw-ops.js` 구현. `newProject`, `addChart`는 `./project.js`에서 가져온다.
- [ ] **Step 4:** 전체 테스트 통과 확인.

### Task 2: 10칸 굵은 선과 되돌리기 비교 (`src/render/chart.js`, `src/ui/history.js`)

**Files:**
- Modify: `src/render/chart.js`, `src/ui/history.js`
- Test: `tests/render.test.js`, `tests/history.test.js`

**Interfaces (Produces):**
- `BOLD_EVERY = 10`, `BOLD_LINE = '#555555'`
- `drawBoldLines(ctx, cols, rows, cell, range = { c0: 0, r0: 0, c1: cols, r1: rows })`: `range`(칸 좌표, 끝 미포함) 안을 지나는 굵은 선만 긋는다. 세로선은 `c % BOLD_EVERY === 0`인 경계(0 < c < cols), 가로선은 `(rows - r) % BOLD_EVERY === 0`인 경계(0 < r < rows). 선 굵기는 `Math.max(1, cell / 8)` css px.
- `drawChart`는 칸 테두리를 그린 뒤(기타 칸 X 표시 전에) `drawBoldLines`를 부른다.
- `history.js`의 `sameChart`는 `cols`와 `rows`도 비교한다.

- [ ] **Step 1: 실패하는 테스트 작성.**
  - `render`: 12×12, 모든 칸이 흰 그룹(`#ffffff`)인 차트를 `cell: 10, dpr: 1`로 그린다. 화소 (100, 55)(열 10 경계)와 (55, 20)(아래에서 10번째 경계 = y 20)이 흰색보다 뚜렷하게 어둡다(R < 150). 화소 (50, 55)(열 5 경계)는 그보다 밝다(R > 150). 9×9 차트에는 굵은 선이 없다(같은 방식으로 (45,45) 주변 경계가 R > 150).
  - `history`: `sameSnapshot`이 `cells`가 같고 `cols`·`rows`만 다른 두 차트(2×3 대 3×2)를 다르다고 본다.
- [ ] **Step 2:** 실패 확인. **Step 3:** 구현. **Step 4:** 전체 테스트 통과 확인(기존 `render` 테스트의 화소 검사가 굵은 선 때문에 깨지면, 선이 지나는 자리인지 확인하고 보고한다).

### Task 3: 입력 칸과 열기 화면 (`src/ui/pattern-form.js`, `src/ui/step-open.js`, `src/ui/app.js`)

**Files:**
- Create: `src/ui/pattern-form.js`
- Modify: `src/ui/step-open.js`, `src/ui/app.js`, `styles.css`(필요한 만큼)
- Test: `tests/pattern-maker.test.js` (새 파일, `tests/index.js`에 등록)

**Interfaces:**
- Consumes: Task 1의 `parseGridSize`, `newMadeProject`, `blankChart`, `GRID_MIN`, `GRID_MAX`.
- Produces:
  - `createPatternForm({ nameLabel, nameValue, submitLabel, onSubmit, onCancel }): HTMLElement`: 이름(text, 최대 `PROJECT_NAME_MAX`), 코 수(가로), 단 수(세로) 입력과 버튼 둘. 숫자 입력은 `inputMode = 'numeric'`, 기본값 `40`. 제출 시 `parseGridSize`가 둘 다 통과하면 `onSubmit({ name, cols, rows })`(이름이 비면 `nameValue`를 쓴다), 아니면 폼 안에 `SIZE_ERROR`를 보인다(`role="alert"`).
  - `export const SIZE_ERROR = '코 수와 단 수는 2에서 200 사이의 숫자로 넣어 주세요.'`
  - `export const NEW_PATTERN_LABEL = '새 도안 만들기'`, `export const BLANK_CHART_LABEL = '빈 차트 더하기'`, `export const NEW_PATTERN_NAME = '새 도안'`
  - `app.js`의 `state`에 `startPaint: false`를 더한다(한 번 쓰고 지우는 앱 상태, 저장하지 않음. `reviewChartId`와 같은 방식).

**동작:**
- 일반 모드: `도안 열기`·`사진 찍기` 옆에 `새 도안 만들기` 버튼. 누르면 버튼 줄 아래에 폼이 열린다(다시 누르거나 '취소'로 닫힘).
  - 제출: `openToken++`(진행 중인 PDF 작업 취소), `releaseSource(state)`, `state.attachTo = null`, 차트 없는 임시 작업 정리(기존 `startProject`와 같은 필터), `update(() => newMadeProject(name, cols, rows))`, `state.startPaint = true`, `goTo('color')`.
- 차트 더하기 모드(`attachTarget`이 있을 때): `빈 차트 더하기` 버튼. 폼의 이름 칸은 차트 이름(기본 `차트 N`, N은 차트 수 + 1).
  - 제출: `state.project = target`, `update(p => addChart(p, blankChart(name, cols, rows)))`, `state.attachTo = null`, `state.startPaint = true`, `goTo('color')`. 그룹은 건드리지 않는다.

- [ ] **Step 1: 실패하는 테스트 작성** (`renderOpen`을 `tests/ux-fixes.test.js`의 `mount`와 같은 방식의 가짜 app으로 띄운다).
  - 일반 모드에서 `새 도안 만들기`를 누르고 12 × 8로 제출 → `state.project`가 그룹 2개·12×8 차트 1개, `state.source === null`, `state.startPaint === true`, `goTo`가 `'color'`로 불림.
  - `state.source`에 가짜 PDF(`{ kind: 'pdf', pdf: { pageCount: 1, destroy() {} }, pageIndex: null }`)를 넣고 같은 흐름 → `state.source === null`.
  - 코 수 `1` 또는 `201` 또는 빈 값 → `goTo`가 불리지 않고 `SIZE_ERROR`가 보인다.
  - 차트 더하기 모드(`state.attachTo` = 차트가 있는 작업 id)에서 `빈 차트 더하기` 5 × 5 → 그 작업의 차트가 하나 늘고 그룹 수는 그대로, 새 차트가 `activeChartId`.
- [ ] **Step 2:** 실패 확인. **Step 3:** 구현. **Step 4:** 전체 테스트 통과 확인.

### Task 4: 배색 화면 연결 (`src/ui/step-color.js`)

**Files:**
- Modify: `src/ui/step-color.js`, `styles.css`(필요한 만큼)
- Test: `tests/pattern-maker.test.js`

**Interfaces:**
- Consumes: `fillCells`, `resizeProjectChart`, `resizeLoses`, `GRID_MIN`, `GRID_MAX`(Task 1), `drawBoldLines`(Task 2), `state.startPaint`(Task 3).
- Produces (export): `TOOL_BRUSH = '붓'`, `TOOL_FILL = '채우기'`, `RESIZE_LABEL = '크기 바꾸기'`.

**동작:**
1. **칠하기 켠 채 진입:** `renderColor` 시작에서 `state.startPaint`가 true면 `mode = 'paint'`, `paintGroup = 1`(무늬색; 그룹이 1개뿐이면 0)로 시작하고 `state.startPaint = false`로 지운다.
2. **붓 / 채우기:** 칠하기 모드의 `paintBar`에 두 버튼(`aria-pressed`). 기본은 붓.
   - 채우기일 때 `pointerdown`(기존 조건 그대로: 마우스는 늘, 손가락은 `fingerPaints`일 때만)은 `stroke`를 만들지 않고, `fillCells(chartOf(), cellAt(e))`의 칸을 `setCells`로 한 번에 `commit`한다(되돌리기 한 단계). 이미 그 값이면 아무 일도 없다. 그 뒤 `syncGroups()`, `schedule(true, true)`.
   - 채우기는 '차트 밖'도 고를 수 있다.
3. **굵은 선 유지:** `paintCellFast`가 칸을 칠한 뒤 그 칸 범위로 `drawBoldLines`를 부른다('차트 밖'으로 칠할 때 포함).
4. **크기 바꾸기:** '차트 보기' 상자 아래에 `크기 바꾸기` 버튼(`aria-expanded`). 펼치면:
   - 지금 크기 문구: `` `${cols}코 × ${rows}단` ``
   - 가장자리 고르기(위 / 아래 / 왼쪽 / 오른쪽, 기본 '위'), 수 입력(기본 1, 정수 1 이상), `더하기`·`빼기` 버튼.
   - 한도를 넘으면 바꾸지 않고 `` `차트는 ${GRID_MIN}~${GRID_MAX}칸 사이여야 해요.` ``를 보인다.
   - `빼기`에서 `resizeLoses`가 true면 먼저 묻는다: `무늬가 있는 칸이 함께 지워져요. 잘못 지웠으면 ‘되돌리기’를 누르세요.` + `지우기` / `취소`.
   - 적용: `flushColors()` 후 `commit(p => resizeProjectChart(p, chartOf().id, edge, ±n))`, 성공하면 `fitChart()`, `syncGroups()`, `syncRepeat()`, `drawNowSync()`, 크기 문구 갱신.
   - 탭을 바꾸거나 되돌리면 크기 문구가 지금 차트에 맞게 갱신된다.
5. **되돌리기 후 크기 맞추기:** `stepHistory`에서 복원 전후로 지금 차트의 `cols`나 `rows`가 달라졌으면 `fitChart()`를 부른다(지금은 차트 id가 바뀔 때만 부른다).
6. **안내 문구:** `PHOTO_FALLBACK_MSG`를 `'불러올 도안 사진이 없어서 기본 예시 색으로 칠했어요. 도안 파일을 열어 둔 작업에서는 사진에서 색을 뽑을 수 있어요.'`로 바꾼다(직접 만든 도안과 다시 연 작업 모두에 맞는 문구).

- [ ] **Step 1: 실패하는 테스트 작성** (`renderColor`를 가짜 app으로 띄운다. 6×6 `newMadeProject`를 쓴다).
  - `state.startPaint = true`로 띄우면 `칸 칠하기`가 `aria-pressed="true"`이고 `state.startPaint === false`.
  - `채우기`를 고르고 차트 한 칸에 `pointerdown`(마우스) → 36칸 모두 그룹 1, `update` 1회. `되돌리기` 한 번에 모두 0.
  - '차트 밖'을 고르고 채우기 → 36칸 모두 `-2`, 예외 없이 편물 캔버스가 그려지고 `이미지로 저장`도 예외가 없다.
  - `크기 바꾸기` → 오른쪽에 2 더하기 → `cols === 8`, `cells.length === 48`, 크기 문구가 `8코 × 6단`. `되돌리기` → `cols === 6`, 문구도 `6코 × 6단`.
  - 무늬를 한 칸 칠한 열을 빼기 → 묻는 문구가 보이고 `지우기`를 눌러야 바뀐다.
  - 수에 `500`을 넣고 더하기 → 바뀌지 않고 한도 안내가 보인다.
  - 붓으로 한 칸을 칠한 뒤(12×12 차트) 굵은 선 자리 화소가 여전히 어둡다.
- [ ] **Step 2:** 실패 확인. **Step 3:** 구현. **Step 4:** 전체 테스트 통과 확인.

### Task 5: 문서

- `README.md`: 사용법에 '새 도안 만들기', 채우기, 크기 바꾸기, 10칸 굵은 선, 빈 차트 더하기를 더한다.
- `docs/decisions.md`: 새 결정 항목(빈 칸은 그룹 0, 한도 200과 그 이유, 굵은 선은 아래에서 세고 모든 차트에 보임, 직접 만든 도안을 구분하는 필드를 두지 않음, 채우기는 4방향)을 번호를 이어 적는다.
- `docs/specs/2026-12-23-pattern-maker.md`: 상태 줄을 갱신하고, 구현 중 달라진 점이 있으면 적는다.

## 검증 (구현 뒤, 계획 작성자가 직접)

- 전체 테스트.
- 실제 앱(로컬 서버, 캐시 새로 받기): 새 도안 100 × 140 → '차트 밖'으로 모양 잡기 → 무늬 그리기 → 배색 바꾸기·흑백·무늬 반복·이미지 저장 → 새로고침 뒤 다시 열기 → 빈 차트 더하기.
- 200 × 200에서 채우기, 한 획, 되돌리기, 편물 다시 그리기 시간 재기.
- 휴대폰 확인은 사용자에게 시나리오로 넘긴다.
