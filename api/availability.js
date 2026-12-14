// Restituisce i periodi occupati letti dai calendari iCal di Airbnb e Booking.com, uniti.
// I link iCal (privati) stanno nelle variabili d'ambiente Vercel AIRBNB_ICAL_URL e BOOKING_ICAL_URL.
// Risposta: { ranges: [["YYYY-MM-DD","YYYY-MM-DD"], ...] } — notti occupate, estremi inclusi.

function toISO(v) {
  const m = /(\d{4})(\d{2})(\d{2})/.exec(v || '');
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

function parseICS(text) {
  const lines = text.replace(/\r\n[ \t]/g, '').split(/\r?\n/);
  const ranges = [];
  let ev = null;
  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') ev = {};
    else if (line === 'END:VEVENT') {
      if (ev && ev.start && ev.status !== 'CANCELLED') {
        const start = toISO(ev.start);
        let endD = new Date((toISO(ev.end) || start) + 'T00:00:00Z');
        // DTEND è il giorno di partenza (escluso): l'ultima notte occupata è il giorno prima
        if (ev.end) endD.setUTCDate(endD.getUTCDate() - 1);
        const end = endD.toISOString().slice(0, 10);
        if (start && end >= start) ranges.push([start, end]);
      }
      ev = null;
    } else if (ev) {
      const i = line.indexOf(':');
      if (i < 0) continue;
      const key = line.slice(0, i).split(';')[0].toUpperCase();
      const val = line.slice(i + 1).trim();
      if (key === 'DTSTART') ev.start = val;
      else if (key === 'DTEND') ev.end = val;
      else if (key === 'STATUS') ev.status = val.toUpperCase();
    }
  }
  return ranges;
}

async function fetchRanges(url) {
  const r = await fetch(url, { headers: { 'User-Agent': 'DomusBriantea-Calendar/1.0' } });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return parseICS(await r.text());
}

async function handler(req, res) {
  // Sorgenti: Airbnb e Booking.com (link iCal privati nelle variabili d'ambiente Vercel).
  const sources = [
    ['airbnb', process.env.AIRBNB_ICAL_URL],
    ['booking', process.env.BOOKING_ICAL_URL],
  ].filter(([, url]) => url);

  if (!sources.length) {
    res.status(500).json({ error: 'Nessun calendario configurato (AIRBNB_ICAL_URL / BOOKING_ICAL_URL)', ranges: [] });
    return;
  }

  const results = await Promise.allSettled(sources.map(([, url]) => fetchRanges(url)));
  const ranges = [];
  const errors = [];
  results.forEach((r, i) => {
    if (r.status === 'fulfilled') ranges.push(...r.value);
    else errors.push(sources[i][0] + ': ' + String((r.reason && r.reason.message) || r.reason));
  });

  // Se nessuna sorgente risponde, errore. Se ne manca solo una, si usano comunque le altre.
  if (errors.length === sources.length) {
    res.status(502).json({ error: errors.join('; '), ranges: [] });
    return;
  }
  res.setHeader('Cache-Control', 's-maxage=300, stale-while-revalidate=900');
  res.status(200).json(errors.length ? { ranges, warnings: errors } : { ranges });
}

module.exports = handler;
module.exports.parseICS = parseICS;
