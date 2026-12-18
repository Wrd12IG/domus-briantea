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
//   { kind: 'booking', name, lang, checkin, checkout, guests, time } oppure { kind: 'info', name, lang }
// "lang" è la lingua del sito scelta dall'ospite (it, en, de, fr, es, pt; default it).
// Nella conferma finiscono solo dati controllati (date, numeri, orari da elenco,
// nome accorciato): il testo libero dei moduli non viene mai rimandato all'ospite.

const tls = require('node:tls');

const MAX_LINES = 40;
const MAX_LINE_LEN = 2000;
const EMAIL_RE = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]+$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^(1\d|2[0-2]):00$|^dopo le 22:00$/;
const SITE = 'https://domusbriantea.com';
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

const LOCALES = { it: 'it-IT', en: 'en-GB', de: 'de-DE', fr: 'fr-FR', es: 'es-ES', pt: 'pt-PT' };
const DIST = {
  it: 'Monza 15 min · Milano 25–30 min · Lago di Como 30 min',
  en: 'Monza 15 min · Milan 25–30 min · Lake Como 30 min',
  de: 'Monza 15 Min. · Mailand 25–30 Min. · Comer See 30 Min.',
  fr: 'Monza 15 min · Milan 25–30 min · Lac de Côme 30 min',
  es: 'Monza 15 min · Milán 25–30 min · Lago de Como 30 min',
  pt: 'Monza 15 min · Milão 25–30 min · Lago de Como 30 min',
};
// Testi dell'email di conferma nelle lingue del sito
const T = {
  it: {
    subjB: 'Abbiamo ricevuto la tua richiesta di soggiorno — Domus Briantea',
    subjI: 'Abbiamo ricevuto il tuo messaggio — Domus Briantea',
    titleB: 'Richiesta ricevuta', titleI: 'Messaggio ricevuto',
    hello: (n) => n ? 'Ciao ' + n + ',' : 'Ciao,',
    introB: 'grazie per aver scelto Domus Briantea. Abbiamo ricevuto la tua richiesta di soggiorno: controlliamo il calendario e ti confermiamo la disponibilità entro 2 ore.',
    introI: 'grazie per averci scritto. Abbiamo ricevuto il tuo messaggio e ti rispondiamo al più presto.',
    arrival: 'Arrivo', departure: 'Partenza', nights: 'Notti', guests: 'Ospiti', apt: 'Dimora',
    aptName: 'Bilocale a Seregno (MB)',
    from: (t) => 'dalle ' + t, after22: 'dopo le 22:00',
    note: 'Alla conferma della disponibilità ti chiederemo il versamento di un acconto infruttifero, che ti sarà restituito se cancelli il soggiorno con almeno 24 ore di anticipo.',
    summary: 'Riepilogo della richiesta', box: 'Il tuo soggiorno', button: 'Scopri la dimora',
    contact: 'Per qualsiasi domanda rispondi a questa email o scrivi a ',
    bye: 'A presto,',
    foot: 'Bilocale per soggiorni brevi a Seregno (MB)',
    why: 'Hai ricevuto questa email perché hai inviato una richiesta dal sito domusbriantea.com.',
    preB: 'Ti confermiamo la disponibilità entro 2 ore.', preI: 'Ti rispondiamo al più presto.',
    alt: 'Il soggiorno di Domus Briantea',
  },
  en: {
    subjB: 'We have received your stay request — Domus Briantea',
    subjI: 'We have received your message — Domus Briantea',
    titleB: 'Request received', titleI: 'Message received',
    hello: (n) => n ? 'Hi ' + n + ',' : 'Hi,',
    introB: 'thank you for choosing Domus Briantea. We have received your stay request: we are checking the calendar and will confirm availability within 2 hours.',
    introI: 'thank you for writing to us. We have received your message and will get back to you as soon as possible.',
    arrival: 'Arrival', departure: 'Departure', nights: 'Nights', guests: 'Guests', apt: 'Apartment',
    aptName: 'One-bedroom apartment in Seregno (MB)',
    from: (t) => 'from ' + t, after22: 'after 22:00',
    note: 'When we confirm availability, we will ask you to pay a non-interest-bearing deposit, which will be refunded if you cancel your stay at least 24 hours in advance.',
    summary: 'Your request', box: 'Your stay', button: 'Discover the apartment',
    contact: 'If you have any questions, just reply to this email or write to ',
    bye: 'See you soon,',
    foot: 'One-bedroom apartment for short stays in Seregno (MB)',
    why: 'You are receiving this email because you sent a request from domusbriantea.com.',
    preB: 'We will confirm availability within 2 hours.', preI: 'We will get back to you as soon as possible.',
    alt: 'The living room at Domus Briantea',
  },
  de: {
    subjB: 'Wir haben Ihre Aufenthaltsanfrage erhalten — Domus Briantea',
    subjI: 'Wir haben Ihre Nachricht erhalten — Domus Briantea',
    titleB: 'Anfrage erhalten', titleI: 'Nachricht erhalten',
    hello: (n) => n ? 'Hallo ' + n + ',' : 'Hallo,',
    introB: 'vielen Dank, dass Sie sich für Domus Briantea entschieden haben. Wir haben Ihre Anfrage erhalten, prüfen den Kalender und bestätigen Ihnen die Verfügbarkeit innerhalb von 2 Stunden.',
    introI: 'vielen Dank für Ihre Nachricht. Wir haben sie erhalten und antworten Ihnen so schnell wie möglich.',
    arrival: 'Anreise', departure: 'Abreise', nights: 'Nächte', guests: 'Gäste', apt: 'Unterkunft',
    aptName: 'Zweizimmerwohnung in Seregno (MB)',
    from: (t) => 'ab ' + t + ' Uhr', after22: 'nach 22:00 Uhr',
    note: 'Bei der Bestätigung der Verfügbarkeit bitten wir Sie um eine unverzinsliche Anzahlung, die Ihnen erstattet wird, wenn Sie Ihren Aufenthalt mindestens 24 Stunden im Voraus stornieren.',
    summary: 'Ihre Anfrage', box: 'Ihr Aufenthalt', button: 'Die Wohnung entdecken',
    contact: 'Bei Fragen antworten Sie einfach auf diese E-Mail oder schreiben Sie an ',
    bye: 'Bis bald,',
    foot: 'Zweizimmerwohnung für Kurzaufenthalte in Seregno (MB)',
    why: 'Sie erhalten diese E-Mail, weil Sie über domusbriantea.com eine Anfrage gesendet haben.',
    preB: 'Wir bestätigen die Verfügbarkeit innerhalb von 2 Stunden.', preI: 'Wir antworten Ihnen so schnell wie möglich.',
    alt: 'Das Wohnzimmer von Domus Briantea',
  },
  fr: {
    subjB: 'Nous avons bien reçu votre demande de séjour — Domus Briantea',
    subjI: 'Nous avons bien reçu votre message — Domus Briantea',
    titleB: 'Demande reçue', titleI: 'Message reçu',
    hello: (n) => n ? 'Bonjour ' + n + ',' : 'Bonjour,',
    introB: 'merci d’avoir choisi Domus Briantea. Nous avons bien reçu votre demande de séjour : nous vérifions le calendrier et vous confirmons la disponibilité sous 2 heures.',
    introI: 'merci de nous avoir écrit. Nous avons bien reçu votre message et vous répondrons dans les meilleurs délais.',
    arrival: 'Arrivée', departure: 'Départ', nights: 'Nuits', guests: 'Voyageurs', apt: 'Logement',
    aptName: 'Appartement deux pièces à Seregno (MB)',
    from: (t) => 'à partir de ' + t, after22: 'après 22:00',
    note: 'Lors de la confirmation de la disponibilité, nous vous demanderons un acompte non productif d’intérêts, qui vous sera remboursé si vous annulez votre séjour au moins 24 heures à l’avance.',
    summary: 'Votre demande', box: 'Votre séjour', button: 'Découvrir le logement',
    contact: 'Pour toute question, répondez simplement à cet e-mail ou écrivez à ',
    bye: 'À bientôt,',
    foot: 'Appartement deux pièces pour courts séjours à Seregno (MB)',
    why: 'Vous recevez cet e-mail car vous avez envoyé une demande depuis domusbriantea.com.',
    preB: 'Nous vous confirmons la disponibilité sous 2 heures.', preI: 'Nous vous répondrons dans les meilleurs délais.',
    alt: 'Le séjour de Domus Briantea',
  },
  es: {
    subjB: 'Hemos recibido tu solicitud de estancia — Domus Briantea',
    subjI: 'Hemos recibido tu mensaje — Domus Briantea',
    titleB: 'Solicitud recibida', titleI: 'Mensaje recibido',
    hello: (n) => n ? 'Hola ' + n + ',' : 'Hola,',
    introB: 'gracias por elegir Domus Briantea. Hemos recibido tu solicitud de estancia: estamos revisando el calendario y te confirmaremos la disponibilidad en un plazo de 2 horas.',
    introI: 'gracias por escribirnos. Hemos recibido tu mensaje y te responderemos lo antes posible.',
    arrival: 'Llegada', departure: 'Salida', nights: 'Noches', guests: 'Huéspedes', apt: 'Alojamiento',
    aptName: 'Apartamento de un dormitorio en Seregno (MB)',
    from: (t) => 'desde las ' + t, after22: 'después de las 22:00',
    note: 'Al confirmar la disponibilidad te pediremos el pago de un anticipo sin intereses, que se te devolverá si cancelas la estancia con al menos 24 horas de antelación.',
    summary: 'Tu solicitud', box: 'Tu estancia', button: 'Descubre el alojamiento',
    contact: 'Si tienes alguna pregunta, responde a este correo o escribe a ',
    bye: 'Hasta pronto,',
    foot: 'Apartamento de un dormitorio para estancias cortas en Seregno (MB)',
    why: 'Recibes este correo porque enviaste una solicitud desde domusbriantea.com.',
    preB: 'Te confirmaremos la disponibilidad en un plazo de 2 horas.', preI: 'Te responderemos lo antes posible.',
    alt: 'El salón de Domus Briantea',
  },
  pt: {
    subjB: 'Recebemos o seu pedido de estadia — Domus Briantea',
    subjI: 'Recebemos a sua mensagem — Domus Briantea',
    titleB: 'Pedido recebido', titleI: 'Mensagem recebida',
    hello: (n) => n ? 'Olá ' + n + ',' : 'Olá,',
    introB: 'obrigado por escolher a Domus Briantea. Recebemos o seu pedido de estadia: vamos verificar o calendário e confirmar a disponibilidade em até 2 horas.',
    introI: 'obrigado por nos escrever. Recebemos a sua mensagem e responderemos o mais rápido possível.',
    arrival: 'Chegada', departure: 'Partida', nights: 'Noites', guests: 'Hóspedes', apt: 'Alojamento',
    aptName: 'Apartamento de um quarto em Seregno (MB)',
    from: (t) => 'a partir das ' + t, after22: 'depois das 22:00',
    note: 'Ao confirmarmos a disponibilidade, pediremos o pagamento de um sinal sem juros, que será devolvido se cancelar a estadia com pelo menos 24 horas de antecedência.',
    summary: 'O seu pedido', box: 'A sua estadia', button: 'Conheça o alojamento',
    contact: 'Para qualquer dúvida, responda a este e-mail ou escreva para ',
    bye: 'Até breve,',
    foot: 'Apartamento de um quarto para estadias curtas em Seregno (MB)',
    why: 'Recebeu este e-mail porque enviou um pedido a partir de domusbriantea.com.',
    preB: 'Confirmamos a disponibilidade em até 2 horas.', preI: 'Responderemos o mais rápido possível.',
    alt: 'A sala da Domus Briantea',
  },
};

function fmtDate(iso, lang) {
  const [y, m, d] = iso.split('-').map(Number);
  try {
    return new Intl.DateTimeFormat(LOCALES[lang] || 'it-IT', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
      .format(new Date(Date.UTC(y, m - 1, d)));
  } catch (_) {
    return d + ' ' + MESI[m - 1] + ' ' + y;
  }
}

function readConfirm(c) {
  if (!c || typeof c !== 'object') return null;
  const kind = c.kind === 'booking' ? 'booking' : c.kind === 'info' ? 'info' : null;
  if (!kind) return null;
  const name = oneLine(c.name, 60).replace(/(https?:\/\/|www\.)\S*/gi, '').replace(/[<>]/g, '').trim();
  const lang = oneLine(c.lang, 10).toLowerCase().slice(0, 2);
  const out = { kind, name, lang: T[lang] ? lang : 'it' };
  if (kind === 'booking') {
    const checkin = oneLine(c.checkin, 10);
    const checkout = oneLine(c.checkout, 10);
    if (!DATE_RE.test(checkin) || !DATE_RE.test(checkout)) return null;
    const nights = Math.round((Date.parse(checkout) - Date.parse(checkin)) / 86400000);
    if (!(nights >= 2 && nights <= 365)) return null;   // soggiorno minimo 2 notti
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
  const lang = T[c.lang] ? c.lang : 'it';
  const L = T[lang];
  const booking = c.kind === 'booking';
  const hello = L.hello(c.name);
  const subject = booking ? L.subjB : L.subjI;
  const intro = booking ? L.introB : L.introI;
  const timeTxt = c.time ? (c.time.startsWith('dopo') ? L.after22 : L.from(c.time)) : '';
  const rows = booking ? [
    [L.arrival, fmtDate(c.checkin, lang) + (timeTxt ? ', ' + timeTxt : '')],
    [L.departure, fmtDate(c.checkout, lang)],
    [L.nights, String(c.nights)],
    c.guests ? [L.guests, String(c.guests)] : null,
    [L.apt, L.aptName],
  ].filter(Boolean) : [];
  const note = booking ? L.note : '';

  const text = [
    hello, '', intro, '',
    ...(rows.length ? [L.summary, ...rows.map(([k, v]) => k + ': ' + v), ''] : []),
    note ? note + '\n' : null,
    L.contact + 'info@domusbriantea.com.',
    '', L.bye, 'Domus Briantea', SITE,
  ].filter((l) => l !== null).join('\n');

  const serif = "'Cormorant Garamond', Georgia, 'Times New Roman', serif";
  const sans = "'Helvetica Neue', Helvetica, Arial, sans-serif";
  const rowsHtml = rows.map(([k, v], i) =>
    '<tr><td style="padding:12px 0;' + (i ? 'border-top:1px solid #e7dfd2;' : '') + 'font-family:' + sans + ';font-size:11px;letter-spacing:2px;text-transform:uppercase;color:#8a7a62;width:40%;">' + esc(k) + '</td>' +
    '<td style="padding:12px 0;' + (i ? 'border-top:1px solid #e7dfd2;' : '') + 'font-family:' + sans + ';font-size:15px;color:#13212b;text-align:right;">' + esc(v) + '</td></tr>'
  ).join('');

  const html = '<!DOCTYPE html><html lang="' + lang + '"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<title>' + esc(subject) + '</title></head>' +
    '<body style="margin:0;padding:0;background:#f3eee6;">' +
    '<div style="display:none;max-height:0;overflow:hidden;opacity:0;">' + esc(booking ? L.preB : L.preI) + '</div>' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#f3eee6;"><tr><td align="center" style="padding:32px 12px;">' +
    '<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;background:#ffffff;">' +
    // Intestazione
    '<tr><td align="center" style="background:#13212b;padding:28px 24px;">' +
    '<div style="font-family:' + serif + ';font-size:30px;line-height:1.1;color:#f3eee6;letter-spacing:1px;">Domus Briantea</div>' +
    '<div style="font-family:' + sans + ';font-size:10px;letter-spacing:3px;text-transform:uppercase;color:#b89b6a;padding-top:8px;">Seregno · Brianza</div>' +
    '</td></tr>' +
    // Foto
    '<tr><td style="padding:0;line-height:0;"><a href="' + SITE + '/"><img src="' + SITE + '/foto/hero-soggiorno.jpg" width="600" alt="' + esc(L.alt) + '" style="display:block;width:100%;max-width:600px;height:auto;border:0;"></a></td></tr>' +
    // Testo
    '<tr><td style="padding:40px 40px 8px 40px;">' +
    '<div style="font-family:' + serif + ';font-size:30px;line-height:1.2;color:#13212b;">' + esc(booking ? L.titleB : L.titleI) + '</div>' +
    '<div style="width:48px;height:2px;background:#b89b6a;margin:18px 0 22px 0;font-size:0;line-height:0;">&nbsp;</div>' +
    '<p style="margin:0 0 14px 0;font-family:' + sans + ';font-size:16px;line-height:1.6;color:#13212b;">' + esc(hello) + '</p>' +
    '<p style="margin:0;font-family:' + sans + ';font-size:16px;line-height:1.6;color:#3c4a54;">' + esc(intro) + '</p>' +
    '</td></tr>' +
    // Riepilogo
    (rows.length ? '<tr><td style="padding:28px 40px 0 40px;">' +
      '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#faf7f2;border:1px solid #e7dfd2;">' +
      '<tr><td style="padding:22px 24px 10px 24px;font-family:' + serif + ';font-size:21px;color:#13212b;">' + esc(L.box) + '</td></tr>' +
      '<tr><td style="padding:0 24px 12px 24px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">' + rowsHtml + '</table></td></tr>' +
      '</table>' +
      (note ? '<p style="margin:14px 0 0 0;font-family:' + sans + ';font-size:13px;color:#8a7a62;">' + esc(note) + '</p>' : '') +
      '</td></tr>' : '') +
    // Pulsante
    '<tr><td align="center" style="padding:36px 40px 8px 40px;">' +
    '<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td style="background:#8b6f47;">' +
    '<a href="' + SITE + '/" style="display:inline-block;padding:15px 34px;font-family:' + sans + ';font-size:12px;letter-spacing:3px;text-transform:uppercase;color:#ffffff;text-decoration:none;">' + esc(L.button) + '</a>' +
    '</td></tr></table></td></tr>' +
    '<tr><td style="padding:28px 40px 40px 40px;">' +
    '<p style="margin:0;font-family:' + sans + ';font-size:14px;line-height:1.6;color:#3c4a54;">' + esc(L.contact) + '<a href="mailto:info@domusbriantea.com" style="color:#8b6f47;">info@domusbriantea.com</a>.</p>' +
    '<p style="margin:18px 0 0 0;font-family:' + serif + ';font-size:20px;color:#13212b;">' + esc(L.bye) + '<br>Domus Briantea</p>' +
    '</td></tr>' +
    // Piè di pagina
    '<tr><td align="center" style="background:#13212b;padding:22px 24px;">' +
    '<div style="font-family:' + sans + ';font-size:12px;line-height:1.7;color:#a9b2b8;">' + esc(L.foot) + '<br>' + esc(DIST[lang]) + '</div>' +
    '<div style="padding-top:10px;"><a href="' + SITE + '/" style="font-family:' + sans + ';font-size:12px;color:#b89b6a;text-decoration:none;">www.domusbriantea.com</a></div>' +
    '</td></tr>' +
    '</table>' +
    '<div style="font-family:' + sans + ';font-size:11px;color:#8a7a62;padding-top:16px;">' + esc(L.why) + '</div>' +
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
