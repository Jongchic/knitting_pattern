# 도안 사진 배색 예시 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** '도안 사진 배색 예시'가 고정 6색 대신, 사용자가 사각형으로 고른 도안 사진 부분에서 뽑은 색으로 그룹을 칠한다.

**Architecture:**
- 색 뽑기는 `src/core/photo-palette.js`의 순수 함수로 둔다. ImageData와 rect를 받아 hex 배열을 돌려준다.
- 뽑은 색은 project의 `photoPalette`에 저장하고, 기존 `applyPreset`에 `{ colors }`로 넘긴다.
- 사진 고르기 패널은 배색 화면 안에 두고, 범례 단계의 `createViewer`와 사각형 조작 코드를 다시 쓴다.

**Tech Stack:** 빌드 없는 ES 모듈, 자체 테스트 하네스(`tests/harness.js`), headless Chrome 러너(`bash scripts/run-tests.sh`).

**Spec:** `docs/specs/2026-12-17-photo-palette.md`

> **실행 중 달라진 점 (2026-12-17):**
> - 사진 고르기 패널을 `src/ui/photo-picker.js`로 분리했다.
> - 사진 한 장으로 연 작업도 원본 canvas 대신 1200px 복사본을 쓴다.
> - 색 뽑기를 과분할(최소 16군집) 후 k개 고르기로 바꿨다.
> - 안내 문구와 '색이 그룹보다 적을 때' 안내를 더했다.
> - 아래 Task 본문은 처음 계획 그대로 둔다.

## Global Constraints

- 이미지는 저장하지 않는다. 저장하는 것은 `photoPalette`: `#rrggbb` 문자열 배열, 최대 12개뿐이다.
- 예전 저장본은 그대로 열려야 한다. `photoPalette`가 잘못돼 있으면 그 필드만 버린다.
- 다른 빠른 배색 3개와 `applyPreset`의 동작은 바꾸지 않는다.
- 사진 그리는 크기: `PHOTO_MAX = 1200`.
- 화면 문구는 한국어로 쓰고 기존 말투를 따른다.

## Review Focus

- **열린 도안 파일:** 사진 한 장으로 연 작업에서 패널을 닫거나 적용해도 `state.source.canvas`를 0 크기로 만들면 안 된다. 이후 '차트 하나 더'가 망가진다.
- **한 가지 색만 있는 사각형:** 단색 사각형을 고르면 1색만 돌아와야 한다. 같은 색이 여러 번 나오면 안 된다.
- **되돌리기:** 되돌리면 색은 돌아가되 `photoPalette`는 남는다. 다음 클릭에 다시 고르지 않고 바로 적용된다.
- **패널이 열린 채 다른 화면으로 이동:** 늦게 끝난 PDF 렌더가 화면을 건드리면 안 된다(token 검사).
- **작은 사각형:** 1×1 같은 아주 작은 사각형도 예외 없이 처리한다.

---

### Task 1: 색 뽑기 함수

**Files:** Create `src/core/photo-palette.js`; Create `tests/photo-palette.test.js`; Modify `tests/index.js` (append module)

**Interfaces:**
- Produces: `extractPhotoPalette(img: ImageData, rect: {x,y,w,h}, k: number) -> string[]`
  - 결과는 `#rrggbb` 배열로, 밝은 색(Lab L 내림차순)부터 정렬한다.
  - 개수는 `min(k, 구분되는 색 수)`이고 중복이 없다.
  - k는 1~12로 자른다.
  - 같은 입력이면 같은 출력이 나온다.
- Produces: `export const PALETTE_MAX = 12`

- [ ] **Step 1: 테스트 작성** (`ImageData`를 직접 만들어 블록을 칠한다)
  - `photo-palette: 3 blocks -> 3 colours light to dark`: 50/30/20% 블록(#f0e0d0, #4060a0, #202020)에서 k=3이면 각 결과의 원본 색과의 deltaE가 3 미만이고, 정렬 순서가 L 내림차순이다.
  - `photo-palette: rect limits the area`: 사각형 밖의 빨강 블록 색은 결과에 없다(모든 결과가 빨강과 deltaE 20 초과).
  - `photo-palette: fewer distinct colours than k`: 2색 이미지에서 k=5이면 길이 2이고 중복이 없다.
  - `photo-palette: single colour and 1x1 rect`: 길이가 1이다.
  - `photo-palette: noise tolerant and deterministic`: ±6 노이즈를 넣은 3블록에서 길이 3, deltaE 6 미만이고, 두 번 호출한 결과가 같다.
- [ ] **Step 2:** `bash scripts/run-tests.sh photo-palette`를 실행하면 모듈이 없어 FAIL해야 한다.
- [ ] **Step 3: 구현** (이력: 실행 중 알고리즘을 과분할 후 k개 고르기로 바꿈. 현행은 spec과 `docs/decisions.md` 16번)
  - 사각형을 이미지 안으로 자르고, 화소를 최대 20000개까지 등간격으로 뽑아 Lab으로 바꾼다.
  - median-cut으로 k개 상자를 만든다. 분할할 상자는 범위가 가장 큰 축 × 개수가 가장 큰 상자로 고르고, 중앙값에서 나눈다. 상자가 더 나뉘지 않으면 멈춘다.
  - 각 상자 평균을 시작점으로 k-means를 최대 10회 돌린다.
  - 크기가 0인 군집은 버린다. hex가 같은 결과는 하나로 합친다.
  - 마지막으로 L 내림차순으로 정렬한다.
- [ ] **Step 4:** 같은 명령으로 PASS를 확인한다.

### Task 2: 프로젝트에 `photoPalette` 저장

**Files:** Modify `src/core/project.js`, `tests/project.test.js`

**Interfaces:**
- Consumes: `PALETTE_MAX` (Task 1)
- Produces: `setPhotoPalette(project, hexes: string[]) -> project`
  - 빈 배열이면 필드를 지운다.
  - `touch`로 `updatedAt`을 갱신한다.
- Produces: 저장/불러오기에서 `photoPalette`를 유지한다.

- [ ] **Step 1: 테스트 작성**
  - `photoPalette round-trips through save/load`: 저장 후 불러와도 값이 같다.
  - `old save without photoPalette still loads`: 필드가 없으면 불러온 작업에도 `photoPalette`가 undefined다.
  - `invalid photoPalette is dropped, project kept`: `['red']`나 13개짜리 배열이면 작업 1개가 불러와지고 필드는 없다.
- [ ] **Step 2:** FAIL을 확인한다.
- [ ] **Step 3: 구현**
  - `pickProject`는 `validPalette(p.photoPalette)`일 때만 필드를 넣는다.
  - `validPalette`의 조건: 배열, 길이 1~12, 모든 값이 `/^#[0-9a-f]{6}$/i`에 맞음.
  - `validProject`는 바꾸지 않는다. 잘못된 값은 pick에서 걸러지므로 작업은 살아남는다.
- [ ] **Step 4:** PASS를 확인한다.

### Task 3: 배색 화면 연결

**Files:** Modify `src/core/presets.js`, `src/ui/step-color.js`; Test `tests/step-ui.test.js` (기존 step UI 테스트 방식에 맞춤)

**Interfaces:**
- Consumes: `extractPhotoPalette` (Task 1), `setPhotoPalette` (Task 2), `createViewer`/`stageHead` (`step-region.js`), `rectCorners`/`dragRectCorner`/`moveRect`/`toScreen` (`region-math.js`)
- Produces: `PRESETS[0]`에 `photo: true`를 붙인다. 이 값의 `colors`는 고정 대체 색으로 남긴다.
- Produces: `export const PHOTO_FALLBACK_MSG = '도안 파일이 열려 있지 않아 기본 예시 색으로 칠했어요.'`

- [ ] **Step 1: 테스트 작성** (DOM을 쓰는 기존 step-ui 테스트처럼 `renderColor`를 직접 호출)
  - `photo preset: saved palette applies at once`: 작업에 `photoPalette`가 있으면 버튼 클릭 한 번으로 그룹 색이 바뀌고 패널은 열리지 않는다.
  - `photo preset: no source and no palette -> fallback + notice`: 그룹 색이 고정 6색에서 나오고 `PHOTO_FALLBACK_MSG`가 보인다.
  - `photo preset: image source opens picker; apply saves palette, one undo step`
    - 패널 '이 사진 색으로 배색'을 누르면 `photoPalette`가 생기고 그룹 색이 바뀐다.
    - 되돌리기 한 번이면 색은 원래로 돌아가고 `photoPalette`는 남는다.
    - `state.source.canvas.width > 0`이다.
- [ ] **Step 2:** FAIL을 확인한다.
- [ ] **Step 3: 구현** (`step-color.js`의 빠른 배색 부분)
  - `preset.photo` 버튼 동작:
    - 작업에 `photoPalette`가 있으면 → `commit(p => applyPreset(p, { colors: P().photoPalette }))`.
    - 없고 `state.source`가 있으면 → `openPhotoPicker()`.
    - 둘 다 없으면 → 고정 색을 적용하고 notice를 띄운다.
  - `state.source`와 `photoPalette`가 모두 있으면 '사진 다시 고르기' 버튼을 둔다.
  - `openPhotoPicker()` 패널 구성:
    - 안내 문구.
    - PDF면 쪽 select(기본 1쪽). `pdf.renderPage(i, PHOTO_MAX)`로 그리고, 그 canvas는 이 패널이 소유하며 닫을 때 0으로 만든다.
    - 이미지면 `source.canvas`를 그대로 쓰고 절대 0으로 만들지 않는다.
    - 사각형 viewer. 기본 사각형은 10% 안쪽.
    - '이 사진 색으로 배색'과 '닫기' 버튼.
  - 적용 순서: `extractPhotoPalette(img, rect, P().groups.length)` → `update(p => setPhotoPalette(p, hexes)); historyOwner.tip = P();` → `commit(applyPreset)` → 패널을 닫는다.
  - 비동기 렌더는 `my === token`으로 확인한다. 패널 정리 함수는 `cleanups`에 넣는다.
- [ ] **Step 4:** PASS를 확인하고, 전체 `bash scripts/run-tests.sh`도 통과하는지 본다.

### Task 4: 실제 도안 확인과 문서

**Files:** Modify `README.md`(빠른 배색 설명), `docs/decisions.md`

- [ ] 브라우저에서 샘플 1과 2로 확인한다. 각각 사진 쪽을 골라 옷을 감싸고 결과 색을 기록한다. 샘플 1은 빨강/하늘 계열, 샘플 2는 분홍이 나오는지 본다.
- [ ] 다시 연 작업에서 저장된 색이 바로 적용되는지, 도안 파일 없이 처음 누르면 안내가 뜨는지 확인한다.
- [ ] README와 decisions에 결정과 한계를 적는다.
