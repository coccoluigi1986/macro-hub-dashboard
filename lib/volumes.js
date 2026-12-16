// lib/volumes.js
//
// VOLUMI per la pagina "Volumi": dove si scambiano più contratti, chi aggredisce e chi si protegge. Dati reali di Yahoo Finance (candele a 15 minuti con i volumi dei future CME,
// e le catene di opzioni di SPY, QQQ, IWM con volumi e posizioni aperte per strike). Nessun numero scritto a mano, nessuna AI: calcoli e testi a regole fisse.
//
// ONESTÀ SUI LIMITI: i dati gratuiti NON dicono chi ha comprato e chi ha venduto ogni singolo contratto. Quindi
//  · «chi aggredisce» è una STIMA dalle candele: il volume di ogni candela si divide in acquisto e vendita secondo dove la candela chiude tra minimo e massimo (chiude vicino al massimo = prevale
//    chi compra al prezzo di vendita; vicino al minimo = prevale chi vende). È un'approssimazione classica, non il dato dei singoli scambi;
//  · «chi si protegge» dalle opzioni è una LETTURA: molte put scambiate sotto il prezzo indicano domanda di protezione (o scommesse al ribasso), molte call sopra il prezzo indicano
//    aggressione al rialzo (o copertura di chi è corto). Il volume non dice chi è dall'altra parte.

const { yahooSession } = require('./heatmap');

const MESI_IT = ['gen', 'feb', 'mar', 'apr', 'mag', 'giu', 'lug', 'ago', 'set', 'ott', 'nov', 'dic'];
const dataIt = (iso) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso)); return m ? (+m[3]) + ' ' + MESI_IT[+m[2] - 1] + ' ' + m[1] : String(iso); };
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0 Safari/537.36';

const BASKET = [
  { k: 'ES', sym: 'ES=F', nome: 'S&P 500 (future)', gruppo: 'Azionario', dec: 2 },
  { k: 'NQ', sym: 'NQ=F', nome: 'Nasdaq 100 (future)', gruppo: 'Azionario', dec: 2 },
  { k: 'RTY', sym: 'RTY=F', nome: 'Russell 2000 (future)', gruppo: 'Azionario', dec: 1 },
  { k: 'ZT', sym: 'ZT=F', nome: 'Treasury 2 anni', gruppo: 'Obbligazioni', scad: '2 anni', bond: true, dec: 3 },
  { k: 'ZF', sym: 'ZF=F', nome: 'Treasury 5 anni', gruppo: 'Obbligazioni', scad: '5 anni', bond: true, dec: 3 },
  { k: 'ZN', sym: 'ZN=F', nome: 'Treasury 10 anni', gruppo: 'Obbligazioni', scad: '10 anni', bond: true, dec: 3 },
  { k: 'ZB', sym: 'ZB=F', nome: 'Treasury 30 anni', gruppo: 'Obbligazioni', scad: '30 anni', bond: true, dec: 3 },
  { k: 'ZQ', sym: 'ZQ=F', nome: 'Fed Funds a 30 giorni', gruppo: 'Tassi', fed: true, dec: 3 },
  { k: 'GC', sym: 'GC=F', nome: 'Oro (future)', gruppo: 'Materie prime', dec: 1 },
  { k: 'CL', sym: 'CL=F', nome: 'Petrolio WTI (future)', gruppo: 'Materie prime', dec: 2 },
  { k: '6E', sym: '6E=F', nome: 'Euro (future)', gruppo: 'Valute', dec: 4 },
];

// ---------- tempo ----------
const NYF = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
const ROMF = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Rome', hourCycle: 'h23', hour: '2-digit', minute: '2-digit' });
const ny = (ts) => { const o = {}; NYF.formatToParts(new Date(ts * 1000)).forEach((p) => { o[p.type] = p.value; }); return { y: +o.year, mo: +o.month, d: +o.day, h: +o.hour, mi: +o.minute }; };
// giornata di borsa dei future CME: dalle 18:00 ET del giorno prima alle 17:00 ET (la domenica sera apre la giornata di lunedì)
const giornata = (p) => new Date(Date.UTC(p.y, p.mo - 1, p.d) + (p.h >= 18 ? 86400000 : 0)).toISOString().slice(0, 10);
const trascorsi = (p) => { const m = p.h * 60 + p.mi; return m >= 1080 ? m - 1080 : m + 360; };   // minuti dall'apertura della giornata (18:00 ET)
const romeMin = (ts) => { const o = {}; ROMF.formatToParts(new Date(ts * 1000)).forEach((p) => { o[p.type] = p.value; }); return (+o.hour) * 60 + (+o.minute); };
const SESS = [['Asia', 60, 540], ['Europa', 540, 930], ['USA', 930, 1320]];   // ora italiana: 01:00-09:00, 09:00-15:30, 15:30-22:00 (il resto è «notte»)
const sessione = (m) => { for (const [n, a, b] of SESS) if (m >= a && m < b) return n; return 'Notte'; };

const f0 = (v) => Math.round(v).toLocaleString('it-IT');
const f1 = (v) => v.toFixed(1).replace('.', ','), f2 = (v) => v.toFixed(2).replace('.', ',');
const sg = (v, d = 1) => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(d).replace('.', ',');
const sg0 = (v) => (v > 0 ? '+' : v < 0 ? '−' : '') + f0(Math.abs(v));
const fp = (p, d) => Number(p).toLocaleString('it-IT', { minimumFractionDigits: d, maximumFractionDigits: d });

async function chart(sym, range, interval) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?range=${range}&interval=${interval}`;
  let res;
  for (let i = 0; i < 2; i++) { res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(12000) }); if (res.status !== 429 && res.status < 500) break; await new Promise((r) => setTimeout(r, 500)); }
  if (!res.ok) throw new Error(`Yahoo ${res.status} per ${sym}`);
  const j = await res.json(); const r = j.chart && j.chart.result && j.chart.result[0];
  if (!r || !r.timestamp) throw new Error('nessun dato per ' + sym);
  return r;
}

// ---------- analisi di un future ----------
// Profilo dei volumi di UNA giornata: il volume di ogni candela da 15 minuti si distribuisce in modo uniforme su tutti i livelli di prezzo che la candela ha toccato
// (minimo-massimo), non solo sul prezzo medio: così il profilo è più fedele. Ogni giornata ha la sua griglia (nb livelli tra il suo minimo e il suo massimo).
function profiloGiorno(bars, nb) {
  if (!bars.length) return null;
  const lo = Math.min(...bars.map((b) => b.l)), hi = Math.max(...bars.map((b) => b.h)), step = (hi - lo) / nb || 1;
  const bins = Array.from({ length: nb }, (_, i) => ({ p: lo + step * (i + 0.5), v: 0, buy: 0, sell: 0 }));
  bars.forEach((b) => {
    const i0 = Math.min(nb - 1, Math.max(0, Math.floor((b.l - lo) / step))), i1 = Math.min(nb - 1, Math.max(i0, Math.floor((b.h - lo) / step - 1e-9))), n = i1 - i0 + 1;
    for (let i = i0; i <= i1; i++) { bins[i].v += b.v / n; bins[i].buy += b.buy / n; bins[i].sell += b.sell / n; }
  });
  const tot = bins.reduce((s, b) => s + b.v, 0); if (!tot) return null;
  let ip = 0; bins.forEach((b, i) => { if (b.v > bins[ip].v) ip = i; });
  // area di valore: il 70% del volume attorno al punto di maggiore scambio (si allarga dal lato con più volume)
  let a = ip, b = ip, s = bins[ip].v;
  while (s < tot * 0.7 && (a > 0 || b < nb - 1)) { const su = b < nb - 1 ? bins[b + 1].v : -1, giu = a > 0 ? bins[a - 1].v : -1; if (su >= giu) { b++; s += bins[b].v; } else { a--; s += bins[a].v; } }
  return { lo: +lo.toPrecision(7), hi: +hi.toPrecision(7), step: +step.toPrecision(5), bins: bins.map((x) => ({ p: +x.p.toPrecision(7), v: Math.round(x.v), buy: Math.round(x.buy), sell: Math.round(x.sell) })), poc: +bins[ip].p.toPrecision(7), vah: +(bins[b].p + step / 2).toPrecision(7), val: +(bins[a].p - step / 2).toPrecision(7), tot: Math.round(tot) };
}
// oggi: profilo completo (con i livelli) · ieri: solo i livelli chiave (POC e area di valore), da disegnare come righe sul grafico di oggi
function profilo(barsA, barsB) {
  const o = profiloGiorno(barsA, 56), i = profiloGiorno(barsB, 56); if (!o) return null;
  return { lo: o.lo, hi: o.hi, step: o.step, oggi: o, ieri: i ? { poc: i.poc, vah: i.vah, val: i.val, tot: i.tot, lo: i.lo, hi: i.hi } : null };
}

function analizza(def, r, nowMs) {
  const q = r.indicators.quote[0], bars = [];
  r.timestamp.forEach((ts, i) => {
    if (q.close[i] == null || q.high[i] == null || q.low[i] == null) return;
    const o = q.open[i] != null ? q.open[i] : q.close[i], h = q.high[i], l = q.low[i], c = q.close[i], v = q.volume && q.volume[i] ? q.volume[i] : 0;
    const clv = h > l ? (c - l) / (h - l) : 0.5, p = ny(ts);
    bars.push({ ts, day: giornata(p), el: trascorsi(p), o, h, l, c, v, buy: v * clv, sell: v * (1 - clv), rm: romeMin(ts) });
  });
  if (bars.length < 20) throw new Error('dati insufficienti');
  const days = new Map(); bars.forEach((b) => { if (!days.has(b.day)) days.set(b.day, []); days.get(b.day).push(b); });
  let list = [...days.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([date, bs]) => ({ date, bars: bs.sort((a, b) => a.ts - b.ts), tot: bs.reduce((s, b) => s + b.v, 0) }));
  const med = list.map((d) => d.tot).sort((a, b) => a - b)[Math.floor(list.length / 2)] || 1;
  list = list.filter((d) => d.tot >= med * 0.3 || d === list[list.length - 1]);   // via le giornate ridotte (festivi) e la prima, spesso tagliata
  if (list.length < 3) throw new Error('storia insufficiente');
  const oggi = list[list.length - 1], prev = list.slice(0, -1).slice(-19), ieri = prev[prev.length - 1];
  const lastBar = oggi.bars[oggi.bars.length - 1];
  const chiuso = nowMs / 1000 - lastBar.ts > 3 * 3600;                  // mercato chiuso (fine settimana, notte lunga): si confronta la giornata intera
  const elNow = chiuso ? Infinity : lastBar.el;
  const cum = (d, el) => d.bars.reduce((s, b) => s + (b.el <= el ? b.v : 0), 0);
  const volOggi = cum(oggi, elNow), mediaCum = prev.reduce((s, d) => s + cum(d, elNow), 0) / prev.length, mediaGiorno = prev.reduce((s, d) => s + d.tot, 0) / prev.length;
  const rvol = mediaCum > 0 ? volOggi / mediaCum : null;
  const buySell = (d, el) => d.bars.reduce((s, b) => { if (b.el > el) return s; s.buy += b.buy; s.sell += b.sell; return s; }, { buy: 0, sell: 0 });
  const bsO = buySell(oggi, Infinity), buyPct = bsO.buy + bsO.sell > 0 ? bsO.buy / (bsO.buy + bsO.sell) * 100 : 50;
  const stor = prev.slice(-8).map((d) => { const x = buySell(d, Infinity), t = x.buy + x.sell; const o = d.bars[0].o, c = d.bars[d.bars.length - 1].c; return { data: d.date, vol: Math.round(d.tot), buyPct: t > 0 ? +(x.buy / t * 100).toFixed(1) : null, chg: +((c / o - 1) * 100).toFixed(2) }; });
  const buyPctIeri = stor.length ? stor[stor.length - 1].buyPct : null, buyPctMedia = stor.filter((x) => x.buyPct != null).length ? stor.reduce((s, x) => s + (x.buyPct || 0), 0) / stor.filter((x) => x.buyPct != null).length : null;
  // sessioni (ora italiana) oggi e in media nelle giornate precedenti
  const sess = ['Asia', 'Europa', 'USA', 'Notte'].map((n) => {
    const somma = (d) => d.bars.reduce((s, b) => s + (sessione(b.rm) === n ? b.v : 0), 0);
    return { n, oggi: Math.round(somma(oggi)), media: Math.round(prev.reduce((s, d) => s + somma(d), 0) / prev.length), inCorso: !chiuso && sessione(lastBar.rm) === n };
  });
  // delta cumulato di oggi (acquisto − vendita stimati) con il prezzo
  // candele di oggi per il grafico: [secondi, apertura, massimo, minimo, chiusura, contratti, acquisto stimato]
  const barre = oggi.bars.map((b) => [b.ts, +b.o.toPrecision(7), +b.h.toPrecision(7), +b.l.toPrecision(7), +b.c.toPrecision(7), Math.round(b.v), Math.round(b.buy)]);
  const prezzo = lastBar.c, chiusuraIeri = ieri.bars[ieri.bars.length - 1].c, apertura = oggi.bars[0].o;
  const chg = (prezzo / chiusuraIeri - 1) * 100;
  const prof = profilo(oggi.bars, ieri.bars);
  const out = {
    k: def.k, sym: def.sym, dec: def.dec == null ? 2 : def.dec, nome: def.nome, gruppo: def.gruppo, scad: def.scad || null, bond: !!def.bond, fed: !!def.fed,
    prezzo: +prezzo.toPrecision(8), chg: +chg.toFixed(2), data: oggi.date, chiuso, ultimaBarra: new Date(lastBar.ts * 1000).toISOString(),
    volume: { oggi: Math.round(volOggi), mediaStessoOrario: Math.round(mediaCum), mediaGiorno: Math.round(mediaGiorno), rvol: rvol != null ? +rvol.toFixed(2) : null, giornateConfronto: prev.length },
    aggressione: { buyPct: +buyPct.toFixed(1), delta: Math.round(bsO.buy - bsO.sell), ieri: buyPctIeri, media: buyPctMedia != null ? +buyPctMedia.toFixed(1) : null },
    sessioni: sess, storia: stor, profilo: prof, barre,
  };
  out.spiega = spiega(out, def);
  return out;
}

// ---------- spiegazioni (regole fisse) ----------
function spiega(a, def) {
  const out = [], v = a.volume, ag = a.aggressione, rv = v.rvol, pr = a.profilo;
  // 1) volume
  if (rv != null) {
    const txt = `${f0(v.oggi)} contratti${a.chiuso ? ' nell\'ultima giornata' : ' finora'}, contro ${f0(v.mediaStessoOrario)} di media nelle ${v.giornateConfronto} giornate precedenti${a.chiuso ? '' : ' alla stessa ora'} (${f2(rv)}× il normale).`;
    if (rv >= 2) out.push({ t: 'Volume eccezionale', tono: 'attenzione', x: `${txt} Un volume così alto di solito accompagna una notizia importante o un grande riposizionamento (o chiusura di posizioni in scadenza). Se il prezzo si muove con decisione, il movimento è convincente.` });
    else if (rv >= 1.3) out.push({ t: 'Volume alto', tono: 'positivo', x: `${txt} C'è più partecipazione del solito: i movimenti di prezzo di oggi hanno più peso.` });
    else if (rv >= 0.7) out.push({ t: 'Volume nella norma', tono: 'neutro', x: `${txt} Partecipazione normale: nessun segnale particolare dai volumi.` });
    else out.push({ t: 'Volume debole', tono: 'attenzione', x: `${txt} Partecipazione scarsa: i movimenti di prezzo sono meno affidabili e più facili da rientrare.` });
    // 2) prezzo e volume
    const su = a.chg > 0, mov = Math.abs(a.chg);
    const bondNota = def.bond ? ` Nei future sui Treasury prezzo e rendimento si muovono in senso opposto: prezzo in salita = rendimenti in calo.` : '';
    if (mov >= 0.25 && rv >= 1.3) out.push({ t: 'Prezzo e volume concordano', tono: su ? 'positivo' : 'negativo', x: `Il prezzo ${su ? 'sale' : 'scende'} del ${f2(mov)}% con volume alto: il movimento è sostenuto da molti scambi, quindi più credibile.${bondNota}` });
    else if (mov >= 0.4 && rv < 0.8) out.push({ t: 'Movimento senza volumi', tono: 'attenzione', x: `Il prezzo ${su ? 'sale' : 'scende'} del ${f2(mov)}% ma con volume basso: pochi operatori stanno spingendo, il movimento è meno convincente.${bondNota}` });
    else if (def.bond) out.push({ t: 'Come leggere i Treasury', tono: 'neutro', x: bondNota.trim() });
  }
  // 3) aggressione
  if (ag.buyPct != null) {
    const b = ag.buyPct, diff = ag.ieri != null ? b - ag.ieri : null;
    let t, tono, x = `Stima dalle candele: ${f1(b)}% del volume è su candele che chiudono nella parte alta (pressione d'acquisto), ${f1(100 - b)}% in quella bassa (pressione di vendita). Delta ${sg0(ag.delta)} contratti.`;
    if (b >= 55) { t = 'Acquirenti più aggressivi'; tono = 'positivo'; } else if (b <= 45) { t = 'Venditori più aggressivi'; tono = 'negativo'; } else { t = 'Equilibrio tra acquirenti e venditori'; tono = 'neutro'; }
    if (a.chg > 0.15 && b < 48) { t = 'Rialzo debole'; tono = 'attenzione'; x += ' Il prezzo sale ma prevale la pressione di vendita: chi vende sta approfittando dei rialzi, il movimento potrebbe non reggere.'; }
    else if (a.chg < -0.15 && b > 52) { t = 'Calo assorbito'; tono = 'attenzione'; x += ' Il prezzo scende ma prevale la pressione d\'acquisto: qualcuno sta comprando sui ribassi, il calo potrebbe esaurirsi.'; }
    if (diff != null && Math.abs(diff) >= 8) x += ` Rispetto a ieri (${f1(ag.ieri)}%) la pressione è cambiata di ${sg(diff)} punti: ${diff > 0 ? 'più acquirenti' : 'più venditori'}.`;
    out.push({ t, tono, x });
  }
  // 4) profilo
  if (pr && pr.oggi) {
    const p = a.prezzo, o = pr.oggi, i = pr.ieri; let x = `Dove si sono scambiati più contratti oggi: intorno a ${fp(o.poc, a.dec)} (punto di maggiore scambio, POC); il 70% dei volumi sta tra ${fp(o.val, a.dec)} e ${fp(o.vah, a.dec)} (area di valore).`;
    let tono = 'neutro', t = 'Prezzo nell\'area di valore';
    if (p > o.vah) { t = 'Prezzo sopra l\'area di valore'; tono = 'positivo'; x += ' Il prezzo è sopra l\'area dove si è scambiato di più: il mercato sta accettando prezzi più alti. Se rientra nell\'area il rialzo perde forza.'; }
    else if (p < o.val) { t = 'Prezzo sotto l\'area di valore'; tono = 'negativo'; x += ' Il prezzo è sotto l\'area dove si è scambiato di più: il mercato sta accettando prezzi più bassi. Se rientra nell\'area il ribasso perde forza.'; }
    else x += ' Il prezzo è dentro l\'area di valore: equilibrio, il mercato sta ancora trattando negli stessi prezzi.';
    if (i) { const range = pr.hi - pr.lo || 1, sh = (o.poc - i.poc) / range * 100; if (Math.abs(sh) >= 8) x += ` Rispetto a ieri (POC ${fp(i.poc, a.dec)}) il valore si è spostato ${sh > 0 ? 'verso l\'alto' : 'verso il basso'}: ${sh > 0 ? 'si scambia a prezzi più alti' : 'si scambia a prezzi più bassi'}.`; else x += ` Il punto di maggiore scambio è vicino a quello di ieri (${fp(i.poc, a.dec)}): il mercato non ha cambiato la sua idea di prezzo giusto.`; }
    out.push({ t, tono, x });
  }
  return out;
}

// ---------- quadro d'insieme ----------
function quadro(assets) {
  const ok = assets.filter((a) => a.volume.rvol != null);
  const ord = ok.slice().sort((a, b) => b.volume.rvol - a.volume.rvol);
  const o = { piuAlti: ord.slice(0, 3).map((a) => a.k), piuBassi: ord.slice(-1).map((a) => a.k), testi: [] };
  const rv = (k) => { const a = ok.find((x) => x.k === k); return a ? a.volume.rvol : null; };
  const breve = ['ZT', 'ZF'].map(rv).filter((v) => v != null), lungo = ['ZN', 'ZB'].map(rv).filter((v) => v != null);
  if (breve.length && lungo.length) {
    const mb = breve.reduce((s, v) => s + v, 0) / breve.length, ml = lungo.reduce((s, v) => s + v, 0) / lungo.length;
    const bn = `breve termine (2 e 5 anni) ${f2(mb)}×, lungo termine (10 e 30 anni) ${f2(ml)}×`;
    if (mb < 0.7 && ml < 0.7) o.testi.push({ t: 'Obbligazioni: volumi bassi su tutta la curva', tono: 'attenzione', x: `Volumi rispetto al normale: ${bn}. Poca attività su tutte le scadenze: il mercato aspetta una notizia o un dato. I movimenti di prezzo con pochi volumi sono meno affidabili.` });
    else if (mb >= 1.15 * ml && mb >= 1.1) o.testi.push({ t: 'Obbligazioni: si scambia di più sul breve', tono: 'attenzione', x: `Volumi rispetto al normale: ${bn}. Quando il tratto breve è più attivo il mercato sta soprattutto riposizionando le attese sui tassi della Fed (tagli o rialzi), più che inflazione o crescita di lungo periodo.` });
    else if (ml >= 1.15 * mb && ml >= 1.1) o.testi.push({ t: 'Obbligazioni: si scambia di più sul lungo', tono: 'attenzione', x: `Volumi rispetto al normale: ${bn}. Quando il tratto lungo è più attivo il mercato sta rivalutando inflazione, crescita e premio al rischio di lungo periodo (o grandi coperture di portafoglio).` });
    else o.testi.push({ t: 'Obbligazioni: volumi equilibrati lungo la curva', tono: 'neutro', x: `Volumi rispetto al normale: ${bn}. Nessuna scadenza in particolare è al centro degli scambi.` });
  }
  const zq = rv('ZQ'); if (zq != null) o.testi.push(zq >= 1.3 ? { t: 'Fed Funds: volumi alti', tono: 'attenzione', x: `I future sui Fed Funds scambiano ${f2(zq)}× il normale: il mercato sta ricalcolando le probabilità di taglio o rialzo (succede spesso intorno ai dati sul lavoro, all'inflazione e alle riunioni FOMC).` } : zq < 0.7 ? { t: 'Fed Funds: volumi bassi', tono: 'neutro', x: `I future sui Fed Funds scambiano ${f2(zq)}× il normale: il mercato non sta ricalcolando le attese sulla Fed, in attesa di dati o notizie.` } : { t: 'Fed Funds: volumi nella norma', tono: 'neutro', x: `I future sui Fed Funds scambiano ${f2(zq)}× il normale: nessun grosso ricalcolo delle attese sulla Fed.` });
  if (o.piuAlti.length) { const top = ord[0]; if (top.volume.rvol >= 1.3) o.testi.push({ t: `Dove si scambia di più: ${top.nome}`, tono: 'attenzione', x: `${top.nome} è lo strumento più attivo rispetto al suo normale (${f2(top.volume.rvol)}×). Quando i volumi si concentrano su un solo mercato di solito c'è lì la notizia o il flusso di giornata.` }); }
  return o;
}

let _vol = null;
async function getVolumes() {
  if (_vol && Date.now() - _vol.at < 90 * 1000) return _vol.out;
  const now = Date.now();
  const res = await Promise.allSettled(BASKET.map(async (d) => analizza(d, await chart(d.sym, '1mo', '15m'), now)));
  const assets = res.map((r, i) => (r.status === 'fulfilled' ? r.value : null)).filter(Boolean);
  const errori = res.map((r, i) => (r.status === 'rejected' ? BASKET[i].k + ': ' + r.reason.message : null)).filter(Boolean);
  if (!assets.length) throw new Error('volumi non disponibili: ' + errori.join('; '));
  const out = { generatedAt: new Date().toISOString(), source: 'Yahoo Finance (candele a 15 minuti dei future CME). Acquisto/vendita stimati dalle candele, non dai singoli scambi.', assets, quadro: quadro(assets), errori };
  _vol = { at: Date.now(), out };
  return out;
}

// ---------- grafico con intervalli diversi (M5, M15, M30, 1H, 4H, D1) ----------
// Stesso grafico della giornata, ma con candele di durata diversa e, per gli intervalli lunghi, su più giornate. Il profilo dei volumi è il TOTALE di tutto il periodo mostrato.
// Yahoo non ha le candele da 4 ore: si costruiscono dalle candele da 1 ora, a blocchi di 4 ore dall'apertura della giornata (18:00 New York = mezzanotte in Italia), e acquisto/vendita
// di ogni blocco è la somma delle stime orarie (più fedele che stimarla sulla candela grande). Per D1 la stima è sulla candela giornaliera (più grossolana).
const TF = {
  M5: { r: '5d', i: '5m', dur: 300, giorni: 1, nome: 'candele da 5 minuti', periodo: 'oggi' },
  M15: { r: '5d', i: '15m', dur: 900, giorni: 1, nome: 'candele da 15 minuti', periodo: 'oggi' },
  M30: { r: '5d', i: '30m', dur: 1800, giorni: 3, nome: 'candele da 30 minuti', periodo: 'ultime 3 giornate' },
  H1: { r: '1mo', i: '60m', dur: 3600, giorni: 7, nome: 'candele da 1 ora', periodo: 'ultime 7 giornate' },
  H4: { r: '2mo', i: '60m', dur: 14400, giorni: 20, aggrega: 240, nome: 'candele da 4 ore', periodo: 'ultime 20 giornate (circa 4 settimane)' },
  D1: { r: '6mo', i: '1d', dur: 86400, giorni: 130, nome: 'candele giornaliere', periodo: 'ultimi 6 mesi' },
};
const _vc = new Map();
async function getVolChart(k, tf) {
  const def = BASKET.find((d) => d.k === k || d.sym === k); if (!def) throw new Error('simbolo non valido');
  const cfg = TF[tf]; if (!cfg) throw new Error('intervallo non valido');
  const id = def.k + '|' + tf, hit = _vc.get(id); if (hit && Date.now() - hit.at < 90 * 1000) return hit.out;
  const r = await chart(def.sym, cfg.r, cfg.i), q = r.indicators.quote[0];
  let bars = [];
  r.timestamp.forEach((ts, i) => {
    if (q.close[i] == null || q.high[i] == null || q.low[i] == null) return;
    const o = q.open[i] != null ? q.open[i] : q.close[i], h = q.high[i], l = q.low[i], c = q.close[i], v = q.volume && q.volume[i] ? q.volume[i] : 0, clv = h > l ? (c - l) / (h - l) : 0.5, p = ny(ts);
    bars.push({ ts, day: giornata(p), el: trascorsi(p), o, h, l, c, v, buy: v * clv, sell: v * (1 - clv) });
  });
  bars.sort((a, b) => a.ts - b.ts);
  if (cfg.aggrega) {                                  // 1 ora → blocchi da 4 ore (dalle 18:00 New York di ogni giornata)
    const gr = new Map(); bars.forEach((b) => { const key = b.day + '|' + Math.floor(b.el / cfg.aggrega); if (!gr.has(key)) gr.set(key, []); gr.get(key).push(b); });
    bars = [...gr.values()].map((bs) => ({ ts: bs[0].ts, day: bs[0].day, el: bs[0].el, o: bs[0].o, h: Math.max(...bs.map((b) => b.h)), l: Math.min(...bs.map((b) => b.l)), c: bs[bs.length - 1].c, v: bs.reduce((s, b) => s + b.v, 0), buy: bs.reduce((s, b) => s + b.buy, 0), sell: bs.reduce((s, b) => s + b.sell, 0) })).sort((a, b) => a.ts - b.ts);
  }
  const giorni = [...new Set(bars.map((b) => b.day))].sort(), tieni = new Set(giorni.slice(-cfg.giorni));
  bars = bars.filter((b) => tieni.has(b.day));
  if (bars.length < 3) throw new Error('dati insufficienti');
  const prof = profiloGiorno(bars, 56); if (!prof) throw new Error('nessun volume');
  const out = {
    k: def.k, sym: def.sym, tf, dur: cfg.dur, nome: cfg.nome, periodo: cfg.periodo, giorni: tieni.size, dec: def.dec == null ? 2 : def.dec, prezzo: +bars[bars.length - 1].c.toPrecision(8),
    da: bars[0].ts, a: bars[bars.length - 1].ts, profilo: prof,
    barre: bars.map((b) => [b.ts, +b.o.toPrecision(7), +b.h.toPrecision(7), +b.l.toPrecision(7), +b.c.toPrecision(7), Math.round(b.v), Math.round(b.buy)]),
  };
  _vc.set(id, { at: Date.now(), out });
  return out;
}

// ---------- opzioni ----------
const OPT ={ SPY: 'SPY (S&P 500)', QQQ: 'QQQ (Nasdaq 100)', IWM: 'IWM (Russell 2000)', GLD: 'GLD (Oro)' };   // GLD = ETF sull'oro, le opzioni sull'oro più scambiate e disponibili da Yahoo (i future sull'oro non hanno catena gratuita)
async function optJson(sym, date, sess) {
  const url = `https://query2.finance.yahoo.com/v7/finance/options/${encodeURIComponent(sym)}?crumb=${encodeURIComponent(sess.crumb)}${date ? '&date=' + date : ''}`;
  const r = await fetch(url, { headers: { 'User-Agent': UA, cookie: sess.cookie }, signal: AbortSignal.timeout(12000) });
  if (r.status === 401 || r.status === 403) { const e = new Error('crumb'); e.crumb = true; throw e; }
  if (!r.ok) throw new Error('opzioni Yahoo ' + r.status);
  const j = await r.json(); const x = j.optionChain && j.optionChain.result && j.optionChain.result[0];
  if (!x) throw new Error('nessuna catena per ' + sym);
  return x;
}
const _opt = new Map();
async function getOptions(symbol) {
  const sym = String(symbol || 'SPY').toUpperCase(); if (!OPT[sym]) throw new Error('simbolo non valido');
  const c = _opt.get(sym); if (c && Date.now() - c.at < 90 * 1000) return c.out;
  let sess = await yahooSession(false), first;
  try { first = await optJson(sym, null, sess); } catch (e) { if (!e.crumb) throw e; sess = await yahooSession(true); first = await optJson(sym, null, sess); }
  const price = first.quote && first.quote.regularMarketPrice; if (!price) throw new Error('prezzo non disponibile');
  const exps = first.expirationDates || [], nowS = Date.now() / 1000;
  // le prime tre scadenze + la prima a un mese: «oggi e domani» (breve termine) e la protezione di fondo
  const pick = exps.slice(0, 3); const mese = exps.find((e) => e > nowS + 26 * 86400); if (mese && !pick.includes(mese)) pick.push(mese);
  const chains = [first.options[0]]; await Promise.all(pick.slice(1).map(async (d, i) => { chains[i + 1] = (await optJson(sym, d, sess)).options[0]; }));
  const lista = chains.filter(Boolean).map((ch) => {
    const sum = (a, k) => a.reduce((s, o) => s + (o[k] || 0), 0);
    const cv = sum(ch.calls, 'volume'), pv = sum(ch.puts, 'volume'), co = sum(ch.calls, 'openInterest'), po = sum(ch.puts, 'openInterest');
    return { scadenza: new Date(ch.expirationDate * 1000).toISOString().slice(0, 10), giorni: Math.max(0, Math.round((ch.expirationDate * 1000 - Date.now()) / 86400000)), callVol: cv, putVol: pv, callOI: co, putOI: po, pcVol: cv ? +(pv / cv).toFixed(2) : null, pcOI: co ? +(po / co).toFixed(2) : null, _ch: ch };
  });
  // strike aggregati su tutte le scadenze scaricate, nell'intervallo ±6% dal prezzo
  const m = new Map();
  lista.forEach((e) => { [['calls', 'call'], ['puts', 'put']].forEach(([lk, t]) => e._ch[lk].forEach((o) => { if (Math.abs(o.strike / price - 1) > 0.06) return; const s = m.get(o.strike) || { k: o.strike, callVol: 0, putVol: 0, callOI: 0, putOI: 0 }; s[t + 'Vol'] += o.volume || 0; s[t + 'OI'] += o.openInterest || 0; m.set(o.strike, s); })); });
  const strike = [...m.values()].sort((a, b) => a.k - b.k);
  lista.forEach((e) => delete e._ch);
  const tot = lista.reduce((s, e) => ({ callVol: s.callVol + e.callVol, putVol: s.putVol + e.putVol, callOI: s.callOI + e.callOI, putOI: s.putOI + e.putOI }), { callVol: 0, putVol: 0, callOI: 0, putOI: 0 });
  const top = (t, n) => strike.slice().sort((a, b) => b[t + 'Vol'] - a[t + 'Vol']).slice(0, n).map((s) => ({ k: s.k, v: s[t + 'Vol'], oi: s[t + 'OI'] }));
  const murC = strike.filter((s) => s.k >= price).sort((a, b) => b.callOI - a.callOI)[0], murP = strike.filter((s) => s.k <= price).sort((a, b) => b.putOI - a.putOI)[0];
  const out = { generatedAt: new Date().toISOString(), simbolo: sym, nome: OPT[sym], prezzo: price, scadenze: lista, totale: Object.assign(tot, { pcVol: tot.callVol ? +(tot.putVol / tot.callVol).toFixed(2) : null, pcOI: tot.callOI ? +(tot.putOI / tot.callOI).toFixed(2) : null }),
    strike, topCall: top('call', 5), topPut: top('put', 5), muroCall: murC ? { k: murC.k, oi: murC.callOI } : null, muroPut: murP ? { k: murP.k, oi: murP.putOI } : null,
    nota: sym === 'GLD' ? 'GLD è un fondo (ETF) che segue il prezzo dell\'oro: vale una frazione (circa un decimo) dell\'oro per oncia, ma si muove come lui. Le opzioni sugli ETF dell\'oro sono le più scambiate e danno una lettura di chi si protegge e chi scommette sul metallo.' : null,
    source: 'Yahoo Finance (catene di opzioni: volumi e posizioni aperte per strike). Il volume non dice chi compra e chi vende.' };
  out.spiega = spiegaOpzioni(out);
  _opt.set(sym, { at: Date.now(), out });
  return out;
}
function spiegaOpzioni(o) {
  const out = [], t = o.totale, pc = t.pcVol, e0 = o.scadenze[0], pr = o.prezzo;
  if (pc != null) {
    let titolo, tono, x = `Sulle prossime scadenze si sono scambiate ${f0(t.putVol)} put contro ${f0(t.callVol)} call: rapporto put/call ${f2(pc)}.`;
    if (pc >= 1.3) { titolo = 'Forte domanda di protezione'; tono = 'negativo'; x += ' Prevalgono nettamente le put: molti operatori si coprono dai ribassi (o scommettono su di essi). Di solito accompagna nervosismo.'; }
    else if (pc >= 1.0) { titolo = 'Prevale leggermente la protezione'; tono = 'attenzione'; x += o.simbolo === 'GLD' ? ' Le put superano di poco le call: un po\' più di coperture da un calo dell\'oro (o scommesse al ribasso). Conta soprattutto come cambia il rapporto nel tempo.' : ' Le put superano di poco le call. Per gli ETF azionari un rapporto intorno a 1 è normale: molti fondi comprano put per coprire i portafogli. Conta soprattutto la variazione nel tempo.'; }
    else if (pc >= 0.7) { titolo = 'Equilibrio con prevalenza delle call'; tono = 'neutro'; x += ' Le call superano le put: più aggressione al rialzo che ricerca di protezione.'; }
    else { titolo = 'Prevale l\'aggressione al rialzo'; tono = 'positivo'; x += ' Le call dominano: molti operatori scommettono sulla salita (o si coprono da una salita se sono corti). Spesso segnala fiducia, a volte troppa.'; }
    out.push({ t: titolo, tono, x });
  }
  if (e0 && t.callVol + t.putVol > 0) { const sh = (e0.callVol + e0.putVol) / (t.callVol + t.putVol) * 100; out.push({ t: 'Quanto pesa la scadenza più vicina', tono: sh >= 50 ? 'attenzione' : 'neutro', x: `La scadenza del ${dataIt(e0.scadenza)} (${e0.giorni === 0 ? 'oggi' : 'tra ' + e0.giorni + ' giorni'}) ha una quota dei volumi pari a ${f0(sh)}%: ${sh >= 50 ? 'sono scambi di brevissimo termine, spesso tattici (scommesse e coperture di giornata), che dicono poco sulle aspettative di fondo.' : 'i volumi sono distribuiti anche su scadenze più lontane, segno di coperture e posizioni meno tattiche.'}` }); }
  if (o.muroPut && o.muroCall) out.push({ t: 'Dove sono concentrate le posizioni', tono: 'neutro', x: `Il maggior numero di contratti aperti: put a ${f0(o.muroPut.k)} (${f0(o.muroPut.oi)} contratti, sotto il prezzo di ${f2(pr)}) e call a ${f0(o.muroCall.k)} (${f0(o.muroCall.oi)} contratti, sopra). Sono livelli che il mercato osserva: le put sotto il prezzo rappresentano protezione, le call sopra aspettative o coperture al rialzo.` });
  const tp = o.topPut[0], tc = o.topCall[0];
  if (tp && tc) out.push({ t: 'Strike più scambiati', tono: 'neutro', x: `Oggi le put più scambiate sono allo strike ${f0(tp.k)} (${f0(tp.v)} contratti) e le call allo strike ${f0(tc.k)} (${f0(tc.v)}). ${tp.k < pr * 0.99 ? 'Put molto sotto il prezzo: protezione dai cali.' : 'Put vicine al prezzo: coperture e scommesse di breve.'} ${tc.k > pr * 1.01 ? 'Call sopra il prezzo: scommesse sul rialzo.' : 'Call vicine al prezzo: attività tattica di breve.'}` });
  return out;
}

module.exports = { getVolumes, getVolChart, getOptions, analizza, quadro, BASKET };
