// Name and size form shared by '새 도안 만들기' and '빈 차트 더하기' on the open step.
import { PROJECT_NAME_MAX } from '../core/project.js';
import { parseGridSize } from '../core/draw-ops.js';
import { el, button } from './util.js';

export const SIZE_ERROR = '코 수와 단 수는 2에서 200 사이의 숫자로 넣어 주세요.';
export const NEW_PATTERN_LABEL = '새 도안 만들기';
export const BLANK_CHART_LABEL = '빈 차트 더하기';
export const NEW_PATTERN_NAME = '새 도안';
const DEFAULT_SIZE = '40';

export function createPatternForm({ nameLabel, nameValue, submitLabel, onSubmit, onCancel }) {
  const name = el('input', { type: 'text', className: 'gname', value: nameValue, maxLength: PROJECT_NAME_MAX });
  // text, not number: a number input hands over '' for letters and lets a wheel or arrow key change the size
  const size = () => el('input', { type: 'text', inputMode: 'numeric', className: 'gname', value: DEFAULT_SIZE, autocomplete: 'off' });
  const cols = size(), rows = size();
  const error = el('p', { className: 'inline-notice', textContent: SIZE_ERROR, hidden: true });
  error.setAttribute('role', 'alert');
  const field = (label, input) => el('label', { className: 'field' }, el('span', { textContent: label }), input);
  const submit = button(submitLabel, 'primary');
  submit.type = 'submit';
  const form = el('form', { className: 'pattern-form', noValidate: true },
    field(nameLabel, name), field('코 수(가로)', cols), field('단 수(세로)', rows), error,
    el('div', { className: 'actions' }, submit, button('취소', '', onCancel)));
  form.addEventListener('submit', e => {
    e.preventDefault();
    const c = parseGridSize(cols.value), r = parseGridSize(rows.value);
    error.hidden = c !== null && r !== null;
    if (error.hidden) onSubmit({ name: name.value.trim() || nameValue, cols: c, rows: r });
  });
  return form;
}
