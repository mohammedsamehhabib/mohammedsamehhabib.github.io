// ---------- shared helpers ----------
const VC = new Set(['Inbound voice', 'Chat']);
const sum = (rows, k) => d3.sum(rows, (r) => +r[k] || 0);
const pct = (a, b) => (b ? Math.round(1000 * a / b) / 10 : null);
const r1 = (v) => (v == null || !isFinite(v) ? null : Math.round(v * 10) / 10);
const mmss = (s) => (s == null ? null : `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`);
const byAcct = (rows) => { const a = dash.params().acct || ''; return a ? rows.filter((r) => r.account === a) : rows; };
function windows(daily) {
  const dates = [...new Set(daily.map((r) => r.date))].sort();
  return { cur: new Set(dates.slice(-28)), prev: new Set(dates.slice(-56, -28)), start: dates[Math.max(0, dates.length - 28)], end: dates[dates.length - 1], dates };
}
function status(v, target) {
  if (v == null || target == null) return '';
  return v >= target ? 'On target' : v >= target - 3 ? 'At risk' : 'Breach';
}
// One row per account and queue for the last 28 days, joined to its contract targets.
function queueStats(daily, targets) {
  const w = windows(daily);
  const cur = daily.filter((r) => w.cur.has(r.date));
  return d3.groups(cur, (r) => r.account, (r) => r.lob).flatMap(([account, lobs]) => lobs.map(([lob, x]) => {
    const t = targets.find((r) => r.account === account && r.lob === lob) || {};
    const handled = sum(x, 'handled');
    const sl = pct(sum(x, 'in_sla'), handled);
    const aht = handled ? d3.sum(x, (r) => r.aht_sec * r.handled) / handled : null;
    const vc = VC.has(lob);
    return {
      account, lob, handled, sl, sl_target: +t.sl_target || null, aht_sec: Math.round(aht), aht: mmss(aht),
      aht_target: mmss(+t.aht_target), qa: r1(d3.sum(x, (r) => r.qa_score * r.handled) / handled), qa_target: +t.qa_target || null,
      csat: vc ? pct(sum(x, 'csat_satisfied'), sum(x, 'csat_responses')) : null,
      abandon: vc ? pct(sum(x, 'abandoned'), sum(x, 'offered')) : null,
      accuracy: lob === 'Data entry' ? Math.round(10000 - 10000 * sum(x, 'errors') / handled) / 100 : null,
      status: status(sl, +t.sl_target || null),
    };
  }));
}

// ---------- calculations (readers can open each one in Sources) ----------
dash.calc('scorecard', {
  title: 'Queue scorecard, last 28 days',
  description: 'Each account and queue against its contract targets. SL is share of handled items done within target time.',
  inputs: ['daily', 'targets'],
  fn: (daily, targets) => { dash.params(); return byAcct(queueStats(daily, targets)); },
});

dash.calc('kpi', {
  title: 'Headline KPIs, last 28 days vs prior 28',
  description: 'Totals for the selected account(s); changes are against the 28 days before.',
  inputs: ['daily', 'scorecard'],
  fn: (daily, scorecard) => {
    const rows = byAcct(daily);
    if (!rows.length) return [];
    const w = windows(daily);
    const stats = (set) => {
      const x = rows.filter((r) => set.has(r.date));
      const vc = x.filter((r) => VC.has(r.lob)), bo = x.filter((r) => !VC.has(r.lob));
      return {
        handled: sum(x, 'handled'),
        sl: pct(sum(vc, 'in_sla'), sum(vc, 'handled')),
        tat: pct(sum(bo, 'in_sla'), sum(bo, 'handled')),
        abandon: pct(sum(vc, 'abandoned'), sum(vc, 'offered')),
        qa: r1(d3.sum(x, (r) => r.qa_score * r.handled) / sum(x, 'handled')),
        csat: pct(sum(vc, 'csat_satisfied'), sum(vc, 'csat_responses')),
        fa: r1(100 - 100 * d3.sum(x, (r) => Math.abs(r.offered - r.forecast)) / sum(x, 'forecast')),
      };
    };
    const c = stats(w.cur), p = stats(w.prev);
    const d = (k) => (c[k] == null || p[k] == null ? null : r1(c[k] - p[k]));
    const q = scorecard || [];
    const worst = q.filter((r) => r.status !== 'On target').sort((a, b) => (a.sl - a.sl_target) - (b.sl - b.sl_target))[0];
    return [{
      ...c, handled_chg: r1(100 * (c.handled / p.handled - 1)), sl_chg: d('sl'), tat_chg: d('tat'),
      abandon_chg: d('abandon'), qa_chg: d('qa'), csat_chg: d('csat'), fa_chg: d('fa'),
      window_start: w.start, window_end: w.end,
      queues_below: q.filter((r) => r.status !== 'On target').length, queues_total: q.length,
      worst_queue: worst ? `${worst.account} ${worst.lob.toLowerCase()} (${worst.sl}% vs ${worst.sl_target}%)` : 'none, every queue is on target',
    }];
  },
});

dash.calc('trend', {
  title: 'Daily volume and service level by channel',
  description: 'Last 56 days, summed across the selected account(s).',
  inputs: ['daily'],
  fn: (daily) => {
    const w = windows(daily); const keep = new Set(w.dates.slice(-56));
    return d3.flatRollup(byAcct(daily).filter((r) => keep.has(r.date)), (x) => ({
      offered: sum(x, 'offered'), forecast: sum(x, 'forecast'), handled: sum(x, 'handled'),
      sl: pct(sum(x, 'in_sla'), sum(x, 'handled')), abandon: VC.has(x[0].lob) ? pct(sum(x, 'abandoned'), sum(x, 'offered')) : null,
    }), (r) => r.date, (r) => r.lob).map(([date, lob, v]) => ({ date, lob, ...v }));
  },
});

dash.calc('fcst', {
  title: 'Forecast accuracy by channel, last 28 days',
  description: 'Accuracy is 100 minus the daily absolute error as a share of forecast.',
  inputs: ['daily'],
  fn: (daily) => {
    const w = windows(daily);
    return d3.flatRollup(byAcct(daily).filter((r) => w.cur.has(r.date)), (x) => ({
      offered: sum(x, 'offered'), forecast: sum(x, 'forecast'),
      variance_pct: r1(100 * (sum(x, 'offered') / sum(x, 'forecast') - 1)),
      accuracy: r1(100 - 100 * d3.sum(x, (r) => Math.abs(r.offered - r.forecast)) / sum(x, 'forecast')),
      worst_day_pct: r1(100 * d3.max(x, (r) => r.offered / r.forecast - 1)),
    }), (r) => r.lob).map(([lob, v]) => ({ lob, ...v }));
  },
});

dash.calc('intraday_by', {
  title: 'Today by half hour',
  description: 'Voice and chat intervals for the last day, summed across the selected account(s). Gap is scheduled minus required agents.',
  inputs: ['intraday'],
  fn: (intraday) => d3.flatRollup(byAcct(intraday), (x) => ({
    forecast: sum(x, 'forecast'), offered: sum(x, 'offered'), sl: pct(sum(x, 'in_sla'), sum(x, 'offered')),
    required_fte: r1(sum(x, 'required_fte')), scheduled_fte: r1(sum(x, 'scheduled_fte')),
    gap_fte: r1(sum(x, 'scheduled_fte') - sum(x, 'required_fte')),
  }), (r) => r.interval, (r) => r.lob).map(([interval, lob, v]) => ({ interval, lob, ...v })),
});

dash.calc('intraday_sum', {
  title: 'Today at a glance',
  description: 'Totals over every voice and chat interval today.',
  inputs: ['intraday_by'],
  fn: (rows) => {
    if (!rows || !rows.length) return [];
    const worst = rows.slice().sort((a, b) => a.sl - b.sl)[0];
    return [{
      offered: sum(rows, 'offered'), forecast: sum(rows, 'forecast'),
      variance_pct: r1(100 * (sum(rows, 'offered') / sum(rows, 'forecast') - 1)),
      short_intervals: rows.filter((r) => r.gap_fte < -0.5).length, intervals: rows.length,
      worst: `${worst.interval} ${worst.lob.toLowerCase()}`, worst_sl: worst.sl,
    }];
  },
});

dash.calc('backlog_q', {
  title: 'Open backlog by queue',
  description: 'Snapshot of open back-office and data-entry items, and how many are past turnaround time.',
  inputs: ['backlog'],
  fn: (backlog) => d3.flatRollup(byAcct(backlog), (x) => ({
    open_items: sum(x, 'open_items'), past_tat: sum(x, 'past_tat'), past_pct: pct(sum(x, 'past_tat'), sum(x, 'open_items')),
    over_5_days: sum(x.filter((r) => r.age_bucket === '5+ days'), 'open_items'),
  }), (r) => r.account, (r) => r.lob).map(([account, lob, v]) => ({ account, lob, ...v })),
});

dash.calc('backlog_age', {
  title: 'Backlog by age',
  description: 'Open items in each age bucket, split by whether they are past turnaround time.',
  inputs: ['backlog'],
  fn: (backlog) => {
    const g = d3.group(byAcct(backlog), (r) => r.age_bucket);
    return ['0-1 days', '1-2 days', '2-3 days', '3-5 days', '5+ days'].map((b) => {
      const x = g.get(b) || [];
      return { age_bucket: b, within_tat: sum(x, 'open_items') - sum(x, 'past_tat'), past_tat: sum(x, 'past_tat') };
    });
  },
});

dash.calc('backlog_tot', {
  title: 'Backlog and data entry totals',
  description: 'Open backlog now, plus data-entry accuracy and throughput over the last 28 days.',
  inputs: ['backlog', 'daily'],
  fn: (backlog, daily) => {
    const b = byAcct(backlog);
    const w = windows(daily);
    const de = byAcct(daily).filter((r) => r.lob === 'Data entry' && w.cur.has(r.date));
    const deH = sum(de, 'handled');
    return [{
      open_items: sum(b, 'open_items'), past_tat: sum(b, 'past_tat'), past_pct: pct(sum(b, 'past_tat'), sum(b, 'open_items')),
      de_records: deH || null, de_accuracy: deH ? Math.round(10000 - 10000 * sum(de, 'errors') / deH) / 100 : null,
      de_tat: deH ? pct(sum(de, 'in_sla'), deH) : null,
      de_per_hour: deH ? Math.round(3600 * deH / d3.sum(de, (r) => r.aht_sec * r.handled)) : null,
    }];
  },
});

dash.calc('teams', {
  title: 'Team lead summary',
  description: 'Averages across each team lead\'s agents, month to date.',
  inputs: ['agents', 'targets'],
  fn: (agents, targets) => {
    const tg = d3.index(targets, (t) => t.account, (t) => t.lob);
    return d3.flatRollup(byAcct(agents), (x) => ({
      agents: x.length, qa: r1(d3.mean(x, (r) => +r.qa_score)), adherence: r1(d3.mean(x, (r) => +r.adherence_pct)),
      absent_days: sum(x, 'absent_days_mtd'),
      below_qa: x.filter((r) => { const t = tg.get(r.account)?.get(r.lob); return t && +r.qa_score < +t.qa_target; }).length,
    }), (r) => r.team_lead).map(([team_lead, v]) => ({ team_lead, ...v })).sort((a, b) => a.qa - b.qa);
  },
});

dash.calc('wf', {
  title: 'Workforce by month',
  description: 'Attrition is exits over headcount. Absenteeism and shrinkage are shares of scheduled hours.',
  inputs: ['workforce'],
  fn: (wf) => d3.flatRollup(byAcct(wf), (x) => ({
    headcount: sum(x, 'headcount'), hires: sum(x, 'hires'), exits: sum(x, 'exits'),
    attrition_pct: pct(sum(x, 'exits'), sum(x, 'headcount')), absent_pct: pct(sum(x, 'absent_hours'), sum(x, 'scheduled_hours')),
    shrinkage_pct: pct(sum(x, 'shrinkage_hours'), sum(x, 'scheduled_hours')),
  }), (r) => r.month).map(([month, v]) => ({ month, ...v })).sort((a, b) => d3.ascending(a.month, b.month)),
});

dash.calc('wf_sum', {
  title: 'Workforce now',
  description: 'Latest month, plus attrition over the last 12 months as a share of average headcount.',
  inputs: ['wf'],
  fn: (wf) => {
    if (!wf || !wf.length) return [];
    const last = wf[wf.length - 1], prev = wf[wf.length - 2] || last;
    return [{
      month: last.month, headcount: last.headcount, headcount_chg: last.headcount - prev.headcount,
      annual_attrition: pct(sum(wf, 'exits'), d3.mean(wf, (r) => r.headcount)),
      absent_pct: last.absent_pct, absent_chg: r1(last.absent_pct - prev.absent_pct),
      shrinkage_pct: last.shrinkage_pct, exits: last.exits, hires: last.hires,
    }];
  },
});

dash.calc('pareto', {
  title: 'QA defects by category, last 28 days',
  description: 'Defects found in QA evaluations, largest first, with the running share of all defects.',
  inputs: ['qa_defects'],
  fn: (defects) => {
    const rows = d3.flatRollup(byAcct(defects), (x) => sum(x, 'defects'), (r) => r.category)
      .map(([category, n]) => ({ category, defects: n })).sort((a, b) => b.defects - a.defects);
    const total = sum(rows, 'defects'); let run = 0;
    return rows.map((r) => ({ ...r, cum_pct: pct((run += r.defects), total) }));
  },
});

dash.calc('fin', {
  title: 'Revenue and cost by month',
  description: 'Gross margin is revenue minus labour, other direct cost and SLA penalties.',
  inputs: ['finance'],
  fn: (fin) => d3.flatRollup(byAcct(fin), (x) => {
    const revenue = sum(x, 'revenue_usd'), cost = sum(x, 'labour_cost_usd') + sum(x, 'other_cost_usd');
    const margin = revenue - cost - sum(x, 'sla_penalties_usd');
    return { revenue, cost, penalties: sum(x, 'sla_penalties_usd'), margin, margin_pct: pct(margin, revenue) };
  }, (r) => r.month).map(([month, v]) => ({ month, ...v })).sort((a, b) => d3.ascending(a.month, b.month)),
});

dash.calc('fin_sum', {
  title: 'Finance headline',
  description: 'Latest month against the month before, and 2026 revenue to date.',
  inputs: ['fin'],
  fn: (fin) => {
    if (!fin || !fin.length) return [];
    const last = fin[fin.length - 1], prev = fin[fin.length - 2] || last;
    return [{
      month: last.month, revenue: last.revenue, revenue_chg: r1(100 * (last.revenue / prev.revenue - 1)),
      margin_pct: last.margin_pct, margin_chg: r1(last.margin_pct - prev.margin_pct), penalties: last.penalties,
      ytd_revenue: sum(fin.filter((r) => r.month.startsWith('2026')), 'revenue'),
    }];
  },
});

dash.calc('fin_acct', {
  title: 'Account P&L, latest month',
  description: 'Revenue, cost and margin per account for the latest month.',
  inputs: ['finance'],
  fn: (fin) => {
    const last = d3.max(fin, (r) => r.month);
    return byAcct(fin).filter((r) => r.month === last).map((r) => {
      const revenue = +r.revenue_usd, margin = revenue - r.labour_cost_usd - r.other_cost_usd - r.sla_penalties_usd;
      return { account: r.account, billable_hours: +r.billable_hours, revenue, labour: +r.labour_cost_usd, other: +r.other_cost_usd,
        penalties: +r.sla_penalties_usd, margin, margin_pct: pct(margin, revenue), rev_per_hour: r1(revenue / r.billable_hours) };
    });
  },
});

// ---------- portfolio views ----------
dash.calc('daily_kpi', {
  title: 'Daily headline KPIs, last 28 days',
  description: 'One row per day for the selected account(s). Feeds the small trend lines on the headline cards.',
  inputs: ['daily'],
  fn: (daily) => {
    const w = windows(daily);
    return d3.flatRollup(byAcct(daily).filter((r) => w.cur.has(r.date)), (x) => {
      const vc = x.filter((r) => VC.has(r.lob)), bo = x.filter((r) => !VC.has(r.lob));
      return {
        handled: sum(x, 'handled'), sl: pct(sum(vc, 'in_sla'), sum(vc, 'handled')), tat: pct(sum(bo, 'in_sla'), sum(bo, 'handled')),
        abandon: pct(sum(vc, 'abandoned'), sum(vc, 'offered')), qa: r1(d3.sum(x, (r) => r.qa_score * r.handled) / sum(x, 'handled')),
        csat: pct(sum(vc, 'csat_satisfied'), sum(vc, 'csat_responses')),
        fa: r1(100 - 100 * d3.sum(x, (r) => Math.abs(r.offered - r.forecast)) / sum(x, 'forecast')),
      };
    }, (r) => r.date).map(([date, v]) => ({ date, ...v })).sort((a, b) => d3.ascending(a.date, b.date));
  },
});

dash.calc('acct_cards', {
  title: 'Account health',
  description: 'One row per client: its weakest queue against target over 28 days, volume-weighted QA, and last month\'s margin and headcount.',
  inputs: ['scorecard', 'finance', 'workforce'],
  fn: (scorecard, finance, workforce) => {
    const lastF = d3.max(finance, (r) => r.month), lastW = d3.max(workforce, (r) => r.month);
    return d3.groups(scorecard || [], (r) => r.account).map(([account, qs]) => {
      const f = finance.find((r) => r.account === account && r.month === lastF) || {};
      const hc = sum(workforce.filter((r) => r.account === account && r.month === lastW), 'headcount');
      const revenue = +f.revenue_usd || 0, margin = revenue - f.labour_cost_usd - f.other_cost_usd - f.sla_penalties_usd;
      const worst = qs.slice().sort((a, b) => (a.sl - a.sl_target) - (b.sl - b.sl_target))[0];
      return {
        account, queues: qs.map((r) => r.lob).join(' · '), handled: sum(qs, 'handled'),
        worst_queue: worst.lob, worst_sl: worst.sl, worst_target: worst.sl_target, sl_gap: r1(worst.sl - worst.sl_target), status: worst.status,
        qa: r1(d3.sum(qs, (r) => r.qa * r.handled) / sum(qs, 'handled')), margin_pct: pct(margin, revenue), revenue, headcount: hc || null,
      };
    });
  },
});

dash.calc('acct_trend', {
  title: 'Daily share within target by account',
  description: 'Items done within target time or TAT over items handled, per account per day, last 28 days.',
  inputs: ['daily'],
  fn: (daily) => {
    const w = windows(daily);
    return d3.flatRollup(byAcct(daily).filter((r) => w.cur.has(r.date)), (x) => pct(sum(x, 'in_sla'), sum(x, 'handled')), (r) => r.account, (r) => r.date)
      .map(([account, date, sl]) => ({ account, date, sl }));
  },
});

dash.calc('heat', {
  title: 'Daily service level against target by queue',
  description: 'Each queue, each day of the last 28: share within target time or TAT, and the gap to its contract target.',
  inputs: ['daily', 'targets'],
  fn: (daily, targets) => {
    const w = windows(daily);
    const tg = d3.index(targets, (t) => t.account, (t) => t.lob);
    return byAcct(daily).filter((r) => w.cur.has(r.date)).map((r) => {
      const target = +(tg.get(r.account)?.get(r.lob)?.sl_target) || null, sl = pct(+r.in_sla, +r.handled);
      return { date: r.date, account: r.account, lob: r.lob, sl, target, gap: target == null || sl == null ? null : r1(sl - target) };
    });
  },
});

dash.calc('alerts', {
  title: 'Priorities',
  description: 'Rules over the other reports: SLA breach or risk, understaffed half hours, backlog over 20% past TAT, teams with 2+ agents under QA target, margin under 20%, forecast accuracy under 93%.',
  inputs: ['scorecard', 'intraday_sum', 'backlog_q', 'teams', 'fin_acct', 'fcst'],
  fn: (scorecard, intradaySum, backlogQ, teams, finAcct, fcst) => {
    const out = [], n = d3.format(',');
    const add = (severity, area, tab, title, detail) => out.push({ severity, area, tab, title, detail });
    (scorecard || []).filter((r) => r.status === 'Breach').forEach((r) => add('high', 'Service', 'service', `${r.account} ${r.lob.toLowerCase()} is in SLA breach`, `${r.sl}% against a ${r.sl_target}% target over the last 28 days.`));
    (backlogQ || []).filter((r) => r.past_pct > 20).forEach((r) => add('high', 'Backlog', 'backlog', `${r.account} ${r.lob.toLowerCase()} backlog is aging`, `${n(r.past_tat)} of ${n(r.open_items)} open items are past TAT (${r.past_pct}%).`));
    const iv = (intradaySum || [])[0];
    if (iv && iv.short_intervals) add(iv.worst_sl < 70 ? 'high' : 'medium', 'Intraday', 'intraday', `${iv.short_intervals} understaffed half hours today`, `Worst is ${iv.worst} at ${iv.worst_sl}% service level.`);
    (scorecard || []).filter((r) => r.status === 'At risk').forEach((r) => add('medium', 'Service', 'service', `${r.account} ${r.lob.toLowerCase()} is at risk`, `${r.sl}% against ${r.sl_target}%, within 3 points of breach.`));
    const coach = (teams || []).filter((r) => r.below_qa >= 2).sort((x, y) => y.below_qa / y.agents - x.below_qa / x.agents);
    if (coach.length) add('medium', 'Quality', 'people', `${coach.length} team${coach.length > 1 ? 's' : ''} need QA coaching`, `Most urgent: ${coach.slice(0, 3).map((r) => `${r.team_lead} (${r.below_qa} of ${r.agents} under target)`).join(', ')}.`);
    (finAcct || []).filter((r) => r.margin_pct < 20).forEach((r) => add('medium', 'Finance', 'finance', `${r.account} margin is thin`, `${r.margin_pct}% gross margin last month, $${n(r.penalties)} in SLA penalties.`));
    (fcst || []).filter((r) => r.accuracy < 93).forEach((r) => add('low', 'Planning', 'service', `${r.lob} forecast is off`, `${r.accuracy}% accuracy; the worst day ran ${r.worst_day_pct}% over plan.`));
    return out;
  },
});

dash.calc('scope', {
  title: 'Size of the operation and open priorities',
  description: 'Accounts, queues, people and monthly revenue for the selected account(s), with priorities counted by urgency.',
  inputs: ['scorecard', 'wf_sum', 'fin_sum', 'alerts'],
  fn: (scorecard, wfSum, finSum, alerts) => {
    const sc = scorecard || [], a = alerts || [];
    return [{
      accounts: new Set(sc.map((r) => r.account)).size, queues: sc.length, on_target: sc.filter((r) => r.status === 'On target').length,
      headcount: wfSum?.[0]?.headcount ?? null, revenue: finSum?.[0]?.revenue ?? null, handled: sum(sc, 'handled'),
      alerts: a.length, high: a.filter((r) => r.severity === 'high').length, medium: a.filter((r) => r.severity === 'medium').length, low: a.filter((r) => r.severity === 'low').length,
    }];
  },
});

// ---------- formatting ----------
const F = {
  int: d3.format(','),
  short: (v) => d3.format('.3~s')(v).replace('G', 'B'),
  usd: (v) => '$' + d3.format('.3~s')(v).replace('G', 'B'),
  usdint: (v) => '$' + d3.format(',')(Math.round(v)),
  pct: (v) => `${d3.format('.1f')(v)}%`,
  pct2: (v) => `${d3.format('.2f')(v)}%`,
  pts: (v) => `${v > 0 ? '+' : ''}${d3.format('.1f')(v)} pts`,
  chg: (v) => `${v > 0 ? '+' : ''}${d3.format('.1f')(v)}%`,
  signed: (v) => `${v > 0 ? '+' : ''}${d3.format(',')(v)}`,
  num1: d3.format('.1f'),
  text: (v) => String(v),
  day: (v) => d3.utcFormat('%-d %b %Y')(d3.utcParse('%Y-%m-%d')(v)),
  month: (v) => d3.utcFormat('%B %Y')(d3.utcParse('%Y-%m')(v)),
};
window.opsF = F;

// ---------- generic value drawing: any element with data-draw="val" ----------
dash.draw('val', (el) => {
  const d = dash.data(el.dataset.source);
  if (d.status !== 'loading') el.classList.remove('dash-skeleton');
  const rows = d.status === 'ok' && Array.isArray(d.data) ? d.data : [];
  let row = rows[+el.dataset.row || 0];
  if (el.dataset.where) {
    const [k, v] = el.dataset.where.split('=').map(decodeURIComponent);
    row = rows.find((r) => String(r[k]) === v);
  }
  const v = row ? row[el.dataset.field] : null;
  el.textContent = v == null || v === '' ? '—' : (F[el.dataset.fmt] || F.text)(v);
  // data-good="up" means a rise is good; colour the change by whether it is good, not by its sign
  if (el.dataset.good) {
    const good = el.dataset.good === 'up' ? v > 0 : v < 0;
    el.classList.toggle('ops-good', v != null && v !== 0 && good);
    el.classList.toggle('ops-bad', v != null && v !== 0 && !good);
  }
});

// ---------- charts ----------
const tipFmt = (f) => (v) => (v == null ? '—' : f(v));
const animated = new WeakSet(); // charts that already played their entry motion
// Bars and/or lines on a band scale. cats: x categories; bars/lines: [{name, values[]}] aligned to cats.
function combo(el, { cats, catFmt = String, bars = [], lines = [], stacked = false, yFmt = F.int, refs = [], label, signColor = false, height = 240 }) {
  el.replaceChildren();
  el.classList.remove('dash-skeleton');
  if (!cats.length) { el.textContent = 'No data for this selection.'; return; }
  const W = Math.max(280, el.clientWidth), H = height;
  const vals = [...bars.flatMap((b) => b.values), ...lines.flatMap((l) => l.values), ...refs.map((r) => r.y)].filter((v) => v != null);
  const stackMax = stacked ? d3.max(cats, (_, i) => d3.sum(bars, (b) => b.values[i] || 0)) : 0;
  const lo = Math.min(0, d3.min(vals)), hi = Math.max(d3.max(vals), stackMax);
  const yMin = bars.length ? lo : Math.min(d3.min(vals), ...refs.map((r) => r.y));
  const y = d3.scaleLinear().domain([bars.length ? lo : yMin - (hi - yMin) * 0.1, hi]).nice();
  const ticks = y.ticks(5);
  const mL = 10 + 7 * d3.max(ticks, (t) => yFmt(t).length), m = { t: 8, r: 12, b: 24, l: mL };
  y.range([H - m.b, m.t]);
  const x = d3.scaleBand().domain(cats.map(String)).range([m.l, W - m.r]).padding(bars.length ? 0.2 : 0);
  const cx = (c) => x(String(c)) + x.bandwidth() / 2;
  const colors = dash.colors;
  const lineCol = (l, li) => l.color || colors[(bars.length + li) % colors.length];

  const legend = d3.select(el).append('div').attr('class', 'ops-legend');
  [...bars, ...lines].forEach((s, i) => {
    const it = legend.append('span').attr('class', 'ops-legend-item');
    it.append('i').attr('class', s.dashed ? 'ops-sw ops-sw-line' : 'ops-sw').style('background', s.color || colors[i % colors.length]);
    it.append('span').text(s.name);
  });
  refs.forEach((r) => { const it = legend.append('span').attr('class', 'ops-legend-item'); it.append('i').attr('class', 'ops-sw ops-sw-ref'); it.append('span').text(r.label); });

  const svg = d3.select(el).append('svg').attr('width', W).attr('height', H).attr('role', 'img').attr('aria-label', label || '');
  svg.append('g').attr('class', 'ops-grid').selectAll('line').data(ticks).join('line')
    .attr('x1', m.l).attr('x2', W - m.r).attr('y1', y).attr('y2', y);
  svg.append('g').attr('class', 'ops-axis').attr('transform', `translate(${m.l - 6},0)`).selectAll('text').data(ticks).join('text')
    .attr('y', y).attr('dy', '0.32em').attr('text-anchor', 'end').text(yFmt);
  const every = Math.max(1, Math.ceil(cats.length / Math.max(2, Math.floor((W - m.l) / 70))));
  svg.append('g').attr('class', 'ops-axis').selectAll('text').data(cats.filter((_, i) => i % every === 0)).join('text')
    .attr('x', cx).attr('y', H - 6).attr('text-anchor', 'middle').text(catFmt);

  if (stacked) {
    const base = cats.map(() => 0);
    bars.forEach((b, bi) => {
      svg.append('g').selectAll('rect').data(cats).join('rect')
        .attr('x', (c) => x(String(c))).attr('width', x.bandwidth())
        .attr('y', (c, i) => y(base[i] + (b.values[i] || 0))).attr('height', (c, i) => { const h = y(base[i]) - y(base[i] + (b.values[i] || 0)); base[i] += b.values[i] || 0; return Math.max(0, h); })
        .style('fill', b.color || colors[bi % colors.length]);
    });
  } else if (bars.length) {
    const inner = d3.scaleBand().domain(bars.map((_, i) => i)).range([0, x.bandwidth()]).padding(0.08);
    bars.forEach((b, bi) => {
      svg.append('g').selectAll('rect').data(cats).join('rect')
        .attr('x', (c) => x(String(c)) + inner(bi)).attr('width', inner.bandwidth()).attr('rx', Math.min(4, inner.bandwidth() / 3))
        .attr('y', (c, i) => y(Math.max(0, b.values[i] || 0))).attr('height', (c, i) => Math.abs(y(b.values[i] || 0) - y(0)))
        .style('fill', (c, i) => (signColor ? (b.values[i] < 0 ? 'var(--cds-chart-status-critical)' : colors[0]) : b.color || colors[bi % colors.length]));
    });
  }
  refs.forEach((r) => svg.append('line').attr('class', 'ops-ref').attr('x1', m.l).attr('x2', W - m.r).attr('y1', y(r.y)).attr('y2', y(r.y)));
  const motion = !animated.has(el) && window.matchMedia('(prefers-reduced-motion: no-preference)').matches;
  animated.add(el);
  lines.forEach((l, li) => {
    const pts = cats.map((c, i) => [c, l.values[i]]);
    if (lines.length === 1 && !bars.length) {
      svg.append('path').datum(pts).attr('class', 'ops-area').style('fill', lineCol(l, li))
        .attr('d', d3.area().defined((d) => d[1] != null).x((d) => cx(d[0])).y0(H - m.b).y1((d) => y(d[1])));
    }
    const draw = motion && !l.dashed;
    svg.append('path').datum(pts)
      .attr('class', draw ? 'ops-line ops-line-in' : 'ops-line').attr('pathLength', draw ? 1 : null)
      .attr('stroke-dasharray', l.dashed ? '5 4' : null).style('stroke', lineCol(l, li))
      .attr('d', d3.line().defined((d) => d[1] != null).x((d) => cx(d[0])).y((d) => y(d[1])));
  });
  const dots = svg.append('g').attr('class', 'ops-dots');

  // tooltip: one invisible band per category
  const tip = d3.select(el).append('div').attr('class', 'ops-tip').attr('hidden', true);
  const hover = svg.append('line').attr('class', 'ops-hover').attr('y1', m.t).attr('y2', H - m.b).attr('opacity', 0);
  const step = x.step();
  svg.append('g').selectAll('rect').data(cats).join('rect')
    .attr('x', (c) => cx(c) - step / 2).attr('width', step).attr('y', m.t).attr('height', H - m.t - m.b).attr('fill', 'transparent')
    .on('pointerenter', (ev, c) => {
      const i = cats.indexOf(c);
      hover.attr('x1', cx(c)).attr('x2', cx(c)).attr('opacity', 1);
      tip.attr('hidden', null).selectAll('*').remove();
      tip.append('div').attr('class', 'ops-tip-h').text(catFmt(c));
      [...bars, ...lines].forEach((s, k) => {
        const row = tip.append('div').attr('class', 'ops-tip-row');
        row.append('i').attr('class', 'ops-sw').style('background', k < bars.length ? s.color || colors[k % colors.length] : lineCol(s, k - bars.length));
        row.append('span').text(`${s.name}: ${tipFmt(s.tipFmt || yFmt)(s.values[i])}`);
      });
      dots.selectAll('circle').data(lines.map((l, li) => ({ v: l.values[i], col: lineCol(l, li) })).filter((d) => d.v != null)).join('circle')
        .attr('cx', cx(c)).attr('cy', (d) => y(d.v)).attr('r', 4).style('fill', (d) => d.col);
      const tw = tip.node().offsetWidth;
      tip.style('left', `${Math.max(0, cx(c) + 12 + tw > W ? cx(c) - 12 - tw : cx(c) + 12)}px`).style('top', `${m.t + 8}px`);
    })
    .on('pointerleave', () => { tip.attr('hidden', true); hover.attr('opacity', 0); dots.selectAll('*').remove(); });
}
window.opsCombo = combo;

// Horizontal bar list in HTML: rows [{label, sub, value, target, bad}]
function barList(el, rows, { fmt = F.int, max } = {}) {
  el.replaceChildren();
  el.classList.remove('dash-skeleton');
  if (!rows.length) { el.textContent = 'No data for this selection.'; return; }
  const top = max || d3.max(rows, (r) => Math.max(r.value || 0, r.target || 0));
  rows.forEach((r) => {
    const row = d3.select(el).append('div').attr('class', 'ops-bl-row');
    const lab = row.append('div').attr('class', 'ops-bl-label');
    lab.append('span').text(r.label);
    if (r.sub) lab.append('span').attr('class', 'ops-muted').text(r.sub);
    const track = row.append('div').attr('class', 'ops-bl-track');
    track.append('div').attr('class', r.bad ? 'ops-bl-bar ops-bl-bad' : 'ops-bl-bar').style('width', `${100 * (r.value || 0) / top}%`);
    if (r.target) track.append('div').attr('class', 'ops-bl-tgt').style('left', `${100 * r.target / top}%`).attr('title', `Target ${fmt(r.target)}`);
    row.append('div').attr('class', 'ops-bl-val').text(r.value == null ? '—' : fmt(r.value));
  });
}

// ---------- page state shared by drawings ----------
const LOBS = ['Inbound voice', 'Chat', 'Back office', 'Data entry'];
const state = { lob: 'Inbound voice', ivlob: 'Inbound voice', sort: { key: 'qa_score', dir: 1 } };
const ok = (id) => { const d = dash.data(id); return d.status === 'ok' && Array.isArray(d.data) ? d.data : null; };
const pending = (el, id) => {
  const d = dash.data(id);
  if (d.status === 'loading') return true;
  if (d.status === 'error') { el.replaceChildren(); el.classList.remove('dash-skeleton'); el.textContent = 'This part did not load.'; return true; }
  return false;
};
const dayFmt = (s) => d3.utcFormat('%-d %b')(d3.utcParse('%Y-%m-%d')(s));
const monFmt = (s) => d3.utcFormat('%b %y')(d3.utcParse('%Y-%m')(s));

// ---------- overview ----------
dash.draw('sl-chart', (el) => {
  if (pending(el, 'trend')) return;
  const rows = ok('trend') || [];
  const lobs = LOBS.filter((l) => rows.some((r) => r.lob === l));
  const dates = [...new Set(rows.map((r) => r.date))].sort();
  const ix = d3.index(rows, (r) => r.date, (r) => r.lob);
  const get = (l) => dates.map((dt) => ix.get(dt)?.get(l)?.sl ?? null);
  combo(el, { cats: dates, catFmt: dayFmt, lines: lobs.map((l) => ({ name: l, values: get(l) })), yFmt: (v) => `${v}%`, label: 'Daily service level by channel over the last 56 days' });
});

dash.draw('scorecard', (tb) => {
  tb.replaceChildren();
  const rows = ok('scorecard');
  if (!rows) return;
  rows.slice().sort((a, b) => d3.ascending(a.account, b.account) || LOBS.indexOf(a.lob) - LOBS.indexOf(b.lob)).forEach((r) => {
    const tr = d3.select(tb).append('tr').attr('data-key', `${encodeURIComponent(r.account)},${encodeURIComponent(r.lob)}`);
    const cell = (v, cls) => tr.append('td').attr('class', cls || null).text(v == null ? '—' : v);
    cell(r.account); cell(r.lob);
    cell(F.int(r.handled), 'ops-num');
    cell(F.pct(r.sl), `ops-num ${r.sl < r.sl_target ? 'ops-bad' : ''}`);
    cell(`${r.sl_target}%`, 'ops-num ops-muted');
    cell(r.aht, 'ops-num');
    cell(r.qa == null ? null : F.num1(r.qa), `ops-num ${r.qa < r.qa_target ? 'ops-bad' : ''}`);
    cell(r.csat == null ? null : F.pct(r.csat), 'ops-num');
    cell(r.abandon == null ? null : F.pct(r.abandon), 'ops-num');
    tr.append('td').append('span').attr('class', `ops-pill ops-pill-${(r.status || '').replace(/\s/g, '').toLowerCase()}`).text(r.status);
  });
});

// ---------- service ----------
dash.draw('vol-chart', (el) => {
  if (pending(el, 'trend')) return;
  const rows = (ok('trend') || []).filter((r) => r.lob === state.lob).sort((a, b) => d3.ascending(a.date, b.date));
  combo(el, { cats: rows.map((r) => r.date), catFmt: dayFmt, bars: [{ name: 'Offered', values: rows.map((r) => r.offered) }],
    lines: [{ name: 'Forecast', values: rows.map((r) => r.forecast), dashed: true, color: 'var(--color-fg-muted)' }],
    label: `Daily offered volume against forecast for ${state.lob}` });
});
dash.draw('sl-lob-chart', (el) => {
  if (pending(el, 'trend')) return;
  const rows = (ok('trend') || []).filter((r) => r.lob === state.lob).sort((a, b) => d3.ascending(a.date, b.date));
  const t = (ok('targets') || []).find((r) => r.lob === state.lob);
  combo(el, { cats: rows.map((r) => r.date), catFmt: dayFmt, lines: [{ name: 'Service level / within TAT', values: rows.map((r) => r.sl) }],
    refs: t ? [{ y: +t.sl_target, label: `Target ${t.sl_target}%` }] : [], yFmt: (v) => `${v}%`, label: `Daily service level for ${state.lob}` });
});
dash.draw('fcst', (tb) => {
  tb.replaceChildren();
  (ok('fcst') || []).sort((a, b) => LOBS.indexOf(a.lob) - LOBS.indexOf(b.lob)).forEach((r) => {
    const tr = d3.select(tb).append('tr').attr('data-key', encodeURIComponent(r.lob));
    tr.append('td').text(r.lob);
    tr.append('td').attr('class', 'ops-num').text(F.int(r.offered));
    tr.append('td').attr('class', 'ops-num').text(F.int(r.forecast));
    tr.append('td').attr('class', 'ops-num').text(F.chg(r.variance_pct));
    tr.append('td').attr('class', `ops-num ${r.accuracy < 95 ? 'ops-bad' : ''}`).text(F.pct(r.accuracy));
    tr.append('td').attr('class', 'ops-num').text(F.chg(r.worst_day_pct));
  });
});

// ---------- intraday ----------
const lobIntraday = () => (ok('intraday_by') || []).filter((r) => r.lob === state.ivlob).sort((a, b) => d3.ascending(a.interval, b.interval));
dash.draw('iv-chart', (el) => {
  if (pending(el, 'intraday_by')) return;
  const rows = lobIntraday();
  combo(el, { cats: rows.map((r) => r.interval), bars: [{ name: 'Offered', values: rows.map((r) => r.offered) }],
    lines: [{ name: 'Forecast', values: rows.map((r) => r.forecast), dashed: true, color: 'var(--color-fg-muted)' }], label: 'Offered against forecast by half hour today' });
});
dash.draw('gap-chart', (el) => {
  if (pending(el, 'intraday_by')) return;
  const rows = lobIntraday();
  combo(el, { cats: rows.map((r) => r.interval), bars: [{ name: 'Scheduled minus required agents', values: rows.map((r) => r.gap_fte), tipFmt: F.num1 }],
    lines: [{ name: 'Service level %', values: rows.map((r) => r.sl), color: 'var(--color-fg-muted)', tipFmt: F.pct }], signColor: true, yFmt: (v) => d3.format('~f')(v),
    label: 'Staffing gap and service level by half hour today' });
});
dash.draw('iv-table', (tb) => {
  tb.replaceChildren();
  lobIntraday().forEach((r) => {
    const tr = d3.select(tb).append('tr').attr('data-key', `${encodeURIComponent(r.interval)},${encodeURIComponent(r.lob)}`);
    tr.append('td').text(r.interval);
    [F.int(r.forecast), F.int(r.offered), F.num1(r.required_fte), F.num1(r.scheduled_fte)].forEach((v) => tr.append('td').attr('class', 'ops-num').text(v));
    tr.append('td').attr('class', `ops-num ${r.gap_fte < -0.5 ? 'ops-bad' : ''}`).text(F.num1(r.gap_fte));
    tr.append('td').attr('class', 'ops-num').text(F.pct(r.sl));
  });
});

// ---------- backlog ----------
dash.draw('age-chart', (el) => {
  if (pending(el, 'backlog_age')) return;
  const rows = ok('backlog_age') || [];
  combo(el, { cats: rows.map((r) => r.age_bucket), stacked: true,
    bars: [{ name: 'Within TAT', values: rows.map((r) => r.within_tat) }, { name: 'Past TAT', values: rows.map((r) => r.past_tat), color: 'var(--cds-chart-status-critical)' }],
    label: 'Open backlog by age bucket' });
});
dash.draw('backlog-table', (tb) => {
  tb.replaceChildren();
  (ok('backlog_q') || []).sort((a, b) => b.past_pct - a.past_pct).forEach((r) => {
    const tr = d3.select(tb).append('tr').attr('data-key', `${encodeURIComponent(r.account)},${encodeURIComponent(r.lob)}`);
    tr.append('td').text(r.account); tr.append('td').text(r.lob);
    tr.append('td').attr('class', 'ops-num').text(F.int(r.open_items));
    tr.append('td').attr('class', 'ops-num').text(F.int(r.past_tat));
    tr.append('td').attr('class', `ops-num ${r.past_pct > 20 ? 'ops-bad' : ''}`).text(F.pct(r.past_pct));
    tr.append('td').attr('class', 'ops-num').text(F.int(r.over_5_days));
  });
});

// ---------- people ----------
dash.draw('wf-chart', (el) => {
  if (pending(el, 'wf')) return;
  const rows = ok('wf') || [];
  combo(el, { cats: rows.map((r) => r.month), catFmt: monFmt, lines: [
    { name: 'Monthly attrition', values: rows.map((r) => r.attrition_pct) },
    { name: 'Absenteeism', values: rows.map((r) => r.absent_pct) }], yFmt: (v) => `${v}%`, label: 'Monthly attrition and absenteeism' });
});
dash.draw('teams', (tb) => {
  tb.replaceChildren();
  (ok('teams') || []).forEach((r) => {
    const tr = d3.select(tb).append('tr').attr('data-key', encodeURIComponent(r.team_lead));
    tr.append('td').text(r.team_lead);
    [F.int(r.agents), F.num1(r.qa), F.pct(r.adherence), F.int(r.absent_days)].forEach((v) => tr.append('td').attr('class', 'ops-num').text(v));
    tr.append('td').attr('class', `ops-num ${r.below_qa > 1 ? 'ops-bad' : ''}`).text(F.int(r.below_qa));
  });
});
dash.draw('agents', (tb) => {
  tb.replaceChildren();
  const d = dash.data('agents');
  if (d.status !== 'ok') return;
  const acct = dash.params().acct || '';
  const tg = d3.index(ok('targets') || [], (t) => t.account, (t) => t.lob);
  const { key, dir } = state.sort;
  const rows = d.data.filter((r) => !acct || r.account === acct).slice().sort((a, b) => {
    const x = a[key], y = b[key];
    return dir * (isNaN(+x) || isNaN(+y) || x === null || y === null ? d3.ascending(String(x), String(y)) : +x - +y);
  });
  rows.forEach((r) => {
    const t = tg.get(r.account)?.get(r.lob) || {};
    const tr = d3.select(tb).append('tr').attr('data-key', encodeURIComponent(r.agent_id));
    const td = (v, cls) => tr.append('td').attr('class', cls || null).text(v == null || v === '' ? '—' : v);
    td(r.agent_id, 'ops-muted'); td(r.agent); td(r.team_lead); td(r.account); td(r.lob);
    td(r.tenure_months, 'ops-num'); td(F.int(+r.handled_mtd), 'ops-num'); td(mmss(+r.aht_sec), 'ops-num');
    td(r.qa_score, `ops-num ${+r.qa_score < +t.qa_target ? 'ops-bad' : ''}`);
    td(r.csat_pct, 'ops-num'); td(r.adherence_pct, `ops-num ${+r.adherence_pct < 90 ? 'ops-bad' : ''}`);
    td(r.utilization_pct, 'ops-num'); td(r.absent_days_mtd, `ops-num ${+r.absent_days_mtd >= 2 ? 'ops-bad' : ''}`);
  });
});

// ---------- quality ----------
dash.draw('qa-bars', (el) => {
  if (pending(el, 'scorecard')) return;
  barList(el, (ok('scorecard') || []).slice().sort((a, b) => a.qa - b.qa).map((r) => ({ label: r.lob, sub: r.account, value: r.qa, target: r.qa_target, bad: r.qa < r.qa_target })),
    { fmt: F.num1, max: 100 });
});
dash.draw('pareto-chart', (el) => {
  if (pending(el, 'pareto')) return;
  const rows = (ok('pareto') || []).slice(0, 10);
  combo(el, { cats: rows.map((r) => r.category), catFmt: (c) => (c.length > 14 ? c.slice(0, 13) + '…' : c), bars: [{ name: 'Defects', values: rows.map((r) => r.defects) }],
    label: 'QA defects by category, largest first', height: 260 });
});
dash.draw('pareto-table', (tb) => {
  tb.replaceChildren();
  (ok('pareto') || []).forEach((r) => {
    const tr = d3.select(tb).append('tr').attr('data-key', encodeURIComponent(r.category));
    tr.append('td').text(r.category);
    tr.append('td').attr('class', 'ops-num').text(F.int(r.defects));
    tr.append('td').attr('class', 'ops-num').text(F.pct(r.cum_pct));
  });
});

// ---------- finance ----------
dash.draw('fin-chart', (el) => {
  if (pending(el, 'fin')) return;
  const rows = ok('fin') || [];
  combo(el, { cats: rows.map((r) => r.month), catFmt: monFmt, bars: [{ name: 'Revenue', values: rows.map((r) => r.revenue) }, { name: 'Direct cost', values: rows.map((r) => r.cost) }],
    yFmt: F.usd, label: 'Monthly revenue and direct cost' });
});
dash.draw('margin-chart', (el) => {
  if (pending(el, 'fin')) return;
  const rows = ok('fin') || [];
  combo(el, { cats: rows.map((r) => r.month), catFmt: monFmt, lines: [{ name: 'Gross margin', values: rows.map((r) => r.margin_pct) }], yFmt: (v) => `${v}%`, label: 'Monthly gross margin percentage', height: 200 });
});
dash.draw('fin-table', (tb) => {
  tb.replaceChildren();
  (ok('fin_acct') || []).sort((a, b) => b.revenue - a.revenue).forEach((r) => {
    const tr = d3.select(tb).append('tr').attr('data-key', encodeURIComponent(r.account));
    tr.append('td').text(r.account);
    [F.int(r.billable_hours), F.usdint(r.revenue), F.usdint(r.labour), F.usdint(r.other), F.usdint(r.penalties), F.usdint(r.margin)].forEach((v) => tr.append('td').attr('class', 'ops-num').text(v));
    tr.append('td').attr('class', `ops-num ${r.margin_pct < 15 ? 'ops-bad' : ''}`).text(F.pct(r.margin_pct));
    tr.append('td').attr('class', 'ops-num').text(`$${F.num1(r.rev_per_hour)}`);
  });
});

// ---------- portfolio views ----------
const fv = (f, v) => (v == null ? '—' : f(v));
const pillCls = (s) => `ops-pill ops-pill-${(s || '').replace(/\s/g, '').toLowerCase()}`;
const STATUS_COL = { 'On target': 'var(--color-ok)', 'At risk': 'var(--color-warn)', Breach: 'var(--color-bad)' };
const firstMotion = (el) => { const m = !animated.has(el) && window.matchMedia('(prefers-reduced-motion: no-preference)').matches; animated.add(el); return m; };

// Small trend line with a soft fill and a dot on the latest value.
function spark(el, values, color = dash.colors[0]) {
  el.replaceChildren();
  el.classList.remove('dash-skeleton');
  const v = values.map((x) => (x == null || x === '' ? null : +x));
  const known = v.filter((x) => x != null);
  if (known.length < 2) return;
  const W = Math.max(80, el.clientWidth || 160), H = el.clientHeight || 36;
  const x = d3.scaleLinear([0, v.length - 1], [2, W - 4]);
  const [lo, hi] = d3.extent(known);
  const y = d3.scaleLinear(lo === hi ? [lo - 1, hi + 1] : [lo, hi], [H - 4, 4]);
  const svg = d3.select(el).append('svg').attr('width', W).attr('height', H).attr('aria-hidden', 'true');
  svg.append('path').attr('class', 'ops-spark-area').style('fill', color)
    .attr('d', d3.area().defined((d) => d != null).x((d, i) => x(i)).y0(H).y1((d) => y(d)).curve(d3.curveMonotoneX)(v));
  svg.append('path').attr('class', 'ops-spark-line').style('stroke', color)
    .attr('d', d3.line().defined((d) => d != null).x((d, i) => x(i)).y((d) => y(d)).curve(d3.curveMonotoneX)(v));
  const li = v.findLastIndex((d) => d != null);
  svg.append('circle').attr('cx', x(li)).attr('cy', y(v[li])).attr('r', 3).style('fill', color);
}

// Progress ring 0 to 100 with a tick at the target.
function ring(el, value, target, color, motion) {
  const S = 84, r = 35, c = S / 2;
  const svg = d3.select(el).append('svg').attr('width', S).attr('height', S).attr('aria-hidden', 'true');
  svg.append('circle').attr('class', 'ops-ring-track').attr('cx', c).attr('cy', c).attr('r', r);
  svg.append('circle').attr('class', motion ? 'ops-ring-arc ops-ring-in' : 'ops-ring-arc').attr('cx', c).attr('cy', c).attr('r', r)
    .attr('pathLength', 100).attr('stroke-dasharray', `${value || 0} 100`).style('stroke', color);
  if (target != null) {
    const a = 2 * Math.PI * target / 100;
    svg.append('line').attr('class', 'ops-ring-tgt')
      .attr('x1', c + (r - 8) * Math.cos(a)).attr('y1', c + (r - 8) * Math.sin(a)).attr('x2', c + (r + 8) * Math.cos(a)).attr('y2', c + (r + 8) * Math.sin(a));
  }
  d3.select(el).append('div').attr('class', 'ops-ring-v').text(fv(F.pct, value));
}

dash.draw('spark', (el) => {
  if (pending(el, el.dataset.source)) return;
  spark(el, (ok(el.dataset.source) || []).map((r) => r[el.dataset.field]));
});

const SEV = { high: 'Act today', medium: 'This week', low: 'Watch' };
dash.draw('alerts', (el) => {
  if (pending(el, 'alerts')) return;
  el.replaceChildren();
  el.classList.remove('dash-skeleton');
  const rows = (ok('alerts') || []).slice(0, +el.dataset.limit || undefined);
  if (!rows.length) { el.textContent = 'Nothing needs action. Every rule is clear for this selection.'; return; }
  rows.forEach((r) => {
    const it = d3.select(el).append('div').attr('class', `ops-alert ops-alert-${r.severity}`);
    it.append('span').attr('class', 'ops-alert-dot');
    const body = it.append('div');
    const meta = body.append('div').attr('class', 'ops-alert-meta');
    meta.append('span').attr('class', 'ops-chip').text(SEV[r.severity]);
    meta.append('span').attr('class', 'ops-muted').text(r.area);
    body.append('div').attr('class', 'ops-alert-title').text(r.title);
    body.append('div').attr('class', 'ops-alert-detail').text(r.detail);
    it.append('button').attr('type', 'button').attr('class', 'ops-btn').attr('data-goto', r.tab).text('Open report');
  });
});

dash.draw('acct-cards', (el) => {
  if (pending(el, 'acct_cards') || pending(el, 'acct_trend')) return;
  el.replaceChildren();
  el.classList.remove('dash-skeleton');
  const cards = ok('acct_cards') || [];
  const trend = d3.group(ok('acct_trend') || [], (r) => r.account);
  if (!cards.length) { el.textContent = 'No data for this selection.'; return; }
  const motion = firstMotion(el);
  cards.forEach((c, i) => {
    const col = dash.colors[i % dash.colors.length];
    const card = d3.select(el).append('article').attr('class', 'ops-acct').attr('data-key', encodeURIComponent(c.account)).style('--acc', col);
    const head = card.append('div').attr('class', 'ops-acct-head');
    const t = head.append('div');
    t.append('h3').text(c.account);
    t.append('div').attr('class', 'ops-muted ops-acct-q').text(c.queues);
    head.append('span').attr('class', pillCls(c.status)).text(c.status || '—');
    const mid = card.append('div').attr('class', 'ops-acct-mid');
    ring(mid.append('div').attr('class', 'ops-ring').node(), c.worst_sl, c.worst_target, STATUS_COL[c.status] || col, motion);
    const rt = mid.append('div').attr('class', 'ops-acct-ringtext');
    rt.append('div').attr('class', 'ops-muted').text(`Weakest queue: ${c.worst_queue.toLowerCase()}`);
    rt.append('div').text(`Target ${c.worst_target}%`);
    rt.append('div').attr('class', c.sl_gap < 0 ? 'ops-bad' : 'ops-good').text(`${fv(F.pts, c.sl_gap)} to target`);
    const sp = card.append('div').attr('class', 'ops-acct-spark').node();
    spark(sp, (trend.get(c.account) || []).slice().sort((a, b) => d3.ascending(a.date, b.date)).map((r) => r.sl), col);
    card.append('div').attr('class', 'ops-muted ops-acct-cap').text('All queues, share within target time or TAT, daily for 28 days');
    const st = card.append('dl').attr('class', 'ops-acct-stats');
    [['Handled', fv(F.short, c.handled)], ['QA', fv(F.num1, c.qa)], ['Margin', fv(F.pct, c.margin_pct)], ['People', fv(F.int, c.headcount)]].forEach(([k, v]) => {
      const d = st.append('div'); d.append('dt').text(k); d.append('dd').text(v);
    });
    if ((dash.params().acct || '') !== c.account) card.append('button').attr('type', 'button').attr('class', 'ops-btn').attr('data-acct', c.account).text('Focus the dashboard on this account');
  });
});

const heatColor = (g) => (g == null ? 'var(--ops-tint)'
  : g >= 0 ? `color-mix(in srgb, var(--color-ok) ${30 + Math.min(g, 8) * 6}%, transparent)`
  : g >= -3 ? 'color-mix(in srgb, var(--color-warn) 60%, transparent)'
  : `color-mix(in srgb, var(--color-bad) ${60 + Math.min(-g - 3, 12) * 3}%, transparent)`);
dash.draw('heat', (el) => {
  if (pending(el, 'heat')) return;
  el.replaceChildren();
  el.classList.remove('dash-skeleton');
  const rows = ok('heat') || [];
  if (!rows.length) { el.textContent = 'No data for this selection.'; return; }
  const dates = [...new Set(rows.map((r) => r.date))].sort();
  const queues = d3.groups(rows, (r) => `${r.account}|${r.lob}`)
    .sort(([a], [b]) => { const [aa, al] = a.split('|'), [ba, bl] = b.split('|'); return d3.ascending(aa, ba) || LOBS.indexOf(al) - LOBS.indexOf(bl); });
  const grid = d3.select(el).append('div').attr('class', 'ops-heat')
    .style('grid-template-columns', `minmax(140px, 210px) repeat(${dates.length}, minmax(9px, 1fr)) 58px`);
  grid.append('div');
  dates.forEach((d, i) => grid.append('div').attr('class', 'ops-heat-day').text(i % 7 === 0 ? dayFmt(d) : ''));
  grid.append('div').attr('class', 'ops-heat-day ops-num').text('Missed');
  queues.forEach(([, xs]) => {
    const { account, lob } = xs[0];
    const byDate = new Map(xs.map((r) => [r.date, r]));
    const lab = grid.append('div').attr('class', 'ops-heat-label');
    lab.append('span').text(lob);
    lab.append('span').attr('class', 'ops-muted').text(account);
    dates.forEach((d) => {
      const r = byDate.get(d);
      grid.append('div').attr('class', 'ops-heat-cell').style('background', heatColor(r?.gap))
        .attr('title', r ? `${account} ${lob.toLowerCase()}, ${dayFmt(d)}: ${fv(F.pct, r.sl)} against ${r.target}%` : `${dayFmt(d)}: no data`);
    });
    const miss = xs.filter((r) => r.gap != null && r.gap < 0).length;
    grid.append('div').attr('class', `ops-heat-miss ${miss > 7 ? 'ops-bad' : ''}`).text(`${miss} d`);
  });
});

// ---------- controls (listen only; drawings do the writing) ----------
const acctSel = document.querySelectorAll('#acct-select');
acctSel.forEach((sel) => {
  sel.value = dash.params().acct || '';
  sel.addEventListener('change', () => dash.setParams({ acct: sel.value }));
});
document.querySelectorAll('.ops-lob-select').forEach((sel) => {
  sel.value = state.lob;
  sel.addEventListener('change', () => {
    state.lob = sel.value;
    ['vol-chart', 'sl-lob-chart'].forEach((n) => dash.draw(n));
  });
});
document.querySelectorAll('#iv-lob-select').forEach((sel) => {
  sel.value = state.ivlob;
  sel.addEventListener('change', () => { state.ivlob = sel.value; ['iv-chart', 'gap-chart', 'iv-table'].forEach((n) => dash.draw(n)); });
});
document.querySelectorAll('#agents-table th[data-sort]').forEach((th) => {
  th.addEventListener('click', () => {
    const key = th.dataset.sort;
    state.sort = { key, dir: state.sort.key === key ? -state.sort.dir : 1 };
    document.querySelectorAll('#agents-table th[data-sort]').forEach((h) => h.setAttribute('aria-sort', h === th ? (state.sort.dir > 0 ? 'ascending' : 'descending') : 'none'));
    dash.draw('agents');
  });
});

// tabs
const tabs = () => document.querySelectorAll('.ops-section');
function openTab(id) {
  let found = false;
  tabs().forEach((s) => { const on = s.id === id; s.hidden = !on; found = found || on; });
  if (!found) { const first = tabs()[0]; if (first) { first.hidden = false; id = first.id; } }
  document.querySelectorAll('.ops-tab').forEach((b) => { const on = b.dataset.tab === id; b.classList.toggle('ops-tab-on', on); if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
  dash.setLink(id);
}
document.querySelectorAll('.ops-tab').forEach((b) => b.addEventListener('click', () => openTab(b.dataset.tab)));
// buttons drawn inside priorities and account cards: jump to a report, or focus one account
document.addEventListener('click', (ev) => {
  const go = ev.target.closest('[data-goto]');
  if (go) { openTab(go.dataset.goto); document.querySelector('.ops-main')?.scrollIntoView({ block: 'start', behavior: 'smooth' }); return; }
  const ac = ev.target.closest('[data-acct]');
  if (ac) { acctSel.forEach((sel) => { sel.value = ac.dataset.acct; }); dash.setParams({ acct: ac.dataset.acct }); }
});
const fromHash = decodeURIComponent((location.hash || '').slice(1));
openTab(document.getElementById(fromHash) && document.getElementById(fromHash).classList.contains('ops-section') ? fromHash : 'overview');

// print every tab
let printOpen = null;
window.addEventListener('beforeprint', () => { if (printOpen == null) printOpen = [...tabs()].find((s) => !s.hidden)?.id; tabs().forEach((s) => { s.hidden = false; }); });
window.addEventListener('afterprint', () => { if (printOpen) openTab(printOpen); printOpen = null; });
