// api/economic-calendar.js
//
// Serverless Function (Vercel): calendario economico REALE (non più testo scritto a mano in
// index.html). Il fetch dell'endpoint TradingView e la normalizzazione stanno in lib/calendar.js
// (condivisi con api/narrative.js).
//
// Query: ?from=<ISO>&to=<ISO>&countries=US,EU,GB,... (countries opzionale)
// Risposta: { generatedAt, from, to, count, events: [{ id, title, country, currency, date,
//   importance: 'alto'|'medio'|'basso', previous, forecast, actual, unit, scale, period,
//   source, comment }] }
// Raggiungibile su: https://tuosito.vercel.app/api/economic-calendar?from=...&to=...

const { toVercelHandler } = require('../lib/vercel-adapter');
const { cc, ccRelease } = require('../lib/cache-control');
const { fetchCalendarEvents, isFomcDecision } = require('../lib/calendar');
const { fetchMacroCards, fetchMacroHistory } = require('../lib/macro-cards');
const { releaseAwareTtl } = require('../lib/release-watch');
const { upcomingOfficial } = require('../lib/fomc-dates');

async function handleEvent(event) {
  try {
    const params = event.queryStringParameters || {};

    // ?view=macro → card Macro USA / Europa / Lavoro costruite dagli ultimi dati già usciti
    // (attuale, atteso, precedente), invece dei valori scritti a mano di luglio. Vedi lib/macro-cards.js.
    if (params.view === 'macro') {
      const cards = await fetchMacroCards();
      return {
        statusCode: 200,
        headers: { 'Content-Type': 'application/json', 'Cache-Control': ccRelease(await releaseAwareTtl(900, 120), 900, 600) },   // 15 min; poco dopo un dato importante scade prima, così la card mostra il numero appena uscito
        body: JSON.stringify({ generatedAt: new Date().toISOString(), source: 'TradingView Economic Calendar', ...cards }),
      };
    }

    // ?view=macrohist → storico di 12 mesi di ogni dato delle card Macro, per le mini-linee (la pagina aggiunge da sola l'ultimo valore uscito). Cambia poco: cache di 1 ora.
    if (params.view === 'macrohist') {
      const hist = await fetchMacroHistory();
      const n = Object.keys(hist).length;
      return { statusCode: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': n >= 10 ? cc(3600, 3600) : cc(120, 0) }, body: JSON.stringify({ generatedAt: new Date().toISOString(), source: 'TradingView Economic Calendar + FRED', hist }) };
    }

    // ?view=fomc → le prossime decisioni sui tassi della Fed dal calendario live, fino a 150 giorni avanti (il "Prossimo FOMC" della sezione Banche centrali:
    // la finestra di 45 giorni degli eventi chiave non bastava nei giorni subito dopo una riunione, quando la successiva è più lontana).
    if (params.view === 'fomc') {
      const now = Date.now();
      const events = await fetchCalendarEvents({ from: new Date(now - 3 * 3600e3).toISOString(), to: new Date(now + 150 * 86400e3).toISOString(), countries: 'US' });
      const next = events.filter(isFomcDecision).filter(e => new Date(e.date).getTime() > now - 3 * 3600e3);
      const seen = new Set(), meetings = [];
      for (const e of next) { const d = e.date.slice(0, 10); if (!seen.has(d)) { seen.add(d); meetings.push({ date: e.date, title: e.title, forecast: e.forecast, previous: e.previous, actual: e.actual, unit: e.unit }); } }
      // Il calendario live a volte non ha ancora le riunioni future (16 dic 2026: nessuna, e il "Prossimo FOMC" restava un trattino). Le date ufficiali della Fed (lib/fomc-dates.js,
      // con l'orario del comunicato: 14:00 di New York) completano l'elenco, ma solo per le riunioni che il calendario live non ha: se ce n'è una entro 3 giorni vale quella live.
      const live = meetings.map((m) => new Date(m.date).getTime());
      let daFed = 0;
      for (const o of upcomingOfficial(now)) {
        if (live.some((t) => Math.abs(t - o.at.getTime()) < 3 * 86400e3)) continue;
        meetings.push({ date: o.at.toISOString(), title: 'Interest Rate (calendario ufficiale Fed)', forecast: null, previous: null, actual: null, unit: null }); daFed++;
      }
      meetings.sort((a, b) => new Date(a.date) - new Date(b.date));
      return {
        statusCode: 200,
        headers: { 'Content-Type': 'application/json', 'Cache-Control': ccRelease(await releaseAwareTtl(1800, 300), 1800, 900) },
        body: JSON.stringify({ generatedAt: new Date().toISOString(), source: daFed ? 'TradingView Economic Calendar + calendario ufficiale Fed' : 'TradingView Economic Calendar', meetings: meetings.slice(0, 4) }),
      };
    }

    const from = params.from;
    const to = params.to;
    if (!from || !to) {
      return { statusCode: 400, body: JSON.stringify({ error: 'Parametri richiesti mancanti: from, to (ISO 8601)' }) };
    }

    let events = await fetchCalendarEvents({ from, to, countries: params.countries });

    // Versione ALLEGGERITA (opzionale): ?imp=alto,medio tiene solo quelle importanze e ?slim=1 toglie il testo lungo "comment" (in inglese, metà del peso della risposta).
    // Serve ai riquadri che non lo mostrano (Panoramica, eventi chiave, mappa della volatilità); la tabella del Calendario continua a chiedere la risposta completa.
    const imp = params.imp ? String(params.imp).split(',').map((s) => s.trim()).filter(Boolean) : null;
    if (imp && imp.length) events = events.filter((e) => imp.includes(e.importance));
    if (params.slim === '1') events = events.map((e) => { const { comment, ...resto } = e; return resto; });

    return {
      statusCode: 200,
      // 15 min: le stime di consenso cambiano raramente infragiornata; abbastanza breve da
      // riflettere gli "actual" appena pubblicati senza restare congelati per ore.
      headers: { 'Content-Type': 'application/json', 'Cache-Control': ccRelease(await releaseAwareTtl(900, 120), 900, 600) },
      body: JSON.stringify({ generatedAt: new Date().toISOString(), from, to, count: events.length, events }),
    };
  } catch (err) {
    return { statusCode: 500, body: JSON.stringify({ error: err.message }) };
  }
}

module.exports = toVercelHandler(handleEvent);
