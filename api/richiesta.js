// Invia le richieste dei moduli del sito a info@domusbriantea.com,
// tramite il server SMTP di Register.it (nessuna dipendenza esterna).
//
// Variabili d'ambiente su Vercel:
//   SMTP_PASS  (obbligatoria) password della casella info@domusbriantea.com
//   SMTP_USER  (facoltativa)  default info@domusbriantea.com
//   SMTP_HOST  (facoltativa)  default authsmtp.securemail.pro
//   SMTP_PORT  (facoltativa)  default 465 (SSL)
//   MAIL_TO    (facoltativa)  destinatario, default info@domusbriantea.com
//
// Richiesta: POST JSON { subject, lines: [..], replyTo, website }
//   "website" è un campo trappola per i bot: se è pieno la richiesta viene ignorata.

const tls = require('node:tls');

const MAX_LINES = 40;
const MAX_LINE_LEN = 2000;
const EMAIL_RE = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]+$/;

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

function buildMessage({ from, to, replyTo, subject, text }) {
  const headers = [
    'From: ' + encWord('Domus Briantea - Sito') + ' <' + from + '>',
    'To: <' + to + '>',
    replyTo ? 'Reply-To: <' + replyTo + '>' : null,
    'Subject: ' + encWord(subject),
    'Date: ' + new Date().toUTCString().replace('GMT', '+0000'),
    'Message-ID: <' + Date.now().toString(36) + '.' + Math.random().toString(36).slice(2) + '@domusbriantea.com>',
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
  ].filter(Boolean);
  return headers.join('\r\n') + '\r\n\r\n' + b64Lines(text.replace(/\r?\n/g, '\r\n'));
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
  const text = lines.join('\n') + '\n\n—\nInviato dal sito domusbriantea.com. Rispondi a questa mail per scrivere direttamente all\'ospite.';
  try {
    await smtpSend({
      host: process.env.SMTP_HOST || 'authsmtp.securemail.pro',
      port: Number(process.env.SMTP_PORT || 465),
      user, pass, from: user, to,
      message: buildMessage({ from: user, to, replyTo, subject, text }),
    });
    res.status(200).json({ ok: true });
  } catch (err) {
    console.error('Invio richiesta fallito:', err && err.message);
    res.status(502).json({ ok: false, error: 'Invio non riuscito' });
  }
}

module.exports = handler;
module.exports.smtpSend = smtpSend;
module.exports.buildMessage = buildMessage;
