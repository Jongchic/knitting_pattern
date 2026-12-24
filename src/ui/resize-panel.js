// '크기 바꾸기' panel of the colour step: add or remove rows/columns at one edge of the shown chart.
// onApply(edge, delta) makes the change; this module only asks and checks.
import { GRID_MIN, GRID_MAX, resizeChart, resizeLoses } from '../core/draw-ops.js';
import { el, button } from './util.js';

export const RESIZE_LABEL = '크기 바꾸기';
const LIMIT_MSG = `차트는 ${GRID_MIN}~${GRID_MAX}칸 사이여야 해요.`;
const COUNT_MSG = '몇 칸인지 1 이상의 숫자로 넣어 주세요.';
const LOSE_MSG = '무늬가 있는 칸이 함께 지워져요. 잘못 지웠으면 ‘되돌리기’를 누르세요.';
const EDGES = [['top', '위'], ['bottom', '아래'], ['left', '왼쪽'], ['right', '오른쪽']];

export function createResizePanel({ getChart, onApply }) {
  let edge = 'top';
  const toggle = button(RESIZE_LABEL, '', () => { panel.hidden = !panel.hidden; sync(); });
  const size = el('p', { className: 'resize-size' });
  const edgeSeg = el('div', { className: 'seg', role: 'group' });
  edgeSeg.setAttribute('aria-label', '바꿀 가장자리');
  const edgeBtns = EDGES.map(([key, label]) => {
    const b = button(label, 'seg-btn', () => { edge = key; sync(); });
    b.dataset.edge = key;
    edgeSeg.append(b);
    return b;
  });
  const count = el('input', { type: 'text', inputMode: 'numeric', className: 'gname resize-count', value: '1', autocomplete: 'off' });
  count.setAttribute('aria-label', '더하거나 뺄 칸 수');
  count.addEventListener('input', () => sync());
  const ask = el('div', { className: 'inline-notice resize-ask', hidden: true });
  ask.setAttribute('role', 'alert');
  const panel = el('div', { className: 'resize-panel', hidden: true }, size, edgeSeg,
    el('div', { className: 'resize-row' }, count, button('더하기', '', () => change(1)), button('빼기', '', () => change(-1))), ask);

  const say = (...kids) => { ask.replaceChildren(...kids); ask.hidden = !kids.length; };
  function change(sign) {
    const text = count.value.trim(), chart = getChart();
    const delta = /^\d+$/.test(text) ? sign * Number(text) : 0;
    if (!delta) { say(COUNT_MSG); return; }
    // before asking about lost cells: an impossible size is no question
    if (resizeChart(chart, edge, delta) === chart) { say(LIMIT_MSG); return; }
    if (!resizeLoses(chart, edge, delta)) { onApply(edge, delta); return; }
    say(el('p', { textContent: LOSE_MSG }), el('div', { className: 'actions' },
      button('지우기', 'danger', () => onApply(edge, delta)), button('취소', '', () => say())));
  }

  // Shows the current chart's size. Also drops an open question or message: it was about the chart, edge or count
  // as they were.
  function sync() {
    const { cols, rows } = getChart();
    size.textContent = `${cols}코 × ${rows}단`;
    toggle.setAttribute('aria-expanded', String(!panel.hidden));
    for (const b of edgeBtns) b.setAttribute('aria-pressed', String(b.dataset.edge === edge));
    say();
  }
  return { host: el('div', { className: 'resize-box' }, toggle, panel), sync };
}
