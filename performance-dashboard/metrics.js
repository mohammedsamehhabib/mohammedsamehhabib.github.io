// Data loading and metric maths. No page code here, so it can be tested on its own.
// Days are counted from 1 June 2026 (day 0), which is a Monday.
const LAST = 205, DAY = 864e5, D0 = Date.UTC(2026, 5, 1);
const dt = d => new Date(D0 + d * DAY);
const dayOf = s => Math.round((Date.UTC(+s.slice(0, 4), s.slice(5, 7) - 1, +s.slice(8, 10)) - D0) / DAY);
const isoOf = d => dt(d).toISOString().slice(0, 10);
const MON = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
const short = d => dt(d).getUTCDate() + ' ' + MON[dt(d).getUTCMonth()];

function parseCSV(text) {
  const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(cur); cur = ''; }
    else if (c === '\n') { row.push(cur); rows.push(row); row = []; cur = ''; }
    else if (c !== '\r' && c !== '\ufeff') cur += c;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  const h = rows.shift();
  return rows.filter(r => r.length === h.length).map(r => {
    const o = {}; h.forEach((k, i) => { const v = r[i]; o[k] = v !== '' && !isNaN(v) ? +v : v; }); return o;
  });
}
const FILES = ['agent_days', 'intervals', 'email', 'reasons', 'qa', 'coaching', 'dim_agent', 'dim_team', 'dim_queue', 'dim_event', 'targets', 'fact_finance_monthly', 'action_log'];

function buildModel(t) {
  const Q = t.dim_queue, qById = Object.fromEntries(Q.map(q => [q.queue_id, q]));
  const teams = t.dim_team, tById = Object.fromEntries(teams.map(x => [x.team_id, x]));
  const agents = t.dim_agent.map(a => ({ ...a, hire: dayOf(a.hire_date), left: a.termination_date ? dayOf(a.termination_date) : null }));
  const aById = Object.fromEntries(agents.map(a => [a.agent_id, a]));
  const byDay = Array.from({ length: LAST + 1 }, () => []), ivDay = Array.from({ length: LAST + 1 }, () => []), qaDay = Array.from({ length: LAST + 1 }, () => []), rsDay = Array.from({ length: LAST + 1 }, () => []);
  for (const r of t.agent_days) { const a = aById[r.agent]; r.team = a.team_id; r.q = a.queue_id; byDay[r.d].push(r); }
  for (const r of t.qa) { const a = aById[r.agent_id]; r.team = a.team_id; r.q = a.queue_id; qaDay[r.d].push(r); }
  for (const r of t.reasons) rsDay[r.d].push(r);
  // queue-day totals. vol = contacts that arrived; slDen = what the service level is measured on
  const qd = Array.from({ length: LAST + 1 }, () => ({}));
  for (const r of t.intervals) {
    ivDay[r.d].push(r);
    const x = qd[r.d][r.q] ||= { fc: 0, vol: 0, hd: 0, ab: 0, sl: 0, slDen: 0, wait: 0, off: 0, back: 0 };
    x.fc += r.fc; x.vol += r.off; x.off += r.off; x.hd += r.hd; x.ab += r.ab; x.sl += r.sl; x.slDen += r.off; x.wait += r.wait;
  }
  for (const r of t.email) qd[r.d][r.queue_id] = { fc: r.forecast_contacts, vol: r.received, hd: r.resolved, ab: 0, sl: r.resolved_within_sla, slDen: r.resolved, wait: 0, off: 0, back: r.closing_backlog };
  const T = {}; for (const r of t.targets) (T[r.metric] ||= {})[r.queue_id] = r;
  return { t, Q, qById, teams, tById, agents, aById, byDay, ivDay, qaDay, rsDay, qd, T };
}

const COST = { Cairo: 7.4 * 1.28, Dubai: 13.6 * 1.28 }; // paid hour cost with overhead, as in the source data
const div = (a, b) => b ? a / b : null;

// scope = {queues:[ids], team?, agent?}; from/to are day numbers, both included
function measure(m, scope, from, to) {
  if (from < 0 || to > LAST || to < from) return null;
  const qs = new Set(scope.queues), s = { n: 0, hs: 0, sched: 0, prod: 0, busy: 0, adh: 0, pres: 0, days: 0, abs: 0, leave: 0, brk: 0, trn: 0, mtg: 0, aux: 0, csr: 0, css: 0, fm: 0, fr: 0, cost: 0 };
  const v = { fc: 0, vol: 0, hd: 0, ab: 0, sl: 0, slDen: 0, wait: 0, off: 0, err: 0 }, qVol = {}, qN = {};
  let qaSum = 0, qaN = 0, crit = 0, back = 0;
  const hit = r => qs.has(r.q) && (!scope.team || r.team === scope.team) && (!scope.agent || (r.agent || r.agent_id) === scope.agent);
  for (let d = from; d <= to; d++) {
    for (const r of m.byDay[d]) {
      if (!hit(r)) continue;
      s.days++; s.sched += r.sched; s.cost += r.sched / 60 * COST[m.tById[r.team].site];
      if (r.st === 'U') { s.abs++; continue; }
      if (r.st === 'L') { s.leave++; continue; }
      s.pres += r.sched; s.adh += r.adh; s.prod += r.prod; s.busy += r.busy; s.n += r.n; s.hs += r.hs;
      s.brk += r.brk; s.trn += r.trn; s.mtg += r.mtg; s.aux += r.aux; s.csr += r.csr; s.css += r.css; s.fm += r.fm; s.fr += r.fr;
      qN[r.q] = (qN[r.q] || 0) + r.n;
    }
    for (const r of m.qaDay[d]) if (hit(r)) { qaSum += r.total_score; qaN++; crit += r.critical_error === 'Yes'; }
    for (const q of scope.queues) {
      const x = m.qd[d][q];
      for (const k in v) if (k in x) v[k] += x[k];
      v.err += Math.abs(x.vol - x.fc); qVol[q] = (qVol[q] || 0) + x.slDen;
      if (d === to) back += x.back;
    }
  }
  // attrition: a 30-day window at least, scaled to a month, because single weeks jump around
  const w0 = Math.max(0, Math.min(from, to - 29)), w = to - w0 + 1;
  const mine = m.agents.filter(a => qs.has(a.queue_id) && (!scope.team || a.team_id === scope.team));
  const left = mine.filter(a => a.left !== null && a.left >= w0 && a.left <= to).length;
  let hc = 0, hcP = 0; for (let d = w0; d <= to; d++) { const c = mine.filter(a => a.hire <= d && (a.left === null || a.left > d)).length; hc += c; if (d >= from) hcP += c; }
  return {
    s, v, qVol, qN, days: to - from + 1, crit, qaN, back, headcount: hcP / (to - from + 1), leavers: left,
    SLA: div(v.sl, v.slDen), Abandonment: div(v.ab, v.off), ASA: div(v.wait, v.off - v.ab), Volume: v.vol,
    'Forecast accuracy': v.vol ? 1 - v.err / v.vol : null, 'Volume vs forecast': v.fc ? v.vol / v.fc - 1 : null,
    AHT: div(s.hs, s.n), Occupancy: div(s.busy / 60, s.prod), Shrinkage: s.sched ? 1 - s.prod / s.sched : null, Adherence: div(s.adh, s.pres),
    Absenteeism: div(s.abs, s.days), CSAT: div(s.css, s.csr), FCR: div(s.fr, s.fm), 'QA score': div(qaSum, qaN),
    'Monthly attrition': hc ? left / (hc / w) * 30.4 / w : null
  };
}
const OCC_FLOOR = .75; // under this, available time is going unused
// Target for a group of queues, weighted by the contacts each one handled
function target(m, metric, x) {
  const T = m.T[metric]; if (!T || !x) return null;
  const w = metric === 'SLA' ? x.qVol : x.qN; let a = 0, b = 0, n = 0, any = null;
  for (const q in w) if (T[q]) { any = T[q]; a += T[q].target * w[q]; b += T[q].amber_limit * w[q]; n += w[q]; }
  return any && n ? { target: a / n, amber: b / n, higher: any.better_when === 'Higher', floor: metric === 'Occupancy' ? OCC_FLOOR : null } : null;
}
function rate(value, t) {
  if (value === null || value === undefined || !t) return 'none';
  const e = 1e-9, ok = (v, lim) => t.higher ? v >= lim - e : v <= lim + e;
  if (t.floor && value < t.floor) return 'spare';
  return ok(value, t.target) ? 'good' : ok(value, t.amber) ? 'amber' : 'red';
}
// One agent has few surveys and checks, so a miss must be larger than its margin of error to count
function rateAgent(k, x, t) {
  const r = rate(x[k], t); if (k === 'QA score') return x.qaN < 3 ? 'few' : r;
  const n = k === 'CSAT' ? x.s.csr : k === 'FCR' ? x.s.fm : 0; if (!n) return r;
  if (n < 30) return 'few'; const v = x[k];
  return r === 'red' && v + 1.64 * Math.sqrt(v * (1 - v) / n) >= t.target ? 'amber' : r;
}
// Finance rows are monthly. Returns totals and daily averages for one month (YYYY-MM-01)
function finance(m, queues, month) {
  const r = m.t.fact_finance_monthly.filter(f => f.month === month && queues.includes(f.queue_id)); if (!r.length) return null;
  const sum = k => r.reduce((a, f) => a + f[k], 0), days = r[0].days_in_period, from = dayOf(month);
  const rev = sum('base_revenue_usd') + sum('sla_penalty_usd') + sum('csat_bonus_usd'), cost = sum('agent_cost_usd') + sum('overhead_cost_usd');
  const x = measure(m, { queues }, from, from + days - 1);
  return { days, rev, cost, margin: 1 - cost / rev, penalty: sum('sla_penalty_usd'), bonus: sum('csat_bonus_usd'), revDay: rev / days, costDay: cost / days,
    cpc: cost / x.s.n, revAgent: rev / x.headcount / days * 30.4, bill: sum('billable_hours') / sum('contracted_hours'), hours: sum('billable_hours'), contract: sum('contracted_hours') };
}
if (typeof module !== 'undefined') module.exports = { parseCSV, buildModel, measure, target, rate, rateAgent, finance, FILES, dayOf, isoOf, LAST };
