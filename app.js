/* Locker Value — Fortnite locker worth tracker (PWA) */
(() => {
'use strict';
const API = 'https://fortnite-api.com';
const CATALOG_MAX_AGE = 3 * 864e5;           // refresh cosmetics every 3 days
const PAGE = 90;
const $ = s => document.querySelector(s);
const $$ = s => Array.from(document.querySelectorAll(s));
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt = n => Math.round(n).toLocaleString('en-US');
const usd = n => '$' + n.toLocaleString('en-US', {minimumFractionDigits:2, maximumFractionDigits:2});
const today = () => new Date().toISOString().slice(0, 10);

/* ---------- constants ---------- */
const TYPES = [
  ['outfit','Outfits'],['backpack','Back Blings'],['pickaxe','Pickaxes'],['glider','Gliders'],
  ['emote','Emotes'],['wrap','Wraps'],['shoe','Kicks'],['contrail','Contrails'],['music','Music'],
  ['jamtrack','Jam Tracks'],['pet','Pets'],['loadingscreen','Loading Screens'],['spray','Sprays'],
  ['emoji','Emoticons'],['toy','Toys'],['banner','Banners']
];
const TYPE_NAME = Object.fromEntries(TYPES);
const RAR_ORDER = ['series','legendary','epic','rare','uncommon','common'];
const RAR_COL = {
  common:['#b4b4b4','#5c5c5c','#9d9d9d'], uncommon:['#7ed321','#2c7a12','#60aa3a'],
  rare:['#5fc6ff','#1c4fa8','#49acf2'], epic:['#d17aff','#5b1d8f','#b15be2'],
  legendary:['#ffad5c','#8f3e14','#d37841'], mythic:['#ffe17a','#9c6a00','#f4c430'],
  exotic:['#7ef0ff','#126a8a','#4fe3ff'], transcendent:['#ff7ae6','#5a1a7a','#e05ad6']
};
/* Default V-Bucks estimates by type × rarity (editable in Settings) */
const DEFAULT_TABLE = {
  outfit:   {common:800, uncommon:800, rare:1200,epic:1500,legendary:2000,series:1500},
  pickaxe:  {common:500, uncommon:500, rare:800, epic:1200,legendary:1500,series:1200},
  glider:   {common:500, uncommon:500, rare:800, epic:1200,legendary:1500,series:1200},
  emote:    {common:200, uncommon:200, rare:500, epic:800, legendary:800, series:500},
  wrap:     {common:300, uncommon:300, rare:500, epic:700, legendary:700, series:500},
  shoe:     {common:500, uncommon:500, rare:800, epic:1000,legendary:1200,series:1000},
  contrail: {common:200, uncommon:200, rare:300, epic:500, legendary:500, series:500},
  music:    {common:200, uncommon:200, rare:200, epic:300, legendary:300, series:300},
  backpack: {common:200, uncommon:200, rare:400, epic:500, legendary:600, series:500},
  jamtrack: {common:500, uncommon:500, rare:500, epic:500, legendary:500, series:500},
  pet:      {common:0,uncommon:0,rare:0,epic:0,legendary:0,series:0},
  loadingscreen:{common:0,uncommon:0,rare:0,epic:0,legendary:0,series:0},
  spray:    {common:0,uncommon:0,rare:0,epic:0,legendary:0,series:0},
  emoji:    {common:0,uncommon:0,rare:0,epic:0,legendary:0,series:0},
  toy:      {common:0,uncommon:0,rare:0,epic:0,legendary:0,series:0},
  banner:   {common:0,uncommon:0,rare:0,epic:0,legendary:0,series:0}
};
/* US V-Bucks packs since 19 Mar 2026 */
const DEFAULT_PACKS = [{vb:800,usd:8.99},{vb:2400,usd:22.99},{vb:4500,usd:36.99},{vb:12500,usd:89.99}];

/* ---------- state ---------- */
const LS = {
  get(k, d){ try{ const v = localStorage.getItem('lv_'+k); return v == null ? d : JSON.parse(v); }catch{ return d; } },
  set(k, v){ try{ localStorage.setItem('lv_'+k, JSON.stringify(v)); }catch(e){ toast('Storage full'); } }
};
let owned = new Set(LS.get('owned', []));
let overrides = LS.get('overrides', {});
let learned = LS.get('learned', {});          // id -> {vb, d}
let history = LS.get('history', {});         // date -> vb
let settings = Object.assign({rate:'best', countNonShop:false, countBundled:false,
  packs:DEFAULT_PACKS, table:DEFAULT_TABLE}, LS.get('settings', {}));
// merge any new table rows
settings.table = Object.assign(JSON.parse(JSON.stringify(DEFAULT_TABLE)), settings.table);

let catalog = [];         // minimized items
let byId = new Map();
let meta = {};
const saveOwned = () => { LS.set('owned', [...owned]); };

/* ---------- IndexedDB cache ---------- */
const idb = {
  db:null,
  open(){ return new Promise((res, rej) => {
    if (!('indexedDB' in window)) return rej('no idb');
    const r = indexedDB.open('lockervalue', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => { this.db = r.result; res(); };
    r.onerror = () => rej(r.error);
  });},
  get(k){ return new Promise(res => { if(!this.db) return res(null);
    const r = this.db.transaction('kv').objectStore('kv').get(k); r.onsuccess = () => res(r.result ?? null); r.onerror = () => res(null); }); },
  put(k, v){ return new Promise(res => { if(!this.db) return res();
    const t = this.db.transaction('kv','readwrite'); t.objectStore('kv').put(v, k); t.oncomplete = res; t.onerror = res; }); }
};

/* ---------- data loading ---------- */
function loader(pct, text){ $('#loaderBar').style.width = pct + '%'; if (text) $('#loaderSub').textContent = text; }
function hideLoader(){ $('#loader').classList.add('out'); setTimeout(() => $('#loader').classList.add('hidden'), 400); }

function minimizeBR(c){
  const sh = Array.isArray(c.shopHistory) ? c.shopHistory : [];
  const series = c.series || null;
  return {
    id:c.id, n:c.name || '???', t:(c.type && c.type.value) || 'other', td:(c.type && c.type.displayValue) || '',
    r:(c.rarity && c.rarity.value) || 'common', rd:(c.rarity && c.rarity.displayValue) || '',
    s: series ? series.value : null, sc: series && series.colors ? series.colors.slice(0,3).map(x => '#' + x.slice(0,6)) : null,
    set: c.set ? c.set.value : null, intro: c.introduction ? c.introduction.text : null,
    desc: c.description || '',
    img: c.images ? (c.images.smallIcon || c.images.icon) : null, big: c.images ? (c.images.icon || c.images.smallIcon) : null,
    sh: sh.length, first: sh[0] ? sh[0].slice(0,10) : null, last: sh.length ? sh[sh.length-1].slice(0,10) : null,
    added: c.added ? c.added.slice(0,10) : ''
  };
}
function minimizeTrack(t){
  return { id:t.id, n:(t.title || '???'), artist:t.artist || '', t:'jamtrack', td:'Jam Track', r:'rare', rd:'Jam Track',
    s:null, sc:null, set:null, intro:t.releaseYear ? 'Released ' + t.releaseYear : null, desc:t.artist ? 'by ' + t.artist : '',
    img:t.albumArt || null, big:t.albumArt || null, sh:1, first:null, last:null, added:t.added ? t.added.slice(0,10) : '' };
}

async function fetchJSON(url){
  const r = await fetch(url, {cache:'no-store'});
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
}

async function loadCatalog(force){
  try { await idb.open(); } catch {}
  const cached = await idb.get('catalog');
  meta = (await idb.get('meta')) || {};
  const fresh = cached && meta.fetched && (Date.now() - meta.fetched < CATALOG_MAX_AGE);
  if (cached && (fresh || !navigator.onLine) && !force) {
    setCatalog(cached); loader(100); return;
  }
  try {
    loader(15, 'Downloading every cosmetic (one-time, ~10 MB)…');
    const [br, tr] = await Promise.all([
      fetchJSON(API + '/v2/cosmetics/br'),
      fetchJSON(API + '/v2/cosmetics/tracks').catch(() => ({data:[]}))
    ]);
    loader(75, 'Sorting your loot…');
    const list = (br.data || []).map(minimizeBR).concat((tr.data || []).map(minimizeTrack));
    if (!list.length) throw new Error('empty');
    meta = {fetched: Date.now(), count: list.length};
    await idb.put('catalog', list); await idb.put('meta', meta);
    setCatalog(list); loader(100);
  } catch (e) {
    if (cached) { setCatalog(cached); toast('Offline — using saved cosmetics'); }
    else { loader(100, 'Couldn’t reach Fortnite-API. Check your connection and reopen.'); throw e; }
  }
}
function setCatalog(list){
  catalog = list; byId = new Map(list.map(i => [i.id, i]));
  for (const i of catalog) i.lc = (i.n + ' ' + (i.artist||'') + ' ' + (i.set||'')).toLowerCase();
}

/* Learn real Item Shop prices from today's shop (single-item entries only) */
async function learnShop(){
  try {
    const j = await fetchJSON(API + '/v2/shop');
    const entries = (j.data && j.data.entries) || [];
    let n = 0; const d = today();
    for (const e of entries) {
      const items = [...(e.brItems || []), ...(e.tracks || [])];
      const price = e.regularPrice || e.finalPrice;
      if (items.length === 1 && price > 0 && !e.bundle) { learned[items[0].id] = {vb:price, d}; n++; }
    }
    LS.set('learned', learned);
    meta.shop = d; meta.learnedToday = n;
    if (n) refreshAll();
  } catch {}
}

/* ---------- valuation ---------- */
function rarKey(i){ return i.s ? 'series' : (DEFAULT_TABLE.outfit[i.r] != null ? i.r : (['mythic','exotic','transcendent'].includes(i.r) ? 'legendary' : 'uncommon')); }
function estimate(i){ const row = settings.table[i.t]; return row ? (row[rarKey(i)] || 0) : 0; }
function priceOf(i){
  if (overrides[i.id] != null) return {vb:+overrides[i.id], src:'custom', label:'Your custom price'};
  if (learned[i.id]) return {vb:learned[i.id].vb, src:'shop', label:'Real Item Shop price (seen ' + learned[i.id].d + ')'};
  if (i.t === 'backpack' && !settings.countBundled) return {vb:0, src:'bundled', label:'Back Bling — usually bundled free (toggle in Settings)', est:estimate(i)};
  if (!i.sh && i.t !== 'jamtrack' && !settings.countNonShop) return {vb:0, src:'nonshop', label:'Never sold in the Item Shop (Battle Pass / event / free)', est:estimate(i)};
  if (i.t === 'jamtrack') return {vb:estimate(i), src:'estimate', label:'Standard Jam Track price'};
  return {vb:estimate(i), src:'estimate', label:'Estimate for ' + (i.s || i.rd || i.r) + ' ' + (TYPE_NAME[i.t] || i.td || i.t).replace(/s$/,'')};
}
function usdRate(){
  const p = settings.packs.filter(x => x.vb > 0 && x.usd > 0);
  if (!p.length) return 0.0072;
  const per = p.map(x => x.usd / x.vb);
  if (settings.rate === 'small') return per[p.indexOf(p.reduce((a,b) => a.vb < b.vb ? a : b))];
  if (settings.rate === 'avg') return per.reduce((a,b) => a+b, 0) / per.length;
  return Math.min(...per);
}
/* cheapest real pack combination covering `target` V-Bucks */
function cheapestPacks(target){
  const p = settings.packs.filter(x => x.vb > 0 && x.usd > 0).sort((a,b) => b.vb - a.vb);
  if (!target || !p.length) return {cost:0, combo:[]};
  if (p.length === 1) { const n = Math.ceil(target/p[0].vb); return {cost:n*p[0].usd, combo:[[p[0],n]]}; }
  let best = {cost:Infinity, combo:[]};
  const big = p[0], rest = p.slice(1);
  const maxBig = Math.ceil(target / big.vb);
  for (let nb = Math.max(0, maxBig - 3); nb <= maxBig; nb++) {
    const rem = Math.max(0, target - nb * big.vb);
    // brute force the smaller packs (bounded small counts)
    const rec = (idx, left, cost, combo) => {
      if (cost >= best.cost) return;
      if (left <= 0) { best = {cost, combo:combo.slice()}; return; }
      if (idx === rest.length - 1) { const n = Math.ceil(left / rest[idx].vb); const c = cost + n * rest[idx].usd;
        if (c < best.cost) best = {cost:c, combo:[...combo, [rest[idx], n]]}; return; }
      const lim = Math.min(8, Math.ceil(left / rest[idx].vb));
      for (let k = 0; k <= lim; k++) rec(idx+1, left - k*rest[idx].vb, cost + k*rest[idx].usd, k ? [...combo, [rest[idx], k]] : combo);
    };
    rec(0, rem, nb * big.usd, nb ? [[big, nb]] : []);
  }
  return best;
}
function totals(){
  let vb = 0, non = 0, count = 0; const src = {shop:0, estimate:0, custom:0, nonshop:0, bundled:0};
  for (const id of owned) { const i = byId.get(id); if (!i) continue; count++;
    const p = priceOf(i); vb += p.vb; src[p.src]++; if (!i.sh && i.t !== 'jamtrack') non++; }
  return {vb, non, count, src};
}

/* ---------- colors ---------- */
function rcol(i){
  if (i.sc && i.sc.length) { const a = i.sc[0], b = i.sc[1] || i.sc[0]; return {bg:`linear-gradient(180deg,${a},${b})`, c:a}; }
  const c = RAR_COL[i.r] || RAR_COL.common;
  return {bg:`radial-gradient(circle at 50% 30%,${c[0]},${c[1]} 85%)`, c:c[2]};
}

/* ---------- rendering ---------- */
function tileHTML(i, mode){
  const p = priceOf(i), col = rcol(i), o = owned.has(i.id);
  return `<div class="tile${o ? ' owned' : ''}" data-id="${esc(i.id)}" style="--rbg:${col.bg};--rc:${col.c}">
    ${i.img ? `<img loading="lazy" decoding="async" src="${esc(i.img)}" alt="" onerror="this.remove()">` : ''}
    <div class="pr${p.vb ? '' : ' zero'}"><i class="vb sm"></i>${p.vb ? fmt(p.vb) : (p.src === 'nonshop' ? 'BP' : '—')}</div>
    <div class="ck">✓</div>${mode === 'add' ? '<div class="info" data-info="1">i</div>' : ''}
    <div class="nm">${esc(i.n)}</div><div class="stripe"></div></div>`;
}
const rarRank = i => { const k = i.s ? 'series' : i.r; const x = ['series','transcendent','exotic','mythic','legendary','epic','rare','uncommon','common'].indexOf(k); return x < 0 ? 99 : x; };
function sorter(kind){
  switch (kind) {
    case 'value': return (a,b) => priceOf(b).vb - priceOf(a).vb || a.n.localeCompare(b.n);
    case 'rarity': return (a,b) => rarRank(a) - rarRank(b) || a.n.localeCompare(b.n);
    case 'name': return (a,b) => a.n.localeCompare(b.n);
    case 'type': return (a,b) => (a.t > b.t ? 1 : a.t < b.t ? -1 : 0) || priceOf(b).vb - priceOf(a).vb;
    default: return (a,b) => (b.added > a.added ? 1 : b.added < a.added ? -1 : 0);
  }
}

/* paginated grid */
function makeGrid(gridEl, sentinelEl, mode){
  const g = {items:[], shown:0};
  g.set = list => { g.items = list; g.shown = 0; gridEl.innerHTML = ''; g.more(); };
  g.more = () => { if (g.shown >= g.items.length) return;
    const slice = g.items.slice(g.shown, g.shown + PAGE); g.shown += slice.length;
    gridEl.insertAdjacentHTML('beforeend', slice.map(i => tileHTML(i, mode)).join('')); };
  new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) g.more(); }, {rootMargin:'600px'}).observe(sentinelEl);
  return g;
}
let lockerGrid, catGrid;
const ui = {lockerType:'all', catType:'all', catOwned:'all'};

function chipsHTML(sel, counts){
  const all = `<button type="button" class="chip${sel === 'all' ? ' on' : ''}" data-t="all">ALL${counts ? `<small>${counts.all||0}</small>` : ''}</button>`;
  return all + TYPES.filter(([k]) => !counts || counts[k]).map(([k, n]) =>
    `<button type="button" class="chip${sel === k ? ' on' : ''}" data-t="${k}">${n.toUpperCase()}${counts ? `<small>${counts[k]}</small>` : ''}</button>`).join('');
}

function renderLocker(){
  const q = $('#lockerSearch').value.trim().toLowerCase();
  const mine = [...owned].map(id => byId.get(id)).filter(Boolean);
  const counts = {all:mine.length}; mine.forEach(i => counts[i.t] = (counts[i.t] || 0) + 1);
  if (ui.lockerType !== 'all' && !counts[ui.lockerType]) ui.lockerType = 'all';
  $('#lockerChips').innerHTML = mine.length ? chipsHTML(ui.lockerType, counts) : '';
  const list = mine.filter(i => (ui.lockerType === 'all' || i.t === ui.lockerType) && (!q || i.lc.includes(q))).sort(sorter($('#lockerSort').value));
  lockerGrid.set(list);
  $('#lockerEmpty').classList.toggle('hidden', mine.length > 0);
  renderHero();
}
function renderCatalog(){
  const q = $('#catSearch').value.trim().toLowerCase();
  const list = catalog.filter(i => (ui.catType === 'all' || i.t === ui.catType)
    && (ui.catOwned === 'all' || (ui.catOwned === 'yes') === owned.has(i.id))
    && (!q || i.lc.includes(q))).sort(sorter($('#catSort').value));
  catGrid.set(list);
}
function renderHero(){
  const t = totals(), rate = usdRate(), money = t.vb * rate, buy = cheapestPacks(t.vb);
  animateNum($('#heroVb'), t.vb); $('#topVb span').textContent = fmt(t.vb);
  $('#heroUsd').textContent = usd(money);
  $('#heroCount').textContent = fmt(t.count);
  $('#heroNon').textContent = fmt(t.non);
  $('#heroBuy').textContent = buy.cost ? '$' + fmt(buy.cost) : '$0';
  const rl = {best:'best pack rate', avg:'average pack rate', small:'800-pack rate'}[settings.rate];
  $('#heroSub').textContent = t.count ? `Real-money value at ${rl} ($${(rate*1000).toFixed(2)} per 1,000 V-Bucks)` : 'Add items to start tracking';
  // history
  if (t.count) { history[today()] = t.vb; const keys = Object.keys(history).sort(); while (keys.length > 120) delete history[keys.shift()]; LS.set('history', history); }
  drawSpark();
}
let lastShown = 0;
function animateNum(el, to){
  const from = lastShown, start = performance.now(), dur = 600; lastShown = to;
  if (from === to) { el.textContent = fmt(to); return; }
  const step = now => { const k = Math.min(1, (now - start) / dur), e = 1 - Math.pow(1-k, 3);
    el.textContent = fmt(from + (to - from) * e); if (k < 1) requestAnimationFrame(step); };
  requestAnimationFrame(step);
}
function drawSpark(){
  const svg = $('#spark'), keys = Object.keys(history).sort().slice(-30);
  if (keys.length < 2) { svg.innerHTML = ''; svg.style.display = 'none'; return; }
  svg.style.display = 'block';
  const v = keys.map(k => history[k]), mn = Math.min(...v), mx = Math.max(...v), span = (mx - mn) || 1;
  const pts = v.map((y, x) => [x * 300 / (v.length - 1), 44 - (y - mn) / span * 38]);
  const d = pts.map((p, x) => (x ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' ');
  svg.innerHTML = `<defs><linearGradient id="sg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffe21f" stop-opacity=".45"/><stop offset="1" stop-color="#ffe21f" stop-opacity="0"/></linearGradient></defs>
    <path d="${d} L300 50 L0 50Z" fill="url(#sg)"/><path d="${d}" fill="none" stroke="#ffe21f" stroke-width="2" vector-effect="non-scaling-stroke"/>`;
}

function renderStats(){
  const mine = [...owned].map(id => byId.get(id)).filter(Boolean);
  const bars = (el, groups, colorFn) => {
    const arr = Object.entries(groups).filter(([,v]) => v.n).sort((a,b) => b[1].vb - a[1].vb || b[1].n - a[1].n);
    const mx = Math.max(1, ...arr.map(([,v]) => v.vb));
    el.innerHTML = arr.length ? arr.map(([k, v]) => { const c = colorFn(k);
      return `<div class="bar-row"><div class="lbl">${esc(v.label)} <small style="opacity:.6">${v.n}</small></div>
      <div class="trk"><div class="fill" style="width:${Math.max(2, v.vb / mx * 100)}%;--c1:${c[1]};--c2:${c[0]}"></div></div>
      <div class="val"><i class="vb sm"></i>${fmt(v.vb)}</div></div>`; }).join('') : '<div class="card-sub">No items yet.</div>';
  };
  const byT = {}, byR = {};
  for (const i of mine) { const p = priceOf(i).vb;
    (byT[i.t] ||= {vb:0, n:0, label:TYPE_NAME[i.t] || i.td || i.t}); byT[i.t].vb += p; byT[i.t].n++;
    const rk = i.s ? 's:' + i.s : i.r; (byR[rk] ||= {vb:0, n:0, label:i.s || i.rd || i.r, sc:i.sc}); byR[rk].vb += p; byR[rk].n++; }
  bars($('#statType'), byT, () => ['#4fe3ff', '#3d7bff']);
  bars($('#statRarity'), byR, k => { const g = byR[k]; if (g.sc) return [g.sc[0], g.sc[1] || g.sc[0]]; const c = RAR_COL[k] || RAR_COL.common; return [c[0], c[2]]; });
  const li = (i, rank, right) => { const col = rcol(i);
    return `<div class="li" data-id="${esc(i.id)}"><div class="rk">${rank}</div><div class="th" style="--rbg:${col.bg}">${i.img ? `<img loading="lazy" src="${esc(i.img)}" alt="">` : ''}</div>
    <div class="mid"><div class="t1">${esc(i.n)}</div><div class="t2">${esc(i.t === 'jamtrack' ? 'Jam Track' : (i.s || i.rd) + ' ' + (TYPE_NAME[i.t] || i.td).replace(/s$/, ''))}</div></div>${right}</div>`; };
  const top = mine.slice().sort(sorter('value')).slice(0, 10);
  $('#statTop').innerHTML = top.length ? top.map((i, x) => li(i, x + 1, `<div class="rv"><i class="vb sm"></i>${fmt(priceOf(i).vb)}</div>`)).join('') : '<div class="card-sub">No items yet.</div>';
  const now = Date.now();
  const rare = mine.filter(i => i.last).sort((a,b) => a.last.localeCompare(b.last)).slice(0, 8);
  $('#statRare').innerHTML = rare.length ? rare.map((i, x) => { const days = Math.floor((now - Date.parse(i.last)) / 864e5);
    return li(i, x + 1, `<div class="rv" style="flex-direction:column;align-items:flex-end;font-size:15px">${fmt(days)}<small style="font-size:10px;color:var(--muted)">DAYS GONE</small></div>`); }).join('')
    : '<div class="card-sub">Add shop items to see which are rarest.</div>';
  const t = totals();
  $('#statSrc').innerHTML = `<div><span>Real Item Shop prices</span><b>${t.src.shop}</b></div><div><span>Rarity estimates</span><b>${t.src.estimate}</b></div>
    <div><span>Your custom prices</span><b>${t.src.custom}</b></div><div><span>Non-shop items (counted as 0)</span><b>${t.src.nonshop}</b></div>
    <div><span>Bundled Back Blings (counted as 0)</span><b>${t.src.bundled}</b></div><div><span>Prices learned from the shop</span><b>${Object.keys(learned).length}</b></div>`;
}

/* ---------- detail sheet ---------- */
function openSheet(id){
  const i = byId.get(id); if (!i) return;
  const p = priceOf(i), col = rcol(i), o = owned.has(i.id), rate = usdRate();
  const setItems = i.set ? catalog.filter(x => x.set === i.set) : [];
  const setMissing = setItems.filter(x => !owned.has(x.id)).length;
  const shopLine = i.t === 'jamtrack' ? 'Jam Track' : i.sh
    ? `In the Item Shop <b>${fmt(i.sh)}×</b> · first <b>${i.first}</b> · last <b>${i.last}</b>`
    : '<b>Never sold in the Item Shop</b> — Battle Pass, event, promo or free item';
  const sh = $('#sheet');
  sh.innerHTML = `<div class="grab"></div>
    <div class="art" style="--rbg:${col.bg}">${i.big ? `<img src="${esc(i.big)}" alt="" onerror="this.remove()">` : ''}</div>
    <div class="body">
      <h2>${esc(i.n)}</h2>
      <div class="tags"><span class="tag r" style="--rc:${col.c}">${esc((i.s || i.rd || i.r).toUpperCase())}</span>
        ${i.t === 'jamtrack' ? '' : `<span class="tag">${esc((TYPE_NAME[i.t] || i.td || i.t).toUpperCase())}</span>`}
        ${i.set ? `<span class="tag">${esc(i.set.toUpperCase())} SET</span>` : ''}</div>
      ${i.desc ? `<div class="desc">${esc(i.desc)}</div>` : ''}
      <div class="valbox"><div class="v"><i class="vb big"></i>${fmt(p.vb)}</div>
        <div class="u">${usd(p.vb * rate)}<small>${esc(p.label)}</small></div></div>
      ${p.est != null && !p.vb ? `<div class="card-sub">Would be ≈ ${fmt(p.est)} V-Bucks at its rarity estimate.</div>` : ''}
      <div class="facts">${shopLine}${i.intro ? `<br>Introduced: <b>${esc(i.intro)}</b>` : ''}</div>
      <div class="ovr"><input type="number" inputmode="numeric" id="ovrIn" placeholder="Custom V-Bucks price" value="${overrides[i.id] ?? ''}">
        <button class="btn blue" type="button" id="ovrSave">SET</button>${overrides[i.id] != null ? '<button class="btn ghost" type="button" id="ovrClr">✕</button>' : ''}</div>
      <div class="acts">
        <button class="btn ${o ? 'red' : 'yellow'}" type="button" id="ownBtn">${o ? 'REMOVE FROM LOCKER' : 'ADD TO LOCKER'}</button>
        ${setItems.length > 1 && setMissing ? `<button class="btn blue" type="button" id="setBtn">OWN WHOLE ${esc(i.set.toUpperCase())} SET (+${setMissing})</button>` : ''}
        <button class="btn ghost" type="button" id="closeBtn">CLOSE</button>
      </div></div>`;
  $('#sheetBg').classList.remove('hidden'); sh.classList.remove('hidden'); sh.scrollTop = 0;
  $('#ownBtn').onclick = () => { toggleOwn(i.id); openSheet(i.id); };
  $('#closeBtn').onclick = closeSheet;
  $('#ovrSave').onclick = () => { const v = parseInt($('#ovrIn').value, 10);
    if (!Number.isFinite(v) || v < 0 || v > 100000) { toast('Enter 0 – 100,000'); return; }
    overrides[i.id] = v; LS.set('overrides', overrides); refreshAll(); openSheet(i.id); toast('Custom price saved'); };
  const clr = $('#ovrClr'); if (clr) clr.onclick = () => { delete overrides[i.id]; LS.set('overrides', overrides); refreshAll(); openSheet(i.id); };
  const sb = $('#setBtn'); if (sb) sb.onclick = () => { setItems.forEach(x => owned.add(x.id)); saveOwned(); refreshAll(); openSheet(i.id); toast(`Added ${setMissing} items from ${i.set}`); };
}
function closeSheet(){ $('#sheet').classList.add('hidden'); $('#sheetBg').classList.add('hidden'); }

/* ---------- actions ---------- */
function toggleOwn(id){
  const i = byId.get(id); if (!i) return;
  if (owned.has(id)) { owned.delete(id); toast('Removed ' + i.n); } else { owned.add(id); toast('+' + fmt(priceOf(i).vb) + ' V-Bucks · ' + i.n); }
  saveOwned();
  // update tiles in place
  $$(`.tile[data-id="${CSS.escape(id)}"]`).forEach(el => { el.classList.toggle('owned', owned.has(id)); el.classList.remove('pop'); void el.offsetWidth; el.classList.add('pop'); });
  renderHero(); dirty.locker = true; dirty.stats = true;
}
const dirty = {locker:true, add:true, stats:true};
function refreshAll(){ dirty.locker = dirty.add = dirty.stats = true; renderView(current); renderHero(); }
let current = 'locker';
function renderView(v){
  if (v === 'locker' && dirty.locker) { renderLocker(); dirty.locker = false; }
  if (v === 'add' && dirty.add) { renderCatalog(); dirty.add = false; }
  if (v === 'stats') { renderStats(); dirty.stats = false; }
  if (v === 'settings') renderSettings();
}
function go(v){
  current = v;
  $$('.view').forEach(s => s.classList.toggle('active', s.id === 'view-' + v));
  $$('.tab').forEach(t => t.classList.toggle('on', t.dataset.view === v));
  renderView(v); window.scrollTo(0, 0);
}

let toastT;
function toast(msg){ const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 1600); }

/* ---------- settings ---------- */
function renderSettings(){
  $$('#rateSeg button').forEach(b => b.classList.toggle('on', b.dataset.v === settings.rate));
  $('#packEditor').innerHTML = settings.packs.map((p, x) => `<div class="pack"><label>V-BUCKS</label><input type="number" inputmode="numeric" data-p="${x}" data-k="vb" value="${p.vb}">
    <label>USD PRICE</label><input type="number" inputmode="decimal" step="0.01" data-p="${x}" data-k="usd" value="${p.usd}"></div>`).join('');
  $('#optNonShop').checked = settings.countNonShop; $('#optBundled').checked = settings.countBundled;
  const d = meta.fetched ? new Date(meta.fetched).toLocaleString() : 'never';
  $('#dataInfo').textContent = `${fmt(catalog.length)} cosmetics · updated ${d} · ${fmt(Object.keys(learned).length)} real shop prices learned`;
  if (!$('#bulkType').dataset.filled) { $('#bulkType').insertAdjacentHTML('beforeend', TYPES.map(([k, n]) => `<option value="${k}">${n} only</option>`).join('')); $('#bulkType').dataset.filled = 1; }
}
function renderTableEditor(){
  const cols = ['uncommon','rare','epic','legendary','series'];
  const rows = TYPES.map(([k, n]) => `<tr><td>${n.toUpperCase()}</td>${cols.map(c => `<td><input type="number" inputmode="numeric" data-tt="${k}" data-tc="${c}" value="${settings.table[k] ? settings.table[k][c] : 0}"></td>`).join('')}</tr>`).join('');
  $('#tableEditor').innerHTML = `<table><tr><th></th>${cols.map(c => `<th>${c.toUpperCase()}</th>`).join('')}</tr>${rows}</table>
    <button class="btn ghost wide" type="button" id="tableReset">RESET TO DEFAULTS</button>`;
  $('#tableReset').onclick = () => { settings.table = JSON.parse(JSON.stringify(DEFAULT_TABLE)); saveSettings(); renderTableEditor(); toast('Estimates reset'); };
}
function saveSettings(){ LS.set('settings', settings); refreshAll(); }

function bulkAdd(){
  const raw = $('#bulkText').value; const type = $('#bulkType').value;
  const names = raw.split(/[\n,;]+/).map(s => s.trim()).filter(Boolean);
  if (!names.length) { $('#bulkResult').textContent = 'Paste some item names first.'; return; }
  const idx = new Map();
  for (const i of catalog) { if (type && i.t !== type) continue; const k = i.n.toLowerCase(); (idx.get(k) || idx.set(k, []).get(k)).push(i); }
  let added = 0; const miss = [];
  for (const n of names) { const hits = idx.get(n.toLowerCase());
    if (!hits) { miss.push(n); continue; }
    // prefer the outfit when a name matches several types and no type chosen
    const pick = type ? hits : (hits.filter(h => h.t === 'outfit').length ? hits.filter(h => h.t === 'outfit') : hits);
    pick.forEach(h => { if (!owned.has(h.id)) { owned.add(h.id); added++; } }); }
  saveOwned(); refreshAll();
  $('#bulkResult').innerHTML = `Added <b>${added}</b> item(s).` + (miss.length ? ` Not found: ${esc(miss.slice(0, 15).join(', '))}${miss.length > 15 ? '…' : ''}` : '');
}
async function exportData(){
  const data = JSON.stringify({app:'LockerValue', v:1, date:today(), owned:[...owned], overrides, settings, history}, null, 1);
  const file = new File([data], `locker-value-${today()}.json`, {type:'application/json'});
  if (navigator.canShare && navigator.canShare({files:[file]})) { try { await navigator.share({files:[file], title:'Locker Value backup'}); return; } catch (e) { if (e.name === 'AbortError') return; } }
  const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = file.name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
function importData(f){
  const r = new FileReader();
  r.onload = () => { try { const j = JSON.parse(r.result); if (!Array.isArray(j.owned)) throw 0;
      owned = new Set(j.owned); overrides = j.overrides || {}; if (j.settings) settings = Object.assign(settings, j.settings); if (j.history) history = j.history;
      saveOwned(); LS.set('overrides', overrides); LS.set('settings', settings); LS.set('history', history); refreshAll(); toast(`Imported ${owned.size} items`);
    } catch { toast('That file isn’t a Locker Value backup'); } };
  r.readAsText(f);
}

/* ---------- events ---------- */
function bind(){
  $$('.tab').forEach(t => t.addEventListener('click', () => go(t.dataset.view)));
  document.addEventListener('click', e => { const g = e.target.closest('[data-goto]'); if (g) go(g.dataset.goto); });
  // grids
  $('#lockerGrid').addEventListener('click', e => { const t = e.target.closest('.tile'); if (t) openSheet(t.dataset.id); });
  $('#catGrid').addEventListener('click', e => { const t = e.target.closest('.tile'); if (!t) return;
    if (e.target.closest('[data-info]')) openSheet(t.dataset.id); else toggleOwn(t.dataset.id); });
  ['#statTop', '#statRare'].forEach(s => $(s).addEventListener('click', e => { const l = e.target.closest('.li'); if (l) openSheet(l.dataset.id); }));
  $('#sheetBg').addEventListener('click', closeSheet);
  // filters
  let st;
  $('#lockerSearch').addEventListener('input', () => { clearTimeout(st); st = setTimeout(renderLocker, 150); });
  $('#catSearch').addEventListener('input', () => { clearTimeout(st); st = setTimeout(renderCatalog, 200); });
  $('#lockerSort').addEventListener('change', renderLocker);
  $('#catSort').addEventListener('change', renderCatalog);
  $('#lockerChips').addEventListener('click', e => { const c = e.target.closest('.chip'); if (!c) return; ui.lockerType = c.dataset.t; renderLocker(); });
  $('#catChips').addEventListener('click', e => { const c = e.target.closest('.chip'); if (!c) return; ui.catType = c.dataset.t;
    $$('#catChips .chip').forEach(x => x.classList.toggle('on', x === c)); renderCatalog(); });
  $('#catOwnedSeg').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; ui.catOwned = b.dataset.v;
    $$('#catOwnedSeg button').forEach(x => x.classList.toggle('on', x === b)); renderCatalog(); });
  // settings
  $('#rateSeg').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; settings.rate = b.dataset.v; saveSettings(); renderSettings(); });
  $('#packEditor').addEventListener('change', e => { const x = e.target.dataset.p, k = e.target.dataset.k; if (x == null) return;
    const v = parseFloat(e.target.value); if (!Number.isFinite(v) || v <= 0) { toast('Enter a positive number'); renderSettings(); return; }
    settings.packs = settings.packs.map((p, i) => i == x ? {...p, [k]: k === 'vb' ? Math.round(v) : v} : p); saveSettings(); toast('Pack prices updated'); });
  $('#optNonShop').addEventListener('change', e => { settings.countNonShop = e.target.checked; saveSettings(); });
  $('#optBundled').addEventListener('change', e => { settings.countBundled = e.target.checked; saveSettings(); });
  $('#editTableBtn').addEventListener('click', () => { const te = $('#tableEditor'); te.classList.toggle('hidden'); if (!te.classList.contains('hidden')) renderTableEditor(); });
  $('#tableEditor').addEventListener('change', e => { const k = e.target.dataset.tt, c = e.target.dataset.tc; if (!k) return;
    const v = parseInt(e.target.value, 10); if (!Number.isFinite(v) || v < 0) { e.target.value = settings.table[k][c]; return; }
    settings.table[k] = {...settings.table[k], [c]: v}; if (c === 'uncommon') settings.table[k].common = v; saveSettings(); });
  $('#bulkBtn').addEventListener('click', bulkAdd);
  $('#exportBtn').addEventListener('click', exportData);
  $('#importFile').addEventListener('change', e => { if (e.target.files[0]) importData(e.target.files[0]); e.target.value = ''; });
  $('#refreshBtn').addEventListener('click', async () => { $('#loader').classList.remove('hidden', 'out'); loader(5, 'Refreshing cosmetics…');
    try { await loadCatalog(true); await learnShop(); refreshAll(); toast('Cosmetics updated'); } catch { toast('Refresh failed'); } hideLoader(); });
  $('#resetBtn').addEventListener('click', () => { if (!confirm('Remove every item from your locker? (Settings stay.)')) return;
    owned.clear(); saveOwned(); history = {}; LS.set('history', history); lastShown = 0; refreshAll(); toast('Locker cleared'); });
  $('#shareBtn').addEventListener('click', async () => { const t = totals(), m = t.vb * usdRate();
    const text = `My Fortnite locker: ${fmt(t.count)} items worth ${fmt(t.vb)} V-Bucks (≈ ${usd(m)}) 💰`;
    try { if (navigator.share) await navigator.share({text}); else { await navigator.clipboard.writeText(text); toast('Copied to clipboard'); } } catch {} });
}

/* ---------- boot ---------- */
async function boot(){
  lockerGrid = makeGrid($('#lockerGrid'), $('#lockerSentinel'), 'locker');
  catGrid = makeGrid($('#catGrid'), $('#catSentinel'), 'add');
  $('#catChips').innerHTML = chipsHTML('all');
  bind();
  try { await loadCatalog(false); } catch { return; }
  hideLoader();
  go('locker');
  learnShop();
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(() => {});
}
window.__LV = {priceOf, cheapestPacks, totals, usdRate, get catalog(){ return catalog; }, owned:() => owned};
boot();
})();
