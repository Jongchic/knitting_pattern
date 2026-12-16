import { loadPdf, loadImageFile, scorePage, SCORE_MAX, THUMB_MAX } from '../core/raster.js';
import { newProject } from '../core/project.js';
import { orderPages, baseName, isPdfFile } from './util.js';

const OPEN_ERROR = '이 파일을 열 수 없어요. PDF나 사진 파일인지 확인해 주세요.';
const tick = () => new Promise(r => setTimeout(r, 0));

let openToken = 0; // only the latest open request may touch the UI

// Stops all in-flight open-step work (thumbnail and score renders). app.goTo calls this when leaving 'open'.
export function cancelOpenWork() { openToken++; }

function el(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  Object.assign(e, props);
  e.append(...kids);
  return e;
}

export function renderOpen(root, app) {
  const { state, goTo, update, showError } = app;
  openToken++; // returning to this screen cancels any in-flight request
  releaseSource(state);
  showError('');
  root.replaceChildren();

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

  root.append(
    el('div', { className: 'actions' }, openBtn, camBtn),
    pickInput, camInput, status, gridTitle, grid, projectList(app),
  );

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
      showError(OPEN_ERROR); // PdfOpenError / ImageOpenError / anything unexpected
    }
  }

  function startProject(file) {
    // drop earlier unsaved empty projects so page opens don't pile up
    state.projects = state.projects.filter(q => q.charts.length > 0);
    const p = newProject(baseName(file.name));
    update(() => p);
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
    // 1) thumbnails, one page at a time
    for (let i = 0; i < n; i++) {
      const c = await pdf.renderPage(i, THUMB_MAX);
      if (!live()) return;
      cards[i].querySelector('.thumb-img').replaceChildren(c);
      cards[i].disabled = false;
      await tick();
      if (!live()) return;
    }
    // 2) scores: render at SCORE_MAX, score, discard; never score thumbnails
    for (let i = 0; i < n; i++) {
      const big = await pdf.renderPage(i, SCORE_MAX);
      if (!live()) return;
      let s = 0;
      try { s = scorePage(big); } catch { s = 0; }
      big.width = big.height = 0; // release the bitmap right away
      scores[i] = s;
      if (s > 0) {
        cards[i].classList.add('has-chart');
        cards[i].append(el('span', { className: 'badge', textContent: '차트 있음' }));
        for (const j of orderPages(scores)) grid.append(cards[j]);
      }
      await tick();
      if (!live()) return;
    }
  }
}

function releaseSource(state) {
  state.source?.pdf?.destroy?.(); // raster.js may not expose destroy(); then this is a no-op
  state.source = null;
}

function projectList(app) {
  const { state, goTo } = app;
  const list = state.projects.filter(p => p.charts.length > 0);
  const wrap = el('section', { className: 'projects' });
  if (!list.length) return wrap;
  wrap.append(el('h2', { textContent: '이전 프로젝트' }));
  const ul = el('ul');
  for (const p of list.slice().sort((a, b) => b.updatedAt - a.updatedAt)) {
    const b = el('button', { type: 'button', className: 'project' },
      el('span', { className: 'pname', textContent: p.name }),
      el('span', { className: 'pdate', textContent: new Date(p.updatedAt).toLocaleDateString('ko-KR') }));
    b.addEventListener('click', () => { releaseSource(state); state.project = p; goTo('color'); });
    ul.append(el('li', {}, b));
  }
  wrap.append(ul);
  return wrap;
}
