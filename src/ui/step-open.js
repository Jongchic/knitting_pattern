import { loadPdf, loadImageFile, scorePdfPage, THUMB_MAX, PdfLibError } from '../core/raster.js';
import { PROJECT_NAME_MAX, addChart } from '../core/project.js';
import { newMadeProject, blankChart } from '../core/draw-ops.js';
import { attachTarget, projectForPick, attachNotice } from './attach.js';
import { createPatternForm, NEW_PATTERN_LABEL, BLANK_CHART_LABEL, NEW_PATTERN_NAME } from './pattern-form.js';
import { orderPages, baseName, isPdfFile, watchTouch } from './util.js';

const OPEN_ERROR = '이 파일을 열 수 없어요. PDF나 사진 파일인지 확인해 주세요.';
export const LIB_ERROR = 'PDF 도구를 불러오지 못했어요. 인터넷 연결을 확인해 주세요.';
const tick = () => new Promise(r => setTimeout(r, 0));

let openToken = 0; // only the latest open request may touch the UI
let detachDrop = null; // removes the window drag-and-drop listeners of the open screen

// Stops all in-flight open-step work (thumbnail and score renders) and drag-and-drop.
// app.goTo calls this when leaving 'open'.
export function cancelOpenWork() { openToken++; detachDrop?.(); detachDrop = null; }

const hasFiles = e => [...(e.dataTransfer?.types || [])].includes('Files');

function el(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  Object.assign(e, props);
  e.append(...kids);
  return e;
}

export function renderOpen(root, app) {
  const { state, goTo, update, showError } = app;
  openToken++; // returning to this screen cancels any in-flight request
  detachDrop?.(); detachDrop = null;
  releaseSource(state);
  showError('');
  root.replaceChildren();

  // 차트 더하기 mode (a reopened project has no file): the picked file is attached to that project.
  // A missing or deleted target falls back to a normal open.
  const target = attachTarget(state);
  if (!target) state.attachTo = null;
  else state.project = target;

  const pickInput = el('input', { type: 'file', accept: 'application/pdf,image/*', hidden: true });
  const camInput = el('input', { type: 'file', accept: 'image/*', hidden: true });
  camInput.setAttribute('capture', 'environment');
  const openBtn = el('button', { type: 'button', className: 'btn primary', textContent: '도안 열기' });
  const camBtn = el('button', { type: 'button', className: 'btn camera-only', textContent: '사진 찍기' });
  openBtn.addEventListener('click', () => pickInput.click());
  camBtn.addEventListener('click', () => camInput.click());
  const status = el('p', { className: 'status', hidden: true });
  const grid = el('div', { className: 'thumbs', hidden: true });
  const gridTitle = el('h2', { textContent: '차트가 있는 쪽을 골라 주세요', hidden: true });
  const dropHint = el('p', { className: 'hint drop-hint', textContent: 'PDF나 사진 파일을 이 화면에 끌어다 놓아도 열려요.' });
  const dropCover = el('div', { className: 'drop-cover', hidden: true }, el('span', { textContent: '여기에 놓으면 열려요' }));

  // 새 도안 만들기 / 빈 차트 더하기: no file, straight to the colour step
  const formHost = el('div', { hidden: true });
  const makeBtn = el('button', { type: 'button', className: 'btn', textContent: target ? BLANK_CHART_LABEL : NEW_PATTERN_LABEL });
  const showForm = on => {
    formHost.replaceChildren(...(on ? [createPatternForm({
      nameLabel: target ? '차트 이름' : '도안 이름',
      nameValue: target ? `차트 ${target.charts.length + 1}` : NEW_PATTERN_NAME,
      submitLabel: target ? '더하기' : '만들기',
      onSubmit: target ? addBlank : makeNew,
      onCancel: () => showForm(false),
    })] : []));
    formHost.hidden = !on;
    makeBtn.setAttribute('aria-expanded', String(on));
  };
  makeBtn.addEventListener('click', () => showForm(formHost.hidden));
  showForm(false);

  if (target) {
    const back = el('button', { type: 'button', className: 'btn', textContent: '배색으로 돌아가기' });
    back.addEventListener('click', () => { state.attachTo = null; state.project = target; goTo('color'); });
    root.append(
      el('h2', { className: 'attach-notice', textContent: attachNotice(target.name) }),
      el('div', { className: 'actions' }, openBtn, camBtn, makeBtn, back), formHost, dropHint,
      pickInput, camInput, status, gridTitle, grid, dropCover,
    );
  } else {
    root.append(
      el('div', { className: 'actions' }, openBtn, camBtn, makeBtn), formHost, dropHint,
      pickInput, camInput, status, gridTitle, grid, projectList(app), dropCover,
    );
  }

  // Drag and drop (desktop): a file dropped anywhere on the page takes the same path as the file picker.
  // Listening on window also stops the browser from navigating away to the dropped file.
  let dragDepth = 0;
  const showCover = on => { dropCover.hidden = !on; root.classList.toggle('dragging', on); };
  const onDragEnter = e => { if (!hasFiles(e)) return; e.preventDefault(); dragDepth++; showCover(true); };
  const onDragOver = e => { if (!hasFiles(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; showCover(true); };
  const onDragLeave = e => { if (!hasFiles(e)) return; dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) showCover(false); };
  const onDrop = e => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth = 0; showCover(false);
    const file = e.dataTransfer.files?.[0];
    if (file) handleFile(file);
  };
  const dnd = [['dragenter', onDragEnter], ['dragover', onDragOver], ['dragleave', onDragLeave], ['drop', onDrop]];
  for (const [t, f] of dnd) window.addEventListener(t, f);
  detachDrop = () => { for (const [t, f] of dnd) window.removeEventListener(t, f); showCover(false); };

  const onFile = ev => {
    const file = ev.target.files[0];
    ev.target.value = ''; // allow re-picking the same file
    if (file) handleFile(file);
  };
  pickInput.addEventListener('change', onFile);
  camInput.addEventListener('change', onFile);

  function setStatus(msg) { status.textContent = msg; status.hidden = !msg; }

  async function handleFile(file) {
    const token = ++openToken;
    const live = () => token === openToken;
    releaseSource(state);
    grid.replaceChildren(); grid.hidden = true; gridTitle.hidden = true;
    showError('');
    setStatus('여는 중…');
    try {
      if (isPdfFile(file)) {
        const pdf = await loadPdf(await file.arrayBuffer());
        if (!live()) { pdf.destroy?.(); return; }
        state.source = { kind: 'pdf', pdf, pageIndex: null };
        setStatus('');
        await showPages(file, pdf, live);
      } else {
        const canvas = await loadImageFile(file);
        if (!live()) return;
        startProject(file);
        state.source = { kind: 'image', canvas };
        goTo('region');
      }
    } catch (err) {
      if (!live()) return;
      setStatus('');
      // pdf.js could not be fetched (offline, CDN blocked) vs. a file we cannot read
      showError(err instanceof PdfLibError ? LIB_ERROR : OPEN_ERROR);
    }
  }

  function makeNew({ name, cols, rows }) {
    openToken++;
    releaseSource(state); // a PDF still open here would show up in the colour step as this pattern's file
    state.attachTo = null;
    state.projects = state.projects.filter(q => q.charts.length > 0); // as in startProject
    update(() => newMadeProject(name, cols, rows));
    state.startPaint = true;
    goTo('color');
  }
  function addBlank({ name, cols, rows }) {
    openToken++;
    releaseSource(state); // as in makeNew: a PDF opened here and then left is not this chart's file
    state.project = target;
    update(p => addChart(p, blankChart(name, cols, rows)));
    state.attachTo = null;
    state.startPaint = true;
    goTo('color');
  }

  // In 차트 더하기 mode keep the target project (nothing is created); otherwise start a new project.
  function startProject(file) {
    const { project, isNew } = projectForPick(state, baseName(file.name));
    if (!isNew) { state.project = project; return; }
    state.attachTo = null;
    // drop earlier unsaved empty projects so page opens don't pile up
    state.projects = state.projects.filter(q => q.charts.length > 0);
    update(() => project);
  }

  async function showPages(file, pdf, live) {
    const n = pdf.pageCount;
    const scores = new Array(n).fill(undefined);
    const cards = [];
    gridTitle.hidden = false; grid.hidden = false;
    for (let i = 0; i < n; i++) {
      const card = el('button', { type: 'button', className: 'thumb', disabled: true });
      card.append(el('span', { className: 'thumb-img' }), el('span', { className: 'thumb-label', textContent: `${i + 1}쪽` }));
      card.addEventListener('click', () => {
        if (!live()) return;
        startProject(file);
        state.source = { kind: 'pdf', pdf, pageIndex: i };
        goTo('region');
      });
      cards.push(card); grid.append(card);
    }
    // Chart pages move to the front once, when every page is scored, and not at all once the user has tapped or
    // scrolled (from the first thumbnail on): cards moving under a scroll or a tap opened the wrong page.
    const watch = watchTouch([[grid, 'pointerdown'], [grid, 'scroll'], [window, 'scroll']]);
    try {
      // 1) thumbnails, one page at a time
      for (let i = 0; i < n; i++) {
        const c = await pdf.renderPage(i, THUMB_MAX);
        if (!live()) return;
        cards[i].querySelector('.thumb-img').replaceChildren(c);
        cards[i].disabled = false;
        await tick();
        if (!live()) return;
      }
      // 2) scores: render at SCORE_MAX (again at PAGE_MAX for a small chart), score, discard; never score thumbnails
      for (let i = 0; i < n; i++) {
        let s = 0;
        try { s = await scorePdfPage(pdf, i); } catch { s = 0; }
        if (!live()) return;
        scores[i] = s;
        if (s > 0) {
          cards[i].classList.add('has-chart');
          cards[i].append(el('span', { className: 'badge', textContent: '차트 있음' }));
        }
        await tick();
        if (!live()) return;
      }
    } finally { watch.stop(); }
    if (!watch.touched && scores.some(s => s > 0)) for (const j of orderPages(scores)) grid.append(cards[j]);
  }
}

function releaseSource(state) {
  state.source?.pdf?.destroy?.(); // raster.js may not expose destroy(); then this is a no-op
  state.source = null;
}

function projectList(app) {
  const { state, goTo } = app;
  const wrap = el('section', { className: 'projects' });
  // Only the list is redrawn after a rename/delete: an open PDF above it stays untouched.
  const rerender = () => {
    wrap.replaceChildren();
    const list = state.projects.filter(p => p.charts.length > 0);
    if (!list.length) return;
    wrap.append(el('h2', { textContent: '이전 프로젝트' }));
    const ul = el('ul');
    for (const p of list.slice().sort((a, b) => b.updatedAt - a.updatedAt)) ul.append(projectRow(p));
    wrap.append(ul);
  };
  rerender();
  return wrap;

  // One row: open | 이름 바꾸기 | 삭제. Rename and delete swap the row for an inline form (no prompt()/confirm():
  // in-app browsers such as KakaoTalk's may not show them).
  function projectRow(p) {
    const li = el('li', { className: 'project-row' });
    li.dataset.id = p.id;
    const showMain = () => {
      const open = el('button', { type: 'button', className: 'project' },
        el('span', { className: 'pname', textContent: p.name }),
        el('span', { className: 'pdate', textContent: new Date(p.updatedAt).toLocaleDateString('ko-KR') }));
      open.addEventListener('click', () => { releaseSource(state); state.project = p; goTo('color'); });
      const ren = el('button', { type: 'button', className: 'btn small', textContent: '이름 바꾸기' });
      ren.setAttribute('aria-label', `‘${p.name}’ 이름 바꾸기`);
      ren.addEventListener('click', showRename);
      const del = el('button', { type: 'button', className: 'btn small', textContent: '삭제' });
      del.setAttribute('aria-label', `‘${p.name}’ 삭제`);
      del.addEventListener('click', showDelete);
      li.replaceChildren(open, el('div', { className: 'project-tools' }, ren, del));
    };
    const showRename = () => {
      const input = el('input', { type: 'text', className: 'gname', value: p.name, maxLength: PROJECT_NAME_MAX });
      input.setAttribute('aria-label', '새 이름');
      const save = () => { app.renameProject(p.id, input.value); rerender(); };
      input.addEventListener('keydown', e => { if (e.key === 'Enter') save(); else if (e.key === 'Escape') showMain(); });
      const ok = el('button', { type: 'button', className: 'btn small primary', textContent: '저장' });
      ok.addEventListener('click', save);
      const no = el('button', { type: 'button', className: 'btn small', textContent: '취소' });
      no.addEventListener('click', showMain);
      li.replaceChildren(el('div', { className: 'project-edit' }, input, ok, no));
      input.focus(); input.select();
    };
    const showDelete = () => {
      const yes = el('button', { type: 'button', className: 'btn small danger', textContent: '지우기' });
      yes.addEventListener('click', () => { app.deleteProject(p.id); rerender(); });
      const no = el('button', { type: 'button', className: 'btn small', textContent: '취소' });
      no.addEventListener('click', showMain);
      li.replaceChildren(el('div', { className: 'project-confirm', role: 'alertdialog' },
        el('p', { textContent: `‘${p.name}’ 배색을 지울까요? 되돌릴 수 없어요.` }),
        el('div', { className: 'actions' }, yes, no)));
      yes.focus();
    };
    showMain();
    return li;
  }
}
