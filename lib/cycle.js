// BOZZA — "Ciclo di mercato" di ogni asset, calcolato SOLO da prezzi giornalieri reali (Yahoo Finance) con regole oggettive e scritte (poi diventa lib/cycle.js).
//
// FASE DEL CICLO (le quattro fasi classiche: accumulazione → rialzo → distribuzione → ribasso), da tre fatti misurabili:
//   prezzo sopra/sotto la media a 200 giorni · prezzo sopra/sotto la media a 50 giorni · media a 50 giorni in salita/discesa (rispetto a 20 giorni prima)
//   • RIALZO         prezzo sopra la 200 e sopra la 50, con la 50 in salita
//   • DISTRIBUZIONE  prezzo ancora sopra la 200 ma il rialzo perde forza (sotto la 50 o con la 50 che non sale più)
//   • RIBASSO        prezzo sotto la 200 e sotto la 50, con la 50 in discesa
//   • ACCUMULAZIONE  prezzo ancora sotto la 200 ma il ribasso si ferma (sopra la 50 o con la 50 che non scende più)
// POSIZIONE sul ciclo (0–100, le quattro zone della barra): dentro la fase, quanto è avanzato il prezzo —
//   accumulazione: dal minimo di 52 settimane verso la media a 200 · rialzo: distanza sopra la 200 rispetto a una "distanza normale" per quell'asset (dalla sua volatilità)
//   distribuzione: calo dal massimo di 52 settimane verso la media a 200 · ribasso: discesa dalla 200 verso il minimo di 52 settimane
// CONFERME: cinque controlli indipendenti, ognuno +1 (a favore del rialzo), 0 (neutro) o −1 (a favore del ribasso):
//   trend di fondo (prezzo vs media 200) · trend medio (prezzo vs 50 e inclinazione) · momentum (RSI a 14 giorni) · slancio a 3 mesi (in rapporto alla volatilità) · posizione nel range annuale
// ZONE DI OFFERTA E DI DOMANDA: livelli dove il prezzo ha già reagito (vedi calcolaZone più sotto), con una forza da 1 a 5 pallini.
// Non è un consiglio d'investimento: è una lettura oggettiva dei prezzi, da usare come filtro insieme al resto.

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

const ASSETS = [
  { key: 'sp500', name: 'S&P 500', sym: '^GSPC', grp: 'Indici', cot: 'sp500', rt: 'sp500', mi: 'S&P 500' },
  { key: 'nasdaq', name: 'Nasdaq 100', sym: '^NDX', grp: 'Indici', cot: 'nasdaq', rt: 'nasdaq', mi: 'Nasdaq 100' },
  { key: 'dow', name: 'Dow Jones', sym: '^DJI', grp: 'Indici', cot: 'dow', mi: 'Dow Jones' },
  { key: 'russell', name: 'Russell 2000', sym: '^RUT', grp: 'Indici', cot: 'russell' },
  { key: 'gold', name: 'Oro', sym: 'GC=F', grp: 'Materie prime', cot: 'gold', rt: 'gold', mi: 'Gold Futures' },
  { key: 'silver', name: 'Argento', sym: 'SI=F', grp: 'Materie prime', cot: 'silver', rt: 'silver', mi: 'Silver Futures' },
  { key: 'wti', name: 'Petrolio WTI', sym: 'CL=F', grp: 'Materie prime', cot: 'wti', mi: 'WTI Crude Oil' },
  { key: 'brent', name: 'Brent', sym: 'BZ=F', grp: 'Materie prime', cot: 'brent' },
  { key: 'eurusd', name: 'EUR/USD', sym: 'EURUSD=X', grp: 'Valute', cot: 'eur', rt: 'eurusd', mi: 'EUR/USD' },
  { key: 'gbpusd', name: 'GBP/USD', sym: 'GBPUSD=X', grp: 'Valute', cot: 'gbp', rt: 'gbpusd', mi: 'GBP/USD' },
  { key: 'usdjpy', name: 'USD/JPY', sym: 'JPY=X', grp: 'Valute' },
  { key: 'dxy', name: 'Dollaro (DXY)', sym: 'DX-Y.NYB', grp: 'Valute', cot: 'dxy', rt: 'dxy', mi: 'DXY' },
  { key: 'us10y', name: 'Rendimento US 10Y', sym: '^TNX', grp: 'Tassi', mi: 'US 10Y Yield' },
  { key: 'btc', name: 'Bitcoin', sym: 'BTC-USD', grp: 'Crypto', cot: 'bitcoin' },
];
const PHASE = { acc: 'Accumulazione', up: 'Rialzo', dist: 'Distribuzione', down: 'Ribasso' };
const ZONE = { acc: 0, up: 25, dist: 50, down: 75 };

async function bars(sym, corto) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?range=1y&interval=1d`;
  let res;
  for (let i = 0; i < 3; i++) {
    res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(9000) });
    if (res.status !== 429 && res.status < 500) break;
    await new Promise((r) => setTimeout(r, 600 * (i + 1)));
  }
  if (!res.ok) throw new Error(`Yahoo ${res.status} per ${sym}`);
  const r = (await res.json()).chart.result[0], q = r.indicators.quote[0], out = [];
  r.timestamp.forEach((t, i) => { if (q.close[i] != null && q.high[i] != null && q.low[i] != null) out.push({ d: new Date(t * 1000).toISOString().slice(0, 10), o: q.open && q.open[i] != null ? q.open[i] : q.close[i], c: q.close[i], h: q.high[i], l: q.low[i] }); });
  if (out.length < (corto ? 100 : 215)) throw new Error(`storico troppo corto per ${sym} (${out.length} giorni)`);
  return out;
}

const sma = (a, n, end = a.length) => { let s = 0; for (let i = end - n; i < end; i++) s += a[i]; return s / n; };
const std = (a) => { const m = a.reduce((x, y) => x + y, 0) / a.length; return Math.sqrt(a.reduce((x, y) => x + (y - m) * (y - m), 0) / (a.length - 1)); };
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const r1 = (x) => Math.round(x * 10) / 10;
function rsi(c, n = 14) {
  let g = 0, l = 0;
  for (let i = 1; i <= n; i++) { const d = c[i] - c[i - 1]; if (d >= 0) g += d; else l -= d; }
  g /= n; l /= n;
  for (let i = n + 1; i < c.length; i++) { const d = c[i] - c[i - 1]; g = (g * (n - 1) + Math.max(d, 0)) / n; l = (l * (n - 1) + Math.max(-d, 0)) / n; }
  return l === 0 ? 100 : 100 - 100 / (1 + g / l);
}
function atr(b, n = 14) {
  const tr = b.map((x, i) => (i === 0 ? x.h - x.l : Math.max(x.h - x.l, Math.abs(x.h - b[i - 1].c), Math.abs(x.l - b[i - 1].c))));
  let a = tr.slice(1, n + 1).reduce((x, y) => x + y, 0) / n;
  for (let i = n + 1; i < tr.length; i++) a = (a * (n - 1) + tr[i]) / n;
  return a;
}

// BOZZA — ZONE DI OFFERTA (supply) E DI DOMANDA (demand) per ogni asset, SOLO da prezzi giornalieri reali (stesse barre del ciclo di mercato in lib/cycle.js).
// Idea: un "livello" è un prezzo dove il prezzo ha già reagito davvero. Più prove ci sono nello stesso punto, più il livello è forte (da 1 a 5 pallini):
//   • REAZIONI: massimo o minimo "di swing" (il più alto/basso delle 5 giornate prima e dopo) da cui il prezzo si è poi allontanato di almeno 1,5×ATR entro 10 giornate.
//       1 reazione = 1 punto, 2 = 2 punti, 3 o più = 3 punti (il prezzo è tornato più volte nello stesso punto)
//   • +1 se è il massimo o il minimo delle ultime 52 settimane
//   • +1 se coincide con la media a 50 o a 200 giorni
//   • +1 se è un numero tondo (passo = il più piccolo tra 1 e 5 × 10^k che sia almeno 2,3×ATR, così i numeri tondi restano pochi e davvero "tondi": 7.500, 4.000, 1,10, 160…)
//   • +1 se la reazione è recente (ultime 60 giornate)
// I livelli vicini (entro 0,8×ATR) si fondono in una sola zona; si considerano solo i livelli entro 8×ATR dal prezzo (al massimo il 15%). Sopra il prezzo = zona di OFFERTA (i venditori hanno già fermato il rialzo); sotto = zona di DOMANDA (i compratori hanno già fermato il calo).
// La parte "sopra o sotto" si decide nel browser con il prezzo in tempo reale: se il prezzo supera un livello, quel livello passa dall'altra parte.
// Non è un consiglio: sono punti dove il prezzo ha già dato una risposta, non previsioni.
const ZONE_K = 5, ZONE_FWD = 10, ZONE_DEP = 1.5, ZONE_FUSIONE = 0.8, ZONE_RAGGIO = 8, ZONE_TONDO = 2.3;
function passoTondo(minimo) { const e = Math.floor(Math.log10(minimo)); for (const m of [1, 5, 10]) { const s = m * Math.pow(10, e); if (s >= minimo * 0.9999) return s; } return 10 * Math.pow(10, e); }
function calcolaZone(b, A, s50, s200, hi, lo, dec) {
  const n = b.length, P = b[n - 1].c, cand = [];
  for (let i = ZONE_K; i < n - ZONE_K; i++) {
    let isH = true, isL = true;
    for (let j = i - ZONE_K; j <= i + ZONE_K && (isH || isL); j++) {
      if (j === i) continue;
      if (j < i ? b[j].h > b[i].h : b[j].h >= b[i].h) isH = false;
      if (j < i ? b[j].l < b[i].l : b[j].l <= b[i].l) isL = false;
    }
    const fw = b.slice(i + 1, i + 1 + ZONE_FWD);
    if (isH && Math.min(...fw.map((x) => x.l)) <= b[i].h - ZONE_DEP * A) cand.push({ p: b[i].h, t: 'sw', i });
    if (isL && Math.max(...fw.map((x) => x.h)) >= b[i].l + ZONE_DEP * A) cand.push({ p: b[i].l, t: 'sw', i });
  }
  cand.push({ p: hi, t: 'h52' }, { p: lo, t: 'l52' });
  const passo = passoTondo(ZONE_TONDO * A), raggio = Math.min(ZONE_RAGGIO * A, 0.15 * P);
  for (let r = Math.ceil((P - raggio) / passo) * passo; r <= P + raggio; r += passo) cand.push({ p: +r.toFixed(8), t: 'rd' });
  cand.sort((x, y) => x.p - y.p);
  const cl = []; let cur = null;
  for (const c of cand) { if (cur && c.p - cur[0].p <= ZONE_FUSIONE * A) cur.push(c); else { cur = [c]; cl.push(cur); } }
  const out = [];
  for (const g of cl) {
    const sw = g.filter((x) => x.t === 'sw'), ext = g.find((x) => x.t === 'h52' || x.t === 'l52'), rd = g.find((x) => x.t === 'rd');
    // le reazioni contano solo se distanziate di almeno 8 giornate (un massimo e il minimo subito dopo sono la stessa oscillazione, non due prove)
    const ev = []; sw.map((x) => x.i).sort((x, y) => x - y).forEach((i) => { if (!ev.length || i - ev[ev.length - 1] >= 8) ev.push(i); });
    const nR = ev.length, mn = g[0].p - 0.4 * A, mx = g[g.length - 1].p + 0.4 * A;
    const ma = (s50 >= mn && s50 <= mx ? 50 : 0) + (s200 >= mn && s200 <= mx ? 200 : 0), rc = sw.some((x) => x.i >= n - 60) ? 1 : 0;
    // un numero tondo o una media da soli, senza nessuna reazione del prezzo né un estremo a 52 settimane, valgono al massimo 1 pallino
    const pts = nR || ext ? (nR >= 3 ? 3 : nR) + (ext ? 1 : 0) + (ma ? 1 : 0) + (rd ? 1 : 0) + rc : 1;
    const real = g.filter((x) => x.t !== 'rd'), base = real.length ? real : g;
    const p = base.reduce((s, x) => s + x.p, 0) / base.length;
    if (Math.abs(p - P) > raggio) continue;
    out.push({ p: +p.toFixed(dec + 1), s: Math.min(5, Math.max(1, pts)), n: nR, x: ext ? ext.t : 0, ma: nR || ext ? ma : 0, r: rd ? 1 : 0, rc: nR ? rc : 0 });
  }
  return out;
}

// ===================== LIVELLI PER OGNI ASSET E CONFERME A 15 MINUTI =====================
// Le "cinque conferme" sono cinque letture dell'asset stesso su candele reali a 15 minuti (lib/zone-intra.js → confermeIntra), uguali per tutti gli asset con soglie che si adattano a ognuno
// (apertura di oggi, prezzo medio di oggi, medie a 15 minuti, ultime 2 ore, rispetto a ieri). Se per un asset le candele a 15 minuti non rispondono si ripiega sui controlli giornalieri ("tecniche").
// I "livelli per il grafico" sono invece diversi per ogni asset (ieri, settimana scorsa, mese scorso, pivot, ritracciamenti, medie, movimento atteso dal VIX…), calcolati solo dalle barre reali.
const EXTRA_SYMS = ['^VIX'];   // serve ai livelli (movimento atteso dal VIX)

const GIORNO = (d, k) => { const t = new Date(d + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() + k); return t.toISOString().slice(0, 10); };
const LUNEDI = (d) => GIORNO(d, -((new Date(d + 'T00:00:00Z').getUTCDay() + 6) % 7));
function serie(S, sym, oggi) { const b = S && S[sym]; if (!b || b.length < 30) return null; return b[b.length - 1].d === oggi ? b.slice(0, -1) : b; }
// ---- livelli per il grafico: ogni asset ha i suoi (id → etichetta e calcolo) ----
const LIV_DEF = {
  pdc: ['Chiusura di ieri', (c) => c.last.c], pdh: ['Massimo di ieri', (c) => c.last.h], pdl: ['Minimo di ieri', (c) => c.last.l],
  pvt: ['Pivot di ieri', (c) => c.pv], r1: ['Resistenza 1 (pivot)', (c) => 2 * c.pv - c.last.l], s1: ['Supporto 1 (pivot)', (c) => 2 * c.pv - c.last.h],
  r2: ['Resistenza 2 (pivot)', (c) => c.pv + (c.last.h - c.last.l)], s2: ['Supporto 2 (pivot)', (c) => c.pv - (c.last.h - c.last.l)],
  pwh: ['Massimo sett. scorsa', (c) => c.pw && Math.max(...c.pw.map((x) => x.h))], pwl: ['Minimo sett. scorsa', (c) => c.pw && Math.min(...c.pw.map((x) => x.l))],
  pmh: ['Massimo mese scorso', (c) => c.pm && Math.max(...c.pm.map((x) => x.h))], pml: ['Minimo mese scorso', (c) => c.pm && Math.min(...c.pm.map((x) => x.l))],
  mop: ['Apertura del mese', (c) => c.mop], yop: ['Apertura dell\'anno', (c) => c.yop],
  h20: ['Massimo 20 giorni', (c) => Math.max(...c.b.slice(-20).map((x) => x.h))], l20: ['Minimo 20 giorni', (c) => Math.min(...c.b.slice(-20).map((x) => x.l))],
  sma20: ['Media a 20 giorni', (c) => c.s20], sma50: ['Media a 50 giorni', (c) => c.s50], sma200: ['Media a 200 giorni', (c) => c.s200],
  hi52: ['Massimo 52 sett.', (c) => c.hi], lo52: ['Minimo 52 sett.', (c) => c.lo],
  f382: ['Ritracciamento 38,2%', (c) => c.hi - 0.382 * (c.hi - c.lo)], f618: ['Ritracciamento 61,8%', (c) => c.hi - 0.618 * (c.hi - c.lo)],
  bbu: ['Banda di Bollinger alta', (c) => c.s20 + 2 * c.sd20], bbl: ['Banda di Bollinger bassa', (c) => c.s20 - 2 * c.sd20],
  vxu: ['Atteso oggi, alto (VIX)', (c) => c.vixMove && c.last.c * (1 + c.vixMove)], vxd: ['Atteso oggi, basso (VIX)', (c) => c.vixMove && c.last.c * (1 - c.vixMove)],
};
// elenco in ordine di importanza: si mostrano i primi 8 che stanno entro il 25% dal prezzo (un livello lontanissimo non serve sul grafico)
const LIV = {
  sp500: ['vxu', 'vxd', 'pdh', 'pdl', 'pwh', 'pwl', 'sma50', 'sma200', 'hi52', 'lo52'],
  nasdaq: ['pdh', 'pdl', 'pwh', 'pwl', 'sma20', 'sma50', 'yop', 'hi52', 'sma200', 'lo52'],
  dow: ['pvt', 'r1', 's1', 'pwh', 'pwl', 'hi52', 'lo52', 'sma200', 'sma50', 'pmh', 'pml'],
  russell: ['pmh', 'pml', 'sma50', 'sma200', 'hi52', 'lo52', 'yop', 'f618', 'f382'],
  gold: ['yop', 'pmh', 'pml', 'f382', 'f618', 'sma50', 'sma200', 'hi52', 'pwh', 'pwl', 'lo52'],
  silver: ['yop', 'pmh', 'pml', 'f382', 'f618', 'bbu', 'bbl', 'sma200', 'sma50', 'pwh', 'pwl', 'lo52'],
  wti: ['pwh', 'pwl', 'h20', 'l20', 'sma50', 'sma200', 'hi52', 'lo52', 'pmh', 'pml'],
  brent: ['pdh', 'pdl', 'pwh', 'pwl', 'h20', 'l20', 'sma50', 'sma200', 'hi52', 'lo52'],
  eurusd: ['pvt', 'r1', 's1', 'r2', 's2', 'pwh', 'pwl', 'sma200', 'pmh', 'pml', 'hi52', 'lo52'],
  gbpusd: ['pvt', 'r1', 's1', 'pwh', 'pwl', 'pmh', 'pml', 'sma200', 'hi52', 'lo52'],
  usdjpy: ['pvt', 'r1', 's1', 'pwh', 'pwl', 'pmh', 'pml', 'hi52', 'sma200', 'lo52'],
  dxy: ['pvt', 'r1', 's1', 'pwh', 'pwl', 'h20', 'l20', 'sma200', 'hi52', 'lo52'],
  us10y: ['pdc', 'pwh', 'pwl', 'pmh', 'pml', 'sma50', 'sma200', 'hi52', 'lo52'],
  btc: ['pdh', 'pdl', 'pwh', 'pwl', 'pmh', 'pml', 'sma50', 'sma200', 'hi52', 'lo52'],
};
function calcolaLivelli(key, b, b0, S, oggi, s20, s50, s200, hi, lo, dec) {
  const ids = LIV[key]; if (!ids) return null;
  const last = b[b.length - 1], pv = (last.h + last.l + last.c) / 3;
  const rif = (() => { const wd = (new Date(oggi + 'T00:00:00Z').getUTCDay() + 6) % 7; return wd >= 5 ? GIORNO(oggi, 7 - wd) : oggi; })();   // nel weekend la "settimana scorsa" è quella appena finita
  const sPrec = GIORNO(LUNEDI(rif), -7), pw = b.filter((x) => LUNEDI(x.d) === sPrec), mPrec = (() => { const t = new Date(oggi + 'T00:00:00Z'); t.setUTCMonth(t.getUTCMonth() - 1); return t.toISOString().slice(0, 7); })(), pm = b.filter((x) => x.d.slice(0, 7) === mPrec);
  const mop = (b0.find((x) => x.d.slice(0, 7) === oggi.slice(0, 7)) || {}).o, yop = (b0.find((x) => x.d.slice(0, 4) === oggi.slice(0, 4)) || {}).o;
  const cc = b.map((x) => x.c).slice(-20), m20 = cc.reduce((x, y) => x + y, 0) / cc.length, sd20 = Math.sqrt(cc.reduce((x, y) => x + (y - m20) * (y - m20), 0) / (cc.length - 1));
  const V = serie(S, '^VIX', oggi), vixMove = V ? V[V.length - 1].c / 100 / Math.sqrt(252) : null;
  const c = { b, last, pv, pw: pw.length ? pw : null, pm: pm.length ? pm : null, mop, yop, s20, s50, s200, hi, lo, sd20, vixMove };
  return ids.map((id) => { const d = LIV_DEF[id]; let v = null; try { v = d[1](c); } catch (e) { v = null; } return v != null && isFinite(v) && Math.abs(v / last.c - 1) <= 0.25 ? { id, t: d[0], v: +v.toFixed(dec + 1) } : null; }).filter(Boolean).slice(0, 8);
}

function analyse(a, b0, S, I) {
  // FASE E CONFERME SOLO DA CHIUSURE COMPLETE. L'ultima barra giornaliera di Yahoo è quella di OGGI, ancora in corso: usarla faceva cambiare fase (es. Distribuzione ⇄ Ribasso) e
  // conferme ogni volta che il prezzo oscillava attorno a una media (50 o 200 giorni), cioè a ogni aggiornamento, e in modo diverso per chi apriva il sito a minuti diversi.
  // Ora la lettura cambia al massimo una volta al giorno (a chiusura avvenuta) ed è uguale per tutti; il prezzo mostrato e la variazione di oggi restano quelli in tempo reale.
  const oggi = new Date().toISOString().slice(0, 10), parziale = b0.length > 1 && b0[b0.length - 1].d === oggi ? b0[b0.length - 1] : null;
  const b = parziale ? b0.slice(0, -1) : b0;
  const c = b.map((x) => x.c), n = c.length, P = c[n - 1], PLive = parziale ? parziale.c : P;
  const s50 = sma(c, 50), s200 = sma(c, 200), s50ago = sma(c, 50, n - 20), slope = s50 / s50ago - 1;
  const rets = c.slice(1).map((x, i) => Math.log(x / c[i])), sd = std(rets.slice(-63)), sdYear = std(rets), sigAnn = sd * Math.sqrt(252);
  const hi = Math.max(...b.slice(-252).map((x) => x.h)), lo = Math.min(...b.slice(-252).map((x) => x.l)), rangePos = (P - lo) / (hi - lo);
  const RSI = rsi(c), roc63 = P / c[n - 64] - 1, z = roc63 / (sd * Math.sqrt(63)), A = atr(b);
  const volRatio = std(rets.slice(-20)) / sdYear;
  const above200 = P > s200, above50 = P > s50;
  const phase = above200 ? (above50 && slope > 0 ? 'up' : 'dist') : (!above50 && slope < 0 ? 'down' : 'acc');
  let f;
  if (phase === 'acc') f = clamp((P - lo) / (s200 - lo), 0, 1);
  else if (phase === 'up') f = clamp((P / s200 - 1) / Math.max(0.06, sigAnn * 0.9), 0, 1);
  else if (phase === 'dist') f = clamp((hi - P) / (hi - s200), 0, 1);
  else f = clamp((s200 - P) / (s200 - lo), 0, 1);
  const p = clamp(ZONE[phase] + 25 * f, 2, 98);
  const g200 = P / s200 - 1;
  const tecniche = [
    { id: 'trend200', label: 'Trend di fondo', v: g200 > 0.005 ? 1 : g200 < -0.005 ? -1 : 0, value: (g200 >= 0 ? '+' : '−') + Math.abs(g200 * 100).toFixed(1).replace('.', ',') + '% dalla media 200', rule: 'Prezzo sopra la media a 200 giorni = trend di fondo rialzista, sotto = ribassista (tolleranza ±0,5%).' },
    { id: 'trend50', label: 'Trend medio', v: above50 && slope > 0 ? 1 : !above50 && slope < 0 ? -1 : 0, value: (above50 ? 'sopra' : 'sotto') + ' la media 50, ' + (slope > 0 ? 'in salita' : 'in discesa'), rule: 'Rialzista se il prezzo è sopra la media a 50 giorni e questa sale; ribassista se è sotto e scende; negli altri casi misto.' },
    { id: 'rsi', label: 'Momentum (RSI)', v: RSI > 55 ? 1 : RSI < 45 ? -1 : 0, value: 'RSI ' + RSI.toFixed(0), rule: 'RSI a 14 giorni: oltre 55 forza compratrice, sotto 45 forza venditrice, in mezzo equilibrio. Oltre 70 ipercomprato, sotto 30 ipervenduto.' },
    { id: 'roc', label: 'Slancio a 3 mesi', v: z > 0.5 ? 1 : z < -0.5 ? -1 : 0, value: (roc63 >= 0 ? '+' : '−') + Math.abs(roc63 * 100).toFixed(1).replace('.', ',') + '% in 3 mesi', rule: 'Variazione a 3 mesi in rapporto alla volatilità tipica dell\'asset: oltre +0,5 volte il movimento normale rialzista, sotto −0,5 ribassista.' },
    { id: 'range', label: 'Posizione nel range annuale', v: rangePos > 0.66 ? 1 : rangePos < 0.33 ? -1 : 0, value: Math.round(rangePos * 100) + '% del range di 52 sett.', rule: 'Dove si trova il prezzo tra il minimo (0%) e il massimo (100%) di 52 settimane: nel terzo alto rialzista, nel terzo basso ribassista.' },
  ];
  // le cinque conferme a 15 minuti (candele reali, ultima candela chiusa); se per questo asset non ci sono, si ripiega sui controlli giornalieri
  const ci = I && I[a.key], factors = ci && ci.conf.some((x) => !x.nd) ? ci.conf : tecniche;
  const score = factors.reduce((s, x) => s + x.v, 0), bull = factors.filter((x) => x.v > 0).length, bear = factors.filter((x) => x.v < 0).length;
  const bias = score >= 2 ? 'up' : score <= -2 ? 'down' : 'mixed';
  const dec = P >= 1000 ? 0 : P >= 100 ? 1 : P >= 10 ? 2 : 4;
  return {
    key: a.key, name: a.name, sym: a.sym, grp: a.grp, cot: a.cot || null, rt: a.rt || null, mi: a.mi || null, asof: b[b.length - 1].d,
    price: PLive, d1: (PLive / (parziale ? P : c[n - 2]) - 1) * 100, phase, phaseLabel: PHASE[phase], p: r1(p), bias, score, bull, bear,
    factors, confAt: ci ? ci.at : null, rsi: r1(RSI), roc63: r1(roc63 * 100), rangePos: r1(rangePos * 100), volRatio: r1(volRatio), sigAnn: r1(sigAnn * 100), slope50: r1(slope * 100),
    levels: { sma50: +s50.toFixed(dec + 0), sma200: +s200.toFixed(dec + 0), hi52: +hi.toFixed(dec + 0), lo52: +lo.toFixed(dec + 0), atr: +A.toFixed(dec + 1), atrPct: r1((A / P) * 100) },
    zones: calcolaZone(b, A, s50, s200, hi, lo, dec),
    lv: calcolaLivelli(a.key, b, b0, S, oggi, sma(c, 20), s50, s200, hi, lo, dec),
    spark: b0.map((x) => x.c).slice(-60).map((x) => +x.toFixed(dec + 2)),
  };
}

// scarica le barre di tutti i simboli (quelli degli asset e quelli delle conferme), uno solo per simbolo, al massimo 8 richieste insieme
async function scarica(simboli) {
  const out = {}, coda = simboli.slice(), err = {};
  await Promise.all(Array.from({ length: 8 }, async () => { while (coda.length) { const sy = coda.shift(); try { out[sy] = await bars(sy, !ASSETS.some((x) => x.sym === sy)); } catch (e) { err[sy] = e.message; } } }));
  return { out, err };
}
async function getCycle() {
  const errors = [], simboli = [...new Set(ASSETS.map((a) => a.sym).concat(EXTRA_SYMS))];
  const [{ out: S, err }, I] = await Promise.all([scarica(simboli), require('./zone-intra').scaricaConferme(ASSETS)]);
  ASSETS.filter((a) => !I[a.key]).forEach((a) => errors.push(`${a.key}: conferme a 15 minuti non disponibili (uso quelle giornaliere)`));
  const out = ASSETS.map((a) => { try { if (!S[a.sym]) throw new Error(err[a.sym] || 'nessun dato'); return analyse(a, S[a.sym], S, I); } catch (e) { errors.push(`${a.key}: ${e.message}`); return null; } });
  Object.keys(err).filter((k) => !ASSETS.some((a) => a.sym === k)).forEach((k) => errors.push(`conferme: ${k}: ${err[k]}`));
  return { generatedAt: new Date().toISOString(), assets: out.filter(Boolean), errors };
}

module.exports = { getCycle, analyse, ASSETS, PHASE };
