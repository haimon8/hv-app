'use strict';
/* הכסף שלנו – אפליקציית צפייה. הנתונים מגיעים מוצפנים ומפוענחים רק במכשיר. */

const KEY_STORE = 'fh.key';
const DATA_URL = 'data/snapshot.bin';
const KIND = { bank: 'עו"ש', card: 'כרטיסי אשראי', broker: 'השקעות', pension: 'פנסיה', fund: 'השתלמות', loan: 'הלוואות' };
const FLAG = { card_payment: 'חיוב אשראי בעו"ש', internal: 'העברה פנימית' };

const S = {
  key: null, snap: null, tab: 'home', mi: null, fetchedAt: 0, loading: false, error: null,
  f: { q: '', owner: '', acc: '', cat: '', month: '', all: false }, limit: 120, open: null,
  tSel: null, tCat: '',
};

// ---------- עזרים ----------
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const nf0 = new Intl.NumberFormat('he-IL', { maximumFractionDigits: 0 });
const nf2 = new Intl.NumberFormat('he-IL', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const axisFmt = (v) => (v >= 1000 ? `${nf0.format(v / 1000)}K` : nf0.format(v));
function money(n, { dec = false, cls = '' } = {}) {
  const v = dec ? Math.round(n * 100) / 100 : Math.round(n);
  const neg = v < 0;
  return `<span class="num ${cls}">${neg ? '−' : ''}₪${(dec ? nf2 : nf0).format(Math.abs(v))}</span>`;
}
const txMoney = (n) => money(n, { dec: true, cls: n > 0 ? 'pos' : '' });
const ownerName = (id) => (S.snap?.owners || {})[id] || id;
const accById = () => new Map(S.snap.accounts.map((a) => [a.id, a]));
function monthName(m, short = false) {
  const [y, mo] = m.split('-').map(Number);
  const d = new Date(y, mo - 1, 1);
  return short
    ? d.toLocaleDateString('he-IL', { month: 'short' })
    : d.toLocaleDateString('he-IL', { month: 'long', year: 'numeric' });
}
function dayLabel(day) {
  const d = new Date(`${day}T12:00:00`);
  const t = S.snap?.today;
  if (day === t) return 'היום';
  const y = new Date(`${t}T12:00:00`); y.setDate(y.getDate() - 1);
  if (day === y.toISOString().slice(0, 10)) return 'אתמול';
  return d.toLocaleDateString('he-IL', { weekday: 'long', day: 'numeric', month: 'long' });
}
const shortDate = (day) => new Date(`${day}T12:00:00`).toLocaleDateString('he-IL', { day: 'numeric', month: 'numeric' });
function ago(iso) {
  if (!iso) return 'אף פעם';
  const min = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (min < 2) return 'עכשיו';
  if (min < 60) return `לפני ${min} דק׳`;
  const h = Math.round(min / 60);
  if (h < 24) return h === 1 ? 'לפני שעה' : `לפני ${h} שעות`;
  const d = Math.round(h / 24);
  return d === 1 ? 'אתמול' : `לפני ${d} ימים`;
}
const lsGet = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch {} };
const lsDel = (k) => { try { localStorage.removeItem(k); } catch {} };

// ---------- פענוח ----------
function b64u(s) {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
}
async function decrypt(buf, keyStr) {
  const b = new Uint8Array(buf);
  if (b.length < 31 || b[0] !== 0x46 || b[1] !== 0x48 || b[2] !== 0x31) throw new Error('format');
  const key = await crypto.subtle.importKey('raw', b64u(keyStr), 'AES-GCM', false, ['decrypt']);
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b.slice(3, 15), additionalData: b.slice(0, 3) }, key, b.slice(15));
  const stream = new Blob([pt]).stream().pipeThrough(new DecompressionStream('gzip'));
  return JSON.parse(await new Response(stream).text());
}

// ---------- טעינה ----------
async function cachedBuf() {
  try { const c = await caches.open('fh-data'); const r = await c.match(DATA_URL); return r ? await r.arrayBuffer() : null; } catch { return null; }
}
async function freshBuf() {
  const r = await fetch(`${DATA_URL}?t=${Date.now()}`, { cache: 'no-store' });
  if (!r.ok) throw new Error(`http ${r.status}`);
  const buf = await r.arrayBuffer();
  try { const c = await caches.open('fh-data'); await c.put(DATA_URL, new Response(buf.slice(0))); } catch {}
  return buf;
}
async function load({ quiet = false } = {}) {
  if (S.loading) return;
  S.loading = true; S.error = null; header();
  try {
    if (!S.snap) {
      const c = await cachedBuf();
      if (c) { try { setSnap(await decrypt(c, S.key)); } catch {} }
    }
    const f = await freshBuf();
    setSnap(await decrypt(f, S.key));
    S.fetchedAt = Date.now();
  } catch (e) {
    S.error = e?.name === 'OperationError' ? 'key' : 'net';
    if (!quiet && S.error === 'key') { S.snap = null; }
  } finally {
    S.loading = false; render();
  }
}
function setSnap(snap) {
  const prevMonths = S.snap?.months?.length;
  S.snap = snap;
  if (S.mi === null || S.mi >= snap.months.length || prevMonths !== snap.months.length) S.mi = snap.months.length - 1;
  if (S.tSel === null || S.tSel >= snap.months.length) S.tSel = snap.months.length - 1;
  render();
}

// ---------- משיכה מהמוסדות (רק בתצוגה המקומית במחשב) ----------
// בטלפון האתר רק מוריד את תמונת המצב האחרונה. במחשב, השרת המקומי יכול להפעיל משיכה חדשה.
const LOCAL = ['localhost', '127.0.0.1'].includes(location.hostname);
const PULL_HDR = { 'X-FH-Refresh': '1' };
function pullMessage(r) {
  if (!r) return 'העדכון נכשל';
  if (r.busy) return 'עדכון אוטומטי כבר רץ';
  if (r.offline) return 'אין חיבור לרשת';
  if (r.failed) return `${r.failed} משיכות נכשלו`;
  if (r.ok) return 'נמשך עכשיו מהמוסדות';
  if (r.code === 0) return 'כבר עודכן בחצי השעה האחרונה';
  return 'העדכון נכשל, ראה יומן';
}
async function pollPull() {
  S.pulling = true; header();
  try {
    for (;;) {
      await new Promise((r) => setTimeout(r, 3000));
      const st = await (await fetch('api/refresh', { headers: PULL_HDR, cache: 'no-store' })).json();
      if (!st.running) { S.pullMsg = pullMessage(st.result); break; }
    }
  } catch { S.pullMsg = 'אין קשר לשרת המקומי'; }
  S.pulling = false; S.pullMsgUntil = Date.now() + 20000;
  await load();
  setTimeout(header, 20500);
}
async function pull() {
  if (S.pulling) return;
  try {
    const r = await fetch('api/refresh', { method: 'POST', headers: PULL_HDR, cache: 'no-store' });
    if (r.status !== 202 && r.status !== 409) throw new Error(String(r.status));
  } catch { S.pullMsg = 'אין קשר לשרת המקומי'; S.pullMsgUntil = Date.now() + 20000; header(); return; }
  pollPull();
}
async function resumePullIfRunning() {
  if (!LOCAL) return;
  try {
    const st = await (await fetch('api/refresh', { headers: PULL_HDR, cache: 'no-store' })).json();
    if (st.running) pollPull();
  } catch { /* שרת ישן בלי כפתור עדכון */ }
}

// ---------- כותרת ----------
function header() {
  const el = $('#fresh'); const t = $('#fresh-text');
  el.classList.toggle('spin', S.loading || Boolean(S.pulling));
  el.title = LOCAL ? 'לחיצה מושכת נתונים חדשים מהבנק ומחברות האשראי' : 'לחיצה טוענת את תמונת המצב האחרונה';
  if (S.pulling) { t.textContent = 'מושך נתונים…'; return; }
  if (S.pullMsg && Date.now() < (S.pullMsgUntil || 0)) { t.textContent = S.pullMsg; return; }
  if (!S.snap) { t.textContent = S.loading ? 'טוען…' : 'אין נתונים'; return; }
  const hrs = (Date.now() - Date.parse(S.snap.generatedAt)) / 36e5;
  el.classList.toggle('old', hrs > 48);
  t.textContent = S.loading ? 'מעדכן…' : `עודכן ${ago(S.snap.generatedAt)}${LOCAL ? ' · עדכן' : ''}`;
}

// ---------- גרפים ----------
function niceMax(v) {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}
function barChart(labels, series, sel, act) {
  const W = 360, H = 190, padL = 6, padR = 40, padT = 10, padB = 24;
  const n = labels.length;
  const max = niceMax(Math.max(1, ...series.flatMap((s) => s.values)));
  const cw = (W - padL - padR) / n;
  const bw = Math.min(14, (cw - 6) / series.length);
  const y = (v) => padT + (H - padT - padB) * (1 - v / max);
  let g = '';
  for (const f of [0, 0.5, 1]) {
    const yy = y(max * f);
    g += `<line class="grid" x1="${padL}" x2="${W - padR}" y1="${yy}" y2="${yy}"/><text x="${W - padR + 4}" y="${yy + 4}">${f ? axisFmt(max * f) : '0'}</text>`;
  }
  let bars = '';
  labels.forEach((lab, i) => {
    const x0 = padL + i * cw;
    if (i === sel) bars += `<rect class="selbg" x="${x0 + 1}" y="${padT - 6}" width="${cw - 2}" height="${H - padT - padB + 6}" rx="6"/>`;
    const groupW = bw * series.length + (series.length - 1) * 2;
    series.forEach((s, j) => {
      const v = Math.max(0, s.values[i] || 0);
      const bx = x0 + (cw - groupW) / 2 + j * (bw + 2);
      bars += `<rect x="${bx}" y="${y(v)}" width="${bw}" height="${Math.max(0, y(0) - y(v))}" rx="3" fill="${s.color}"/>`;
    });
    bars += `<text x="${x0 + cw / 2}" y="${H - 6}" text-anchor="middle"${i === sel ? ' style="font-weight:700;fill:var(--ink)"' : ''}>${esc(lab)}</text>`;
    bars += `<rect class="hit" data-act="${act}" data-i="${i}" x="${x0}" y="0" width="${cw}" height="${H}"/>`;
  });
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="גרף עמודות חודשי">${g}${bars}</svg>`;
}
function sparkline(hist) {
  if (!hist || hist.length < 2) return '';
  const W = 320, H = 56;
  const vals = hist.map((h) => h.v);
  const lo = Math.min(...vals), hi = Math.max(...vals);
  const span = hi - lo || 1;
  const t0 = Date.parse(hist[0].d), t1 = Date.parse(hist[hist.length - 1].d) || t0 + 1;
  const pts = hist.map((h) => [((Date.parse(h.d) - t0) / (t1 - t0 || 1)) * (W - 4) + 2, H - 4 - ((h.v - lo) / span) * (H - 8)]);
  const d = pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join('');
  const area = `${d}L${pts[pts.length - 1][0].toFixed(1)},${H}L${pts[0][0].toFixed(1)},${H}Z`;
  return `<svg class="spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true"><path d="${area}" fill="var(--accent-soft)"/><path d="${d}" fill="none" stroke="var(--accent)" stroke-width="2" vector-effect="non-scaling-stroke"/></svg>`;
}

// ---------- מסכים ----------
function alertsHtml() {
  const a = S.snap.alerts || [];
  return a.map((x) => `<div class="alert ${x.level === 'error' ? 'error' : 'warn'}">${esc(x.text)}</div>`).join('');
}

/** פירוט השווי הנקי כמשוואה: נכסים, פחות התחייבויות, שווה שווי נקי. */
function netWorthLedger(nw, loans) {
  const assetKinds = ['bank', 'broker', 'pension', 'fund'].filter((k) => nw.byKind[k] !== undefined && Math.round(nw.byKind[k]) !== 0);
  const liabilities = nw.loans || 0;
  const line = (label, value, cls = '') => `<li class="${cls}"><span>${label}</span>${money(value)}</li>`;
  const loanLines = loans.length
    ? loans.map((l) => line(esc(l.label.replace(/^הלוואה:\s*/, '')), -l.balance, 'sub-line')).join('')
    : (nw.loans ? line('הלוואות', -nw.loans, 'sub-line') : '');
  return `<ul class="ledger">
    ${line('נכסים', nw.assets, 'head')}
    ${assetKinds.map((k) => line(KIND[k], nw.byKind[k], 'sub-line')).join('')}
    ${line('התחייבויות', -liabilities, 'head')}
    ${loanLines}
    ${line('שווי נקי', nw.net, 'total')}
  </ul>
  ${loans.length ? '<div class="sub">פירוט מלא של ההלוואות בלשונית "חשבונות".</div>' : ''}`;
}

function homeView() {
  const s = S.snap;
  const nw = s.netWorth;
  const mo = s.months[S.mi];
  const prev = s.months[S.mi - 1];
  const cats = Object.entries(mo.byCategory).sort((a, b) => b[1] - a[1]);
  const top = cats.slice(0, 8);
  const maxCat = top.length ? top[0][1] : 1;
  const net = mo.income - mo.expense;
  const isCurrent = S.mi === s.months.length - 1;
  // חיובים קרובים מקובצים לפי תאריך חיוב, עם פירוט לכל כרטיס
  const upDates = [];
  for (const u of s.upcomingNext || s.upcoming) {
    let g = upDates.find((x) => x.date === u.date);
    if (!g) { g = { date: u.date, total: 0, items: [] }; upDates.push(g); }
    g.total += u.amount; g.items.push(u);
  }
  const up = upDates;
  const upTotal = up.reduce((a, g) => a + g.total, 0);

  return `${alertsHtml()}
  <section class="card">
    <h2>שווי נקי</h2>
    <div class="big">${money(nw.net)}</div>
    <div class="sub">נכסים בניכוי התחייבויות</div>
    ${sparkline(nw.history)}
    ${netWorthLedger(nw, s.loans || [])}
  </section>

  <section class="card">
    <h2><span>תזרים</span>
      <span class="mnav">
        <button data-act="mprev" aria-label="חודש קודם" ${S.mi === 0 ? 'disabled' : ''}>›</button>
        <span class="mlabel">${monthName(mo.m)}</span>
        <button data-act="mnext" aria-label="חודש הבא" ${isCurrent ? 'disabled' : ''}>‹</button>
      </span>
    </h2>
    <div class="stats">
      <div class="stat"><div class="l">הכנסות</div><div class="v">${money(mo.income)}</div></div>
      <div class="stat"><div class="l">הוצאות</div><div class="v">${money(mo.expense)}</div></div>
      <div class="stat"><div class="l">נשאר</div><div class="v ${net >= 0 ? 'pos' : 'spend'}">${money(net)}</div></div>
    </div>
    ${prev ? `<div class="sub" style="margin:-4px 0 10px">${isCurrent ? 'החודש עדיין לא הסתיים. ' : ''}בחודש הקודם: הוצאות ${money(prev.expense)}</div>` : ''}
    ${top.length ? `<ul class="bars">${top.map(([c, v]) => `
      <li data-act="cat" data-cat="${esc(c)}" role="button" tabindex="0">
        <span class="bn">${esc(c)}</span><span class="bv">${money(v)}</span>
        <span class="track"><span class="fill" style="display:block;width:${Math.max(2, (v / maxCat) * 100).toFixed(1)}%"></span></span>
      </li>`).join('')}</ul>` : '<div class="empty">אין הוצאות בחודש הזה.</div>'}
    ${cats.length > 8 ? `<div class="sub">ועוד ${cats.length - 8} קטגוריות. לחיצה על קטגוריה מציגה את העסקאות.</div>` : ''}
  </section>

  ${insightsHtml()}

  <section class="card">
    <h2><span>חיובי אשראי קרובים</span><span>${money(upTotal)}</span></h2>
    ${up.length ? up.map((g) => `
      <div class="upday"><span>${dayLabel(g.date)}</span><b>${money(g.total)}</b></div>
      <ul class="rows sub-rows">${g.items.map((u) => `<li><div class="t"><div class="t1">${esc(u.label)}</div></div><div class="amt">${money(u.amount)}</div></li>`).join('')}</ul>`).join('')
      : '<div class="empty">אין חיובים צפויים.</div>'}
    ${up.length ? '<div class="sub">לפי העסקאות שכבר נרשמו. עסקאות חדשות עד מועד החיוב יגדילו את הסכום.</div>' : ''}
  </section>`;
}

// תובנות: חישובים קבועים על הנתונים (src/insights.mjs). מוצגות 4, והשאר בלחיצה.
function insightsHtml() {
  const list = S.snap.insights || [];
  if (!list.length) return '';
  const shown = S.insAll ? list : list.slice(0, 4);
  return `<section class="card">
    <h2><span>תובנות</span><span class="sub" style="margin:0">לפי הנתונים שלכם</span></h2>
    <ul class="ins">${shown.map((i) => `
      <li class="ins-${i.level}"${i.cat ? ` data-act="inscat" data-cat="${esc(i.cat)}" data-month="${esc(i.month || '')}" role="button" tabindex="0"` : ''}>
        <div class="ins-t">${esc(i.title)}</div>
        <div class="ins-x">${esc(i.text)}</div>
      </li>`).join('')}</ul>
    ${list.length > 4 ? `<button class="linkbtn" data-act="insall">${S.insAll ? 'הצג פחות' : `עוד ${list.length - 4} תובנות`}</button>` : ''}
  </section>`;
}

function txFiltered() {
  const f = S.f; const q = f.q.trim().toLowerCase();
  const accs = accById();
  return S.snap.txns.filter((t) => {
    if (!f.all && t.f) return false;
    if (f.month && !t.d.startsWith(f.month)) return false;
    if (f.acc && t.a !== f.acc) return false;
    if (f.cat && t.cat !== f.cat) return false;
    if (f.owner && accs.get(t.a)?.owner !== f.owner) return false;
    if (q && !(`${t.desc} ${t.memo || ''} ${t.cat}`.toLowerCase().includes(q) || String(Math.abs(t.amt)).includes(q))) return false;
    return true;
  });
}
function txView() {
  const s = S.snap; const f = S.f;
  const owners = Object.entries(s.owners || {});
  const accs = s.accounts.filter((a) => a.kind === 'bank' || a.kind === 'card');
  const UNC = 'לא מסווג';
  const uncN = s.txns.filter((t) => t.cat === UNC && !t.f).length;
  const cats = [...new Set(s.txns.map((t) => t.cat))].filter((c) => c !== UNC).sort((a, b) => a.localeCompare(b, 'he'));
  const catOpts = [...(uncN ? [[UNC, `לא מסווגות (${nf0.format(uncN)})`]] : []), ...cats.map((c) => [c, c])];
  const months = [...s.months].reverse();
  const sel = (name, value, opts, all) =>
    `<select data-f="${name}" class="${value ? 'on' : ''}" aria-label="${all}"><option value="">${all}</option>${opts.map(([v, l]) => `<option value="${esc(v)}"${v === value ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
  return `<div class="filters">
    <input class="search" type="search" data-f="q" placeholder="חיפוש בית עסק, קטגוריה או סכום" value="${esc(f.q)}" enterkeyhint="search">
    <div class="chips">
      <button data-act="owner" data-v="" aria-pressed="${!f.owner}">כולם</button>
      ${owners.map(([id, name]) => `<button data-act="owner" data-v="${esc(id)}" aria-pressed="${f.owner === id}">${esc(name)}</button>`).join('')}
      ${sel('month', f.month, months.map((m) => [m.m, monthName(m.m)]), 'כל החודשים')}
      ${sel('cat', f.cat, catOpts, 'כל הקטגוריות')}
      ${sel('acc', f.acc, accs.map((a) => [a.id, a.label]), 'כל החשבונות')}
      <button data-act="all" aria-pressed="${f.all}">כולל העברות</button>
    </div>
  </div>
  ${uncN ? (LOCAL
    ? `<button class="more cls-cta" data-act="classify">סיווג ${nf0.format(uncN)} עסקאות לא מסווגות</button>`
    : `<div class="sub" style="margin:0 0 10px">${nf0.format(uncN)} עסקאות לא מסווגות. את הסיווג עושים בתצוגה במחשב.</div>`) : ''}
  <div id="txlist">${txListHtml()}</div>`;
}
function txListHtml() {
  const list = txFiltered();
  const accs = accById();
  const spend = list.filter((t) => !t.f && !(t.amt > 0 && accs.get(t.a)?.kind === 'bank')).reduce((a, t) => a - t.amt, 0);
  const shown = list.slice(0, S.limit);
  let html = `<div class="summary"><span>${nf0.format(list.length)} עסקאות</span><span>הוצאות נטו ${money(spend)}</span></div>`;
  if (!list.length) return html + '<div class="center">לא נמצאו עסקאות.</div>';
  let day = null; let open = false;
  for (const t of shown) {
    if (t.d !== day) {
      if (open) html += '</div>';
      day = t.d;
      html += `<div class="day"><span>${dayLabel(day)}</span></div><div class="txcard">`;
      open = true;
    }
    const a = accs.get(t.a);
    const meta = [esc(a?.label || ''), esc(t.cat)];
    if (t.p) meta.push('<span class="chip warn">ממתין</span>');
    if (t.inst) meta.push(`<span class="chip">תשלום ${t.inst[0]}/${t.inst[1]}</span>`);
    if (t.f) meta.push(`<span class="chip">${FLAG[t.f] || t.f}</span>`);
    const det = S.open === t.id
      ? `<div class="x">${t.memo ? `${esc(t.memo)}<br>` : ''}${t.pd ? `מועד חיוב: ${shortDate(t.pd)}<br>` : ''}בעלים: ${esc(ownerName(a?.owner))}${t.cur ? `<br>מטבע: ${esc(t.cur)}` : ''}</div>`
      : '';
    html += `<button class="tx${t.f ? ' dim' : ''}" data-act="tx" data-id="${esc(t.id)}">
      <div class="r1"><span class="d">${esc(t.desc)}</span><span class="amt">${txMoney(t.amt)}</span></div>
      <div class="m">${meta.join(' · ')}</div>${det}</button>`;
    if (LOCAL && S.open === t.id) html += txEditHtml(t, a);
  }
  if (open) html += '</div>';
  if (list.length > shown.length) html += `<button class="more" data-act="more">הצג עוד (${nf0.format(list.length - shown.length)})</button>`;
  return html;
}

// ---------- סיווג (רק בתצוגה המקומית במחשב) ----------
const UNC_CAT = 'לא מסווג';
async function api(path, body) {
  const r = await fetch(path, body ? { method: 'POST', headers: { ...PULL_HDR, 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : { headers: PULL_HDR, cache: 'no-store' });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `שגיאה ${r.status}`);
  return j;
}
function catSelect(choices, selected, kind, id) {
  const opt = (c) => `<option value="${esc(c)}"${c === selected ? ' selected' : ''}>${esc(c)}</option>`;
  return `<select class="field" id="${id}" aria-label="קטגוריה">
    <option value=""${selected ? '' : ' selected'}>בחר קטגוריה…</option>
    <optgroup label="קטגוריות">${choices.main.map(opt).join('')}</optgroup>
    ${choices.other.length ? `<optgroup label="קטגוריות מחברות האשראי">${choices.other.map(opt).join('')}</optgroup>` : ''}
    ${kind === 'bank' ? `<optgroup label="לא הוצאה ולא הכנסה">${choices.special.map(opt).join('')}</optgroup>` : ''}
  </select>`;
}
async function loadClassify() {
  S.cls = { loading: true };
  render();
  try { S.cls = await api('api/classify'); } catch (e) { S.cls = { error: e.message }; }
  render();
}
function classifyView() {
  const c = S.cls;
  const back = '<button class="linkbtn" data-act="clsback" style="padding:0 0 10px">→ חזרה לעסקאות</button>';
  if (!c || c.loading) return `${back}<div class="center">טוען…</div>`;
  if (c.error) return `${back}<div class="alert error">${esc(c.error)}</div>`;
  const msg = S.clsMsg ? `<div class="alert info">${esc(S.clsMsg)}</div>` : '';
  if (!c.groups.length) return `${back}${msg}<div class="center">אין עסקאות לא מסווגות.</div>`;
  return `${back}${msg}
  <div class="sub" style="margin:0 0 10px">${nf0.format(c.total)} עסקאות ב-${nf0.format(c.groupCount)} בתי עסק, מהגדול לקטן. ההמלצה כבר מסומנת; אפשר לשנות לפני השמירה.</div>
  ${c.groups.map((g, i) => `<section class="card cls" data-i="${i}">
    <div class="r1"><span class="d">${esc(g.desc)}</span><span class="amt">${money(g.total)}</span></div>
    ${g.memo ? `<div class="sub">${esc(g.memo)}</div>` : ''}
    <div class="sub">${g.count} עסקאות · אחרונה ${shortDate(g.last)}</div>
    ${catSelect(c.choices, g.suggestion, g.kind, `cls-${i}`)}
    ${g.suggestion ? `<div class="sub cls-why">המלצה: ${esc(g.suggestion)} (${esc(g.reason)})</div>` : '<div class="sub cls-why">אין המלצה. בחר קטגוריה.</div>'}
    <div class="cls-act">
      <button class="btn primary" data-act="clssave" data-i="${i}" data-scope="merchant">שמור לבית העסק</button>
      <button class="linkbtn" data-act="clssave" data-i="${i}" data-scope="txs">רק ל-${g.count === 1 ? 'עסקה הזו' : `${g.count} העסקאות האלה`}</button>
    </div>
    <div class="sub">"שמור לבית העסק" יחול גם על עסקאות עתידיות${g.alreadyCategorized ? `, ויחליף את הסיווג של ${g.alreadyCategorized} עסקאות שכבר מסווגות` : ''}.</div>
  </section>`).join('')}`;
}
async function clsSave(i, scope) {
  const g = S.cls.groups[i];
  const category = $(`#cls-${i}`).value;
  if (!category) { S.clsMsg = 'בחר קטגוריה לפני השמירה.'; render(); return; }
  try {
    await api('api/classify', scope === 'txs' ? { scope, txIds: g.txIds, category, kind: g.kind } : { scope, key: g.key, category, kind: g.kind });
    S.clsMsg = `נשמר: ${g.desc} ← ${category}. יופיע בטלפון כעבור כשתי דקות.`;
    S.cls.groups.splice(i, 1);
    S.cls.total -= g.count; S.cls.groupCount -= 1;
    render();
    load({ quiet: true });
  } catch (e) { S.clsMsg = `השמירה נכשלה: ${e.message}`; render(); }
}
function txEditHtml(t, a) {
  if (!S.choices) { loadChoices(); return '<div class="txedit sub">טוען קטגוריות…</div>'; }
  return `<div class="txedit">
    ${catSelect(S.choices, t.cat === UNC_CAT ? '' : t.cat, a?.kind, 'txe-cat')}
    <div class="cls-act">
      <button class="btn primary" data-act="txsave" data-id="${esc(t.id)}" data-kind="${esc(a?.kind || '')}" data-scope="merchant">שמור לבית העסק</button>
      <button class="linkbtn" data-act="txsave" data-id="${esc(t.id)}" data-kind="${esc(a?.kind || '')}" data-scope="txs">רק לעסקה הזו</button>
    </div>
    ${S.txMsg ? `<div class="sub">${esc(S.txMsg)}</div>` : ''}
  </div>`;
}
async function loadChoices() {
  if (S.choicesLoading) return;
  S.choicesLoading = true;
  try { S.choices = (await api('api/classify')).choices; } catch { S.choices = null; }
  S.choicesLoading = false;
  renderList();
}
async function txSave(el) {
  const category = $('#txe-cat').value;
  if (!category) { S.txMsg = 'בחר קטגוריה.'; renderList(); return; }
  try {
    const id = el.dataset.id;
    await api('api/classify', el.dataset.scope === 'txs' ? { scope: 'txs', txId: id, category, kind: el.dataset.kind } : { scope: 'merchant', txId: id, category, kind: el.dataset.kind });
    S.txMsg = `נשמר ← ${category}. יופיע בטלפון כעבור כשתי דקות.`;
    await load({ quiet: true });
    S.txMsg = null;
  } catch (e) { S.txMsg = `השמירה נכשלה: ${e.message}`; renderList(); }
}

function trendsView() {
  const s = S.snap;
  const ms = s.months.slice(-12);
  const off = s.months.length - ms.length;
  const sel = Math.max(0, S.tSel - off);
  const mo = ms[sel];
  const chart = barChart(ms.map((m) => monthName(m.m, true)), [
    { values: ms.map((m) => m.income), color: 'var(--accent)' },
    { values: ms.map((m) => m.expense), color: 'var(--spend)' },
  ], sel, 'tsel');
  const cats = [...new Set(ms.flatMap((m) => Object.keys(m.byCategory)))].sort((a, b) => a.localeCompare(b, 'he'));
  const cat = S.tCat && cats.includes(S.tCat) ? S.tCat : (cats[0] || '');
  const cvals = ms.map((m) => m.byCategory[cat] || 0);
  const full = ms.filter((m, i) => i < ms.length - 1 && m.byCategory[cat]);
  const avg = full.length ? full.reduce((a, m) => a + m.byCategory[cat], 0) / full.length : 0;
  const rec = s.recurring;
  const recTotal = rec.reduce((a, r) => a + r.monthly, 0);
  const owners = Object.entries(mo.byOwner || {}).sort((a, b) => b[1] - a[1]);

  return `<section class="card">
    <h2>הכנסות מול הוצאות</h2>
    ${chart}
    <div class="legend"><span><i style="background:var(--accent)"></i>הכנסות</span><span><i style="background:var(--spend)"></i>הוצאות</span></div>
    <div class="detail"><b>${monthName(mo.m)}</b><span>הכנסות ${money(mo.income)} · הוצאות ${money(mo.expense)}</span></div>
    ${owners.length ? `<div class="sub">הוצאות לפי בעלים: ${owners.map(([o, v]) => `${esc(ownerName(o))} ${money(v)}`).join(' · ')}</div>` : ''}
  </section>
  <section class="card">
    <h2>קטגוריה לאורך זמן</h2>
    <select class="field" data-tcat>${cats.map((c) => `<option${c === cat ? ' selected' : ''}>${esc(c)}</option>`).join('')}</select>
    ${barChart(ms.map((m) => monthName(m.m, true)), [{ values: cvals, color: 'var(--accent)' }], sel, 'tsel')}
    <div class="detail"><span>ממוצע חודשי (חודשים מלאים)</span><b>${money(avg)}</b></div>
  </section>
  <section class="card">
    <h2><span>הוצאות קבועות ומנויים</span><span>${money(recTotal)} בחודש</span></h2>
    ${rec.length ? `<ul class="rows">${rec.map((r) => `<li><div class="t"><div class="t1">${esc(r.desc)}</div><div class="t2">${esc(r.cat)} · ${r.months} חודשים · אחרון ${shortDate(r.last)}</div></div><div class="amt">${money(r.monthly)}</div></li>`).join('')}</ul>` : '<div class="empty">עדיין אין מספיק היסטוריה לזיהוי הוצאות קבועות.</div>'}
  </section>`;
}

function loansHtml() {
  const loans = S.snap.loans || [];
  if (!loans.length) return '';
  const today = new Date(`${S.snap.today}T12:00:00`);
  const fmtMonth = (d) => new Date(`${d}T12:00:00`).toLocaleDateString('he-IL', { month: 'long', year: 'numeric' });
  const total = loans.reduce((a, l) => a + l.balance, 0);
  return `<section class="card">
    <h2><span>פירוט הלוואות</span><span>${money(-total)}</span></h2>
    ${loans.map((l) => {
      const paid = l.original ? Math.min(100, Math.max(0, (1 - l.balance / l.original) * 100)) : null;
      let monthsLeft = null;
      if (l.endDate) {
        const e = new Date(`${l.endDate}T12:00:00`);
        monthsLeft = Math.max(0, (e.getFullYear() - today.getFullYear()) * 12 + (e.getMonth() - today.getMonth()));
      }
      const rows = [
        ['יתרה לסילוק', money(l.balance)],
        l.original ? ['סכום מקורי', money(l.original)] : null,
        l.original ? ['נפרע עד היום', money(Math.max(0, l.original - l.balance))] : null,
        l.nextPayment ? ['תשלום הבא', `${money(l.nextPayment)}${l.nextPaymentDate ? ` · ${shortDate(l.nextPaymentDate)}` : ''}`] : null,
        typeof l.interestRate === 'number' ? ['ריבית', `${l.interestRate.toFixed(2)}%${l.indexation ? ` · ${esc(l.indexation)}` : ''}`] : null,
        l.endDate ? ['תאריך סיום', `${fmtMonth(l.endDate)}${l.paymentsLeft ? ` (עוד ${l.paymentsLeft} תשלומים)` : monthsLeft !== null ? ` (עוד ${monthsLeft} חודשים)` : ''}`] : null,
        l.asOf ? ['נכון לתאריך', shortDate(l.asOf)] : null,
      ].filter(Boolean);
      return `<div class="loan">
        <div class="loan-h"><b>${esc(l.label.replace(/^הלוואה:\s*/, ''))}</b><span>${esc(ownerName(l.owner))}</span></div>
        ${paid !== null ? `<div class="track loan-track"><span class="fill" style="display:block;width:${paid.toFixed(1)}%"></span></div>
          <div class="sub">נפרעו ${paid.toFixed(0)}% מהקרן</div>` : ''}
        <ul class="ledger">${rows.map(([k, v]) => `<li class="sub-line"><span>${k}</span>${v}</li>`).join('')}</ul>
      </div>`;
    }).join('')}
    <div class="sub">היתרה היא הסכום המשוערך לסילוק, כפי שמופיע בלאומי.</div>
  </section>`;
}

function holdingsHtml() {
  const s = S.snap;
  const pct = (x) => `<span class="num ${x >= 0 ? 'pos' : 'spend'}">${x >= 0 ? '+' : '−'}${Math.abs(x).toFixed(1)}%</span>`;
  return Object.entries(s.holdings || {}).map(([id, h]) => {
    const acc = s.accounts.find((a) => a.id === id);
    const items = [...h.items].sort((a, b) => (b.value || 0) - (a.value || 0));
    return `<section class="card">
      <h2><span>אחזקות · ${esc(acc?.label || id)}</span><span>${money(h.value)}</span></h2>
      ${h.profit !== null && h.cost ? `<div class="sub" style="margin:-4px 0 8px">עלות ${money(h.cost)} · רווח ${money(h.profit)} (${pct((h.profit / h.cost) * 100)})</div>` : ''}
      <ul class="rows">${items.map((x) => `<li><div class="t"><div class="t1">${esc(x.name)}</div>
        <div class="t2">${esc(x.type || '')}${typeof x.sharePct === 'number' ? ` · ${x.sharePct.toFixed(1)}% מהתיק` : ''}${typeof x.profitPct === 'number' ? ` · ${pct(x.profitPct)}` : ''}</div></div>
        <div class="amt">${money(x.value || 0)}</div></li>`).join('')}</ul>
      <div class="sub">נכון ל-${shortDate(h.asOf)}</div>
    </section>`;
  }).join('');
}

function loanLine(l) {
  if (!l) return '';
  const parts = [];
  if (l.original) parts.push(`מתוך ${money(l.original)}`);
  if (l.endDate) parts.push(`עד ${new Date(`${l.endDate}T12:00:00`).toLocaleDateString('he-IL', { month: 'numeric', year: 'numeric' })}`);
  return parts.length ? ` · ${parts.join(' · ')}` : '';
}

function accountsView() {
  const s = S.snap;
  const order = ['bank', 'card', 'broker', 'pension', 'fund', 'loan'];
  const loanInfo = new Map((s.loans || []).map((l) => [l.id, l]));
  const chip = (a) => {
    if (a.status === 'halted') return '<span class="chip error">מושהה</span>';
    if (a.status === 'never') return '<span class="chip warn">אין נתונים</span>';
    if (a.status === 'stale') return `<span class="chip warn">${a.manual ? 'ידני · ' : ''}${a.manual ? shortDate(a.updatedAt) : ago(a.updatedAt)}</span>`;
    return `<span class="chip ok">${a.manual ? `ידני · ${shortDate(a.updatedAt)}` : ago(a.updatedAt)}</span>`;
  };
  const groups = order.map((k) => [k, s.accounts.filter((a) => a.kind === k && !(k === 'loan' && !a.balance))]).filter(([, l]) => l.length);
  return `${alertsHtml()}${groups.map(([k, list]) => `<section class="card"><h2>${KIND[k]}</h2><ul class="rows">${list.map((a) => `
    <li><div class="t"><div class="t1">${esc(a.label)}</div><div class="t2">${esc(ownerName(a.owner))} · ${chip(a)}${loanLine(loanInfo.get(a.id))}</div></div>
    <div class="amt">${a.balance !== null ? money(a.kind === 'loan' ? -a.balance : a.balance) : ''}</div></li>`).join('')}</ul></section>`).join('')}
  ${loansHtml()}
  ${holdingsHtml()}
  <section class="card">
    <h2>על הנתונים</h2>
    <div class="sub">תמונת המצב נוצרה במחשב הביתי ${ago(s.generatedAt)} (${new Date(s.generatedAt).toLocaleString('he-IL', { dateStyle: 'short', timeStyle: 'short' })}). הנתונים מוצפנים ומפוענחים רק במכשיר הזה.</div>
    <div class="sub">יתרות ידניות (השקעות, פנסיה, השתלמות) מתעדכנות כשמזינים אותן במחשב.</div>
    <p><button class="btn danger" data-act="lock">הסרת הגישה מהמכשיר הזה</button></p>
  </section>`;
}

function noKeyView(msg) {
  return `<div class="card">
    <h2>חיבור המכשיר</h2>
    <p>${msg || 'כדי לראות את הנתונים צריך לפתוח את הקישור האישי פעם אחת, או להדביק כאן את המפתח.'}</p>
    <input class="keybox" id="keyin" placeholder="מפתח (43 תווים)" autocomplete="off" autocapitalize="off" spellcheck="false">
    <button class="btn" data-act="setkey">שמירה</button>
  </div>`;
}

// ---------- רינדור ----------
function render() {
  header();
  const app = $('#app');
  document.querySelectorAll('#tabs button').forEach((b) => {
    if (b.dataset.tab === S.tab) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  });
  if (!S.key) { app.innerHTML = noKeyView(); return; }
  if (!S.snap) {
    if (S.error === 'key') app.innerHTML = noKeyView('המפתח השמור לא מתאים לנתונים. ייתכן שהוחלף במחשב. פתח את הקישור החדש או הדבק מפתח.');
    else if (S.error === 'net') app.innerHTML = '<div class="center">אין חיבור, ואין עדיין עותק שמור במכשיר.<br><button class="btn" data-act="refresh" style="margin-top:12px">נסה שוב</button></div>';
    else app.innerHTML = '<div class="center">טוען…</div>';
    return;
  }
  const v = { home: homeView, tx: txView, trends: trendsView, accounts: accountsView, classify: classifyView }[S.tab] || homeView;
  app.innerHTML = v();
}
const renderList = () => { const el = $('#txlist'); if (el) el.innerHTML = txListHtml(); };

// ---------- אירועים ----------
document.addEventListener('click', (e) => {
  const tab = e.target.closest('[data-tab]');
  if (tab) { S.tab = tab.dataset.tab; render(); window.scrollTo(0, 0); return; }
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const act = el.dataset.act;
  if (act === 'refresh') { if (LOCAL && el.id === 'fresh') pull(); else load(); }
  else if (act === 'mprev' && S.mi > 0) { S.mi--; render(); }
  else if (act === 'mnext' && S.mi < S.snap.months.length - 1) { S.mi++; render(); }
  else if (act === 'cat') {
    S.f = { q: '', owner: '', acc: '', cat: el.dataset.cat, month: S.snap.months[S.mi].m, all: false };
    S.limit = 120; S.tab = 'tx'; render(); window.scrollTo(0, 0);
  } else if (act === 'classify') { S.tab = 'classify'; S.clsMsg = null; window.scrollTo(0, 0); loadClassify(); }
  else if (act === 'clsback') { S.tab = 'tx'; render(); window.scrollTo(0, 0); }
  else if (act === 'clssave') { el.disabled = true; clsSave(Number(el.dataset.i), el.dataset.scope); }
  else if (act === 'txsave') { el.disabled = true; txSave(el); }
  else if (act === 'inscat') {
    S.f = { q: '', owner: '', acc: '', cat: el.dataset.cat, month: el.dataset.month || '', all: false };
    S.limit = 120; S.tab = 'tx'; render(); window.scrollTo(0, 0);
  } else if (act === 'insall') { S.insAll = !S.insAll; render(); }
  else if (act === 'owner') { S.f.owner = el.dataset.v; S.limit = 120; render(); }
  else if (act === 'all') { S.f.all = !S.f.all; S.limit = 120; render(); }
  else if (act === 'more') { S.limit += 200; renderList(); }
  else if (act === 'tx') { S.open = S.open === el.dataset.id ? null : el.dataset.id; S.txMsg = null; renderList(); }
  else if (act === 'tsel') { const off = S.snap.months.length - Math.min(12, S.snap.months.length); S.tSel = off + Number(el.dataset.i); render(); }
  else if (act === 'lock') {
    if (!el.dataset.confirm) { el.dataset.confirm = '1'; el.textContent = 'לחץ שוב לאישור'; return; }
    lsDel(KEY_STORE); S.key = null; S.snap = null;
    caches.delete('fh-data').catch(() => {});
    render();
  } else if (act === 'setkey') {
    const v = ($('#keyin')?.value || '').trim().replace(/^.*#k=/, '');
    if (!/^[A-Za-z0-9_-]{43}$/.test(v)) { $('#keyin').style.borderColor = 'var(--err-ink)'; return; }
    S.key = v; lsSet(KEY_STORE, v); S.snap = null; S.error = null; load();
  }
});
document.addEventListener('keydown', (e) => {
  if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('li[data-act]')) { e.preventDefault(); e.target.click(); }
});
let qTimer;
document.addEventListener('input', (e) => {
  if (e.target.matches('[data-f="q"]')) {
    clearTimeout(qTimer);
    qTimer = setTimeout(() => { S.f.q = e.target.value; S.limit = 120; renderList(); }, 150);
  }
});
document.addEventListener('change', (e) => {
  const f = e.target.dataset.f;
  if (f && f !== 'q') { S.f[f] = e.target.value; S.limit = 120; render(); }
  if (e.target.matches('[data-tcat]')) { S.tCat = e.target.value; render(); }
});
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && S.key && Date.now() - S.fetchedAt > 60000) load({ quiet: true });
});
setInterval(header, 60000);
resumePullIfRunning();

// ---------- הפעלה ----------
(function boot() {
  const m = location.hash.match(/[#&]k=([A-Za-z0-9_-]{43})/);
  if (m) { lsSet(KEY_STORE, m[1]); S.key = m[1]; history.replaceState(null, '', location.pathname + location.search); }
  else S.key = lsGet(KEY_STORE);
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  render();
  if (S.key) load();
})();
