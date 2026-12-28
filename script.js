const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const fyOf = d => { const [y, m] = d.split('-').map(Number), a = m >= 4 ? y : y - 1; return `${a}-${String(a + 1).slice(2)}`; };
const nextFy = f => { const a = +f.slice(0, 4) + 1; return `${a}-${String(a + 1).slice(2)}`; };
const nice = d => new Date(d + 'T00:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
let unit = 'auto', mode = 'rev', model;
const money = l => {
  const n = Math.abs(l), cr = unit === 'cr' || (unit === 'auto' && n >= 100);
  return (l < 0 ? '−' : '') + (cr ? `₹${(n / 100).toFixed(n < 10 ? 3 : 2)} cr` : `₹${n.toFixed(n < 10 ? 2 : 1)} lakh`);
};
const rupees = n => money(n / 1e5);
const pct = n => `${n < 0 ? '−' : ''}${Math.abs(n).toFixed(1)}%`;
const margin = a => a.pro / a.rev * 100;
const toLakh = (v, u) => u === 'rupees' ? v / 1e5 : u === 'crores' ? v * 100 : v;
// Uploaded text goes into the page, so remove anything that could act as HTML
const safe = v => typeof v === 'string' ? v.replace(/</g, '‹').replace(/>/g, '›').replace(/["']/g, '’').replace(/&/g, 'and') : v;

function analyse(data) {
  const issues = [], add = (year, title, text) => issues.push({ year, title, text });
  const seen = new Set(), list = [], entries = [];
  for (const orig of data.filings) {
    const f = { ...orig }, m = f.filed.match(/^(\d\d)\/(\d\d)\/(\d{4})$/);
    if (m) f.filed = `${m[3]}-${m[2]}-${m[1]}`;
    const key = JSON.stringify(f), e = { orig, f, status: 'Used' };
    entries.push(e);
    if (seen.has(key)) { e.status = 'Duplicate ignored'; add(f.financial_year, 'Same filing listed twice', `${f.id} appears more than once. We counted it once.`); }
    else { seen.add(key); list.push(f); }
  }
  const acc = {};
  list.filter(f => f.form === 'Accounts').sort((a, b) => a.filed.localeCompare(b.filed)).forEach(f => {
    const rev = toLakh(f.revenue, f.unit), pro = toLakh(f.profit, f.unit), old = acc[f.financial_year];
    if (old) {
      entries.find(e => e.f.id === old.id && e.status === 'Used').status = 'Replaced by a later filing';
      add(f.financial_year, 'Accounts were revised', `${old.id} showed revenue ${old.revenue} and profit ${old.profit} (${old.unit}). ${f.id} changed them to ${f.revenue} and ${f.profit} (${f.unit}). We use the later figures.`);
    }
    acc[f.financial_year] = { ...f, rev, pro, first: old ? old.first : { rev, pro } };
  });
  if (new Set(Object.values(acc).map(a => a.unit)).size > 1) add(null, 'Amounts use different units', 'We converted every amount to one scale before comparing.');
  const years = Object.keys(acc).sort();
  years.forEach((y, i) => {
    const a = acc[y], p = acc[years[i - 1]];
    if (p && a.rev < p.rev / 20 && a.rev * 100 > p.rev / 3 && a.rev * 100 < p.rev * 3) {
      add(y, 'Unit looks wrong', `${a.id} says revenue ${a.revenue} and profit ${a.profit} (${a.unit}). That is a fall of over 95% from the year before. We read the figures as 100 times larger. Please confirm with the signed accounts.`);
      a.rev *= 100; a.pro *= 100; a.fixed = true;
      entries.find(e => e.f.id === a.id && e.status === 'Used').status = 'Used, unit corrected';
    }
  });
  list.filter(f => f.form === 'Loan repaid').forEach(r => {
    const loan = list.find(f => f.form === 'Loan registered' && f.lender === r.lender && f.amount_inr === r.amount_inr);
    if (!loan || r.filed >= loan.filed) return;
    const byId = [...list].sort((a, b) => a.id.localeCompare(b.id)), i = byId.indexOf(r), lo = byId[i - 1], hi = byId[i + 1];
    let guess = hi && hi.filed.slice(0, 4) + r.filed.slice(4);
    if (!lo || !guess || guess < lo.filed || guess > hi.filed) guess = null;
    r.doubt = true; r.place = fyOf(guess || loan.filed);
    entries.find(e => e.f === r).status = 'Date doubtful, moved here';
    add(r.place, 'Loan repaid before it was taken', `${r.id} is dated ${nice(r.filed)}, but the loan was registered on ${nice(loan.filed)}. ${guess ? `Its filing number suggests ${nice(guess)}, which is our estimate.` : 'We could not work out the right date.'} Check with ${r.lender} that the loan is closed.`);
  });
  const yearOf = f => f.place || f.financial_year || fyOf(f.filed);
  const used = [...new Set(list.map(yearOf))].sort(), all = [used[0]];
  while (all.at(-1) < used.at(-1)) all.push(nextFy(all.at(-1)));
  all.filter(y => !acc[y]).forEach(y => add(y, `No accounts for ${y}`, 'We leave the year blank and do not estimate it.'));
  const noRet = all.filter(y => !list.some(f => f.form === 'Annual return' && f.financial_year === y));
  if (noRet.length) add(null, 'Annual returns are missing', `None in this file for ${noRet.join(', ')}. So we cannot tell when the number of shareholders changed.`);
  const after = nextFy(all.at(-1));
  if (new Date(+after.slice(0, 4) + 1, 9, 31) < new Date()) add(null, `Nothing yet for ${after}`, 'No accounts for this year are in the file. Check whether they are overdue or just not included.');
  return { list, entries, acc, all, issues, yearOf };
}

const events = {
  'Incorporation': f => `Company started by ${f.directors.join(' and ')} with ${rupees(f.capital_inr)} capital.`,
  'Share allotment': f => `Raised ${rupees(f.raised_inr)} by issuing ${f.shares.toLocaleString('en-IN')} new shares.`,
  'Loan registered': f => `Loan of ${rupees(f.amount_inr)} from ${f.lender}.`,
  'Loan repaid': f => `Loan of ${rupees(f.amount_inr)} to ${f.lender} filed as repaid${f.doubt ? ' (date doubtful)' : ''}.`,
  'Director joined': f => `${f.name} joined as director.`,
  'Director left': f => `${f.name} left as director.`,
  'Annual return': f => `${f.shareholders} shareholders.`
};
const marks = { 'Share allotment': 'F', 'Loan registered': 'L', 'Loan repaid': 'R', 'Director joined': 'D', 'Director left': 'D' };

function press(group, btn) { $$(`#${group} button`).forEach(b => b.setAttribute('aria-pressed', b === btn)); }
function filterBy(kind) {
  press('filters', $(`#filters [data-f=${kind}]`));
  $$('.card').forEach(c => c.hidden = kind !== 'all' && !c.dataset.tags.includes(kind));
}
function go(y) {
  filterBy('all');
  const c = document.getElementById('y' + y);
  $$('.hit').forEach(x => x.classList.remove('hit'));
  c.classList.add('hit');
  c.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

function change(y) {
  const { acc, all } = model, a = acc[y], p = acc[all[all.indexOf(y) - 1]];
  return a && p ? ` (${a.rev >= p.rev ? 'up' : 'down'} ${Math.abs((a.rev / p.rev - 1) * 100).toFixed(0)}%)` : '';
}

function chart() {
  const { acc, all, list, issues, yearOf } = model, raw = $('#raw').checked;
  const fig = y => acc[y] && (raw ? acc[y].first : acc[y]);
  const vals = all.map(y => !fig(y) ? null : mode === 'margin' ? margin(fig(y)) : fig(y)[mode]);
  const show = v => v === null ? 'none' : mode === 'margin' ? pct(v) : money(v);
  const max = Math.max(0, ...vals), min = Math.min(0, ...vals), range = max - min || 1, H = 205, zero = -min / range * H;
  $('#chart').innerHTML = all.map((y, i) => {
    const v = vals[i], h = v === null ? 0 : Math.max(2, Math.abs(v) / range * H);
    const m = [...new Set(list.filter(f => yearOf(f) === y).map(f => marks[f.form]).filter(Boolean)), ...(issues.some(x => x.year === y) ? ['!'] : [])];
    const short = show(v).replace('₹', '').replace(' lakh', 'L').replace(' cr', 'Cr');
    return `<button data-y="${y}" aria-label="${y}: ${show(v)}"><span class="val">${short}</span><span class="plot"><span class="zero" style="bottom:${zero}px"></span>${v === null ? '' : `<span class="bar ${v < 0 ? 'loss' : ''}" style="height:${h}px;bottom:${v < 0 ? zero - h : zero}px"></span>`}</span><span class="yr">${y.slice(2)}</span><span class="marks">${m.join('\n')}</span></button>`;
  }).join('');
  $$('#chart button').forEach(b => b.onclick = b.onpointerenter = b.onfocus = () => {
    const y = b.dataset.y, a = fig(y);
    $('#detail').innerHTML = `<b>${y}</b>${raw ? ', as first filed' : ''}<br>${a ? `Revenue ${money(a.rev)}${raw ? '' : change(y)}. Profit ${money(a.pro)}. Margin ${pct(margin(a))}.` : 'No accounts filed.'}<br><button>Go to ${y}</button>`;
    $('#detail button').onclick = () => go(y);
  });
}

function render() {
  const { list, entries, acc, all, issues, yearOf } = model;
  const years = all.filter(y => acc[y]), first = acc[years[0]], lastY = years.at(-1), last = acc[lastY];
  const total = form => list.filter(f => f.form === form).reduce((s, f) => s + (f.raised_inr || f.amount_inr || 0), 0);
  $('#name').textContent = model.company;
  $('#summary').textContent = `Revenue went from ${money(first.rev)} in ${years[0]} to ${money(last.rev)} in ${lastY}. ${issues.length} points in the filings need your attention.`;
  const profits = years.filter(y => acc[y].pro >= 0).length;
  $('#tiles').innerHTML = [[`Revenue ${lastY}`, money(last.rev)], [`${last.pro < 0 ? 'Loss' : 'Profit'} ${lastY}`, money(last.pro)], ['Profit margin', pct(margin(last))], ['Raised from shares', rupees(total('Share allotment'))], ['Years profit / loss', `${profits} / ${years.length - profits}`], ['Data warnings', issues.length]]
    .map(([k, v]) => `<div>${k}<b>${v}</b></div>`).join('');

  const dated = [...list].sort((a, b) => a.filed.localeCompare(b.filed));
  const directors = new Set();
  dated.forEach(f => { f.directors?.forEach(d => directors.add(d)); if (f.form === 'Director joined') directors.add(f.name); if (f.form === 'Director left') directors.delete(f.name); });
  const returns = dated.filter(f => f.form === 'Annual return').sort((a, b) => a.financial_year.localeCompare(b.financial_year));
  const loans = dated.filter(f => f.form === 'Loan registered').map(l => {
    const r = list.find(f => f.form === 'Loan repaid' && f.lender === l.lender && f.amount_inr === l.amount_inr);
    return `${rupees(l.amount_inr)} from ${l.lender}: ${!r ? 'no repayment filed' : r.doubt ? 'filed as repaid, but the date is wrong. Please verify' : 'repaid'}`;
  });
  $('#today').innerHTML = [['Directors', [...directors].join(', ') || 'Not in filings'], ['Shareholders', returns.length ? `${returns.at(-1).shareholders} (last reported ${returns.at(-1).financial_year}, first ${returns[0].shareholders} in ${returns[0].financial_year})` : 'Not in filings'], ['Share funding', rupees(total('Share allotment'))], ['Loans', loans.join('; ') || 'None filed']]
    .map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('');

  $('#years').innerHTML = all.map(y => {
    const a = acc[y], p = acc[all[all.indexOf(y) - 1]], notes = issues.filter(x => x.year === y);
    const head = !a ? 'Accounts missing' : a.pro < 0 ? 'A loss-making year' : !p ? 'A profitable year' : p.pro < 0 ? 'Back in profit' : a.rev < p.rev ? 'Sales fell' : 'Profitable growth';
    const tags = [notes.length && 'attention', (!a || a.pro < 0) && 'bad', a && a.pro >= 0 && 'good'].filter(Boolean).join(' ');
    const items = list.filter(f => yearOf(f) === y && events[f.form]).map(f => `<li>${events[f.form](f)}</li>`).join('');
    const rows = entries.filter(e => yearOf(e.f) === y).map(({ orig: f, status }) => `<li><b>${f.id}, ${f.form}</b> <span class="status">${status}</span><br>Filed ${f.filed}${f.unit ? `. Revenue ${f.revenue}, profit ${f.profit} (${f.unit})` : ''}</li>`).join('');
    return `<li class="card" id="y${y}" data-tags="${tags}"><div class="inner">
      <div class="face front"><h3>${y}: ${head}</h3>
      ${a ? `<p class="money"><span>Revenue ${money(a.rev)}${change(y)}</span><span>${a.pro < 0 ? 'Loss' : 'Profit'} ${money(Math.abs(a.pro))}</span><span>Margin ${pct(margin(a))}</span></p>` : ''}
      <ul>${items}</ul>${notes.map(n => `<p class="warn">${n.title}</p>`).join('')}<button>See original filings</button></div>
      <div class="face back" inert><h3>Filings for ${y}</h3><ul>${rows || '<li>None</li>'}</ul><button>Back to summary</button></div></div></li>`;
  }).join('');

  $$('.card').forEach(c => {
    c.querySelectorAll('button').forEach(b => b.onclick = () => {
      const flipped = c.classList.toggle('flip');
      c.firstElementChild.style.transform = '';
      c.querySelector('.front').inert = flipped;
      c.querySelector('.back').inert = !flipped;
      c.querySelector(flipped ? '.back button' : '.front button').focus({ preventScroll: true });
    });
    c.onpointermove = e => {
      if (e.pointerType !== 'mouse' || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      const r = c.getBoundingClientRect(), x = (e.clientX - r.left) / r.width - .5, z = (e.clientY - r.top) / r.height - .5;
      c.firstElementChild.style.transform = `rotateX(${-z * 4}deg) rotateY(${x * 6 + (c.classList.contains('flip') ? 180 : 0)}deg)`;
    };
    c.onpointerleave = () => c.firstElementChild.style.transform = '';
  });

  $('#issues').innerHTML = issues.map(x => `<li><b>${x.title}${x.year ? ` (${x.year})` : ''}</b><br>${x.text}${x.year ? `<button data-y="${x.year}">Show ${x.year}</button>` : ''}</li>`).join('');
  $$('#issues button').forEach(b => b.onclick = () => go(b.dataset.y));
  filterBy('all');
  chart();
  $('#detail').textContent = 'Tap or point at a bar for details.';
}

function load(json) {
  const data = JSON.parse(JSON.stringify(json), (k, v) => safe(v));
  if (!data.company || !Array.isArray(data.filings) || !data.filings.every(f => f.id && f.form && typeof f.filed === 'string' && (f.financial_year == null || /^\d{4}-\d\d$/.test(f.financial_year))) || !data.filings.some(f => f.form === 'Accounts')) throw Error('This file does not match the filings format.');
  const next = { ...analyse(data), company: json.company }, old = model;
  model = next;
  try { render(); } catch (e) { model = old; if (old) render(); throw e; }
}

$$('#units button').forEach(b => b.onclick = () => { unit = b.dataset.u; press('units', b); if (model) render(); });
$$('#modes button').forEach(b => b.onclick = () => { mode = b.dataset.k; press('modes', b); chart(); });
$$('#filters button').forEach(b => b.onclick = () => filterBy(b.dataset.f));
$('#raw').onchange = chart;

async function useFile(file) {
  if (!file) return;
  try { load(JSON.parse(await file.text())); $('#msg').textContent = `Showing ${file.name}.`; }
  catch (e) { $('#msg').textContent = `Could not load ${file.name}. ${e.message}`; }
}
$('#file').onchange = e => useFile(e.target.files[0]);
document.ondragover = e => e.preventDefault();
document.ondrop = e => { e.preventDefault(); useFile(e.dataTransfer.files[0]); };

// Inside a Claude artifact, saving needs its downloads feature and printing is not available
const hosted = !!window.claude;
let saver = null;
if (hosted) { $('#print').hidden = true; $('#csv').hidden = true; window.claude.use?.('downloads').then(d => { saver = d; $('#csv').hidden = !d; }); }
$('#print').onclick = () => window.print();
$('#csv').onclick = async () => {
  const cell = v => `"${String(v).replace(/^([=+@])/, "'$1")}"`;
  const rows = [['Financial year', 'Revenue (lakh)', 'Profit (lakh)', 'Margin %', 'Source filing', 'Notes'], ...model.all.map(y => {
    const a = model.acc[y], n = model.issues.filter(x => x.year === y).map(x => x.title).join('; ');
    return a ? [y, a.rev.toFixed(2), a.pro.toFixed(2), margin(a).toFixed(1), a.id, n] : [y, '', '', '', '', n];
  })];
  const text = rows.map(r => r.map(cell).join(',')).join('\n');
  try {
    if (saver) await saver.save({ filename: 'cleaned-filings.csv', data: text });
    else {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
      a.download = 'cleaned-filings.csv';
      a.click();
    }
  } catch { $('#msg').textContent = 'The file was not saved.'; }
};

(window.FILINGS ? Promise.resolve(window.FILINGS) : fetch('fillings.json').then(r => { if (!r.ok) throw Error(r.status); return r.json(); }))
  .then(load)
  .catch(e => { console.error(e); $('#name').textContent = 'Could not load the filings'; $('#summary').textContent = 'Run this folder with a local server (python -m http.server), open standalone.html, or load a file below.'; });