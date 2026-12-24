{
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const VIEWS = [['client', 'Client'], ['leadership', 'Leadership'], ['operations', 'Operations'], ['team-leaders', 'Team leaders'], ['agent', 'Agent']];
const PCT = ['SLA', 'Abandonment', 'Forecast accuracy', 'Occupancy', 'Shrinkage', 'Adherence', 'Absenteeism', 'CSAT', 'FCR', 'Monthly attrition', 'Volume vs forecast'];
const LABEL = { SLA: 'Service level', FCR: 'First contact resolution', AHT: 'Handle time', CSAT: 'Customer satisfaction', 'QA score': 'Quality score', Abandonment: 'Abandoned', 'Monthly attrition': 'Attrition, monthly rate', 'Volume vs forecast': 'Volume against forecast', 'Forecast accuracy': 'Forecast accuracy, daily' };
const name = k => LABEL[k] || k;
const usd = v => v === null ? 'No data' : '$' + Math.round(v).toLocaleString('en-US');
const sg = v => (v > 0 ? '+' : '') + v.toFixed(1);
const int = v => Math.round(v).toLocaleString('en-US');
const pct = (v, n = 1) => (v * 100).toFixed(n) + '%';
function fmt(k, v) {
  if (v === null || v === undefined) return 'No data';
  if (k === 'AHT' || k === 'ASA') return Math.round(v) + ' s';
  if (k === 'QA score') return v.toFixed(1);
  if (k === 'Volume vs forecast') return (v >= 0 ? '+' : '') + pct(v);
  return PCT.includes(k) ? pct(v) : int(v);
}
const ST = { good: ['✓', 'On target'], amber: ['●', 'Close'], red: ['▲', 'Off target'], none: ['', 'No target'], few: ['', 'Small sample'], spare: ['●', 'Spare capacity'] };
const chip = r => `<span class="st ${r}">${ST[r][0]} ${ST[r][1]}</span>`;

let m, S = { view: 'client', kind: 'week', at: 28, from: 176, to: 202, channel: '', site: '', queue: '', team: '', agent: 'A061', sort: 'status', dir: 1 };
let pending = !!window.claude, db = null, store = { actions: {}, coaching: {} }, shared = false, draws = [], editing = null;

// ---------- Periods ----------
const MONTHS = ['2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12'].map((s, i, a) => ({ from: dayOf(s + '-01'), to: i < 6 ? dayOf(a[i + 1] + '-01') - 1 : LAST, month: s + '-01', name: (i === 6 ? '1 to 23 ' : '') + MON[5 + i] + ' 2026' }));
const QUARTERS = [{ from: 0, to: 29, name: 'Q2 2026 (June only)' }, { from: 30, to: 121, name: 'Q3 2026' }, { from: 122, to: LAST, name: 'Q4 2026 to 23 Dec' }];
const WEEKS = Array.from({ length: 30 }, (_, i) => ({ from: i * 7, to: Math.min(i * 7 + 6, LAST), name: `${short(i * 7)} to ${short(Math.min(i * 7 + 6, LAST))}` }));
const LISTS = { week: WEEKS, month: MONTHS, quarter: QUARTERS };
function period(s = S) {
  if (s.kind === 'custom') { const n = s.to - s.from + 1; return { from: s.from, to: s.to, name: `${short(s.from)} to ${short(s.to)}`, cmp: [{ from: s.from - n, to: s.from - 1, name: `previous ${n} days` }] }; }
  const L = LISTS[s.kind], p = L[s.at], n = p.to - p.from; let cmp = [];
  if (s.kind === 'week') cmp = [{ from: p.from - 7, to: p.from - 7 + n, name: 'last week' }, { from: p.from - 28, to: p.from - 28 + n, name: '4 weeks ago' }];
  else if (s.at && !(s.kind === 'quarter' && s.at === 1)) { const q = L[s.at - 1], part = s.at === L.length - 1; cmp = [{ from: q.from, to: part ? q.from + n : q.to, name: (s.kind === 'month' ? 'last month' : 'last quarter') + (part ? ', same days' : '') }]; }
  return { ...p, cmp };
}
const cache = new Map();
function M(scope, a, b) { const k = JSON.stringify([scope, a, b]); if (!cache.has(k)) { if (cache.size > 4000) cache.clear(); cache.set(k, measure(m, scope, a, b)); } return cache.get(k); }
const queuesIn = s => m.Q.filter(q => (!s.channel || q.channel === s.channel) && (!s.site || q.site === s.site) && (!s.queue || q.queue_id === s.queue)).map(q => q.queue_id);
function scopeOf(s = S) {
  if (s.view === 'agent') return { queues: [m.aById[s.agent].queue_id], agent: s.agent };
  if (s.team && ['operations', 'team-leaders'].includes(s.view)) return { queues: [m.tById[s.team].queue_id], team: s.team };
  return { queues: queuesIn(s) };
}

// ---------- Small builders ----------
function delta(k, now, old, vs) {
  if (now === null || old === null || old === undefined) return `<small>No earlier data for ${vs}</small>`;
  const d = now - old, t = m.T[k], up = d > 0, flat = Math.abs(d) < 5e-4 * (PCT.includes(k) ? 1 : Math.abs(old));
  const abs = PCT.includes(k) ? (d * 100).toFixed(1) + ' pts' : k === 'AHT' ? Math.round(d) + ' s' : k === 'QA score' ? d.toFixed(1) : int(d);
  const rel = PCT.includes(k) || k === 'QA score' ? '' : ` (${up ? '+' : ''}${(d / Math.abs(old) * 100).toFixed(1)}%)`;
  let w = ''; if (t && !flat && k !== 'Occupancy') { const h = Object.values(t)[0].better_when === 'Higher'; w = up === h ? ', better' : ', worse'; }
  return `<small>${flat ? 'Same as' : w ? `${abs.replace('-', '')}${rel}${w.replace(',', '')} than` : `${up ? '+' : ''}${abs}${rel} vs`} ${vs}</small>`;
}
function tile(k, x, cs, one) {
  const t = target(m, k, x), v = x[k], r = one ? rateAgent(k, x, t) : rate(v, t), extra = k === 'QA score' && x.qaN ? `${x.qaN} ${x.qaN === 1 ? 'check' : 'checks'}, ${x.crit} critical ${x.crit === 1 ? 'error' : 'errors'}` : k === 'Monthly attrition' ? `${x.leavers} ${x.leavers === 1 ? 'leaver' : 'leavers'} in the window` : one && k === 'CSAT' ? `${x.s.csr} survey ${x.s.csr === 1 ? 'answer' : 'answers'}` : one && k === 'FCR' ? `${x.s.fm} ${x.s.fm === 1 ? 'contact' : 'contacts'} checked` : '';
  return `<div class="tile"><h3>${name(k)}</h3><div class="big">${fmt(k, v)}</div>${t ? chip(r) + `<small>Target ${t.higher ? '' : 'max '}${fmt(k, t.target)}</small>` : ''}${extra ? `<small>${extra}</small>` : ''}${cs.map(c => delta(k, v, c.x && c.x[k], c.name)).join('')}</div>`;
}
const plain = (t, v, ...n) => `<div class="tile"><h3>${t}</h3><div class="big">${v}</div>${n.filter(Boolean).map(x => `<small>${x}</small>`).join('')}</div>`;
const lead = (h, p) => `<div id="lead"><h1>${esc(h)}</h1><p class="note">${esc(p)}</p></div>`;
const list = a => a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a.at(-1);
function table(head, rows, cls = '') {
  return `<div class="${cls.includes('stack') ? '' : 'scroll'}"${cls.includes('stack') ? '' : ' tabindex="0" role="region" aria-label="Table, scrolls sideways"'}><table class="${cls}"><thead><tr>${head.map(h => `<th scope="col"${/ [↓↑]<\/button>$/.test(h) ? ` aria-sort="${h.includes('↓') ? 'ascending' : 'descending'}"` : ''}>${h}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr class="${r.cls || ''}">${(r.c || r).map((c, i) => `<td data-l="${esc(String(head[i]).replace(/<[^>]+>/g, ''))}">${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}
function bars(rows, f) { const mx = Math.max(...rows.map(r => r[1]), 1e-9); return `<div class="bars">${rows.map(r => `<div><span>${esc(r[0])}</span><i style="width:${Math.max(.5, r[1] / mx * 100)}%"></i><em>${f(r[1])}</em></div>`).join('')}</div>`; }

// ---------- Line chart ----------
function chart(o) { const id = 'c' + draws.length; draws.push(() => paint($(id), o));
  const lg = o.series.length > 1 ? `<div class="legend">${o.series.map(s => `<span><i style="background:${s.color}"></i>${esc(s.name)}</span>`).join('')}</div>` : '';
  return `${lg}<div class="chart" id="${id}"></div>${(o.bands || []).length ? `<p class="note phone">Shaded: ${esc(list(o.bands.map(b => b.name + ' from ' + o.labels[b.a])))}</p>` : ''}<details><summary>Show as table</summary>${table(['', ...o.series.map(s => esc(s.name))], o.labels.map((l, i) => [esc(l), ...o.series.map(s => s.v[i] === null ? '' : o.fmt(s.v[i]))]))}</details>`; }
function paint(el, o) {
  if (!el) return; const W = el.clientWidth, H = o.h || 260, n = o.labels.length, bands = (o.bands || []), L = 50, R = 58, names = W > 620 ? bands : [];
  const lanes = []; names.forEach(b => { let k = 0; while (lanes[k] !== undefined && lanes[k] > b.a) k++; b.lane = k; lanes[k] = b.a + b.name.length * 7.2 / ((W - L - R) / Math.max(1, n - 1)) + .5; });
  const T = 12 + lanes.length * 18, B = 28, all = o.series.flatMap(s => s.v).filter(v => v !== null); if (!all.length) { el.textContent = 'No data for this selection'; return; }
  let lo = o.zero ? 0 : Math.min(...all), hi = Math.max(...all); const pad = (hi - lo || hi * .1 || 1) * .12; if (!o.zero) lo -= pad; hi += pad; if (o.max) hi = Math.min(hi, o.max);
  const raw = (hi - lo) / 4, mag = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 2.5, 5, 10].map(x => x * mag).find(x => x >= raw), ticks = []; for (let t = Math.ceil(lo / step) * step; t <= hi + 1e-9; t += step) ticks.push(t);
  const x = i => n < 2 ? (L + W - R) / 2 : L + i * (W - L - R) / (n - 1), y = v => T + (hi - v) / (hi - lo) * (H - T - B), every = Math.ceil(n / Math.max(2, Math.floor((W - L - R) / 74)));
  let g = bands.map(b => `<rect x="${x(b.a) - 3}" y="${T}" width="${Math.max(6, x(b.b) - x(b.a) + 6)}" height="${H - T - B}" fill="#1470cc" opacity=".08"/>`).join('') + names.map(b => { const end = x(b.a) + b.name.length * 7.2 > W; return `<text x="${end ? W : x(b.a) - 3}" y="${12 + b.lane * 18}" ${end ? 'text-anchor="end"' : ''}>${esc(b.name)}</text>`; }).join('');
  g += ticks.map(t => `<line x1="${L}" x2="${W - R}" y1="${y(t)}" y2="${y(t)}" stroke="#dfe5ec"/><text x="${L - 8}" y="${y(t) + 4}" text-anchor="end">${o.tick ? o.tick(t) : o.fmt(t)}</text>`).join('');
  g += o.labels.map((l, i) => i % every ? '' : `<text x="${x(i)}" y="${H - 8}" text-anchor="middle">${esc(l)}</text>`).join('');
  const ends = [];
  g += o.series.map(s => { let p = '', pen = 0; s.v.forEach((v, i) => { if (v === null) { pen = 0; return; } p += (pen ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(v).toFixed(1); pen = 1; }); const i = s.v.findLastIndex(v => v !== null); if (i >= 0) ends.push({ y: y(s.v[i]), x: x(i), t: o.fmt(s.v[i]), c: s.color }); return `<path d="${p}" fill="none" stroke="${s.color}" stroke-width="${s.thin ? 1.5 : 2.5}" stroke-linejoin="round"/>`; }).join('');
  ends.sort((a, b) => a.y - b.y); ends.forEach((e, i) => { e.ty = i ? Math.max(e.y, ends[i - 1].ty + 16) : e.y; });
  g += ends.map(e => `<circle cx="${e.x}" cy="${e.y}" r="4" fill="${e.c}" stroke="#fff" stroke-width="2"/><text class="end" x="${e.x + 9}" y="${e.ty + 4}">${e.t}</text>`).join('');
  if (o.red) g += o.red.map((r, i) => r && o.series[0].v[i] !== null ? `<circle cx="${x(i)}" cy="${y(o.series[0].v[i])}" r="5" fill="#c4221f" stroke="#fff" stroke-width="2"/>` : '').join('');
  if (o.sel >= 0 && o.sel < n - 1 && o.series[0].v[o.sel] !== null) g += `<circle cx="${x(o.sel)}" cy="${y(o.series[0].v[o.sel])}" r="9" fill="none" stroke="#1c1f23" stroke-width="2"/><text class="end" x="${x(o.sel) + (o.sel > n * .8 ? -14 : 14)}" y="${y(o.series[0].v[o.sel]) + 4}" text-anchor="${o.sel > n * .8 ? 'end' : 'start'}">${o.fmt(o.series[0].v[o.sel])}</text>`;
  el.innerHTML = `<svg height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(o.title)}">${g}<line class="x" y1="${T}" y2="${H - B}" stroke="#1c1f23" opacity="0"/></svg>`;
  const cross = el.querySelector('.x');
  el.onpointermove = e => { const r = el.getBoundingClientRect(), i = Math.max(0, Math.min(n - 1, Math.round((e.clientX - r.left - L) / ((W - L - R) / Math.max(1, n - 1)))));
    cross.setAttribute('x1', x(i)); cross.setAttribute('x2', x(i)); cross.setAttribute('opacity', .5);
    const ev = bands.filter(b => i >= b.a && i <= b.b).map(b => b.name);
    tip(e, [(o.full || o.labels)[i], ...o.series.map(s => `${s.name}: ${s.v[i] === null ? 'no data' : o.fmt(s.v[i])}`), ...ev].join('\n')); };
  el.onpointerleave = () => { cross.setAttribute('opacity', 0); $('tip').hidden = true; };
}
function tip(e, text) { const t = $('tip'); t.textContent = text; t.hidden = false; t.style.left = Math.min(e.clientX + 14, innerWidth - t.offsetWidth - 8) + 'px'; t.style.top = Math.max(8, e.clientY - t.offsetHeight - 12) + 'px'; }
function say(t) { const e = $('msg'); e.textContent = t; e.hidden = false; clearTimeout(say.t); say.t = setTimeout(() => e.hidden = true, 5000); }

// Weekly history of one metric, with its target and the events that hit these queues
function trend(k, scope, o = {}) {
  const ws = WEEKS.slice(0, 29), xs = ws.map(w => M(scope, w.from, w.to)), v = xs.map(x => x[k]), tg = xs.map(x => { const t = target(m, k, x); return t && t.target; });
  const bands = o.events === false ? [] : m.t.dim_event.filter(e => e.queue_ids.split(',').some(q => scope.queues.includes(q))).map(e => ({ a: Math.floor(dayOf(e.start_date) / 7), b: Math.min(28, Math.floor(dayOf(e.end_date) / 7)), name: e.event_name }));
  return chart({ title: name(k) + ' by week', sel: S.kind === 'week' ? S.at : -1, labels: ws.map(w => short(w.from)), full: ws.map(w => w.name), h: o.h, bands, fmt: a => fmt(k, a), tick: a => PCT.includes(k) ? pct(a, 0) : fmt(k, a), max: PCT.includes(k) ? 1 : 0,
    red: xs.map(x => (scope.agent ? rateAgent(k, x, target(m, k, x)) : rate(x[k], target(m, k, x))) === 'red'), series: [{ name: name(k), color: '#1470cc', v }, ...(tg.some(a => a) ? [{ name: 'Target', color: '#f27a1a', v: tg, thin: 1 }] : [])] });
}

// ---------- Actions on red metrics ----------
const actions = () => { const o = {}; m.t.action_log.forEach(a => o[a.action_id] = { ...a, id: a.action_id }); for (const id in store.actions) o[id] = { ...(o[id] || {}), ...store.actions[id], id }; return Object.values(o).filter(a => !a.deleted); };
const coaching = () => [...m.t.coaching, ...Object.entries(store.coaching).map(([id, c]) => ({ ...c, coaching_id: id, d: dayOf(c.date) }))];
const CLIENT_KEYS = ['SLA', 'Abandonment', 'CSAT', 'FCR', 'QA score'], OPS_KEYS = ['Forecast accuracy', 'AHT', 'Occupancy', 'Adherence', 'Shrinkage', 'Absenteeism'];
// Service level misses too small for an action plan still get named
function closeMisses(queues, p) {
  const z = queues.map(q => { const x = M({ queues: [q] }, p.from, p.to), t = target(m, 'SLA', x); return rate(x.SLA, t) === 'amber' ? `${m.qById[q].queue_name} (${fmt('SLA', x.SLA)} against ${fmt('SLA', t.target)})` : ''; }).filter(Boolean);
  return z.length ? `Narrow service level ${z.length > 1 ? 'misses' : 'miss'}: ${list(z)}.` : '';
}
function reds(queues, p, keys) {
  const out = [], act = actions();
  for (const q of queues) { const x = M({ queues: [q] }, p.from, p.to); for (const k of keys) { const t = target(m, k, x); if (t && rate(x[k], t) === 'red') out.push({ q, k, v: x[k], t: t.target, a: act.filter(a => a.queue_id === q && a.metric === k && dayOf(a.week_start) <= p.to && dayOf(a.week_start) + 6 >= p.from).sort((a, b) => a.week_start < b.week_start ? 1 : -1) }); } }
  return out;
}
function actionPanel(queues, p, keys, ro) {
  const R = reds(queues, p, keys);
  const none = R.filter(r => !r.a.length).length;
  return `<section><div class="row"><div><h2>What went off target, and what we are doing</h2><p class="note">${R.length ? `${R.length} off-target ${R.length > 1 ? 'results' : 'result'} by queue. ${none ? none + ' still without an action.' : 'Every one has an action.'}` : 'No result needs an action plan in this period.'} ${esc(closeMisses(queues, p))} ${ro ? '' : esc(storeNote())}</p></div></div>
  ${R.length ? table(['Queue and metric', 'Result', 'Root cause', 'Action', 'Owner', 'Due', 'Status', ...(ro ? [] : [''])], R.map((r, i) => { const a = r.a[0]; return [`${esc(m.qById[r.q].queue_name)}<br><span class="note">${name(r.k)}</span>`, `<span class="red">▲ ${fmt(r.k, r.v)}</span><br><span class="note" style="white-space:nowrap">Target ${fmt(r.k, r.t)}</span>`, a ? esc(a.root_cause) : '<span class="note">Not logged yet</span>', a ? esc(a.action) : '', a ? esc(a.owner) : '', a ? `<span class="st none">${esc(short(dayOf(a.due_date)))}</span>` : '', a ? esc(a.status) + (a.occurrence > 1 ? `<br><span class="note">Repeat, time ${a.occurrence} in 8 weeks</span>` : '') : '', ...(ro ? [] : [`<button data-act="${r.q}|${r.k}|${a ? esc(a.id) : ''}">${a ? 'Edit' : 'Add'}</button>`])]; }), 't stack') : ''}</section>`;
}
const storeNote = () => shared ? 'Comments are saved for everyone with access.' : 'Comments are saved in this browser only.';
async function save(kind, id, data) {
  if (pending) { say('Still connecting. Please try again in a moment.'); return false; }
  const old = store[kind][id]; store[kind] = { ...store[kind], [id]: data };
  try { draw(); if (db) await db.doc(kind + '/' + id).set(data); else localStorage.setItem('ccp-' + kind, JSON.stringify(store[kind])); say('Saved'); return true; }
  catch (e) { const c = { ...store[kind] }; if (old) c[id] = old; else delete c[id]; store[kind] = c; draw(); say(e && e.code === 'invalid_argument' ? 'You can view this page but not add comments.' : 'Not saved. Please try again.'); return false; }
}
const field = (id, label, html) => `<label for="${id}">${label}${html}</label>`;
const opt = (v, cur, t = v) => `<option value="${esc(v)}" ${v === cur ? 'selected' : ''}>${esc(t)}</option>`;
function openAction(q, k, id, draft) {
  const p = period(), a = draft || actions().find(x => x.id === id) || {}, x = M({ queues: [q] }, p.from, p.to), owners = ['Operations Manager', 'WFM Lead', 'Quality Lead', 'Training Lead', 'Client Lead'];
  editing = { type: 'action', q, k, id, was: draft && draft.was !== undefined ? draft.was : JSON.stringify(store.actions[id] || null) }; if (a.owner && !owners.includes(a.owner)) owners.push(a.owner);
  $('dlg').innerHTML = `<h2 id="dlgT">${name(k)}, ${esc(m.qById[q].queue_name)}</h2><p class="note">${esc(p.name)}: ${fmt(k, x[k])} against a target of ${fmt(k, target(m, k, x).target)}</p><form>
  ${field('fCause', 'Root cause', `<textarea id="fCause" name="root_cause" required maxlength="600">${esc(a.root_cause)}</textarea>`)}${field('fDo', 'Action', `<textarea id="fDo" name="action" required maxlength="600">${esc(a.action)}</textarea>`)}
  <div class="pair">${field('fOwn', 'Owner', `<select id="fOwn" name="owner">${owners.map(o => opt(o, a.owner)).join('')}</select>`)}${field('fDue', 'Due date', `<input id="fDue" name="due_date" type="date" required value="${esc(a.due_date || isoOf(p.to + 14))}">`)}${field('fSt', 'Status', `<select id="fSt" name="status">${['In progress', 'Closed', 'Reopened', 'Overdue'].map(o => opt(o, a.status)).join('')}</select>`)}</div>
  <div class="row"><button class="main">Save</button><span>${id ? '<button type="button" id="fDel">Remove</button> ' : ''}<button type="button" id="fNo">Cancel</button></span></div></form>`; show();
}
function openCoach(agent, k, draft) {
  const a = m.aById[agent], p = period(), x = M({ queues: [a.queue_id], agent }, p.from, p.to), d = draft || {}; k = d.metric || k; editing = { type: 'coach', agent, k };
  $('dlg').innerHTML = `<h2 id="dlgT">Log coaching for ${esc(a.agent_name)}</h2><p class="note">The result for ${esc(p.name)} is saved as the starting point.</p><form>
  ${field('fMet', 'Focus', `<select id="fMet" name="metric">${['AHT', 'Adherence', 'QA score', 'CSAT', 'FCR'].filter(z => x[z] !== null).map(o => opt(o, k, name(o) + ', ' + fmt(o, x[o]))).join('')}</select>`)}
  ${field('fFind', 'What you saw', `<textarea id="fFind" name="finding" required maxlength="600">${esc(d.finding)}</textarea>`)}${field('fAgr', 'Agreed action', `<textarea id="fAgr" name="agreed_action" required maxlength="600">${esc(d.agreed_action)}</textarea>`)}${field('fCd', 'Follow-up date', `<input id="fCd" name="due_date" type="date" required value="${esc(d.due_date || isoOf(p.to + 14))}">`)}
  <div class="row"><button class="main">Save</button><button type="button" id="fNo">Cancel</button></div></form>`; show();
}
const formData = () => Object.fromEntries(new FormData($('dlg').querySelector('form')));
function show() { if (!$('dlg').open) $('dlg').showModal(); }
$('dlg').addEventListener('close', () => editing = null);
$('dlg').addEventListener('click', e => {
  if (e.target.id === 'fNo') $('dlg').close();
  if (e.target.id === 'fDel') { if (e.target.dataset.sure) { const id = editing.id; $('dlg').close(); save('actions', id, { deleted: true }); } else { e.target.dataset.sure = 1; e.target.textContent = 'Remove this action?'; } }
});
$('dlg').addEventListener('submit', async e => {
  e.preventDefault(); const f = formData(), ed = editing, p = period(); 
  if (ed.type === 'action' && ed.id && !ed.warned && JSON.stringify(store.actions[ed.id] || null) !== ed.was) { ed.warned = true; say('Someone changed this action while you were typing. Save again to replace their version.'); return; }
  $('dlg').close();
  const uid = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  if (ed.type === 'action') { const old = actions().find(a => a.id === ed.id) || {}, x = M({ queues: [ed.q] }, p.from, p.to); const { id, ...rest } = old; const ok = await save('actions', ed.id || 'u' + uid, { ...rest, week_start: old.week_start || isoOf(Math.floor(p.to / 7) * 7), queue_id: ed.q, metric: ed.k, actual: old.actual ?? x[ed.k], ...f }); if (!ok) openAction(ed.q, ed.k, ed.id, f); }
  else { const a = m.aById[ed.agent], x = M({ queues: [a.queue_id], agent: ed.agent }, p.from, p.to); const ok = await save('coaching', 'u' + uid, { date: isoOf(p.to), agent_id: ed.agent, team_id: a.team_id, coach: m.tById[a.team_id].team_leader, target: target(m, f.metric, x).target, value_before: x[f.metric], value_after: '', status: 'Open', ...f }); if (!ok) openCoach(ed.agent, f.metric, f); }
});

// ---------- Views ----------
const cmpX = (scope, p) => p.cmp.map(c => ({ name: c.name, x: M(scope, c.from, c.to) }));
function queueTable(queues, p, keys) {
  return table(['Queue', ...keys.map(name)], queues.map(q => { const x = M({ queues: [q] }, p.from, p.to); return [`<button class="link" data-queue="${q}">${esc(m.qById[q].queue_name)}</button><br><span class="note">${m.qById[q].channel}, ${m.qById[q].site}</span>`, ...keys.map(k => { const r = rate(x[k], target(m, k, x)); return x[k] === null ? '<span class="note">n/a</span>' : r === 'none' ? fmt(k, x[k]) : `<span class="${r === 'good' ? '' : r}" title="${ST[r][1]}">${r === 'good' ? '' : ST[r][0] + ' '}${fmt(k, x[k])}</span>`; })]; }), '') + '<p class="note">▲ off target, ● close to target. Select a queue to see its drivers.</p>';
}
function volume(scope, p) {
  const byDay = p.to - p.from < 35, pts = byDay ? Array.from({ length: p.to - p.from + 1 }, (_, i) => [p.from + i, p.from + i]) : WEEKS.filter(w => w.from >= p.from && w.to <= p.to).map(w => [w.from, w.to]), xs = pts.map(a => M({ queues: scope.queues }, ...a));
  return chart({ title: 'Contacts against forecast', h: 240, labels: pts.map(a => short(a[0])), fmt: int, tick: v => v >= 1e4 ? (v / 1e3).toFixed(0) + 'k' : int(v), zero: 1, series: [{ name: 'Contacts received', color: '#1470cc', v: xs.map(x => x.v.vol) }, { name: 'Forecast', color: '#f27a1a', v: xs.map(x => x.v.fc), thin: 1 }] });
}
const V = {};
function slaStory(qs, p, x) {
  const z = qs.map(q => { const y = M({ queues: [q] }, p.from, p.to), t = target(m, 'SLA', y); return { n: m.qById[q].queue_name, v: y.SLA, t: t.target, ok: rate(y.SLA, t) === 'good' }; }), miss = z.filter(a => !a.ok).sort((a, b) => a.v - a.t - b.v + b.t);
  return { h: z.length === 1 ? `${z[0].n} ${miss.length ? 'missed' : 'met'} its service level target` : miss.length ? `${z.length - miss.length} of ${z.length} queues met their service level target` : 'Every queue met its service level target',
    p: `${miss.length ? `Missed: ${list(miss.map(a => `${a.n} (${fmt('SLA', a.v)} against ${fmt('SLA', a.t)})`))}. ` : ''}${z.length > 1 ? `All queues together: ${fmt('SLA', x.SLA)}.` : miss.length ? '' : `${fmt('SLA', x.SLA)} against ${fmt('SLA', z[0].t)}.`}` };
}
V.client = p => {
  const scope = scopeOf(), x = M(scope, p.from, p.to), cs = cmpX(scope, p), st = slaStory(scope.queues, p, x);
  const rs = {}; for (let d = p.from; d <= p.to; d++) for (const r of m.rsDay[d]) if (scope.queues.includes(r.queue_id)) rs[r.contact_reason] = (rs[r.contact_reason] || 0) + r.contacts_handled;
  return lead(st.h, `${p.name}. ${st.p} The team received ${int(x.Volume)} contacts.`)
  + trend('SLA', scope, { h: 300 })
  + `<div class="tiles">${CLIENT_KEYS.map(k => tile(k, x, cs)).join('')}${plain('Contacts received', int(x.Volume), `${fmt('Volume vs forecast', x['Volume vs forecast'])} vs forecast of ${int(x.v.fc)}`, ...cs.map(c => c.x ? `${x.Volume > c.x.Volume ? '+' : ''}${int(x.Volume - c.x.Volume)} (${sg((x.Volume / c.x.Volume - 1) * 100)}%) vs ${c.name}` : ''))}</div>`
  + `${actionPanel(scope.queues, p, CLIENT_KEYS, 1)}<section><h2>Scorecard by queue</h2>${queueTable(scope.queues, p, CLIENT_KEYS)}</section>`
  + `<section class="two"><div><h2>Contacts against forecast</h2>${volume(scope, p)}</div><div><h2>Why customers contacted us</h2>${bars(Object.entries(rs).sort((a, b) => b[1] - a[1]).slice(0, 8), int)}</div></section>`
  + `<section><h2>What the measures mean</h2><p class="note"><b>Service level:</b> contacts answered in the agreed time, which is 15 to 20 seconds for calls, 30 seconds for chat and 24 hours for email. <b>Abandoned:</b> customers who left before we answered. <b>First contact resolution:</b> issues solved without a second contact. <b>Quality score:</b> our own checks, out of 100.</p></section>`;
};
V.leadership = p => {
  const scope = scopeOf(), qs = scope.queues, x = M(scope, p.from, p.to), cs = cmpX(scope, p), mi = Math.max(0, MONTHS.findLastIndex(z => z.from <= p.to)), F = MONTHS.map(z => finance(m, qs, z.month)), f = F[mi], g = mi ? F[mi - 1] : null, mn = MONTHS[mi].name;
  const fd = (a, b, kind) => !g ? '' : kind === 'pts' ? `${sg((a - b) * 100)} pts vs ${MONTHS[mi - 1].name}` : `${sg((a / b - 1) * 100)}% vs ${MONTHS[mi - 1].name}`;
  const rq = qs.map(q => ({ q, f: finance(m, [q], MONTHS[mi].month) })).sort((a, b) => a.f.margin - b.f.margin);
  return lead(`Margin ${mi === 6 ? 'is' : 'was'} ${pct(f.margin)} ${mi === 6 ? 'for December to date' : 'in ' + mn}, on revenue of ${usd(f.rev)}`, `${rq.length > 1 ? `${m.qById[rq[0].q].queue_name} earned the lowest margin at ${pct(rq[0].f.margin)}. ` : ''}${f.penalty ? `Service penalties cost ${usd(-f.penalty)}.` : 'There were no service penalties.'} Money figures cover ${mi === 6 ? 'December to date' : 'all of ' + mn}, because billing is monthly.`)
  + `<div class="two" style="margin-top:18px"><div><h2>Revenue and cost per day</h2><p class="note">Daily averages, so the part month of December compares fairly</p>${chart({ title: 'Revenue and cost per day', labels: MONTHS.map((_, i) => MON[5 + i]), full: MONTHS.map(z => z.name), fmt: usd, tick: v => '$' + (v / 1e3).toFixed(0) + 'k', zero: 1, series: [{ name: 'Revenue', color: '#1470cc', v: F.map(z => z.revDay) }, { name: 'Cost', color: '#f27a1a', v: F.map(z => z.costDay) }] })}</div><div><h2>Service level by week</h2><p class="note">Every week since June, all selected queues</p>${trend('SLA', scope, { events: false })}</div></div>`
  + `<div class="tiles eight">${plain('Margin', pct(f.margin), g && fd(f.margin, g.margin, 'pts'))}${plain('Cost per contact', '$' + f.cpc.toFixed(2), g && fd(f.cpc, g.cpc))}${plain('Revenue per agent, monthly rate', usd(f.revAgent), g && fd(f.revAgent, g.revAgent))}<div class="tile"><h3>Billable hours against contract</h3><div class="big">${pct(f.bill)}</div>${chip(rate(f.bill, { target: 1, amber: .95, higher: true }))}<small>${int(f.hours)} of ${int(f.contract)} hours</small></div>${plain('Service penalties', f.penalty ? usd(-f.penalty) : 'None', `Satisfaction bonus ${usd(f.bonus)}`)}${tile('SLA', x, cs)}${tile('CSAT', x, cs)}${tile('Monthly attrition', x, [])}</div><p class="note">Service, satisfaction and attrition are for ${esc(p.name)}. Attrition uses at least 30 days.</p>`
  + `<section><h2>Where the money is made, ${esc(mn)}</h2>${table(['Queue', 'Revenue', 'Cost', 'Margin', 'Penalty', 'Bonus', 'Billable vs contract', 'Cost per contact'], rq.map(r => [`<button class="link" data-queue="${r.q}">${esc(m.qById[r.q].queue_name)}</button><br><span class="note">${m.qById[r.q].site}</span>`, usd(r.f.rev), usd(r.f.cost), pct(r.f.margin), r.f.penalty ? `<span class="red">▲ ${usd(-r.f.penalty)}</span>` : 'None', r.f.bonus ? usd(r.f.bonus) : 'None', (z => `<span class="${z === 'good' ? '' : z}">${z === 'good' ? '' : ST[z][0] + ' '}${pct(r.f.bill)}</span>`)(rate(r.f.bill, { target: 1, amber: .95, higher: true })), '$' + r.f.cpc.toFixed(2)]))}</section>` + actionPanel(qs, p, CLIENT_KEYS);
};
V.operations = p => {
  const scope = scopeOf(), qs = scope.queues, x = M(scope, p.from, p.to), cs = cmpX(scope, p), keys = ['SLA', ...OPS_KEYS, 'Monthly attrition'], bad = keys.filter(k => rate(x[k], target(m, k, x)) === 'red'), near = keys.filter(k => ['amber', 'spare'].includes(rate(x[k], target(m, k, x))));
  const qr = bad.length || scope.team ? [] : [...new Set(reds(qs, p, [...CLIENT_KEYS, ...OPS_KEYS]).map(r => m.qById[r.q].queue_name))];
  const h = qr.length ? (qs.length > 1 ? `On target overall, but ${qr.length === 1 ? '1 queue needs' : qr.length + ' queues need'} action` : `${qr[0]} needs action`) : bad.length ? `${list(bad.map(name))} ${bad.length > 1 ? 'are' : 'is'} off target` : near.length ? `Nothing is off target, but watch ${list(near.map(k => k === 'Occupancy' && x.Occupancy < OCC_FLOOR ? 'spare capacity' : k === 'Forecast accuracy' ? 'forecast accuracy' : name(k).toLowerCase()))}` : 'Every driver is on target';
  const live = qs.filter(q => m.qById[q].channel !== 'Email'), mails = qs.filter(q => m.qById[q].channel === 'Email'), tt = qs.length === 1 ? m.qById[qs[0]].queue_name : 'the selected queues';
  // latest day
  const y = M(scope, LAST, LAST), hr = {}; m.ivDay[LAST].forEach(r => { if (live.includes(r.q)) { const z = hr[r.k >> 1] ||= [0, 0]; z[0] += r.sl; z[1] += r.off; } }); const worst = Object.entries(hr).map(([k, z]) => [+k, z[0] / z[1]]).sort((a, b) => a[1] - b[1])[0];
  // heat map and staffing by time of day
  const H = Array.from({ length: 7 }, () => Array.from({ length: 16 }, () => [0, 0])), K = Array.from({ length: 32 }, () => [0, 0]), days = p.to - p.from + 1;
  for (let d = p.from; d <= p.to; d++) for (const r of m.ivDay[d]) if (live.includes(r.q)) { const c = H[d % 7][r.k >> 1]; c[0] += r.sl; c[1] += r.off; K[r.k][0] += r.req; K[r.k][1] += r.staff; }
  const lt = live.length ? target(m, 'SLA', M({ queues: live }, p.from, p.to)).target : 0;
  const heat = `<div class="scroll"><div class="heat" style="grid-template-columns:44px repeat(16,1fr)"><span></span>${Array.from({ length: 16 }, (_, i) => `<span class="l" style="justify-content:center">${i + 8}</span>`).join('')}${H.map((r, d) => `<span class="l">${'Mon Tue Wed Thu Fri Sat Sun'.split(' ')[d]}</span>` + r.map((c, i) => { if (!c[1]) return '<span></span>'; const v = c[0] / c[1], g = Math.max(0, Math.min(1, (lt - v) / .4)) * 100; return `<span style="background:color-mix(in srgb,#c4221f ${g.toFixed(0)}%,#eef6fe);color:${g > 81 ? '#fff' : '#000'}" title="${'Mon Tue Wed Thu Fri Sat Sun'.split(' ')[d]} ${i + 8}:00, ${pct(v)} of ${int(c[1])} contacts">${Math.round(v * 100)}</span>`; }).join('')).join('')}</div></div>`;
  const s = x.s, sh = [['Planned leave', s.leave * 480], ['Unplanned absence', s.abs * 480], ['Breaks', s.brk], ['Off schedule', s.aux], ['Coaching and meetings', s.mtg], ['Training', s.trn]].map(a => [a[0], a[1] / s.sched]).sort((a, b) => b[1] - a[1]);
  const lv = m.agents.filter(a => a.left !== null && qs.includes(a.queue_id) && (!scope.team || a.team_id === scope.team)), why = {}; lv.forEach(a => why[a.exit_reason] = (why[a.exit_reason] || 0) + 1);
  return lead(h, `${p.name}${qr.length && qs.length > 1 ? `. Look at ${list(qr)}` : ''}${scope.team ? `, ${m.tById[scope.team].team_name}. Service level, abandoned and forecast are measured per queue, so they cover all of ${tt}` : ''}. Service level was ${fmt('SLA', x.SLA)} against ${fmt('SLA', target(m, 'SLA', x).target)}.`)
  + `<div class="pulse"><div><b>23 Dec</b><span>Latest day loaded, not live</span></div><div><b>${fmt('SLA', y.SLA)}</b><span>Service level</span><br>${chip(rate(y.SLA, target(m, 'SLA', y)))}</div>${worst ? `<div><b>${worst[0] + 8}:00, ${pct(worst[1], 0)}</b><span>Weakest hour</span></div>` : ''}${live.length ? `<div><b>${fmt('ASA', y.ASA)}</b><span>Average wait</span></div>` : ''}<div><b>${y.s.abs} of ${y.s.days}</b><span>Agents absent, unplanned</span></div>${mails.length ? `<div><b>${int(y.back)}</b><span>Emails waiting</span></div>` : ''}</div>`
  + `<div class="tiles eight">${keys.map(k => tile(k, x, k === 'Monthly attrition' ? [] : cs)).join('')}</div>`
  + (live.length ? `<section class="two"><div><h2>Service level by hour</h2><p class="note">Percent answered in time, voice and chat. Red marks hours under the ${pct(lt, 0)} target.</p>${heat}</div><div><h2>Staffing through the day</h2><p class="note">Average agents per half hour, voice and chat</p>${chart({ title: 'Agents required and staffed', h: 240, labels: K.map((_, i) => (8 + (i >> 1)) + (i % 2 ? ':30' : ':00')), fmt: v => v.toFixed(0), zero: 1, series: [{ name: 'Staffed', color: '#1470cc', v: K.map(a => a[1] / days) }, { name: 'Needed to meet target', color: '#f27a1a', v: K.map(a => a[0] / days), thin: 1 }] })}</div></section>` : '')
  + `<section><h2>Drivers by queue</h2>${queueTable(qs, p, ['SLA', ...OPS_KEYS])}</section>`
  + `<section class="two"><div><h2>Contacts against forecast</h2>${volume(scope, p)}</div><div><h2>Where scheduled time goes</h2><p class="note">${pct(x.Shrinkage)} of scheduled time was not available for customers</p>${bars(sh, v => pct(v))}</div></section>`
  + `<section class="two"><div><h2>Handle time by week</h2>${trend('AHT', scope, { h: 240, events: false })}</div>${mails.length ? `<div><h2>Email backlog</h2><p class="note">Emails still open at the end of each week</p>${chart({ title: 'Email backlog', h: 240, labels: WEEKS.slice(0, 29).map(w => short(w.from)), full: WEEKS.slice(0, 29).map(w => w.name), fmt: int, zero: 1, series: [{ name: 'Open emails', color: '#1470cc', v: WEEKS.slice(0, 29).map(w => mails.reduce((a, q) => a + m.qd[w.to][q].back, 0)) }] })}</div>` : `<div><h2>Why people left</h2><p class="note">${lv.length} leavers since June</p>${bars(Object.entries(why).sort((a, b) => b[1] - a[1]), int)}</div>`}</section>`
  + (mails.length ? `<section class="two"><div><h2>Leavers by month</h2><p class="note">${lv.length} since June</p>${bars(MONTHS.map(z => [z.name, lv.filter(a => a.left >= z.from && a.left <= z.to).length]), int)}</div><div><h2>Why people left</h2>${bars(Object.entries(why).sort((a, b) => b[1] - a[1]), int)}</div></section>` : '')
  + actionPanel(qs, p, [...CLIENT_KEYS, ...OPS_KEYS]);
};
const TK = ['AHT', 'Adherence', 'QA score', 'CSAT', 'FCR'];
const judge = (a, p) => M({ queues: [a.queue_id], agent: a.agent_id }, Math.max(0, Math.min(p.from, p.to - 27)), p.to);
function agentRows(team, p) {
  return m.agents.filter(a => a.team_id === team).map(a => { const x = M({ queues: [a.queue_id], agent: a.agent_id }, p.from, p.to); if (!x || !x.s.n) return null;
    const j = judge(a, p), r = Object.fromEntries(TK.map(k => [k, rateAgent(k, j, target(m, k, j))])), gap = TK.map(k => { const t = target(m, k, j), x = j; return t && x[k] !== null && ['red', 'amber'].includes(r[k]) ? [k, (t.higher ? t.target - x[k] : x[k] - t.target) / t.target] : [k, -9]; }).sort((a, b) => b[1] - a[1]);
    return { a, x: j, r, reds: TK.filter(k => r[k] === 'red').length, gap: gap[0], isNew: p.to - a.hire < 90 }; }).filter(Boolean);
}
const cell = (k, v, r) => v === null ? '<span class="note">n/a</span>' : `<span class="${r === 'good' ? '' : r}">${['good', 'none', 'few'].includes(r) ? '' : ST[r][0] + ' '}${fmt(k, v)}</span>`;
V['team-leaders'] = p => {
  if (!S.team) {
    const ts = m.teams.filter(t => queuesIn(S).includes(t.queue_id)).map(t => ({ t, x: M({ queues: [t.queue_id], team: t.team_id }, p.from, p.to) })).map(o => ({ ...o, reds: TK.filter(k => rate(o.x[k], target(m, k, o.x)) === 'red').length, off: TK.filter(k => ['red', 'amber'].includes(rate(o.x[k], target(m, k, o.x)))).length })).sort((a, b) => b.reds - a.reds || b.off - a.off || a.x['QA score'] - b.x['QA score']);
    if (!ts.length) return lead('No team matches these filters', 'Clear a filter to see teams.');
    return lead(ts[0].off ? `${ts[0].t.team_name} needs the most attention` : 'Every team is on target', `${p.name}. Select a team to see its agents.`) + `<section>${table(['Team', 'Agents', ...TK.map(name), 'Absenteeism', 'Contacts'], ts.map(({ t, x }) => [`<button class="link" data-team="${t.team_id}">${esc(t.team_name)}</button><br><span class="note">${esc(t.team_leader)}, ${t.site}</span>`, Math.round(x.headcount), ...[...TK, 'Absenteeism'].map(k => cell(k, x[k], rate(x[k], target(m, k, x)))), int(x.s.n)]))}<p class="note">▲ off target, ● close to target</p></section>`;
  }
  const T = m.tById[S.team], scope = scopeOf(), x = M(scope, p.from, p.to), cs = cmpX(scope, p), rows = agentRows(S.team, p), need = rows.filter(r => r.reds >= 2 && !r.isNew), f = { status: r => -r.reds * 10 - r.gap[1], agent: r => r.a.agent_name, contacts: r => -r.x.s.n, ...Object.fromEntries(TK.map(k => [k, r => r.x[k] ?? 1e9])) }[S.sort];
  rows.sort((a, b) => { const u = f(a), v = f(b); return (u < v ? -1 : u > v ? 1 : 0) * S.dir; });
  const th = (k, l) => `<button data-sort="${k}">${l}${S.sort === k ? (S.dir > 0 ? ' ↓' : ' ↑') : ''}</button>`, co = coaching().filter(c => c.team_id === S.team && c.d <= p.to).sort((a, b) => b.d - a.d), done = co.filter(c => c.value_after !== '' && c.value_before !== ''), hit = done.filter(c => c.metric === 'AHT' ? c.value_after <= c.target : c.value_after >= c.target).length;
  return lead(need.length ? `${need.length} of ${rows.length} agents need support` : `No one in ${T.team_name} is off target on two or more measures`, `${T.team_name}, led by ${T.team_leader}. ${p.name}. Agents are judged on at least 28 days, and flagged when two or more measures are clearly off target.`)
  + `<div class="tiles">${TK.map(k => tile(k, x, cs)).join('')}${tile('Absenteeism', x, cs)}</div>`
  + `<section><div class="row"><div><h2>Agents side by side</h2><p class="note">${esc(short(Math.max(0, Math.min(p.from, p.to - 27))))} to ${esc(short(p.to))}, so one odd week does not decide it</p></div><button data-csv="team">Download as CSV</button></div>${table([th('agent', 'Agent'), ...TK.map(k => th(k, name(k))), th('contacts', 'Contacts'), th('status', 'Biggest gap'), ''], rows.map(r => ({ cls: r.reds >= 2 && !r.isNew ? 'flag' : '', c: [`<button class="link" data-agent="${r.a.agent_id}">${esc(r.a.agent_name)}</button>${r.isNew ? '<br><span class="note">Ramping, under 90 days</span>' : r.reds >= 2 ? '<br><span class="red st">▲ Needs support</span>' : ''}`, ...TK.map(k => cell(k, r.x[k], r.r[k])), int(r.x.s.n), r.gap[1] > 0 ? name(r.gap[0]) : 'None', `<button data-coach="${r.a.agent_id}|${r.gap[0]}">Coach</button>`] })))}<p class="note">▲ off target, ● close to target. Select a heading to sort.</p></section>`
  + `<section><h2>Coaching log</h2><p class="note">${done.length ? `${done.length} sessions followed up, ${hit} now on target. ` : ''}Showing the latest 12. ${esc(storeNote())}</p>${table(['Agent', 'Date', 'Focus', 'Before', 'After', 'What we saw', 'Agreed action', 'Status'], co.slice(0, 12).map(c => [esc(m.aById[c.agent_id].agent_name), short(c.d), esc(name(c.metric)), c.value_before === '' ? '' : fmt(c.metric, c.value_before), c.value_after === '' ? 'Pending' : fmt(c.metric, c.value_after), esc(c.finding), esc(c.agreed_action), esc(c.status)]), 't stack')}</section>`;
};
V.agent = p => {
  const a = m.aById[S.agent], scope = scopeOf(), x = M(scope, p.from, p.to);
  if (!x || !x.s.n) return lead(a.agent_name, `No contacts handled in ${p.name}. ${a.left !== null && a.left <= p.to ? 'This agent has left.' : 'Pick another period.'}`);
  const cs = cmpX(scope, p).map(c => c.x && c.x.s.n ? c : { ...c, x: null }), j = judge(a, p), g = TK.map(k => { const t = target(m, k, j); return !['red', 'amber'].includes(rateAgent(k, j, t)) ? [k, -9] : [k, (t.higher ? t.target - j[k] : j[k] - t.target) / t.target]; }).sort((u, v) => v[1] - u[1])[0], co = coaching().filter(c => c.agent_id === S.agent && c.d <= p.to).sort((u, v) => v.d - u.d);
  return lead(g[1] > 0 ? `${a.agent_name.split(' ')[0]}, focus on ${{ AHT: 'handle time', Adherence: 'schedule adherence', 'QA score': 'quality', CSAT: 'customer satisfaction', FCR: 'solving it first time' }[g[0]]}` : `${a.agent_name.split(' ')[0]}, no measure needs attention`, `${p.name}. The focus is judged on at least 28 days. You handled ${int(x.s.n)} contacts. This view shows one agent at a time.`)
  + `<div class="tiles">${TK.map(k => tile(k, x, cs, 1)).join('')}${plain('Contacts handled', int(x.s.n), `${x.s.days - x.s.leave - x.s.abs} days worked`)}</div>`
  + `<section class="two">${TK.slice(0, 4).map(k => `<div><h2>${name(k)}</h2>${trend(k, scope, { h: 210, events: false })}</div>`).join('')}</section>`
  + `<section><h2>Your coaching</h2>${co.length ? table(['Focus', 'Date', 'Before', 'After', 'What we saw', 'Agreed action', 'Status'], co.map(c => [esc(name(c.metric)), short(c.d), c.value_before === '' ? '' : fmt(c.metric, c.value_before), c.value_after === '' ? 'Pending' : fmt(c.metric, c.value_after), esc(c.finding), esc(c.agreed_action), esc(c.status)]), 't stack') : '<p class="note">No coaching sessions logged yet.</p>'}</section>`;
};

// ---------- Filters, navigation and drawing ----------
function filters() {
  const sel = (id, label, all, opts, cur) => `<label for="${id}">${label}<select id="${id}">${all ? opt('', cur, all) : ''}${opts.map(o => opt(o[0], cur, o[1])).join('')}</select></label>`, qs = m.Q.filter(q => (!S.channel || q.channel === S.channel) && (!S.site || q.site === S.site)), tm = m.teams.filter(t => queuesIn(S).includes(t.queue_id)), ag = S.view === 'agent', tv = ['operations', 'team-leaders'].includes(S.view);
  const L = LISTS[S.kind], at = m.aById[S.agent];
  $('filters').innerHTML = sel('kind', 'View by', '', [['week', 'Week'], ['month', 'Month'], ['quarter', 'Quarter'], ['custom', 'Custom dates']], S.kind)
    + (L ? `<div class="step"><label for="at">Period<select id="at">${L.map((w, i) => `<option value="${i}" ${i === S.at ? 'selected' : ''}>${w.name}</option>`).reverse().join('')}</select></label><button id="back" aria-label="Earlier period" style="align-self:end" ${S.at ? '' : 'disabled'}>‹</button><button id="next" aria-label="Later period" style="align-self:end" ${S.at < L.length - 1 ? '' : 'disabled'}>›</button></div>`
      : `<label for="from">From<input type="date" id="from" min="2026-06-01" max="2026-12-23" value="${isoOf(S.from)}"></label><label for="to">To<input type="date" id="to" min="2026-06-01" max="2026-12-23" value="${isoOf(S.to)}"></label>`)
    + (ag ? '' : `<button id="more" aria-expanded="${!!S.more}" style="align-self:end">${S.more ? 'Hide filters' : 'More filters' + ([S.channel, S.site, S.queue, tv && S.team].filter(Boolean).length ? ` (${[S.channel, S.site, S.queue, tv && S.team].filter(Boolean).length} on)` : '')}</button>`)
    + (ag ? sel('ateam', 'Team', '', m.teams.map(t => [t.team_id, t.team_name]), at.team_id) + sel('agent', 'Agent', '', m.agents.filter(a => a.team_id === at.team_id).map(a => [a.agent_id, a.agent_name + (a.left !== null ? ' (left)' : '')]), S.agent)
      : !S.more ? '' : sel('channel', 'Channel', 'All channels', ['Voice', 'Chat', 'Email'].map(c => [c, c]), S.channel) + sel('site', 'Site', 'All sites', [['Cairo', 'Cairo'], ['Dubai', 'Dubai']], S.site) + sel('queue', 'Queue', 'All queues', qs.map(q => [q.queue_id, q.queue_name]), S.queue) + (tv ? sel('team', 'Team', 'All teams', tm.map(t => [t.team_id, t.team_name]), S.team) : ''));
  const tq = S.view === 'agent' ? at.team_id : tv ? S.team : '', q = S.view === 'agent' ? at.queue_id : S.team && tv ? m.tById[S.team].queue_id : S.queue;
  $('crumbs').innerHTML = `<button class="link" data-queue="">All queues</button>${q ? ` <span>/</span> <button class="link" data-queue="${q}">${esc(m.qById[q].queue_name)}</button>` : ''}${tq ? ` <span>/</span> <button class="link" data-team="${tq}">${esc(m.tById[tq].team_name)}</button>` : ''}${ag ? ` <span>/</span> <span>${esc(at.agent_name)}</span>` : ''}`;
}
const NONE = '<h1>No queue matches these filters</h1><p class="note">Dubai has no general chat, for example. Clear a filter to continue.</p>';
function draw() {
  if (!m) return; const ae = document.activeElement, at = ae && ['data-sort', 'data-act', 'data-coach', 'href'].find(z => ae.hasAttribute(z)), f = ae && (ae.id ? '#' + CSS.escape(ae.id) : at ? `[${at}="${CSS.escape(ae.getAttribute(at))}"]` : '');
  $('nav').innerHTML = VIEWS.map(v => `<a href="#${v[0]}" ${v[0] === S.view ? 'aria-current="page"' : ''}>${v[1]}</a>`).join('');
  filters(); draws = []; const p = period();
  const ex = S.view === 'agent' ? '' : `<section class="noprint"><div class="row"><div><h2>Take it to the review</h2><p class="note">PowerPoint decks for ${esc(scopeOf().queues.length === 1 ? m.qById[scopeOf().queues[0]].queue_name : crumbText())}, with charts you can edit</p></div><span class="row"><button class="main" data-deck="week">Weekly review</button><button class="main" data-deck="month">Monthly review</button><button class="main" data-deck="quarter">Quarterly review</button><button data-csv="score">Scorecard CSV</button></span></div></section>`;
  $('main').innerHTML = scopeOf().queues.length ? V[S.view](p) + ex : `<div id="lead">${NONE}</div>`;
  draws.forEach(d => d()); const back = f && document.querySelector(f); if (back) back.focus({ preventScroll: true });
  const cur = $('nav').querySelector('[aria-current]'); if (cur) $('nav').scrollLeft = Math.max(0, cur.offsetLeft - $('nav').offsetLeft - 60);
}
const crumbText = () => { const n = scopeOf().queues; return S.team && scopeOf().team ? m.tById[S.team].team_name : n.length === 1 ? m.qById[n[0]].queue_name : [S.channel, S.site].filter(Boolean).join(', ') || 'all queues'; };
function go(o, top) { Object.assign(S, o); if (S.queue && !queuesIn(S).length) S.queue = ''; if (S.team && !queuesIn(S).includes(m.tById[S.team].queue_id)) S.team = ''; const h = '#' + S.view; if (location.hash !== h) location.hash = h; else draw(); if (top) scrollTo(0, 0); }
addEventListener('hashchange', () => { const v = location.hash.slice(1); if (VIEWS.some(x => x[0] === v)) { S.view = v; draw(); } });
$('filters').addEventListener('change', e => { const { id, value: v } = e.target;
  if (id === 'kind') { const end = period().to; if (v === 'custom') { const p = period(); go({ kind: v, from: p.from, to: p.to }); } else { let at = LISTS[v].findIndex(w => end >= w.from && end <= w.to); go({ kind: v, at }); } }
  else if (id === 'at') go({ at: +v });
  else if (id === 'from' || id === 'to') { if (!v) return; let d = Math.max(0, Math.min(LAST, dayOf(v))); go(id === 'from' ? { from: d, to: Math.max(d, S.to) } : { to: d, from: Math.min(d, S.from) }); }
  else if (id === 'ateam') go({ agent: m.agents.find(a => a.team_id === v && a.left === null).agent_id });
  else go({ [id]: v }); });
$('filters').addEventListener('click', e => { if (e.target.id === 'more') go({ more: !S.more }); if (e.target.id === 'back') go({ at: S.at - 1 }); if (e.target.id === 'next') go({ at: S.at + 1 }); });
document.body.addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; const d = b.dataset;
  if ('queue' in d) go({ queue: d.queue, team: '', channel: '', site: '', view: ['agent', 'client', 'leadership'].includes(S.view) && d.queue ? 'operations' : S.view === 'agent' ? 'operations' : S.view }, 1);
  else if (d.team) go({ team: d.team, view: 'team-leaders' }, 1);
  else if (d.agent) go({ agent: d.agent, view: 'agent' }, 1);
  else if (d.sort) go(S.sort === d.sort ? { dir: -S.dir } : { sort: d.sort, dir: 1 });
  else if (d.act) openAction(...d.act.split('|')); else if (d.coach) openCoach(...d.coach.split('|'));
  else if (d.deck) deck(d.deck, b); else if (d.csv) csv(d.csv); });
let rz, wide = 0; const ro = new ResizeObserver(() => { const w = $('main').clientWidth; if (w === wide) return; wide = w; clearTimeout(rz); rz = setTimeout(() => draws.forEach(d => d()), 60); }); ro.observe($('main'));

// ---------- Exports ----------
async function give(filename, data) {
  const dl = window.claude && await claude.use('downloads');
  if (dl) { try { await dl.save({ filename, data }); say('Saved ' + filename); } catch (e) { say(e.code === 'declined' ? 'Download cancelled.' : 'The file could not be saved here. Please try again.'); } return; }
  if (window.claude) return say('Downloads are not available in this view. Open the page on claude.ai and sign in.');
  const a = document.createElement('a'); a.href = URL.createObjectURL(data instanceof Blob ? data : new Blob([data])); a.download = filename; a.click(); say('Saved ' + filename);
}
const q1 = v => { let s = String(v ?? ''); if (/^[=+\-@]/.test(s) && isNaN(s)) s = "'" + s; return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
function csv(kind) {
  const p = period(); let rows;
  if (kind === 'team') rows = [['Agent', ...TK, 'Contacts', 'Off target'], ...agentRows(S.team, p).map(r => [r.a.agent_name, ...TK.map(k => r.x[k] === null ? '' : +r.x[k].toFixed(4)), r.x.s.n, r.reds])];
  else { const keys = [...CLIENT_KEYS, ...OPS_KEYS]; rows = [['Period', 'Queue', 'Metric', 'Result', 'Target', 'Status']]; scopeOf().queues.forEach(q => { const x = M({ queues: [q] }, p.from, p.to); keys.forEach(k => { const t = target(m, k, x); if (x[k] !== null && t) rows.push([p.name, m.qById[q].queue_name, name(k), +x[k].toFixed(4), t.target, ST[rate(x[k], t)][1]]); }); }); }
  give(`${kind === 'team' ? 'team' : 'scorecard'}-${isoOf(p.from)}-to-${isoOf(p.to)}.csv`, '\ufeff' + rows.map(r => r.map(q1).join(',')).join('\r\n'));
}
let lib; const pptx = () => lib ||= new Promise((ok, no) => { const s = document.createElement('script'); s.src = 'https://cdn.jsdelivr.net/npm/pptxgenjs@3.12.0/dist/pptxgen.bundle.js'; s.integrity = 'sha384-Cck14aA9cifjYolcnjebXRfWGkz5ltHMBiG4px/j8GS+xQcb7OhNQWZYyWjQ+UwQ'; s.crossOrigin = 'anonymous'; s.onload = ok; s.onerror = () => { lib = null; no(Error('library')); }; document.head.append(s); });
async function deck(kind, btn) {
  btn.disabled = true; const was = btn.textContent; btn.textContent = 'Building';
  try {
    await pptx(); const end = period().to; let at = LISTS[kind].findIndex(w => end >= w.from && end <= w.to); if (kind === 'week' && WEEKS[at].to - WEEKS[at].from < 6) at--;
    const p = period({ ...S, kind, at }), scope = { queues: scopeOf().queues }, x = M(scope, p.from, p.to), c = p.cmp[0] && M(scope, p.cmp[0].from, p.cmp[0].to), nm = { week: 'Weekly', month: 'Monthly', quarter: 'Quarterly' }[kind] + ' business review';
    const P = new PptxGenJS(); P.layout = 'LAYOUT_WIDE'; P.title = nm; const F = 'Arial', INK = '1C1F23', RED = 'C4221F', MUT = '55606C', AMB = '8A5A00', GRN = '1D7A3E', col = r => ({ red: RED, amber: AMB, good: GRN, none: INK, few: INK, spare: AMB })[r];
    const scopeName = scope.queues.length === 1 ? m.qById[scope.queues[0]].queue_name : [S.channel, S.site].filter(Boolean).join(', ') || 'All queues';
    const slide = h => { const s = P.addSlide(); s.addText(h, { x: .6, y: .35, w: 12.1, h: .9, fontFace: F, fontSize: 26, bold: true, color: INK, valign: 'top', fit: 'shrink' }); s.addText(`${scopeName}, ${p.name}. Sample data.`, { x: .6, y: 6.95, w: 12, h: .3, fontFace: F, fontSize: 11, color: MUT }); return s; };
    const H = a => a.map(z => ({ text: z, options: { bold: true, color: 'FFFFFF', fill: { color: '1470CC' } } })), tb = (s, rows, colW, y = 1.4) => s.addTable(rows, { x: .6, y, w: 12.1, colW, fontFace: F, fontSize: 13, color: INK, border: { type: 'solid', pt: .5, color: 'D5DDE6' }, margin: .07, valign: 'middle', autoPage: true, autoPageRepeatHeader: true, newSlideStartY: .6 });
    const s0 = P.addSlide(); s0.background = { color: '1470CC' }; s0.addText(nm, { x: .8, y: 2.3, w: 11.5, h: 1, fontFace: F, fontSize: 42, color: 'FFFFFF' }); s0.addText(`${scopeName}\n${p.name}`, { x: .8, y: 3.4, w: 11.5, h: 1, fontFace: F, fontSize: 20, color: 'FFFFFF' });
    const keys = [...CLIENT_KEYS, ...OPS_KEYS], s1 = slide(slaStory(scope.queues, p, x).h);
    tb(s1, [H(['Metric', 'Result', 'Target', 'Status', 'Change', 'Change %']), ...keys.filter(k => x[k] !== null).map(k => { const g = target(m, k, x), r = rate(x[k], g), d = c && c[k] !== null ? x[k] - c[k] : null; return [name(k), fmt(k, x[k]), fmt(k, g.target), { text: ST[r][1], options: { color: col(r), bold: true } }, d === null ? 'No earlier data' : (d > 0 ? '+' : '') + (PCT.includes(k) ? (d * 100).toFixed(1) + ' pts' : k === 'AHT' ? Math.round(d) + ' s' : d.toFixed(1)), d === null ? '' : (d > 0 ? '+' : '') + (d / c[k] * 100).toFixed(1) + '%']; })], [3.6, 1.7, 1.7, 1.7, 1.8, 1.6]);
    if (c) s1.addText(`Change is against ${p.cmp[0].name}.`, { x: .6, y: 6.6, w: 12, h: .3, fontFace: F, fontSize: 11, color: MUT });
    const ws = WEEKS.slice(0, 29).filter(w => w.to <= p.to), wx = ws.map(w => M(scope, w.from, w.to)), s2 = slide('Service level and volume by week'), lab = ws.map(w => short(w.from)), co = { catAxisLabelFontSize: 10, valAxisLabelFontSize: 10, catAxisLabelFontFace: F, valAxisLabelFontFace: F, showLegend: true, legendPos: 't', legendFontFace: F, legendFontSize: 11, valGridLine: { color: 'E3E8EE', size: .5 }, catGridLine: { style: 'none' }, lineSize: 2.5, lineDataSymbol: 'none', chartColors: ['1470CC', 'F27A1A'] };
    s2.addChart(P.charts.LINE, [{ name: 'Service level', labels: lab, values: wx.map(z => z.SLA) }, { name: 'Target', labels: lab, values: wx.map(z => target(m, 'SLA', z).target) }], { x: .5, y: 1.2, w: 12.3, h: 2.8, valAxisMinVal: Math.max(0, Math.floor(Math.min(...wx.map(z => z.SLA)) * 10 - .5) / 10), valAxisMaxVal: 1, valAxisLabelFormatCode: '0%', ...co });
    s2.addChart(P.charts.LINE, [{ name: 'Contacts received', labels: lab, values: wx.map(z => z.v.vol) }, { name: 'Forecast', labels: lab, values: wx.map(z => z.v.fc) }], { x: .5, y: 4.05, w: 12.3, h: 2.8, valAxisLabelFormatCode: '#,##0', ...co });
    const s3 = slide('Scorecard by queue'), qk = [...CLIENT_KEYS, 'AHT', 'Occupancy', 'Adherence'];
    tb(s3, [H(['Queue', ...qk.map(k => k === 'Abandonment' ? 'Abandoned' : k)]), ...scope.queues.map(q => { const z = M({ queues: [q] }, p.from, p.to); return [m.qById[q].queue_name, ...qk.map(k => { const r = rate(z[k], target(m, k, z)); return { text: z[k] === null ? 'n/a' : fmt(k, z[k]), options: { color: col(r === 'good' ? 'none' : r), bold: r === 'red' } }; })]; })], [2.9, ...qk.map(() => 1.15)]);
    const R = reds(scope.queues, p, keys), near = closeMisses(scope.queues, p), s4 = slide(R.length ? 'Off-target results and actions' : near ? 'Narrow misses to watch' : 'Nothing was off target');
    if (!R.length) s4.addText(near || 'Every queue met its service level target.', { x: .6, y: 1.4, w: 12, h: 1, fontFace: F, fontSize: 16, color: INK, valign: 'top' });
    if (R.length) tb(s4, [H(['Queue', 'Metric', 'Result', 'Root cause', 'Action', 'Owner', 'Due', 'Status']), ...R.map(r => { const a = r.a[0] || {}; return [m.qById[r.q].queue_name, name(r.k), fmt(r.k, r.v), a.root_cause || 'Not logged yet', a.action || '', a.owner || '', a.due_date ? short(dayOf(a.due_date)) : '', a.status || '']; }).map(r => r.map(z => ({ text: String(z), options: { fontSize: 10 } })))], [1.6, 1.4, .8, 2.8, 2.8, 1.2, .7, .8]);
    if (S.view === 'leadership') { const mo = MONTHS.findLastIndex(z => z.from <= p.to), s5 = slide(`Finance by queue, ${MONTHS[mo].name}`); tb(s5, [H(['Queue', 'Revenue', 'Cost', 'Margin', 'Penalty', 'Billable vs contract', 'Cost per contact']), ...scope.queues.map(q => { const f = finance(m, [q], MONTHS[mo].month); return [m.qById[q].queue_name, usd(f.rev), usd(f.cost), pct(f.margin), f.penalty ? usd(-f.penalty) : 'None', pct(f.bill), '$' + f.cpc.toFixed(2)]; })], [3.1, 1.5, 1.5, 1.5, 1.5, 1.5, 1.5]); }
    await give(`${{ week: 'WBR', month: 'MBR', quarter: 'QBR' }[kind]}-${isoOf(p.from)}-to-${isoOf(p.to)}.pptx`, await P.write({ outputType: 'blob' }));
  } catch (e) { console.error(e); say('The deck could not be built. Check your connection and try again.'); }
  btn.disabled = false; btn.textContent = was;
}

// Saved comments come from other people: skip any that are not shaped as expected
const okDoc = (k, d) => {
  if (!d || typeof d !== 'object') return false;
  const str = (...f) => f.every(z => typeof d[z] === 'string'), iso = z => typeof d[z] === 'string' && /^\d{4}-\d\d-\d\d$/.test(d[z]);
  if (k === 'actions') return d.deleted === true || (str('root_cause', 'action', 'owner', 'status') && !!m.qById[d.queue_id] && !!m.T[d.metric] && iso('week_start') && iso('due_date'));
  const a = m.aById[d.agent_id]; return !!a && a.team_id === d.team_id && TK.includes(d.metric) && iso('date') && str('finding', 'agreed_action', 'status') && ['value_before', 'value_after'].every(z => d[z] === '' || typeof d[z] === 'number');
};
const clean = (k, pairs) => Object.fromEntries(pairs.filter(([, d]) => okDoc(k, d)));
// ---------- Start ----------
async function start(saved) {
  try {
    let got = 0; const out = {};
    await Promise.all(FILES.map(async f => { const r = await fetch('data/' + f + '.csv'); if (!r.ok) throw Error(f); const rd = r.body.getReader(), parts = []; for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); got += value.length; $('prog') && ($('prog').textContent = (got / 1048576).toFixed(1) + ' MB loaded'); } out[f] = parseCSV(await new Blob(parts).text()); }));
    m = buildModel(out);
  } catch (e) { console.error(e); $('main').innerHTML = '<div id="lead"><h1>The data did not load</h1><p class="note">Reload the page to try again.</p></div>'; return; }
  if (saved && saved.S) Object.assign(S, saved.S);
  const v = location.hash.slice(1); if (VIEWS.some(x => x[0] === v)) S.view = v;
  try { for (const k in store) store[k] = clean(k, Object.entries(JSON.parse(localStorage.getItem('ccp-' + k)) || {})); } catch { }
  draw();
  if (saved && saved.ed) { const { type, q, k, id, agent } = saved.ed; type === 'action' ? openAction(q, k, id, saved.f) : openCoach(agent, k, saved.f); }
  if (!window.claude) return;
  db = await claude.use('db'); pending = false; if (!db) return;
  shared = true; store = { actions: {}, coaching: {} }; draw();
  for (const k of ['actions', 'coaching']) db.collection(k).onSnapshot(s => { store[k] = clean(k, s.docs.map(d => [d.id, d.data()])); draw(); }, () => say('Saved comments cannot be reached right now.'));
}
const hot = window.claude && claude.hot;
if (hot && hot.snapshot) hot.snapshot(() => ({ S, ed: editing, f: editing ? formData() : null }));
if (hot && hot.ready) hot.ready(start); else start(hot && hot.data);
}
