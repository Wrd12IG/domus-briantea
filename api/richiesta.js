// Invia le richieste dei moduli del sito a info@domusbriantea.com,
// tramite il server SMTP di Register.it (nessuna dipendenza esterna).
// Dopo l'invio, manda all'ospite un'email di conferma (HTML + testo).
//
// Variabili d'ambiente su Vercel:
// SMTP_PASS (obbligatoria) password della casella info@domusbriantea.com
// SMTP_USER (facoltativa) default info@domusbriantea.com
// SMTP_HOST (facoltativa) default authsmtp.securemail.pro
// SMTP_PORT (facoltativa) default 465 (SSL)
// MAIL_TO (facoltativa) destinatario, default info@domusbriantea.com
//
// Richiesta: POST JSON { subject, lines: [..], replyTo, website, confirm }
// "website" è un campo trappola per i bot: se è pieno la richiesta viene ignorata.
// "confirm" (facoltativo) contiene i dati per la conferma all'ospite:
//   { kind: 'booking', name, checkin, checkout, guests, time } oppure { kind: 'info', name }
// Nella conferma finiscono solo dati controllati (date, numeri, orari da elenco,
// nome accorciato): il testo libero dei moduli non viene mai rimandato all'ospite.

const tls = require('node:tls');

const MAX_LINES = 40;
const MAX_LINE_LEN = 2000;
const EMAIL_RE = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]+$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^(1\d|2[0-2]):00$|^dopo le 22:00$/;
const SITE = 'https://www.domusbriantea.com';
const MESI = ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'];

function clean(s, max) {
  return String(s == null ? '' : s).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').slice(0, max);
}
function oneLine(s, max) {
  return clean(s, max).replace(/[\r\n]+/g, ' ').trim();
}
function encWord(s) {
  return /^[\x20-\x7E]*$/.test(s) ? s : '=?UTF-8?B?' + Buffer.from(s, 'utf8').toString('base64') + '?=';
}
function b64Lines(s) {
  return Buffer.from(s, 'utf8').toString('base64').replace(/.{1,76}/g, '$&\r\n');
}
function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function buildMessage({ from, to, replyTo, subject, text, html, auto }) {
  const boundary = 'db-' + Date.now().toString(36) + Math.random().toString(36).slice(2);
  const headers = [
    'From: ' + encWord('Domus Briantea' + (auto ? '' : ' - Sito')) + ' <' + from + '>',
    'To: <' + to + '>',
    replyTo ? 'Reply-To: <' + replyTo + '>' : null,
    'Subject: ' + encWord(subject),
    'Date: ' + new Date().toUTCString().replace('GMT', '+0000'),
    'Message-ID: <' + Date.now().toString(36) + '.' + Math.random().toString(36).slice(2) + '@domusbriantea.com>',
    auto ? 'Auto-Submitted: auto-generated' : null,
    'MIME-Version: 1.0',
  ];
  const textPart = b64Lines(text.replace(/\r?\n/g, '\r\n'));
  if (!html) {
    headers.push('Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64');
    return headers.filter(Boolean).join('\r\n') + '\r\n\r\n' + textPart;
  }
  headers.push('Content-Type: multipart/alternative; boundary="' + boundary + '"');
  return headers.filter(Boolean).join('\r\n') + '\r\n\r\n' +
    '--' + boundary + '\r\n' +
    'Content-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n' + textPart +
    '--' + boundary + '\r\n' +
    'Content-Type: text/html; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n' + b64Lines(html) +
    '--' + boundary + '--';
}

// ─── Conferma all'ospite ───

function fmtDate(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return d + ' ' + MESI[m - 1] + ' ' + y;
}

function readConfirm(c) {
  if (!c || typeof c !== 'object') return null;
  const kind = c.kind === 'booking' ? 'booking' : c.kind === 'info' ? 'info' : null;
  if (!kind) return null;
  const name = oneLine(c.name, 60).replace(/(https?:\/\/|www\.)\S*/gi, '').replace(/[<>]/g, '').trim();
  const out = { kind, name };
  if (kind === 'booking') {
    const checkin = oneLine(c.checkin, 10);
    const checkout = oneLine(c.checkout, 10);
    if (!DATE_RE.test(checkin) || !DATE_RE.test(checkout)) return null;
    const nights = Math.round((Date.parse(checkout) - Date.parse(checkin)) / 86400000);
    if (!(nights >= 1 && nights <= 365)) return null;
    const guests = parseInt(c.guests, 10);
    const time = oneLine(c.time, 20);
    Object.assign(out, {
      checkin, checkout, nights,
      guests: guests >= 1 && guests <= 4 ? guests : null,
      time: TIME_RE.test(time) ? time : null,
    });
  }
  return out;
}

function confirmEmail(c) {
  const booking = c.kind === 'booking';
  const hello = c.name ? 'Ciao ' + c.name + ',' : 'Ciao,';
  const subject = booking
    ? 'Abbiamo ricevuto la tua richiesta di soggiorno — Domus Briantea'
    : 'Abbiamo ricevuto il tuo messaggio — Domus Briantea';
  const intro = booking
    ? 'grazie per aver scelto Domus Briantea. Abbiamo ricevuto la tua richiesta di soggiorno: controlliamo il calendario e ti confermiamo la disponibilità entro 2 ore.'
    : 'grazie per averci scritto. Abbiamo ricevuto il tuo messaggio e ti rispondiamo al più presto.';
  const rows = booking ? [
    ['Arrivo', fmtDate(c.checkin) + (c.time ? (c.time.startsWith('dopo') ? ', ' + c.time : ', dalle ' + c.time) : '')],
    ['Partenza', fmtDate(c.checkout)],
    ['Notti', String(c.nights)],
    c.guests ? ['Ospiti', String(c.guests)] : null,
    ['Dimora', 'Bilocale a Seregno (MB)'],
  ].filter(Boolean) : [];
  const note = booking ? 'Nessun pagamento è richiesto ora.' : '';

  const text = [
    hello, '', intro, '',
    ...(rows.length ? ['Riepilogo della richiesta', ...rows.map(([k, v]) => k + ': ' + v), ''] : []),
    note ? note + '\n' : null,
    'Per qualsiasi domanda rispondi a questa email o scrivi a info@domusbriantea.com.',
    '', 'A presto,', 'Domus Briantea', SITE,
  ].filter((l) => l !== null).join('\n');

  const serif = "'Cormorant Garamond', Georgia, 'Times New Roman', serif";
  const sans = "'Helvetica Neue', Helvetica, Arial, sans-serif";
  const rowsHtml = rows.map(([k, v], i) =>
    '<tr><td style="padding:12px 0;' + (i ? 'border-top:1px solid #e7dfd2;' : '') + 'font-family:' + sans + ';font-size:11px;letter-spacing:2px;text-transform:uppercase;color:#8a7a62;width:40%;">' + esc(k) + '</td>' +
    '<td style="padding:12px 0;' + (i ? 'border-top:1px solid #e7dfd2;' : '') + 'font-family:' + sans + ';font-size:15px;color:#13212b;text-align:right;">' + esc(v) + '</td></tr>'
  ).join('');

  const html = '<!DOCTYPE html><html lang="it"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<title>' + esc(subject) + '</title></head>' +
    '<body style="margin:0;padding:0;background:#f3eee6;">' +
    '<div style="display:none;max-height:0;overflow:hidden;opacity:0;">' + esc(booking ? 'Ti confermiamo la disponibilità entro 2 ore.' : 'Ti rispondiamo al più presto.') + '</div>' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#f3eee6;"><tr><td align="center" style="padding:32px 12px;">' +
    '<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;background:#ffffff;">' +
    // Intestazione
    '<tr><td align="center" style="background:#13212b;padding:28px 24px;">' +
    '<div style="font-family:' + serif + ';font-size:30px;line-height:1.1;color:#f3eee6;letter-spacing:1px;">Domus Briantea</div>' +
    '<div style="font-family:' + sans + ';font-size:10px;letter-spacing:3px;text-transform:uppercase;color:#b89b6a;padding-top:8px;">Seregno · Brianza</div>' +
    '</td></tr>' +
    // Foto
    '<tr><td style="padding:0;line-height:0;"><a href="' + SITE + '/"><img src="' + SITE + '/foto/hero-soggiorno.jpg" width="600" alt="Il soggiorno di Domus Briantea" style="display:block;width:100%;max-width:600px;height:auto;border:0;"></a></td></tr>' +
    // Testo
    '<tr><td style="padding:40px 40px 8px 40px;">' +
    '<div style="font-family:' + serif + ';font-size:30px;line-height:1.2;color:#13212b;">' + (booking ? 'Richiesta ricevuta' : 'Messaggio ricevuto') + '</div>' +
    '<div style="width:48px;height:2px;background:#b89b6a;margin:18px 0 22px 0;font-size:0;line-height:0;">&nbsp;</div>' +
    '<p style="margin:0 0 14px 0;font-family:' + sans + ';font-size:16px;line-height:1.6;color:#13212b;">' + esc(hello) + '</p>' +
    '<p style="margin:0;font-family:' + sans + ';font-size:16px;line-height:1.6;color:#3c4a54;">' + esc(intro) + '</p>' +
    '</td></tr>' +
    // Riepilogo
    (rows.length ? '<tr><td style="padding:28px 40px 0 40px;">' +
      '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#faf7f2;border:1px solid #e7dfd2;">' +
      '<tr><td style="padding:22px 24px 10px 24px;font-family:' + serif + ';font-size:21px;color:#13212b;">Il tuo soggiorno</td></tr>' +
      '<tr><td style="padding:0 24px 12px 24px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">' + rowsHtml + '</table></td></tr>' +
      '</table>' +
      (note ? '<p style="margin:14px 0 0 0;font-family:' + sans + ';font-size:13px;color:#8a7a62;">' + esc(note) + '</p>' : '') +
      '</td></tr>' : '') +
    // Pulsante
    '<tr><td align="center" style="padding:36px 40px 8px 40px;">' +
    '<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td style="background:#8b6f47;">' +
    '<a href="' + SITE + '/" style="display:inline-block;padding:15px 34px;font-family:' + sans + ';font-size:12px;letter-spacing:3px;text-transform:uppercase;color:#ffffff;text-decoration:none;">Scopri la dimora</a>' +
    '</td></tr></table></td></tr>' +
    '<tr><td style="padding:28px 40px 40px 40px;">' +
    '<p style="margin:0;font-family:' + sans + ';font-size:14px;line-height:1.6;color:#3c4a54;">Per qualsiasi domanda rispondi a questa email o scrivi a <a href="mailto:info@domusbriantea.com" style="color:#8b6f47;">info@domusbriantea.com</a>.</p>' +
    '<p style="margin:18px 0 0 0;font-family:' + serif + ';font-size:20px;color:#13212b;">A presto,<br>Domus Briantea</p>' +
    '</td></tr>' +
    // Piè di pagina
    '<tr><td align="center" style="background:#13212b;padding:22px 24px;">' +
    '<div style="font-family:' + sans + ';font-size:12px;line-height:1.7;color:#a9b2b8;">Bilocale per soggiorni brevi a Seregno (MB)<br>Monza 15 min · Milano 25–30 min · Lago di Como 30 min</div>' +
    '<div style="padding-top:10px;"><a href="' + SITE + '/" style="font-family:' + sans + ';font-size:12px;color:#b89b6a;text-decoration:none;">www.domusbriantea.com</a></div>' +
    '</td></tr>' +
    '</table>' +
    '<div style="font-family:' + sans + ';font-size:11px;color:#8a7a62;padding-top:16px;">Hai ricevuto questa email perché hai inviato una richiesta dal sito domusbriantea.com.</div>' +
    '</td></tr></table></body></html>';

  return { subject, text, html };
}

// Client SMTP minimale: connessione TLS diretta (porta 465), AUTH LOGIN, un messaggio.
function smtpSend({ host, port, user, pass, from, to, message, connect = tls.connect, timeoutMs = 15000 }) {
  return new Promise((resolve, reject) => {
    let buf = '';
    let waiting = null;
    let finished = false;
    const sock = connect({ host, port, servername: host });
    const fail = (err) => {
      if (finished) return;
      finished = true;
      try { sock.destroy(); } catch (_) {}
      reject(err instanceof Error ? err : new Error(String(err)));
    };
    sock.setTimeout(timeoutMs, () => fail(new Error('SMTP timeout')));
    sock.on('error', fail);
    sock.on('close', () => { if (!finished) fail(new Error('SMTP connessione chiusa')); });
    sock.on('data', (d) => {
      buf += d.toString('utf8');
      // Una risposta è completa quando c'è una riga "NNN " (senza trattino)
      const lines = buf.split('\r\n');
      for (let i = 0; i < lines.length - 1; i++) {
        const m = /^(\d{3}) /.exec(lines[i]);
        if (m) {
          const reply = lines.slice(0, i + 1).join('\n');
          buf = lines.slice(i + 1).join('\r\n');
          if (waiting) { const w = waiting; waiting = null; w({ code: Number(m[1]), text: reply }); }
          return;
        }
      }
    });
    const read = () => new Promise((r) => { waiting = r; });
    const cmd = async (line, okCodes, label) => {
      const p = read();
      if (line != null) sock.write(line + '\r\n');
      const res = await p;
      if (!okCodes.includes(res.code)) throw new Error('SMTP ' + (label || line) + ' -> ' + res.text);
      return res;
    };
    (async () => {
      await cmd(null, [220], 'saluto');
      await cmd('EHLO domusbriantea.com', [250]);
      await cmd('AUTH LOGIN', [334]);
      await cmd(Buffer.from(user).toString('base64'), [334], 'utente');
      await cmd(Buffer.from(pass).toString('base64'), [235], 'password');
      await cmd('MAIL FROM:<' + from + '>', [250]);
      await cmd('RCPT TO:<' + to + '>', [250, 251]);
      await cmd('DATA', [354]);
      // Corpo in base64: nessuna riga inizia con "." quindi non serve dot-stuffing
      await cmd(message + '\r\n.', [250], 'invio messaggio');
      finished = true;
      sock.end('QUIT\r\n');
      resolve();
    })().catch(fail);
  });
}

async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') return JSON.parse(req.body || '{}');
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? JSON.parse(raw) : {};
}

async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    res.status(405).json({ ok: false, error: 'Metodo non consentito' });
    return;
  }
  let body;
  try { body = await readBody(req); } catch (_) {
    res.status(400).json({ ok: false, error: 'Richiesta non valida' });
    return;
  }
  // Bot: fingiamo che sia andata bene
  if (body.website) { res.status(200).json({ ok: true }); return; }

  const subject = oneLine(body.subject, 200) || 'Richiesta dal sito';
  const lines = Array.isArray(body.lines) ? body.lines.slice(0, MAX_LINES).map((l) => clean(l, MAX_LINE_LEN)) : [];
  const replyTo = oneLine(body.replyTo, 200);
  if (!lines.length || !replyTo || !EMAIL_RE.test(replyTo)) {
    res.status(400).json({ ok: false, error: 'Email non valida o richiesta vuota' });
    return;
  }

  const pass = process.env.SMTP_PASS;
  if (!pass) {
    res.status(500).json({ ok: false, error: 'SMTP_PASS non configurata' });
    return;
  }
  const user = process.env.SMTP_USER || 'info@domusbriantea.com';
  const to = process.env.MAIL_TO || 'info@domusbriantea.com';
  const smtp = {
    host: process.env.SMTP_HOST || 'authsmtp.securemail.pro',
    port: Number(process.env.SMTP_PORT || 465),
    user, pass, from: user,
  };
  const text = lines.join('\n') + '\n\n—\nInviato dal sito domusbriantea.com. Rispondi a questa mail per scrivere direttamente all\'ospite.';
  try {
    await smtpSend({ ...smtp, to, message: buildMessage({ from: user, to, replyTo, subject, text }) });
  } catch (err) {
    console.error('Invio richiesta fallito:', err && err.message);
    res.status(502).json({ ok: false, error: 'Invio non riuscito' });
    return;
  }

  // Conferma all'ospite: se non parte, la richiesta resta comunque inviata.
  const c = readConfirm(body.confirm);
  if (c) {
    try {
      const m = confirmEmail(c);
      await smtpSend({ ...smtp, to: replyTo, message: buildMessage({ from: user, to: replyTo, subject: m.subject, text: m.text, html: m.html, auto: true }) });
    } catch (err) {
      console.error('Conferma all\'ospite non inviata:', err && err.message);
    }
  }
  res.status(200).json({ ok: true });
}

module.exports = handler;
module.exports.smtpSend = smtpSend;
module.exports.buildMessage = buildMessage;
module.exports.confirmEmail = confirmEmail;
module.exports.readConfirm = readConfirm;
