// Small stand-in for the dashboard runtime app.js was written for:
// it loads the CSVs, runs the calculations in dependency order and draws
// every visible [data-draw] element. Values are written as text by app.js.
(function () {
  const FILES = ['daily', 'targets', 'intraday', 'agents', 'backlog', 'workforce', 'finance', 'qa_defects'];
  const calcs = {}, draws = {}, store = {};
  let params = { acct: '' }, ready = false;

  const dash = {
    colors: ['#4f6bed', '#e0703b', '#14a38b', '#c4457a', '#8a63d2', '#c99a1c'],
    calc(id, def) { calcs[id] = def; },
    // with a function: register a drawing; with a name only: redraw it
    draw(name, fn) { if (fn) draws[name] = fn; else if (ready) drawName(name); },
    data(id) { return store[id] || { status: 'loading', data: null }; },
    params: () => params,
    setParams(p) { params = { ...params, ...p }; if (ready) { compute(); drawAll(); } },
    setLink(id) { try { history.replaceState(null, '', '#' + id); } catch (e) { /* sandboxed */ } },
  };
  window.dash = dash;

  function compute() {
    Object.keys(calcs).forEach((id) => delete store[id]);
    let left = Object.keys(calcs), progress = true;
    while (left.length && progress) {
      progress = false;
      for (const id of [...left]) {
        const c = calcs[id];
        if (!c.inputs.every((i) => store[i])) continue;
        left = left.filter((x) => x !== id); progress = true;
        if (c.inputs.some((i) => store[i].status !== 'ok')) { store[id] = { status: 'error', data: null }; continue; }
        try { store[id] = { status: 'ok', data: c.fn(...c.inputs.map((i) => store[i].data)) }; }
        catch (e) { console.error('calc', id, e); store[id] = { status: 'error', data: null }; }
      }
    }
    left.forEach((id) => { console.error('calc', id, 'has missing inputs'); store[id] = { status: 'error', data: null }; });
  }

  const visible = (el) => !el.closest('[hidden]');
  function drawEl(el) {
    const fn = draws[el.dataset.draw];
    if (!fn || !visible(el)) return;
    try { fn(el); } catch (e) { console.error('draw', el.dataset.draw, e); }
  }
  const drawAll = () => document.querySelectorAll('[data-draw]').forEach(drawEl);
  const drawName = (n) => document.querySelectorAll(`[data-draw="${CSS.escape(n)}"]`).forEach(drawEl);

  // a section that stops being hidden gets drawn at its real width
  new MutationObserver((list) => {
    if (!ready) return;
    list.forEach((m) => { if (m.target.classList.contains('ops-section') && !m.target.hidden) m.target.querySelectorAll('[data-draw]').forEach(drawEl); });
  }).observe(document.body, { attributes: true, attributeFilter: ['hidden'], subtree: true });

  let t;
  window.addEventListener('resize', () => { clearTimeout(t); t = setTimeout(() => ready && drawAll(), 200); });

  Promise.all(FILES.map((f) => d3.csv(`data/${f}.csv`)
    .then((d) => { store[f] = { status: 'ok', data: d }; })
    .catch((e) => { console.error('load', f, e); store[f] = { status: 'error', data: null }; })))
    .then(() => { ready = true; compute(); drawAll(); });
})();
