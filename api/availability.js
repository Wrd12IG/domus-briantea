// Restituisce i periodi occupati letti dal calendario iCal di Airbnb.
// Il link iCal (privato) sta nella variabile d'ambiente Vercel AIRBNB_ICAL_URL.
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

async function handler(req, res) {
  const url = process.env.AIRBNB_ICAL_URL;
  if (!url) {
    res.status(500).json({ error: 'AIRBNB_ICAL_URL non configurata', ranges: [] });
    return;
  }
  try {
    const r = await fetch(url, { headers: { 'User-Agent': 'DomusBriantea-Calendar/1.0' } });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const ranges = parseICS(await r.text());
    res.setHeader('Cache-Control', 's-maxage=900, stale-while-revalidate=3600');
    res.status(200).json({ ranges });
  } catch (err) {
    res.status(502).json({ error: String(err.message || err), ranges: [] });
  }
}

module.exports = handler;
module.exports.parseICS = parseICS;
