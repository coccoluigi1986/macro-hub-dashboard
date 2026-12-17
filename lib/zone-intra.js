// BOZZA — ZONE DI OFFERTA (supply) E DI DOMANDA (demand) INTRADAY, SOLO da candele reali di Yahoo Finance a 5 minuti, 15 minuti o 1 ora (per scalping e intraday).
// Stessa idea delle zone giornaliere di lib/cycle.js (calcolaZone), ma sulle candele brevi e con soglie che si adattano al movimento tipico DI UN GIORNO di ogni asset:
//   • un "livello" è un prezzo dove il prezzo ha già reagito davvero: massimo o minimo "di swing" (il più alto/basso delle K candele prima e dopo) da cui il prezzo si è poi allontanato
//     di almeno 1,5×ATR (della candela) entro N candele. 1 reazione = 1 punto, 2 = 2, 3 o più = 3; le reazioni contano solo se distanziate di almeno `gap` candele (un'oscillazione sola non è due prove)
//   • +1 se è il massimo o il minimo del periodo, o il massimo/minimo di IERI (riferimenti che tutti gli intraday guardano)
//   • +1 se è un numero tondo (passo = il più piccolo tra 1, 5, 10 × 10^k che sia almeno 0,35× il movimento medio di un giorno, così restano pochi e davvero "tondi")
//   • +1 se la reazione è recente (ultime 24 ore)
//   Da 1 a 5 pallini. I livelli vicini (entro 0,8×ATR della candela) si fondono in una sola zona; si considerano solo quelli entro 1,3× il movimento medio di un giorno dal prezzo.
// Il lato (offerta sopra il prezzo / domanda sotto) lo decide il browser col prezzo in tempo reale. Gli indici sono quelli "cash" (candele solo nell'orario di borsa USA).
// (ASSETS di lib/cycle.js si legge dentro le funzioni: cycle.js a sua volta usa questo file per le conferme a 15 minuti, e un require in cima sarebbe circolare)

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
// finestra = quanti giorni di candele; K = candele per lato per riconoscere un massimo/minimo di swing; fwd = candele entro cui il prezzo deve allontanarsi; gap = distanza minima tra due reazioni
const TF = {
  m5: { iv: '5m', giorni: 10, ms: 300e3, K: 8, fwd: 12, gap: 12, lab: '5 minuti' },
  m15: { iv: '15m', giorni: 25, ms: 900e3, K: 6, fwd: 8, gap: 8, lab: '15 minuti' },
  h1: { iv: '1h', giorni: 90, ms: 3600e3, K: 5, fwd: 8, gap: 6, lab: '1 ora' },
};
const DEP = 1.5, FUSIONE = 0.8, RAGGIO_GIORNI = 1.3, TONDO_GIORNI = 0.35;

async function barsIntra(sym, tf, minimo = 120) {
  const now = Math.floor(Date.now() / 1000), url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?period1=${now - tf.giorni * 86400}&period2=${now + 3600}&interval=${tf.iv}`;
  let res;
  for (let i = 0; i < 3; i++) {
    res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(9000) });
    if (res.status !== 429 && res.status < 500) break;
    await new Promise((r) => setTimeout(r, 600 * (i + 1)));
  }
  if (!res.ok) throw new Error(`Yahoo ${res.status} per ${sym}`);
  const r = (await res.json()).chart.result[0], q = r.indicators.quote[0], out = [];
  (r.timestamp || []).forEach((t, i) => { if (q.close[i] != null && q.high[i] != null && q.low[i] != null) out.push({ t, d: new Date(t * 1000).toISOString().slice(0, 10), o: q.open && q.open[i] != null ? q.open[i] : q.close[i], h: q.high[i], l: q.low[i], c: q.close[i] }); });
  if (out.length && out[out.length - 1].t * 1000 + tf.ms > Date.now()) out.pop();   // l'ultima candela, se ancora in formazione, non conta
  if (out.length < minimo) throw new Error(`candele troppo poche per ${sym} (${out.length})`);
  return out;
}

function atrBars(b, n = 14) {
  const tr = b.map((x, i) => (i === 0 ? x.h - x.l : Math.max(x.h - x.l, Math.abs(x.h - b[i - 1].c), Math.abs(x.l - b[i - 1].c))));
  let a = tr.slice(1, n + 1).reduce((x, y) => x + y, 0) / n;
  for (let i = n + 1; i < tr.length; i++) a = (a * (n - 1) + tr[i]) / n;
  return a;
}
function passoTondo(minimo) { const e = Math.floor(Math.log10(minimo)); for (const m of [1, 5, 10]) { const s = m * Math.pow(10, e); if (s >= minimo * 0.9999) return s; } return 10 * Math.pow(10, e); }

function calcolaZoneIntra(b, tf) {
  const n = b.length, P = b[n - 1].c, A = atrBars(b), oggi = new Date().toISOString().slice(0, 10);
  // movimento medio di un giorno (massimo − minimo) e livelli di ieri, dalle stesse candele
  const per = {}; b.forEach((x) => { const g = per[x.d] || (per[x.d] = { h: -Infinity, l: Infinity }); g.h = Math.max(g.h, x.h); g.l = Math.min(g.l, x.l); });
  const date = Object.keys(per).sort(), ultima = date[date.length - 1], complete = date.filter((d) => d !== oggi);
  const rd = complete.slice(-10).map((d) => per[d].h - per[d].l), Ad = rd.length >= 3 ? rd.reduce((x, y) => x + y, 0) / rd.length : A * 30;
  const ieri = ultima === oggi ? date[date.length - 2] : ultima, PDH = ieri ? per[ieri].h : null, PDL = ieri ? per[ieri].l : null;
  const hi = Math.max(...b.map((x) => x.h)), lo = Math.min(...b.map((x) => x.l));
  const dep = Math.max(DEP * A, 0.08 * Ad), fus = Math.max(FUSIONE * A, 0.07 * Ad), raggio = Math.min(RAGGIO_GIORNI * Ad, 0.10 * P), t24 = b[n - 1].t - 86400;
  const cand = [];
  for (let i = tf.K; i < n - tf.K; i++) {
    let isH = true, isL = true;
    for (let j = i - tf.K; j <= i + tf.K && (isH || isL); j++) {
      if (j === i) continue;
      if (j < i ? b[j].h > b[i].h : b[j].h >= b[i].h) isH = false;
      if (j < i ? b[j].l < b[i].l : b[j].l <= b[i].l) isL = false;
    }
    const fw = b.slice(i + 1, i + 1 + tf.fwd);
    if (isH && Math.min(...fw.map((x) => x.l)) <= b[i].h - dep) cand.push({ p: b[i].h, t: 'sw', i });
    if (isL && Math.max(...fw.map((x) => x.h)) >= b[i].l + dep) cand.push({ p: b[i].l, t: 'sw', i });
  }
  cand.push({ p: hi, t: 'hp' }, { p: lo, t: 'lp' });
  if (PDH != null) cand.push({ p: PDH, t: 'ph' }, { p: PDL, t: 'pl' });
  const passo = passoTondo(TONDO_GIORNI * Ad);
  for (let r = Math.ceil((P - raggio) / passo) * passo; r <= P + raggio; r += passo) cand.push({ p: +r.toFixed(8), t: 'rd' });
  cand.sort((x, y) => x.p - y.p);
  const cl = []; let cur = null;
  for (const c of cand) { if (cur && c.p - cur[0].p <= fus) cur.push(c); else { cur = [c]; cl.push(cur); } }
  const out = [], dec = P >= 1000 ? 1 : P >= 100 ? 2 : P >= 10 ? 3 : 5;
  for (const g of cl) {
    const sw = g.filter((x) => x.t === 'sw'), ext = g.find((x) => x.t === 'hp' || x.t === 'lp' || x.t === 'ph' || x.t === 'pl'), rd = g.find((x) => x.t === 'rd');
    const ev = []; sw.map((x) => x.i).sort((x, y) => x - y).forEach((i) => { if (!ev.length || i - ev[ev.length - 1] >= tf.gap) ev.push(i); });
    const nR = ev.length, rc = sw.some((x) => b[x.i].t >= t24) ? 1 : 0;
    const pts = nR || ext ? (nR >= 3 ? 3 : nR) + (ext ? 1 : 0) + (rd ? 1 : 0) + rc : 1;
    const real = g.filter((x) => x.t !== 'rd'), base = real.length ? real : g, p = base.reduce((s, x) => s + x.p, 0) / base.length;
    if (Math.abs(p - P) > raggio) continue;
    out.push({ p: +p.toFixed(dec), s: Math.min(5, Math.max(1, pts)), n: nR, x: ext ? ext.t : 0, r: rd ? 1 : 0, rc: nR ? rc : 0 });
  }
  return { zones: out, price: P, ad: +Ad.toFixed(dec), at: new Date(b[n - 1].t * 1000).toISOString(), bars: n };
}

async function getZoneIntra(tfKey) {
  const tf = TF[tfKey]; if (!tf) throw new Error('intervallo non valido');
  const { ASSETS } = require('./cycle');
  const errors = [], assets = {}, coda = ASSETS.slice();
  await Promise.all(Array.from({ length: 7 }, async () => {
    while (coda.length) {
      const a = coda.shift();
      try { assets[a.key] = calcolaZoneIntra(await barsIntra(a.sym, tf), tf); } catch (e) { errors.push(`${a.key}: ${e.message}`); }
    }
  }));
  return { generatedAt: new Date().toISOString(), tf: tfKey, label: tf.lab, assets, errors };
}

// ===================== LE CINQUE CONFERME A 15 MINUTI (per scalping e intraday) =====================
// Cinque letture dell'asset stesso su candele reali a 15 minuti (Yahoo Finance), uguali per tutti gli asset ma con soglie che si adattano a ognuno: l'unità di misura è l'ATR a 15 minuti
// (la grandezza media di una candela di QUELL'asset). Si usa solo l'ultima candela CHIUSA, così la lettura cambia al massimo ogni 15 minuti ed è uguale per tutti.
// Ogni conferma vale +1 (rialzista), −1 (ribassista) o 0 (neutra; soglie piccole, quindi le letture neutre sono poche). Nessun volume: per forex, indici e rendimenti non esiste.
const CASH = new Set(['sp500', 'nasdaq', 'dow', 'russell']);
const MIN_CANDELE = 4;                    // una giornata ha senso da almeno 4 candele (1 ora); prima si guarda alla giornata precedente
const itN = (x, d) => Number(x).toFixed(d).replace('.', ',');
const itV = (x, d) => (x >= 0 ? '+' : '−') + itN(Math.abs(x), d);
const sogliaA = (x, th) => (x >= th ? 1 : x <= -th ? -1 : 0);
function emaSerie(c, n) { const k = 2 / (n + 1); let e = c.slice(0, n).reduce((x, y) => x + y, 0) / n; for (let i = n; i < c.length; i++) e = c[i] * k + e * (1 - k); return e; }
function confermeIntra(b, key) {
  const n = b.length, P = b[n - 1].c, A = atrBars(b), yld = key === 'us10y';
  const date = []; b.forEach((x) => { if (date[date.length - 1] !== x.d) date.push(x.d); });
  let k = date.length - 1; const presto = b.filter((x) => x.d === date[k]).length < MIN_CANDELE && k > 0; if (presto) k--;
  const ref = b.filter((x) => x.d >= date[k]), O = ref[0].o, ieri = k > 0 ? b.filter((x) => x.d === date[k - 1]) : [];
  const ult = !presto && date[k] !== new Date().toISOString().slice(0, 10);   // il mercato oggi non ha ancora candele (indici prima di Wall Street, weekend): si legge l'ultima seduta
  const da = presto ? 'da ieri' : ult ? "nell'ultima seduta" : 'da inizio giornata', gp = ult ? 'del giorno prima' : 'di ieri', apertura = CASH.has(key) ? 'quella di Wall Street, le 15:30 in Italia' : 'quella delle 00:00 UTC, cioè le 01:00 o le 02:00 in Italia';
  const mov = (d, pc) => yld ? itV(d * 100, 1) + ' pb' : itV(pc, 2) + '%';
  const out = [];
  // 1) dall'apertura di oggi
  out.push({ id: 'apertura', label: 'Apertura di oggi', v: sogliaA((P - O) / A, 0.5), value: mov(P - O, (P / O - 1) * 100) + ' ' + da,
    rule: `Confronta il prezzo con l'apertura di oggi (${apertura}; se la giornata è appena iniziata, con quella di ieri). Sopra di almeno mezzo ATR (mezza candela media a 15 minuti) = rialzista, sotto di altrettanto = ribassista, in mezzo = neutro. Si usa l'ultima candela a 15 minuti chiusa.` });
  // 2) prezzo medio di oggi (come il VWAP, ma senza pesare i volumi)
  const tp = ref.reduce((s, x) => s + (x.h + x.l + x.c) / 3, 0) / ref.length;
  out.push({ id: 'medio', label: 'Prezzo medio di oggi', v: sogliaA((P - tp) / A, 0.25), value: (yld ? itN(Math.abs(P - tp) * 100, 1) + ' pb' : itN(Math.abs((P / tp - 1) * 100), 2) + '%') + (P >= tp ? ' sopra' : ' sotto') + ' la media ' + (presto ? 'di ieri e oggi' : ult ? "dell'ultima seduta" : 'di oggi'),
    rule: "Media dei prezzi di oggi (di ogni candela a 15 minuti: massimo, minimo e chiusura). È la versione semplice del VWAP, senza pesare i volumi, che per forex, indici e rendimenti non esistono. Prezzo sopra la media di almeno un quarto di ATR = rialzista, sotto = ribassista, vicino = neutro." });
  // 3) medie a 15 minuti
  const cl = b.map((x) => x.c), e20 = emaSerie(cl, 20), e50 = emaSerie(cl, 50), su = e20 > e50 && P > e50, giu = e20 < e50 && P < e50;
  out.push({ id: 'medie', label: 'Medie a 15 minuti', v: su ? 1 : giu ? -1 : 0, value: 'media 20 ' + (e20 > e50 ? 'sopra' : 'sotto') + ' la 50 · prezzo ' + (P > e50 ? 'sopra' : 'sotto') + ' la 50',
    rule: 'Due medie mobili esponenziali sulle candele a 15 minuti: veloce (20) e lenta (50). Rialzista se la veloce sta sopra la lenta e il prezzo è sopra la lenta; ribassista se è tutto al contrario; negli altri casi i segnali sono in contrasto = neutro.' });
  // 4) spinta delle ultime 2 ore
  const d2 = P - b[Math.max(0, n - 9)].c;
  out.push({ id: 'spinta', label: 'Ultime 2 ore', v: sogliaA(d2 / A, 0.5), value: mov(d2, (P / b[Math.max(0, n - 9)].c - 1) * 100) + ' in 2 ore',
    rule: "Variazione del prezzo nelle ultime 8 candele a 15 minuti (2 ore). Almeno mezzo ATR verso l'alto = rialzista, verso il basso = ribassista, in mezzo = neutro." });
  // 5) rispetto a ieri
  if (ieri.length >= 10) {
    const H = Math.max(...ieri.map((x) => x.h)), L = Math.min(...ieri.map((x) => x.l)), C = ieri[ieri.length - 1].c, pv = (H + L + C) / 3;
    const v = P > H ? 1 : P < L ? -1 : sogliaA((P - pv) / A, 0.25);
    out.push({ id: 'ieri', label: 'Rispetto a ieri', v, value: P > H ? 'sopra il massimo ' + gp : P < L ? 'sotto il minimo ' + gp : 'dentro il range ' + gp + ', ' + (v > 0 ? 'sopra' : v < 0 ? 'sotto' : 'sul') + ' il pivot',
      rule: 'Dove si trova il prezzo rispetto a ieri. Sopra il massimo di ieri = rialzista, sotto il minimo di ieri = ribassista. Dentro il range di ieri conta il pivot (la media di massimo, minimo e chiusura di ieri): sopra di almeno un quarto di ATR = rialzista, sotto = ribassista, vicino = neutro.' });
  } else out.push({ id: 'ieri', label: 'Rispetto a ieri', v: 0, nd: 1, value: 'dato non disponibile', rule: 'Serve la giornata precedente a 15 minuti.' });
  return { conf: out, at: new Date(b[n - 1].t * 1000).toISOString() };
}
// scarica le candele a 15 minuti degli ultimi giorni per tutti gli asset (servono per le conferme: EMA 50 e la giornata di ieri); un asset che non risponde resta senza (il Monitor ripiega sui controlli giornalieri)
async function scaricaConferme(assets) {
  const tf = Object.assign({}, TF.m15, { giorni: 8 }), out = {}, coda = assets.slice();
  await Promise.all(Array.from({ length: 7 }, async () => { while (coda.length) { const a = coda.shift(); try { out[a.key] = confermeIntra(await barsIntra(a.sym, tf, 60), a.key); } catch (e) { /* nessuna conferma intraday per questo asset */ } } }));
  return out;
}

module.exports = { getZoneIntra, calcolaZoneIntra, barsIntra, confermeIntra, scaricaConferme, TF };
