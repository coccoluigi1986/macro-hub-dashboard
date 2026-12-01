// lib/market-class.js
//
// Riconosce la CRONACA DEI MERCATI: i titoli che raccontano COME SI STANNO MUOVENDO i prezzi ("Wall Street chiude in rialzo", "il rendimento
// del Treasury a 10 anni sale oltre il 5%", "il dollaro cede terreno prima del payrolls", "il petrolio cala", "l'oro scivola").
// Sono notizie diverse dalle altre: non dicono cosa è successo nel mondo, dicono cosa hanno fatto i mercati, e servono ad accorgersi
// quando la direzione dei prezzi non è quella che la notizia dominante farebbe pensare. Nessuna AI, nessun dato scritto a mano:
// solo regole sul testo del titolo (inglese, come arriva dai feed). Usato da lib/market-context.js (elenco per le analisi AI) e da lib/news-feed.js
// (scheda "Cronaca dei mercati" della pagina Notizie).

// classe → [etichetta italiana, soggetto del titolo]
const CLASSES = {
  indici: ['Indici azionari', /\b(wall street|s&p ?500|nasdaq|dow(?: jones)?|russell|dax|ftse(?: ?(?:100|mib))?|stoxx(?: ?600)?|cac ?40|ibex|nikkei|topix|hang seng|kospi|sensex|nifty|csi ?300|shanghai composite|stocks|(?:world|global|european|asian|us|u\.s\.|chinese|japanese|indian|emerging|tech|bank|chip|hk|asia|gulf) (?:shares|equities|markets?)|equit(?:y|ies) (?:markets?|futures|index|indices)|stock (?:markets?|futures|index|indices)|(?:stock|equity|index|e-mini|s&p|nasdaq|dow) futures|markets? (?:rally|slide|tumble|rebound|rise|fall|slump|wrap)|session wrap|major indices)\b/i],
  rendimenti: ['Titoli di Stato', /\b(treasur(?:y|ies)|yields?|bunds?|gilts?|jgbs?|btps?|bond (?:market|yields?|rout|rally|prices?|selloff|sell-off)|bonds? (?:rise|fall|rally|slide|slump|sell)|10-?year|2-?year|30-?year)\b/i],
  valute: ['Dollaro e valute', /\b(dollar|dxy|greenback|euro(?! ?zone| area)|eur\/usd|yen|usd\/jpy|sterling|pound|gbp\/usd|franc|loonie|aussie|yuan|renminbi|forex)\b/i],
  energia: ['Petrolio e gas', /\b(oil|crude|brent|wti|natural gas|lng|opec\+?|henry hub|ttf)\b/i],
  metalli: ['Oro e metalli', /\b(gold|silver|platinum|palladium|copper|bullion|iron ore|aluminium|aluminum|nickel|xau|xag)\b/i],
  crypto: ['Crypto', /\b(bitcoin|btc|ether(?:eum)?|crypto(?:currenc(?:y|ies))?|xrp|solana)\b/i],
};
// il titolo racconta un movimento (verbo o livello), non un commento
const MOVE = /\b(rise[sn]?|rose|rising|fall[s]?|fell|falling|drop(?:s|ped)?|slip(?:s|ped)?|slid(?:e|es)?|slides?|sliding|gain(?:s|ed)?|rall(?:y|ies|ied)|surge[sd]?|surging|jump(?:s|ed)?|tumble[sd]?|sink(?:s)?|sank|climb(?:s|ed)?|edge[sd]?|clos(?:e|es|ed)|end(?:s|ed)?|open(?:s|ed)?|record|highs?|lows?|highest|lowest|strongest|weakest|weaker?|stronger?|higher|lower|steady|steadies|flat|mixed|split|diverge[sd]?|retreat(?:s|ed)?|advance[sd]?|rebound(?:s|ed)?|recover(?:s|ed|y)?|extend(?:s|ed)?|pare[sd]?|dip(?:s|ped)?|soar(?:s|ed)?|plung(?:e|es|ed)|slump(?:s|ed)?|eas(?:e|es|ed)|firm(?:s|ed)?|sell-?off|hit(?:s)?|stall(?:s|ed)?|strengthen(?:s|ed)?|weaken(?:s|ed)?|pull(?:s|ed)? back|bounce[sd]?|lift(?:s|ed)?|reach(?:es|ed)?|top(?:s|ped)?|below|above|toward[s]?|past|pause[sd]?|supported|shrug\w*|weigh\w*|pressure[sd]?|boost\w*|drag\w*|hover\w*|holds?|cling\w*|settle[sd]?|posts?|wrap|find|to \$\d)\b|\d+(?:\.\d+)?%/i;
// commenti, previsioni, guide, prezzi al dettaglio e pubblicità: non sono cronaca
const NOT_WRAP = /\b(price (?:forecast|analysis|prediction)s?|forecasts?|predictions?|what to (?:know|watch)|how to|should you|best (?:\w+ ){0,2}(?:stocks?|etfs?|funds?)|(?:stocks?|shares|etfs?) to (?:buy|watch|sell|own)|top \d+|top \d+ things|buy(?:ing)? (?:the )?dip|explained|why (?:is|are|did|does)|here'?s why|podcast|webinar|newsletter|sponsored|morning (?:bid|brief|brew)|week ahead|things to watch|what is|could (?:hit|reach|touch)|may (?:hit|reach)|technical analysis|elliott wave|support and resistance|key levels?|trade ideas?|poll|survey|opinion|column|commentary|upgrades?|downgrades?|initiates|price targets?|gallons?|gasoline|diesel|repo|rupee|peso|lira|rand|dividend|current price|price of (?:gold|oil)|price on|etfs?|distributions?|declares|announces|fund (?:flows|inflows|outflows))\b/i;
// argomenti vicini ai prezzi ma che non sono prezzi (importazioni, produzione, scorte, conti con l'estero): contano solo se il titolo parla anche di "prices"
const NOT_PRICE = /\b(imports?|exports?|output|production|inventor(?:y|ies)|stockpil\w+|deficit|balance of payments|current account|reserves|supply (?:shock|to|will)|demand to|smuggling)\b/i;
// un titolo su UNA società ("Oracle stock slides", "Nvidia shares jump") non è cronaca di mercato; le espressioni generali ("stocks", "Wall Street") sì
const SINGLE_STOCK = /\b(?!(?:Street|World|Global|European|Asian|Chinese|Japanese|Indian|Emerging|Tech|Bank|Chip|HK|Asia|Gulf|US|Major|Most|Energy|Oil|AI|Small|Large|Growth|Value|Mining|Dividend)\b)[A-Z][A-Za-z.&'’-]{2,}(?:['’]s)? (?:[Ss]tocks?|[Ss]hares)\b/;
const GENERAL_SHARES = /\b(world|global|european|asian|us|u\.s\.|chinese|japanese|indian|emerging|tech|bank|chip|hk|asia|gulf) (?:stocks|shares)/i;
// per le valute serve un verbo di movimento VICINO al nome della moneta (altrimenti "euro zone inflation eases" sembrerebbe cronaca del cambio)
const FX_MOVE = /\b(dollar|dxy|greenback|yen|sterling|pound|franc|forex|euro|yuan)\b[^.]{0,45}\b(rise[sn]?|rose|fall[s]?|fell|drop\w*|slip\w*|slides?|slid|gain\w*|rall\w+|surge\w*|jump\w*|tumble\w*|sink\w*|climb\w*|edge\w*|weak\w*|strong\w*|steady|ease\w*|firm\w*|rebound\w*|recover\w*|slump\w*|plung\w*|soar\w*|hit\w*|strengthen\w*|weaken\w*|retreat\w*|advance\w*|lift\w*|pare\w*|bounce\w*|hold\w*|cling\w*|posts?|supported|surges?|rally)|\b(rise[sn]?|fall[s]?|slips?|gains?|weigh\w*|lift\w*|boost\w*|sap\w*|hits?)\b[^.]{0,30}\b(dollar|dxy|greenback|yen|sterling|pound|euro|franc|yuan)\b/i;

// regione del mercato (serve a mostrare "Asia / Europa / USA" nelle schede)
const REGIONS = [
  ['Asia', /\b(nikkei|topix|hang seng|kospi|sensex|nifty|csi ?300|shanghai|shenzhen|asx|asian|asia|china|chinese|japan\w*|tokyo|hong kong|hk|india\w*|korea\w*|taiwan\w*|yen|yuan)\b/i],
  ['Europa', /\b(dax|ftse|stoxx|cac|ibex|bund|bunds|gilts?|european|europe|euro ?zone|euro area|germany|german|britain|british|london|france|french|italy|italian|btp|eur\/usd|sterling|pound|ecb)\b/i],
  ['USA', /\b(wall street|s&p|nasdaq|dow|russell|treasur\w+|u\.s\.|us|american|fed|dollar|dxy|greenback|wti)\b/i],
];
const ORDER = ['indici', 'rendimenti', 'valute', 'energia', 'metalli', 'crypto'];

// restituisce null (non è cronaca) oppure { cls, label, region, all }: la classe del PRIMO soggetto citato nel titolo ("Gold slips as dollar hits…" → oro) e tutte quelle toccate
function wrapOf(title) {
  const t = String(title || '');
  if (!t || NOT_WRAP.test(t) || !MOVE.test(t)) return null;
  const found = ORDER.map((c) => { const m = CLASSES[c][1].exec(t); return m ? { c, at: m.index } : null; }).filter(Boolean);
  if (!found.length) return null;
  const hits = found.map((f) => f.c);
  if (SINGLE_STOCK.test(t) && !GENERAL_SHARES.test(t) && !hits.some((h) => h !== 'indici')) return null;                 // "Oracle stock slides"
  if (/\((?:[A-Z]{1,5})\)|\b(?:potential|analysts? expect\w*|upside)\b/.test(t) && !hits.some((h) => h !== 'indici')) return null;   // "Valneva (VALN) ha il potenziale per un rally del 102%": un titolo con il suo ticker o un obiettivo degli analisti non è cronaca di mercato
  if (hits.length === 1 && hits[0] === 'valute' && !FX_MOVE.test(t)) return null;                                          // "euro zone inflation eases"
  if (NOT_PRICE.test(t) && !/\b(prices?|futures|crude|brent|wti)\b[^.]{0,25}\b(rise|rises|fall|falls|drop|slip|gain|surge|jump|climb|edge|steady|firm|tumble|sink)/i.test(t) && !/\bprices?\b/i.test(t)) return null;   // importazioni, produzione, scorte
  const first = found.sort((a, b) => a.at - b.at)[0].c;
  const region = ['energia', 'metalli', 'crypto'].includes(first) ? null : ((REGIONS.find(([, re]) => re.test(t)) || [])[0] || null);   // petrolio, oro e crypto sono globali
  return { cls: first, label: CLASSES[first][0], region, all: hits };
}

// "PESO" di un titolo di cronaca (scheda "Notizie dei mercati" della Panoramica, solo le più impattanti): quanto è forte il movimento raccontato, se si tocca un livello
// estremo o chiave, se pesa un evento (Fed, dati sul lavoro, inflazione, BCE, OPEC, dazi) o la geopolitica. Regole sul testo, nessuna AI: `why` dice PERCHÉ conta, in italiano.
const H_STRONG = /\b(surg\w+|soar\w*|plung\w+|tumbl\w+|crash\w*|spik\w+|slump\w*|sink\w*|sank|jump\w*|rout|sell-?off|skyrocket\w*|slashe?s|biggest|sharp(?:ly)?|steep|brutal|blistering)\b/i;
const H_EXTREME = /\b(records?|\d+-(?:month|year|week|day) (?:high|low|peak|trough)|(?:highest|lowest|strongest|weakest|best|worst) (?:\w+ )?(?:since|day|week|month|session|level|ever)|all-time|multi-?(?:year|month)|peaks?|troughs?|not seen since)\b/i;
const H_LEVEL = /\b(?:past|above|below|crosses?|breaks?|tops?|tests?|nears?|near|toward|towards|flirts with|clears?|reclaims?)\s+\$?\d/i;
const H_EVENT = /\b(fed|fomc|powell|payrolls?|nfp|jobs (?:data|report)|cpi|pce|inflation data|rate (?:hikes?|cuts?|decisions?|bets?)|hike bets?|ecb|lagarde|boj|boe|opec\+?|tariffs?|jolts|pmi|gdp)\b/i;
const H_GEO = /\b(iran\w*|hormuz|attacks?|strikes?|missiles?|war|sanctions?|houthi\w*|ceasefire|conflict|tankers?)\b/i;
const H_PCT_LEVEL = /\b(?:past|above|below|nears?|toward|towards|around|hits?|reaches?|flirts with)\s+\$?\d+(?:\.\d+)?%/gi;   // "supera il 5%" è un livello, non una variazione
function heat(title) {
  const t = String(title || ''); let s = 0; const why = [];
  const single = SINGLE_STOCK.test(t) && !GENERAL_SHARES.test(t);   // "Kioxia shares jump 12%": il movimento è di una società, non del mercato
  const move = t.replace(H_PCT_LEVEL, ' ');
  const mx = single ? 0 : Math.max(0, ...((move.match(/(\d+(?:\.\d+)?)\s?%/g) || []).map((x) => parseFloat(x))));
  if (mx >= 3) { s += 3; why.push('Movimento forte'); } else if (mx >= 1.5) { s += 2; why.push('Movimento forte'); } else if (mx >= 0.7) s += 1;
  if (!single && H_STRONG.test(t)) { s += 1.5; if (!why.includes('Movimento forte')) why.push('Movimento forte'); }
  if (H_EXTREME.test(t)) { s += 2; why.push('Livello estremo'); }
  else if (H_LEVEL.test(t)) { s += 1.2; why.push('Livello chiave'); }
  if (H_EVENT.test(t)) { s += 1.5; why.push('Evento chiave'); }
  if (H_GEO.test(t)) { s += 1.2; why.push('Geopolitica'); }
  return { score: Math.round(s * 10) / 10, why: why.slice(0, 2) };
}

// riordina i titoli di una stessa classe perché a turno compaiano regioni diverse (Asia, Europa, USA): il primo resta il migliore, il secondo è il migliore di un'altra regione, ecc.
// `regionOf` restituisce la regione (o null) di un elemento
function spreadRegions(arr, regionOf) {
  const used = new Set(), out = [], rest = arr.slice();
  while (rest.length) {
    // prima una regione nuova (i titoli senza regione dichiarata passano dopo); finite le regioni nuove si riparte dai più recenti
    let i = out.length === 0 ? 0 : rest.findIndex((k) => { const r = regionOf(k); return r && !used.has(r); });   // il primo resta il più recente
    if (i < 0) { used.clear(); i = 0; }
    const k = rest.splice(i, 1)[0]; if (regionOf(k)) used.add(regionOf(k)); out.push(k);
  }
  return out;
}

const LABELS = Object.fromEntries(Object.entries(CLASSES).map(([k, v]) => [k, v[0]]));
module.exports = { wrapOf, heat, spreadRegions, CLASSES, LABELS };
