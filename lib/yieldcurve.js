// lib/yieldcurve.js
//
// CURVA DEI RENDIMENTI dei Treasury USA (rendimento in funzione della scadenza) con la storia degli ultimi 5 anni, per la pagina "Volumi" (sezione obbligazionaria).
// Dati UFFICIALI del Tesoro USA (Daily Treasury Par Yield Curve Rates e Real Yield Curve Rates): nessuna chiave, nessun dato scritto a mano.
// Da qui si ricavano, con regole fisse (nessuna AI):
//  · la forma della curva (normale, piatta, invertita, a gobba) e gli spread tra scadenze (10 anni − 2 anni, 10 anni − 3 mesi, 30 anni − 5 anni);
//  · come si è mossa (irripidimento o appiattimento, rialzista o ribassista) su 1 giorno, 1 settimana e 1 mese, con la spiegazione di cosa significa per tassi, inflazione e crescita;
//  · le inversioni (quando sono iniziate e finite) e gli altri cambiamenti recenti;
//  · l'inflazione attesa (breakeven = rendimento nominale − rendimento reale) e il rendimento reale;
//  · i segnali sintetici: recessione, incertezza, inflazione, crescita. (Le aspettative sui tassi Fed le calcola la pagina, che ha già il tasso Fed e FedWatch.)

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0 Safari/537.36';
const BASE = 'https://home.treasury.gov/resource-center/data-chart-center/interest-rates/daily-treasury-rates.csv';
// chiave, mesi, etichetta
const MATS = [['1M', 1, '1 mese'], ['2M', 2, '2 mesi'], ['3M', 3, '3 mesi'], ['4M', 4, '4 mesi'], ['6M', 6, '6 mesi'], ['1Y', 12, '1 anno'], ['2Y', 24, '2 anni'], ['3Y', 36, '3 anni'],
  ['5Y', 60, '5 anni'], ['7Y', 84, '7 anni'], ['10Y', 120, '10 anni'], ['20Y', 240, '20 anni'], ['30Y', 360, '30 anni']];
const KEYS = MATS.map((m) => m[0]);
const REAL_KEYS = ['5Y', '7Y', '10Y', '20Y', '30Y'];

const HEAD = (h) => { const m = /^\s*"?(\d+(?:\.\d+)?)\s*(mo|month|yr|year)\b/i.exec(h.replace(/"/g, '')); if (!m) return null; const n = parseFloat(m[1]); const mesi = /^(mo|month)/i.test(m[2]) ? n : n * 12; const k = MATS.find((x) => x[1] === mesi); return k ? k[0] : null; };
function splitCsv(line) { const out = []; let cur = '', q = false; for (const ch of line) { if (ch === '"') { q = !q; continue; } if (ch === ',' && !q) { out.push(cur); cur = ''; continue; } cur += ch; } out.push(cur); return out; }
function parseCsv(text) {
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2) return [];
  const heads = splitCsv(lines[0]).map((h, i) => (i === 0 ? 'date' : HEAD(h)));
  const rows = [];
  for (const l of lines.slice(1)) {
    const c = splitCsv(l); const d = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(c[0] || ''); if (!d) continue;
    const y = {}; heads.forEach((k, i) => { if (i > 0 && k) { const v = parseFloat(c[i]); if (isFinite(v)) y[k] = v; } });
    if (Object.keys(y).length) rows.push({ date: `${d[3]}-${d[1]}-${d[2]}`, y });
  }
  return rows.sort((a, b) => (a.date < b.date ? -1 : 1));
}
async function fetchYear(type, year) {
  const url = `${BASE}/${year}/all?type=${type}&field_tdr_date_value=${year}&page&_format=csv`;
  const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error('Tesoro USA ' + res.status);
  return parseCsv(await res.text());
}

const pb = (v) => Math.round(v * 100);                      // punti percentuali → punti base
const f2 = (v) => v.toFixed(2).replace('.', ',');
const sg = (n) => (n > 0 ? '+' : n < 0 ? '−' : '') + Math.abs(n);
const DOW = ['dom', 'lun', 'mar', 'mer', 'gio', 'ven', 'sab'], MESI = ['gen', 'feb', 'mar', 'apr', 'mag', 'giu', 'lug', 'ago', 'set', 'ott', 'nov', 'dic'];
const dIt = (iso) => { const d = new Date(iso + 'T12:00:00Z'); return `${DOW[d.getUTCDay()]} ${d.getUTCDate()} ${MESI[d.getUTCMonth()]}`; };
const dItY = (iso) => `${dIt(iso)} ${iso.slice(0, 4)}`;

// ---------- classificazione dei movimenti della curva ----------
// d2 e d10 = variazione (in punti base) dei rendimenti a 2 e a 10 anni; d3m a 3 mesi (serve solo a descrivere). Soglia minima: sotto 2 pb la curva si considera ferma.
const SPIEGA = {
  stabile: ['Curva ferma', 'neutro', 'Nessuno spostamento significativo: i rendimenti a 2 e a 10 anni sono quasi invariati. Il mercato non ha cambiato le sue aspettative su tassi, inflazione e crescita.'],
  bullSteep: ['Irripidimento rialzista (bull steepener)', 'positivo', 'I rendimenti scendono e quelli a breve scendono più di quelli a lungo. Di solito il mercato sta scontando tagli dei tassi o teme un rallentamento: la Fed sembra meno dura e le scadenze brevi, più legate alla politica monetaria, reagiscono per prime.'],
  bearSteep: ['Irripidimento ribassista (bear steepener)', 'attenzione', 'I rendimenti salgono e quelli a lungo salgono più di quelli a breve. Di solito segnala inflazione attesa più alta, più titoli di Stato da collocare (deficit) o una crescita forte: chi presta a lungo chiede un premio maggiore.'],
  bullFlat: ['Appiattimento rialzista (bull flattener)', 'attenzione', 'I rendimenti scendono e quelli a lungo scendono più di quelli a breve. Di solito cala la fiducia nella crescita e nell\'inflazione futura, oppure c\'è domanda di titoli lunghi come rifugio: è un segnale di prudenza.'],
  bearFlat: ['Appiattimento ribassista (bear flattener)', 'negativo', 'I rendimenti salgono e quelli a breve salgono più di quelli a lungo. Di solito il mercato scommette su una Fed più restrittiva (più rialzi o tagli più lontani): spesso accade a fine ciclo e può preparare un\'inversione della curva.'],
  paraSu: ['Spostamento parallelo al rialzo', 'attenzione', 'Tutte le scadenze salgono quasi della stessa quantità: cambia il livello generale dei tassi attesi, non la forma della curva.'],
  paraGiu: ['Spostamento parallelo al ribasso', 'positivo', 'Tutte le scadenze scendono quasi della stessa quantità: cambia il livello generale dei tassi attesi, non la forma della curva.'],
  twistApp: ['Appiattimento a forbice (twist)', 'negativo', 'I rendimenti a breve salgono mentre quelli a lungo scendono: il mercato si aspetta tassi alti ora che frenano crescita e inflazione più avanti. È la configurazione che più spesso precede un\'inversione della curva.'],
  twistIrr: ['Irripidimento a forbice (twist)', 'attenzione', 'I rendimenti a breve scendono mentre quelli a lungo salgono: il mercato prezza tagli dei tassi ma teme inflazione o deficit più avanti.'],
};
function classifica(d2, d10) {
  const small = Math.abs(d2) < 2 && Math.abs(d10) < 2;
  if (small) return 'stabile';
  if (d2 > 0 && d10 < 0) return 'twistApp';
  if (d2 < 0 && d10 > 0) return 'twistIrr';
  const diff = d10 - d2;                       // >0: i lunghi si sono mossi più dei corti verso l'alto o meno verso il basso
  if (d2 >= 0 && d10 >= 0) return diff >= 2 ? 'bearSteep' : diff <= -2 ? 'bearFlat' : 'paraSu';
  return diff >= 2 ? 'bullFlat' : diff <= -2 ? 'bullSteep' : 'paraGiu';   // entrambi in calo: se il 10 anni scende meno del 2 anni la curva si irripidisce
}
function movimento(da, a, orizzonte) {
  const y0 = da.y, y1 = a.y; if (y0['2Y'] == null || y0['10Y'] == null || y1['2Y'] == null || y1['10Y'] == null) return null;
  const d2 = pb(y1['2Y'] - y0['2Y']), d10 = pb(y1['10Y'] - y0['10Y']), d3m = y0['3M'] != null && y1['3M'] != null ? pb(y1['3M'] - y0['3M']) : null, d30 = y0['30Y'] != null && y1['30Y'] != null ? pb(y1['30Y'] - y0['30Y']) : null;
  const tipo = classifica(d2, d10), [titolo, tono, testo] = SPIEGA[tipo];
  const s0 = pb(y0['10Y'] - y0['2Y']), s1 = pb(y1['10Y'] - y1['2Y']);
  return { orizzonte, da: da.date, a: a.date, d3m, d2, d10, d30, spread0: s0, spread1: s1, dSpread: s1 - s0, tipo, titolo, tono, testo,
    numeri: `2 anni ${sg(d2)} pb, 10 anni ${sg(d10)} pb: la differenza tra 10 e 2 anni passa da ${sg(s0)} a ${sg(s1)} pb.` };
}

// ---------- forma della curva ----------
function forma(y) {
  const s210 = y['10Y'] != null && y['2Y'] != null ? pb(y['10Y'] - y['2Y']) : null, s3m10 = y['10Y'] != null && y['3M'] != null ? pb(y['10Y'] - y['3M']) : null, s530 = y['30Y'] != null && y['5Y'] != null ? pb(y['30Y'] - y['5Y']) : null;
  const mid = ['1Y', '2Y', '3Y', '5Y', '7Y'].map((k) => y[k]).filter((v) => v != null), maxMid = mid.length ? Math.max(...mid) : null;
  const gobba = maxMid != null && y['3M'] != null && y['30Y'] != null && maxMid - Math.max(y['3M'], y['30Y']) >= 0.05;
  const inv = [];
  if (s210 != null && s210 < 0) inv.push('10 anni − 2 anni');
  if (s3m10 != null && s3m10 < 0) inv.push('10 anni − 3 mesi');
  let tipo, titolo, testo, tono;
  if (inv.length) { tipo = 'invertita'; titolo = 'Curva invertita'; tono = 'negativo';
    testo = `I rendimenti a breve superano quelli a lungo (${inv.join(' e ')}). È il segnale storicamente più affidabile di una recessione futura, di solito entro 6-24 mesi: non è una certezza e non dice quando. Succede quando la banca centrale tiene i tassi alti e il mercato si aspetta che l'economia rallenti e che i tassi debbano scendere.`; }
  else if (gobba) { tipo = 'gobba'; titolo = 'Curva a gobba'; tono = 'attenzione';
    testo = `I rendimenti più alti stanno nel medio termine, non alle estremità (massimo ${f2(maxMid)}% tra 1 e 7 anni, contro ${f2(y['3M'])}% a 3 mesi e ${f2(y['30Y'])}% a 30 anni): il mercato si aspetta tassi alti per qualche anno e più bassi dopo. È una forma di transizione, spesso vicina a un'inversione.`; }
  else if (s210 != null && s210 < 30) { tipo = 'piatta'; titolo = 'Curva piatta'; tono = 'attenzione';
    testo = `La differenza tra 10 e 2 anni è di appena ${sg(s210)} pb: il mercato vede poca differenza tra breve e lungo periodo. Di solito è un segnale di incertezza: crescita che rallenta o banca centrale che ha già stretto molto. Con spread sotto zero sarebbe inversione.`; }
  else if (s210 != null && s210 >= 150) { tipo = 'ripida'; titolo = 'Curva molto ripida'; tono = 'positivo';
    testo = `10 anni − 2 anni = ${sg(s210)} pb: i tassi a breve sono molto più bassi di quelli a lungo. È tipico delle fasi di uscita da una recessione o di politica monetaria molto accomodante, e della ripresa della crescita.`; }
  else { tipo = 'normale'; titolo = 'Curva normale, in pendenza'; tono = 'positivo';
    testo = `10 anni − 2 anni = ${sg(s210)} pb: i rendimenti salgono con la scadenza, come in un'economia che cresce: chi presta a lungo chiede un premio rispetto a chi presta a breve.`; }
  return { tipo, titolo, tono, testo, s210, s3m10, s530, inversioni: inv };
}

// ---------- storia degli spread: serie (alleggerita) ed episodi di inversione ----------
const SERIES = { '2s10s': ['10Y', '2Y', '10 anni − 2 anni'], '3m10y': ['10Y', '3M', '10 anni − 3 mesi'], '5s30s': ['30Y', '5Y', '30 anni − 5 anni'] };
function spreadSeries(rows, id) {
  const [a, b] = SERIES[id]; const out = rows.filter((r) => r.y[a] != null && r.y[b] != null).map((r) => [r.date, pb(r.y[a] - r.y[b])]);
  const cut = Math.max(0, out.length - 260);              // l'ultimo anno giorno per giorno, prima una volta a settimana
  return out.filter((_, i) => i >= cut || i % 5 === 0 || i === out.length - 1);
}
function episodi(rows, id) {
  const [a, b] = SERIES[id]; const ep = []; let cur = null;
  rows.forEach((r) => {
    if (r.y[a] == null || r.y[b] == null) return; const v = pb(r.y[a] - r.y[b]);
    if (v < 0) { if (!cur) cur = { da: r.date, a: r.date, giorni: 0, min: v }; cur.a = r.date; cur.giorni++; cur.min = Math.min(cur.min, v); } else if (cur) { cur.fine = r.date; ep.push(cur); cur = null; }
  });
  if (cur) { cur.inCorso = true; ep.push(cur); }
  return ep.filter((e) => e.giorni >= 5);
}

// ---------- inflazione attesa e rendimento reale ----------
function breakeven(nom, real) { const o = {}; REAL_KEYS.forEach((k) => { if (nom[k] != null && real[k] != null) o[k] = Math.round((nom[k] - real[k]) * 100) / 100; }); return o; }

// ---------- segnali sintetici ----------
function segnali(rows, ultimo, fm, ep, be, beMese, realOggi, realMese) {
  const out = [];
  const gg = (iso, n) => { const t = Date.parse(ultimo.date) - Date.parse(iso); return Math.round(t / 86400000); };
  // 1) recessione: inversione in corso o appena finita
  const inCorso = ['2s10s', '3m10y'].map((id) => ({ id, e: ep[id].filter((x) => x.inCorso)[0] })).filter((x) => x.e);
  const recenti = ['2s10s', '3m10y'].map((id) => ({ id, e: ep[id].filter((x) => !x.inCorso && x.fine && gg(x.fine) <= 120)[0] })).filter((x) => x.e);
  if (inCorso.length) { const e = inCorso[0].e; out.push({ id: 'recessione', titolo: 'Rischio recessione', stato: 'allerta', testo: `La curva è invertita (${SERIES[inCorso[0].id][2]}) dal ${dItY(e.da)}, da ${e.giorni} sedute, con un minimo di ${sg(e.min)} pb. Storicamente una recessione arriva entro 6-24 mesi dall'inizio dell'inversione, ma non è automatico.` }); }
  else if (recenti.length) { const e = recenti[0].e; out.push({ id: 'recessione', titolo: 'Rischio recessione', stato: 'attenzione', testo: `L'inversione (${SERIES[recenti[0].id][2]}) è finita il ${dIt(e.fine)} dopo ${e.giorni} sedute. Attenzione: la recessione, quando c'è, spesso arriva DOPO la fine dell'inversione, perché la curva si irripidisce quando la banca centrale comincia a tagliare.` }); }
  else out.push({ id: 'recessione', titolo: 'Rischio recessione', stato: 'ok', testo: `Nessuna inversione in corso né nelle ultime settimane (10 anni − 2 anni ${sg(fm.s210)} pb, 10 anni − 3 mesi ${sg(fm.s3m10)} pb): da questo segnale la curva non indica una recessione vicina.` });
  // 2) incertezza: curva piatta
  out.push(fm.tipo === 'piatta' || fm.tipo === 'gobba' ? { id: 'incertezza', titolo: 'Incertezza', stato: 'attenzione', testo: `${fm.titolo}: ${fm.tipo === 'piatta' ? `10 anni − 2 anni a ${sg(fm.s210)} pb. Quando la curva si appiattisce il mercato non sa se prevarranno crescita o rallentamento: più rischio di cambi di direzione.` : 'il massimo dei rendimenti sta a metà della curva, segno di aspettative in transizione.'}` }
    : fm.tipo === 'invertita' ? { id: 'incertezza', titolo: 'Incertezza', stato: 'allerta', testo: 'Curva invertita: il mercato scommette su un rallentamento e su tassi futuri più bassi di quelli di oggi.' }
      : { id: 'incertezza', titolo: 'Incertezza', stato: 'ok', testo: `La curva ha una pendenza chiara (10 anni − 2 anni ${sg(fm.s210)} pb): le aspettative su breve e lungo periodo sono ben distinte, quindi meno incertezza.` });
  // 3) inflazione attesa
  if (be['10Y'] != null) {
    const b10 = be['10Y'], b5 = be['5Y'], fwd = b5 != null ? Math.round((2 * b10 - b5) * 100) / 100 : null, ch = beMese && beMese['10Y'] != null ? pb(b10 - beMese['10Y']) : null;
    const stato = b10 > 2.5 || b10 < 1.8 ? 'attenzione' : 'ok';
    out.push({ id: 'inflazione', titolo: 'Inflazione attesa', stato, testo: `Il mercato prezza un'inflazione media del ${f2(b10)}% nei prossimi 10 anni${b5 != null ? ` (${f2(b5)}% nei prossimi 5)` : ''}${fwd != null ? `, ${f2(fwd)}% tra 5 e 10 anni` : ''}${ch != null ? `; in un mese ${sg(ch)} pb` : ''}. ${b10 > 2.5 ? 'È sopra l\'obiettivo della Fed (2%): il mercato non crede che l\'inflazione rientri presto.' : b10 < 1.8 ? 'È sotto l\'obiettivo della Fed (2%): il mercato teme una crescita debole.' : 'È vicina all\'obiettivo della Fed (2%): aspettative ancorate.'}` });
  }
  // 4) crescita: rendimento reale e pendenza
  if (realOggi['10Y'] != null) {
    const r10 = realOggi['10Y'], ch = realMese && realMese['10Y'] != null ? pb(r10 - realMese['10Y']) : null;
    const stato = r10 >= 2 ? 'attenzione' : 'ok';
    out.push({ id: 'crescita', titolo: 'Crescita e condizioni finanziarie', stato, testo: `Il rendimento reale a 10 anni (al netto dell'inflazione attesa) è ${f2(r10)}%${ch != null ? ` (${sg(ch)} pb in un mese)` : ''}. ${r10 >= 2 ? 'È alto: denaro caro per famiglie e imprese, un freno per la crescita e per azioni e oro.' : r10 >= 1 ? 'È positivo: i tassi pesano sull\'economia ma non la soffocano.' : 'È basso: condizioni finanziarie favorevoli alla crescita.'} ${fm.s3m10 != null ? `La pendenza 10 anni − 3 mesi (${sg(fm.s3m10)} pb) ${fm.s3m10 < 0 ? 'è negativa: il mercato si aspetta un rallentamento.' : fm.s3m10 < 50 ? 'è bassa: crescita attesa moderata.' : 'è positiva: crescita attesa in linea.'}` : ''}` });
  }
  return out;
}

// ---------- cambiamenti recenti (ultimi ~90 giorni) ----------
function cambiamenti(rows, ep) {
  const out = []; const ultimo = rows[rows.length - 1].date, limite = Date.parse(ultimo) - 90 * 86400000;
  for (const id of ['2s10s', '3m10y']) for (const e of ep[id]) {
    if (e.fine && Date.parse(e.fine) >= limite) out.push({ data: e.fine, tipo: 'fine-inversione', testo: `${SERIES[id][2]}: l'inversione è finita il ${dItY(e.fine)} dopo ${e.giorni} sedute (minimo ${sg(e.min)} pb). La curva è tornata in pendenza positiva: spesso succede quando il mercato scommette sui tagli dei tassi.` });
    if (Date.parse(e.da) >= limite) out.push({ data: e.da, tipo: 'inizio-inversione', testo: `${SERIES[id][2]}: l'inversione è iniziata il ${dItY(e.da)}. Rendimenti corti sopra i lunghi: il mercato si aspetta un rallentamento.` });
  }
  const k = rows.filter((r) => r.date >= new Date(limite).toISOString().slice(0, 10));
  const gr = [];
  for (let i = 1; i < k.length; i++) { const a = k[i - 1].y, b = k[i].y; if (a['10Y'] == null || b['10Y'] == null || a['2Y'] == null || b['2Y'] == null) continue; gr.push({ data: k[i].date, d10: pb(b['10Y'] - a['10Y']), d2: pb(b['2Y'] - a['2Y']), da: k[i - 1], a: k[i] }); }
  gr.sort((x, y) => Math.max(Math.abs(y.d10), Math.abs(y.d2)) - Math.max(Math.abs(x.d10), Math.abs(x.d2))).slice(0, 3).forEach((g) => {
    if (Math.max(Math.abs(g.d10), Math.abs(g.d2)) < 7) return; const m = movimento(g.da, g.a, '1 giorno');
    out.push({ data: g.data, tipo: 'salto', testo: `${dItY(g.data)}: movimento netto della curva (2 anni ${sg(g.d2)} pb, 10 anni ${sg(g.d10)} pb): ${m.titolo.toLowerCase()}. ${m.testo}` });
  });
  return out.sort((a, b) => (a.data < b.data ? 1 : -1)).slice(0, 6);
}

// ---------- calcolo ----------
let _cache = null;
async function getYieldCurve() {
  if (_cache && Date.now() - _cache.at < 25 * 60 * 1000) return _cache.out;
  const Y = new Date().getUTCFullYear(), anni = [Y - 4, Y - 3, Y - 2, Y - 1, Y];
  const nomP = anni.map((a) => fetchYear('daily_treasury_yield_curve', a)), realP = anni.map((a) => fetchYear('daily_treasury_real_yield_curve', a).catch(() => []));
  const nomS = await Promise.allSettled(nomP); const realS = await Promise.all(realP);
  const rows = nomS.flatMap((r) => (r.status === 'fulfilled' ? r.value : [])).sort((a, b) => (a.date < b.date ? -1 : 1));
  if (rows.length < 30) throw new Error('curva dei rendimenti non disponibile (Tesoro USA)');
  const realMap = new Map(realS.flat().map((r) => [r.date, r.y]));
  const N = rows.length, at = (n) => rows[Math.max(0, N - 1 - n)];
  const ultimo = rows[N - 1];
  const H = [['ieri', 1, '1 giorno'], ['settimana', 5, '1 settimana'], ['mese', 21, '1 mese'], ['mesi3', 63, '3 mesi'], ['mesi6', 126, '6 mesi'], ['anno', 252, '1 anno']];
  const curve = { oggi: { date: ultimo.date, y: ultimo.y } }; H.forEach(([k, n]) => { const r = at(n); curve[k] = { date: r.date, y: r.y }; });
  const fm = forma(ultimo.y);
  const mov = {}; [['1g', 1, '1 giorno'], ['1s', 5, '1 settimana'], ['1m', 21, '1 mese']].forEach(([k, n, lab]) => { mov[k] = movimento(at(n), ultimo, lab); });
  const ep = {}; const ser = {}; Object.keys(SERIES).forEach((id) => { ep[id] = episodi(rows, id); ser[id] = spreadSeries(rows, id); });
  // breakeven e reali: si cerca la riga più recente che ha entrambi (i reali escono con lo stesso calendario ma possono avere un giorno di ritardo)
  const conReali = rows.filter((r) => realMap.has(r.date)); const ultR = conReali[conReali.length - 1];
  const beAt = (n) => { const r = conReali[Math.max(0, conReali.length - 1 - n)]; return r ? { date: r.date, y: breakeven(r.y, realMap.get(r.date)), real: realMap.get(r.date) } : null; };
  const b0 = ultR ? beAt(0) : null, bm = ultR ? beAt(21) : null, b3 = ultR ? beAt(63) : null, ba = ultR ? beAt(252) : null;
  const be10 = conReali.map((r) => [r.date, Math.round((r.y['10Y'] - realMap.get(r.date)['10Y']) * 100) / 100]).filter((p) => isFinite(p[1]));
  const cutB = Math.max(0, be10.length - 504), be10s = be10.filter((_, i) => i >= cutB && (i % 3 === 0 || i === be10.length - 1));
  const real10 = conReali.map((r) => [r.date, realMap.get(r.date)['10Y']]).filter((p) => isFinite(p[1])).filter((_, i, a) => i >= a.length - 504 && (i % 3 === 0 || i === a.length - 1));
  const sig = segnali(rows, ultimo, fm, ep, b0 ? b0.y : {}, bm ? bm.y : null, b0 ? b0.real : {}, bm ? bm.real : null);
  const out = {
    generatedAt: new Date().toISOString(), asOf: ultimo.date, anni: anni[0] + '-' + Y,
    source: 'Tesoro USA — Daily Treasury Par Yield Curve Rates e Real Yield Curve Rates (dati ufficiali, aggiornati ogni giorno di borsa)',
    scadenze: MATS.map(([k, m, l]) => ({ k, mesi: m, label: l })),
    curve, forma: fm, movimenti: mov, spread: { serie: ser, episodi: ep, definizioni: Object.fromEntries(Object.entries(SERIES).map(([k, v]) => [k, v[2]])) },
    inflazione: { data: b0 && b0.date, oggi: b0 && b0.y, mese: bm && bm.y, mesi3: b3 && b3.y, anno: ba && ba.y, reali: { oggi: b0 && b0.real, mese: bm && bm.real, anno: ba && ba.real }, be10: be10s, real10,
      forward5y5y: b0 && b0.y['5Y'] != null && b0.y['10Y'] != null ? Math.round((2 * b0.y['10Y'] - b0.y['5Y']) * 100) / 100 : null },
    segnali: sig, cambiamenti: cambiamenti(rows, ep),
  };
  _cache = { at: Date.now(), out };
  return out;
}

module.exports = { getYieldCurve, parseCsv, classifica, movimento, forma, MATS };
