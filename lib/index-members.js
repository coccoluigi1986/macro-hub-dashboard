// lib/index-members.js
//
// ELENCHI DEGLI INDICI (S&P 500, Nasdaq-100, Dow Jones), RILETTI DA SOLI OGNI 12 ORE.
//  · S&P 500 e Dow Jones: le tabelle di Wikipedia.
//  · Nasdaq-100: elenco ufficiale (api.nasdaq.com) e, se non risponde, la tabella di Wikipedia. Dai server di Vercel il Nasdaq non risponde.
// Un elenco nuovo si accetta solo se è credibile: numero di titoli giusto, quasi tutto uguale al precedente e i nomi nuovi davvero quotati.
// Se una fonte non risponde o non convince, resta l'ultimo elenco buono (memoria condivisa di Vercel); heatmap-data.json è l'ultima riserva.
// La rilettura avviene in sottofondo: chi apre la pagina non aspetta. I prezzi non passano di qui (lib/heatmap.js).

const DATA = require('./heatmap-data.json');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0 Safari/537.36';
const WIKI_UA = 'index-list-reader/1.0';
const DOW_SALVATO = 'MMM GOOGL AXP AMGN AMZN AAPL BA CAT CVX CSCO KO DIS GS HD HON IBM JNJ JPM MCD MRK MSFT NKE NVDA PG CRM SHW TRV UNH V WMT'.split(' ');   // in vigore dal 29 giugno 2026
const OGNI_MS = 12 * 3600e3, RIPROVA_MS = 30 * 60e3, ATTESA_MS = 7000;
const CHIAVE = 'macrohub-index-members-v2';
const REGOLE = { sp500: { min: 495, max: 510, uguali: 0.92 }, nasdaq100: { min: 98, max: 106, uguali: 0.8 }, dow: { min: 30, max: 30, uguali: 0.9 } };
const SETTORI_YAHOO = { 'Technology': 'Information Technology', 'Consumer Cyclical': 'Consumer Discretionary', 'Healthcare': 'Health Care', 'Financial Services': 'Financials', 'Communication Services': 'Communication Services', 'Consumer Defensive': 'Consumer Staples', 'Industrials': 'Industrials', 'Energy': 'Energy', 'Utilities': 'Utilities', 'Real Estate': 'Real Estate', 'Basic Materials': 'Materials' };

const GICS = new Set(Object.values(SETTORI_YAHOO));   // gli 11 settori ufficiali
const salvato = () => ({ t: 0, dal: { sp500: DATA.asOf, nasdaq100: DATA.asOf, dow: DATA.asOf }, sp500: DATA.sp500, nasdaq100: DATA.nasdaq100, dow: DOW_SALVATO });
const pulito = (s) => String(s || '').replace(/<sup[\s\S]*?<\/sup>/gi, '').replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&#160;|&nbsp;/g, ' ').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, ' ').trim();
const sigla = (s) => String(s || '').replace(/\./g, '-').toUpperCase().trim();

async function scarica(url, headers, attesa = ATTESA_MS) {
  const r = await fetch(url, { headers, signal: AbortSignal.timeout(attesa) });
  if (!r.ok) throw new Error(new URL(url).hostname + ' ' + r.status);
  return r;
}
async function paginaWiki(titolo) {
  const r = await scarica('https://en.wikipedia.org/w/api.php?action=parse&format=json&prop=text&redirects=1&page=' + encodeURIComponent(titolo), { 'User-Agent': WIKI_UA });
  return (await r.json()).parse.text['*'];
}
async function leggiSp500() {
  const html = await paginaWiki('List of S&P 500 companies');
  for (const t of html.match(/<table[\s\S]*?<\/table>/gi) || []) {
    const rows = t.match(/<tr[\s\S]*?<\/tr>/gi) || [], hs = ((rows[0] || '').match(/<th[\s\S]*?<\/th>/gi) || []).map(pulito);
    const iT = hs.findIndex((h) => /symbol/i.test(h)), iN = hs.findIndex((h) => /security/i.test(h)), iS = hs.findIndex((h) => /gics sector/i.test(h)), iU = hs.findIndex((h) => /sub-industry/i.test(h));
    if (iT < 0 || iN < 0 || iS < 0) continue;
    const out = [];
    for (const row of rows.slice(1)) { const td = (row.match(/<t[dh][\s\S]*?<\/t[dh]>/gi) || []).map(pulito); if (td.length > Math.max(iT, iN, iS)) out.push({ s: sigla(td[iT]), n: td[iN], sec: td[iS], sub: td[iU] || '' }); }
    if (out.length) return out;
  }
  throw new Error('tabella S&P 500 non trovata');
}
async function leggiDow() {
  const html = await paginaWiki('List of Dow Jones Industrial Average companies');
  for (const t of html.match(/<table[\s\S]*?<\/table>/gi) || []) {
    const s = [...t.matchAll(/<a [^>]*class="external text"[^>]*>([A-Z.]{1,5})<\/a>/g)].map((m) => sigla(m[1]));
    if (s.length >= 28 && s.length <= 32) return s;
  }
  throw new Error('tabella Dow Jones non trovata');
}
async function nasdaqUfficiale() {
  const r = await scarica('https://api.nasdaq.com/api/quote/list-type/nasdaq100', { 'User-Agent': UA, Accept: 'application/json, text/plain, */*', Origin: 'https://www.nasdaq.com', Referer: 'https://www.nasdaq.com/' }, 2500);
  const rows = (await r.json()).data.data.rows;
  if (!rows || rows.length < REGOLE.nasdaq100.min) throw new Error('elenco del Nasdaq incompleto');
  return rows.map((x) => ({ s: sigla(x.symbol), n: String(x.companyName || x.symbol).replace(/\s+(Class [A-C] )?(Common Stock|Ordinary Shares|American Depositary Shares|Capital Stock|Common Shares)\b.*$/i, '').replace(/,?\s+Inc\.?$/i, '').trim() }));
}
async function nasdaqWiki() {
  const html = await paginaWiki('List of NASDAQ-100 companies');
  for (const t of html.match(/<table[\s\S]*?<\/table>/gi) || []) {
    const rows = t.match(/<tr[\s\S]*?<\/tr>/gi) || [], hs = ((rows[0] || '').match(/<th[\s\S]*?<\/th>/gi) || []).map(pulito);
    const iT = hs.findIndex((h) => /ticker|symbol/i.test(h)), iN = hs.findIndex((h) => /company/i.test(h));
    if (iT < 0 || iN < 0 || rows.length < REGOLE.nasdaq100.min) continue;
    return rows.slice(1).map((row) => (row.match(/<t[dh][\s\S]*?<\/t[dh]>/gi) || []).map(pulito)).filter((td) => td.length > Math.max(iT, iN)).map((td) => ({ s: sigla(td[iT]), n: td[iN] }));
  }
  throw new Error('tabella Nasdaq-100 non trovata');
}
const leggiNasdaq = () => nasdaqUfficiale().catch(() => nasdaqWiki());
// settore di un titolo del Nasdaq che non è nell'S&P 500 (le due fonti non lo danno nella classificazione usata dal sito)
async function profilo(aiuti, s) {
  try {
    const sess = await aiuti.sessione(false);
    const r = await scarica('https://query2.finance.yahoo.com/v10/finance/quoteSummary/' + encodeURIComponent(s) + '?modules=assetProfile&crumb=' + encodeURIComponent(sess.crumb), { 'User-Agent': UA, cookie: sess.cookie });
    const p = (await r.json()).quoteSummary.result[0].assetProfile;
    return { sec: SETTORI_YAHOO[p.sector] || '', sub: p.industry || '' };
  } catch (e) { return { sec: '', sub: '' }; }
}
// il sotto-settore in italiano: prima quelli già noti, poi il traduttore del sito
async function inItaliano(voci) {
  const noti = {}; for (const m of [...DATA.sp500, ...DATA.nasdaq100]) if (m.sub && m.ind) noti[m.sub] = m.ind;
  const mancano = [...new Set(voci.filter((v) => !v.ind && v.sub && !noti[v.sub]).map((v) => v.sub))];
  let tr = new Map(); if (mancano.length) try { tr = await require('./news-feed').translateAll(mancano, 3000); } catch (e) { /* restano in inglese */ }
  for (const v of voci) if (!v.ind) { const t = noti[v.sub] || tr.get(v.sub) || v.sub || ''; v.ind = t ? t.charAt(0).toUpperCase() + t.slice(1) : ''; }
  return voci;
}

function credibile(oggi, prima, r) {
  const a = new Set(oggi);
  return oggi.length >= r.min && oggi.length <= r.max && a.size === oggi.length && oggi.every((s) => /^[A-Z0-9-]{1,8}$/.test(s)) && prima.filter((s) => a.has(s)).length >= prima.length * r.uguali;
}
// vero se l'elenco nuovo si può usare: credibile e, per i nomi mai visti, con un prezzo vero
async function accetta(aiuti, nome, oggi, prima) {
  if (!oggi || !credibile(oggi, prima, REGOLE[nome])) return false;
  const nuovi = oggi.filter((s) => !prima.includes(s));
  if (!nuovi.length) return true;
  const q = await aiuti.quotazioni(nuovi).catch(() => ({}));
  return nuovi.every((s) => q[s] && q[s].p > 0);
}

async function aggiorna(prima, aiuti) {
  const zitto = (p) => p.catch((e) => { console.warn('elenchi degli indici:', e.message); return null; });
  const [sp, nq, dow] = await Promise.all([zitto(leggiSp500()), zitto(leggiNasdaq()), zitto(leggiDow())]);
  const oggi = new Date().toISOString().slice(0, 10);
  const n = { t: Date.now(), dal: Object.assign({}, prima.dal), sp500: prima.sp500, nasdaq100: prima.nasdaq100, dow: prima.dow };
  const note = {}; for (const m of [...DATA.sp500, ...DATA.nasdaq100, ...prima.sp500, ...prima.nasdaq100]) note[m.s] = m;
  let completo = true;

  if (sp && sp.every((x) => x.n && GICS.has(x.sec)) && await accetta(aiuti, 'sp500', sp.map((x) => x.s), prima.sp500.map((x) => x.s))) {
    n.sp500 = await inItaliano(sp.map((x) => { const v = note[x.s]; return { s: x.s, n: v ? v.n : x.n, sec: x.sec, sub: x.sub || (v && v.sub) || '', ind: v && v.sub === x.sub ? v.ind : '' }; }));
    n.dal.sp500 = oggi;
  } else completo = false;

  if (await accetta(aiuti, 'nasdaq100', nq && nq.map((x) => x.s), prima.nasdaq100.map((x) => x.s))) {
    const inSp = {}; for (const m of n.sp500) inSp[m.s] = m;
    const voci = [];
    for (const x of nq) {
      if (inSp[x.s]) { voci.push(inSp[x.s]); continue; }
      const v = note[x.s];
      if (v && v.sec) { voci.push(v); continue; }
      const p = await profilo(aiuti, x.s);
      if (!p.sec) completo = false;   // si riprova presto
      voci.push({ s: x.s, n: x.n, sec: p.sec, sub: p.sub, ind: '' });
    }
    n.nasdaq100 = await inItaliano(voci.filter((v) => v.sec));   // senza settore aspetta la prossima lettura: meglio che in una casella vuota
    n.dal.nasdaq100 = oggi;
  } else completo = false;

  // il Dow si prende solo se i suoi 30 sono tutti nell'S&P 500 (da lì arrivano i prezzi)
  if (await accetta(aiuti, 'dow', dow, prima.dow) && dow.every((s) => n.sp500.some((m) => m.s === s))) { n.dow = dow; n.dal.dow = oggi; } else completo = false;

  if (!completo) n.t = Date.now() - OGNI_MS + RIPROVA_MS;
  return n;
}

// ---- memoria: nell'istanza e, fra le istanze, nella Runtime Cache di Vercel ----
let _mem = null, _inCorso = null, _provato = 0, _store = null;
function store() {
  if (!_store) { const { getCache } = require('@vercel/functions'); _store = getCache({ keyHashFunction: (k) => k }); }
  return _store;
}
async function conLimite(fn) {
  let timer;
  try { return await Promise.race([Promise.resolve().then(fn), new Promise((_, no) => { timer = setTimeout(() => no(new Error('tempo scaduto')), 1500); })]); }
  catch (e) { return null; } finally { clearTimeout(timer); }
}
function sottofondo(p) { try { require('@vercel/functions').waitUntil(p); } catch (e) { /* fuori da Vercel la promessa gira comunque */ } }
const buono = (c) => c && c.t && c.dal && Array.isArray(c.sp500) && c.sp500.length > 400 && Array.isArray(c.nasdaq100) && Array.isArray(c.dow);

// aiuti = { quotazioni(sigle), sessione() } di lib/heatmap.js. Risponde subito con l'ultimo elenco buono.
async function getMembers(aiuti) {
  if (!_mem || Date.now() - _mem.t > OGNI_MS) {
    const c = await conLimite(() => store().get(CHIAVE));   // un'altra istanza può averlo già riletto
    if (buono(c) && (!_mem || c.t > _mem.t)) _mem = c;
    if (!_mem) _mem = salvato();
    if (Date.now() - _mem.t > OGNI_MS && !_inCorso && Date.now() - _provato > 60e3) {
      _provato = Date.now();
      _inCorso = aggiorna(_mem, aiuti)
        .then(async (n) => { _mem = n; await conLimite(() => store().set(CHIAVE, n, { ttl: 30 * 86400, name: CHIAVE })); })
        .catch((e) => console.warn('elenchi degli indici:', e.message))
        .finally(() => { _inCorso = null; });
      sottofondo(_inCorso);
    }
  }
  return _mem;
}

module.exports = { getMembers, _interni: { aggiorna, salvato, credibile, REGOLE, attendi: () => _inCorso, azzera: () => { _mem = null; _inCorso = null; _provato = 0; _store = null; } } };
