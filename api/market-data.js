// api/market-data.js
//
// Serverless Function (Vercel): prezzi di mercato REALI (indici, metalli, petrolio, VIX, EUR/USD)
// da Yahoo Finance — nessuna chiave richiesta.
//
// STORIA DI QUESTO FILE:
// - v1 usava ETF come proxy per gli indici (SPY per S&P 500, ecc.) — sbagliato, il prezzo di un
//   ETF non è il valore dell'indice.
// - v2 usava Twelve Data con i ticker diretti degli indici (SPX/NDX/DJI). Il piano gratuito
//   collegato a questo progetto ha smesso di coprirli: risponde "not available with your plan"
//   per indici, oro, argento, VIX e WTI, lasciando solo EUR/USD funzionante — verificato
//   direttamente controllando le risposte reali dell'endpoint.
// - v3 (questa): Yahoo Finance (endpoint pubblico "chart", vedi lib/yahoo.js), che copre tutti
//   questi simboli senza bisogno di alcuna chiave.
//
// ?view=volatility → volatilità reale per asset (candele orarie, per ora del giorno e per giorno della settimana), lib/volatility.js.
// Sta qui perché il piano gratuito di Vercel consente al massimo 12 funzioni e sono tutte usate.
//
// Raggiungibile su: https://tuosito.vercel.app/api/market-data

const { toVercelHandler } = require('../lib/vercel-adapter');
const { cc } = require('../lib/cache-control');
const { fetchYahooQuote } = require('../lib/yahoo');
const { fetchPositioning } = require('../lib/positioning');
const { getVolatility } = require('../lib/volatility');
const { getIndicators } = require('../lib/indicators');
const { getMarketContext } = require('../lib/market-context');
const { translateTitles } = require('../lib/translate-headlines');
const { getCycle } = require('../lib/cycle');
const { getRisk, riskFromQuotes } = require('../lib/risk-engine');

const SYMBOLS = {
  sp500:  '^GSPC',   // S&P 500
  nasdaq: '^NDX',    // Nasdaq 100
  dow:    '^DJI',    // Dow Jones Industrial Average
  gold:   'GC=F',    // Oro futures (COMEX)
  silver: 'SI=F',    // Argento futures (COMEX)
  wti:    'CL=F',    // Petrolio WTI futures (NYMEX)
  vix:    '^VIX',    // Indice di volatilità CBOE
  eurusd: 'EURUSD=X',
  gbpusd: 'GBPUSD=X',
  dxy:    'DX-Y.NYB', // US Dollar Index reale (ICE) — il "proxy" da cambi BCE di fx-data.js sta ~7 punti sotto
  us10y:  '^TNX',    // Rendimento Treasury 10Y, già in % (5.19 = 5,19%)
  brent:  'BZ=F',    // Brent futures
  usdjpy: 'JPY=X',    // USD/JPY (prima da Frankfurter/BCE tramite fx-data.js, rimosso per il limite di 12 funzioni)
  russell:'^RUT',    // Russell 2000
};

async function handleEvent(event) {
  const params = (event && event.queryStringParameters) || {};
  // ?view=indicators → "Indicatori chiave del mercato": sei gruppi di indicatori reali (FRED, Tesoro USA, Yahoo, notizie) con semaforo, lib/indicators.js
  if (params.view === 'indicators') {
    try {
      const data = await getIndicators({ ctxFn: () => getMarketContext(), translate: translateTitles });
      // 20 minuti (le traduzioni dei titoli usano l'AI: meno richieste); se qualche fonte non ha risposto solo 1, così il prossimo giro la recupera
      return { statusCode: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': data.errors.length ? 'public, max-age=60' : cc(1200, 1800) }, body: JSON.stringify(data) };
    } catch (err) {
      return { statusCode: 502, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=30' }, body: JSON.stringify({ error: err.message }) };
    }
  }
  // ?view=cycle → fase del ciclo e conferme di ogni asset, calcolate dai prezzi giornalieri reali di Yahoo Finance (lib/cycle.js)
  if (params.view === 'cycle') {
    try {
      const data = await getCycle();
      // 3 minuti: le cinque conferme usano candele a 15 minuti, che cambiano a ogni candela chiusa (le barre giornaliere cambiano solo una volta al giorno); se qualche asset non ha risposto (conferme giornaliere di riserva) solo 1 minuto, così il prossimo giro lo recupera
      return { statusCode: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': data.errors.length ? 'public, max-age=60' : cc(180, 300) }, body: JSON.stringify(data) };
    } catch (err) {
      return { statusCode: 502, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=30' }, body: JSON.stringify({ error: err.message }) };
    }
  }
  // ?view=zones&tf=m5|m15|h1 → zone di offerta e di domanda INTRADAY (candele reali a 5 minuti, 15 minuti o 1 ora di Yahoo Finance, lib/zone-intra.js)
  if (params.view === 'zones') {
    try {
      const tf = String(params.tf || 'm15');
      if (!['m5', 'm15', 'h1'].includes(tf)) return { statusCode: 400, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ error: 'tf non valido (m5, m15, h1)' }) };
      const data = await require('../lib/zone-intra').getZoneIntra(tf);
      // 2 minuti: le zone brevi si aggiornano di continuo; se qualche asset non ha risposto solo 30 secondi, così il prossimo giro lo recupera
      return { statusCode: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': data.errors.length ? 'public, max-age=30' : cc(120, 240) }, body: JSON.stringify(data) };
    } catch (err) {
      return { statusCode: 502, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=30' }, body: JSON.stringify({ error: err.message }) };
    }
  }
  // ?view=heatmap&index=sp500|nasdaq100 → pagina "Heatmap azioni": le azioni dell'indice con prezzo, variazione del giorno, capitalizzazione e settore (lib/heatmap.js)
  if (params.view === 'heatmap') {
    try {
      const data = await require('../lib/heatmap').getHeatmap(params.index);
      return { statusCode: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': data.withData < data.count * 0.9 ? 'public, max-age=30' : cc(120, 600) }, body: JSON.stringify(data) };
    } catch (err) {
      return { statusCode: 502, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=30' }, body: JSON.stringify({ error: err.message }) };
    }
  }
  // ?view=stock&symbol=AAPL → scheda di una azione (dati reali, grafico a un anno, indicatori); ?view=stocknews&symbol=AAPL → ultime notizie sul titolo
  if (params.view === 'stock' || params.view === 'stocknews') {
    try {
      const H = require('../lib/heatmap');
      const data = params.view === 'stock' ? await H.getStock(params.symbol) : await H.getStockNews(params.symbol);
      return { statusCode: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': cc(params.view === 'stock' ? 90 : 300, 0) }, body: JSON.stringify(data) };
    } catch (err) {
      return { statusCode: err.message === 'simbolo non valido' ? 400 : 502, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=30' }, body: JSON.stringify({ error: err.message }) };
    }
  }
  // ?view=volumes → pagina «Volumi»: volumi dei future (dove si scambia di più, profilo dei prezzi, pressione stimata di acquisto/vendita), lib/volumes.js
  // ?view=options&symbol=SPY|QQQ|IWM|GLD → opzioni: put e call scambiate per strike (chi si protegge, chi aggredisce)
  // ?view=yieldcurve → curva dei rendimenti dei Treasury USA (dati ufficiali del Tesoro) con spread, inversioni, inflazione attesa e spiegazioni, lib/yieldcurve.js
  // ?view=volchart&symbol=ES&tf=M5|M15|M30|H1|H4|D1 → il grafico del profilo dei volumi con candele di durata diversa (un solo strumento per volta, caricato quando si cambia intervallo)
  if (params.view === 'volumes' || params.view === 'options' || params.view === 'yieldcurve' || params.view === 'volchart') {
    try {
      const data = params.view === 'volumes' ? await require('../lib/volumes').getVolumes() : params.view === 'options' ? await require('../lib/volumes').getOptions(params.symbol) : params.view === 'volchart' ? await require('../lib/volumes').getVolChart(String(params.symbol || ''), String(params.tf || '')) : await require('../lib/yieldcurve').getYieldCurve();
      const ttl = params.view === 'yieldcurve' ? 1800 : 120;
      return { statusCode: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': data.errori && data.errori.length ? 'public, max-age=30' : cc(ttl, ttl * 4) }, body: JSON.stringify(data) };
    } catch (err) {
      return { statusCode: err.message === 'simbolo non valido' || err.message === 'intervallo non valido' ? 400 : 502, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=30' }, body: JSON.stringify({ error: err.message }) };
    }
  }
  if (params.view === 'volatility') {
    try {
      const vol = await getVolatility();
      // 1 ora: il profilo di volatilità cambia lentamente; se qualche asset non ha risposto, cache breve per riprovare presto
      const maxAge = vol.assets.some((x) => x.error) ? 120 : 3600;
      return { statusCode: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': maxAge === 3600 ? cc(3600, 7200) : 'public, max-age=' + maxAge }, body: JSON.stringify(vol) };
    } catch (err) {
      // errore: cache brevissima, così un problema transitorio non resta "congelato"
      return { statusCode: 502, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=60' }, body: JSON.stringify({ error: err.message }) };
    }
  }
  try {
    // Fear & Greed (CNN) e AAII, insieme ai prezzi: fetchPositioning non lancia mai, ogni indicatore
    // non raggiungibile torna semplicemente null.
    const positioningPromise = fetchPositioning();
    // verdetto RISK-ON/RISK-OFF calcolato dai prezzi (lib/risk-engine.js): uguale per tutti e sempre allineato ai prezzi mostrati; non blocca la risposta se Yahoo non risponde
    const riskPromise = getRisk().catch((e) => { console.warn('risk engine:', e.message); return null; });
    const entries = await Promise.all(
      Object.entries(SYMBOLS).map(async ([key, sym]) => {
        try {
          const q = await fetchYahooQuote(sym);
          if (q.price === null) return [key, { error: `Prezzo mancante nella risposta per ${sym}.` }];
          return [key, q];
        } catch (e) {
          return [key, { error: e.message }];
        }
      })
    );
    const data = Object.fromEntries(entries);
    const errors = entries.filter(([, v]) => v.error).map(([k, v]) => `${k} (${SYMBOLS[k]}): ${v.error}`);
    // se le candele a 5 minuti non bastano si ricade sul calcolo istantaneo dai prezzi appena letti (stessa formula, senza media e isteresi)
    const risk = (await riskPromise) || riskFromQuotes(data);

    return {
      statusCode: 200,
      headers: {
        'Content-Type': 'application/json',
        // 2 minuti; se qualche simbolo non ha risposto solo 20 secondi, così l'aggiornamento successivo lo recupera presto
        'Cache-Control': errors.length ? 'public, max-age=20' : cc(120, 0),
      },
      body: JSON.stringify({
        updatedAt: new Date().toISOString(),
        source: 'Yahoo Finance (endpoint pubblico "chart")',
        parseWarning: errors.length ? `Simboli non disponibili: ${errors.join(' | ')}` : null,
        data,
        risk,
        positioning: await positioningPromise,
      }),
    };
  } catch (err) {
    return {
      statusCode: 500,
      body: JSON.stringify({ error: err.message }),
    };
  }
}

module.exports = toVercelHandler(handleEvent);
