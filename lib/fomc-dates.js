// lib/fomc-dates.js
//
// Giorni di decisione (ultimo giorno di ogni riunione) dei calendari FOMC pubblicati dalla Fed:
// federalreserve.gov/monetarypolicy/fomccalendars.htm (2026) e comunicato del 12 nov 2026 con il calendario 2027 rivisto.
//  · Le date 2027 sono "tentative": la Fed le conferma alla riunione precedente (controllare la pagina se una data cambia).
//  · Il 26-27 ottobre 2027 è una riunione dedicata alla strategia, senza decisione sui tassi: non è in elenco apposta.
//  · 2028-01-26 = riunione 25-26 gennaio 2028, già indicata dalla Fed.
// Il calendario economico live (TradingView) a volte non ha ancora le riunioni future (il 16 dic 2026 non ne aveva nessuna): questo elenco è la fonte di riserva
// per FedWatch (lib/fedwatch.js) e per il "Prossimo FOMC" della pagina (api/economic-calendar.js?view=fomc).
// QUANDO LA FED PUBBLICA IL CALENDARIO SUCCESSIVO, AGGIUNGERLO QUI: senza date il calcolo di FedWatch dà "nessuna riunione FOMC in programma".
const FOMC_DECISIONS = [
  '2026-01-28', '2026-03-18', '2026-04-29', '2026-06-17', '2026-07-29', '2026-09-16', '2026-10-28', '2026-12-09',
  '2027-01-27', '2027-03-17', '2027-04-28', '2027-06-09', '2027-07-28', '2027-09-15', '2027-11-17',
  '2028-01-26',
];

const NY_STATEMENT_HOUR = 14;   // il comunicato sui tassi esce alle 14:00 di New York

// Istante (Date, UTC) del comunicato del giorno di decisione `iso` (YYYY-MM-DD): 14:00 a New York, quindi 19:00 UTC con l'ora solare USA e 18:00 UTC con l'ora legale.
// Attenzione: gli USA passano all'ora legale ogni anno prima dell'Europa (2027: 14 marzo contro 28 marzo), quindi in quelle settimane l'ora italiana è 19:00 e non 20:00.
function decisionInstant(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  const guess = Date.UTC(y, m - 1, d, NY_STATEMENT_HOUR + 5, 0);   // 14:00 con New York a UTC−5
  const h = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', hourCycle: 'h23' }).format(new Date(guess)));
  return new Date(guess - (h - NY_STATEMENT_HOUR) * 3600e3);       // con UTC−4 lo stesso istante segna le 15:00: si toglie un'ora
}

// Riunioni dell'elenco non ancora concluse (il comunicato non è uscito da più di 3 ore), in ordine: [{ iso, at: Date }]
function upcomingOfficial(nowMs) {
  return FOMC_DECISIONS.map((iso) => ({ iso, at: decisionInstant(iso) })).filter((m) => m.at.getTime() > nowMs - 3 * 3600e3).sort((a, b) => a.at - b.at);
}

module.exports = { FOMC_DECISIONS, decisionInstant, upcomingOfficial };
