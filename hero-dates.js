// Selettore date dell'hero (desktop): un campo unico che apre un calendario a tendina
// con i giorni occupati letti dallo stesso calendario sincronizzato con Airbnb.
(function () {
  const $ = id => document.getElementById(id);
  const btn = $('hero-dates'), pop = $('hero-pop'), box = $('hp-months');
  if (!btn || !pop || !box) return;
  const inCi = $('checkin'), inCo = $('checkout'), val = $('hero-dates-val'), hint = $('hp-hint');

  const T = {
    it: { ph: 'Scegli arrivo e partenza', n: ['notte', 'notti'], occ: 'Occupato', h1: 'Scegli il giorno di arrivo', h2: 'Ora il giorno di partenza', min: 'Minimo 2 notti', clear: 'Cancella', done: 'Fatto' },
    en: { ph: 'Choose check-in and check-out', n: ['night', 'nights'], occ: 'Booked', h1: 'Choose your arrival day', h2: 'Now your departure day', min: 'Minimum 2 nights', clear: 'Clear', done: 'Done' },
    de: { ph: 'Anreise und Abreise wählen', n: ['Nacht', 'Nächte'], occ: 'Belegt', h1: 'Anreisetag wählen', h2: 'Jetzt den Abreisetag', min: 'Mindestens 2 Nächte', clear: 'Löschen', done: 'Fertig' },
    fr: { ph: 'Choisissez arrivée et départ', n: ['nuit', 'nuits'], occ: 'Occupé', h1: "Choisissez le jour d'arrivée", h2: 'Puis le jour de départ', min: '2 nuits minimum', clear: 'Effacer', done: 'OK' },
    es: { ph: 'Elige llegada y salida', n: ['noche', 'noches'], occ: 'Ocupado', h1: 'Elige el día de llegada', h2: 'Ahora el día de salida', min: 'Mínimo 2 noches', clear: 'Borrar', done: 'Listo' },
    pt: { ph: 'Escolha chegada e partida', n: ['noite', 'noites'], occ: 'Ocupado', h1: 'Escolha o dia de chegada', h2: 'Agora o dia de partida', min: 'Mínimo 2 noites', clear: 'Limpar', done: 'Pronto' }
  };
  const lang = () => (document.documentElement.lang || 'it').slice(0, 2);
  const L = () => T[lang()] || T.it;

  const pad = n => String(n).padStart(2, '0');
  const ymd = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const parse = ds => new Date(ds + 'T00:00:00');
  const addDays = (ds, n) => { const d = parse(ds); d.setDate(d.getDate() + n); return ymd(d); };
  const nights = (a, b) => Math.round((parse(b) - parse(a)) / 864e5);
  const isOcc = ds => !!(window.dbCal && window.dbCal.isOcc(ds));
  const hasOcc = (a, b) => !!(window.dbCal && window.dbCal.hasOcc(a, b));
  const todayStr = ymd(new Date());

  let start = null, end = null, tooShort = false;
  const MIN = () => (window.dbCal && window.dbCal.minNights) || 2;
  const fits = ds => !(window.dbCal && window.dbCal.fitsMin) || window.dbCal.fitsMin(ds);
  const view = new Date(); view.setDate(1); view.setHours(0, 0, 0, 0);

  function short(ds) {
    return parse(ds).toLocaleDateString(lang(), { day: 'numeric', month: 'short' }).replace('.', '');
  }
  function label() {
    const t = L();
    if (start && end) {
      const n = nights(start, end);
      val.textContent = short(start) + ' → ' + short(end) + ' · ' + n + ' ' + t.n[n === 1 ? 0 : 1];
      btn.classList.add('has-value');
    } else if (start) {
      val.textContent = short(start) + ' → …';
      btn.classList.remove('has-value');
    } else {
      val.textContent = t.ph;
      btn.classList.remove('has-value');
    }
    hint.textContent = (tooShort ? t.min + ' · ' : '') + (start && !end ? t.h2 : (!start ? t.h1 : ''));
    $('hp-clear').textContent = t.clear;
    $('hp-done').textContent = t.done;
    $('hp-legend-txt').textContent = t.occ;
  }

  function monthHTML(y, m) {
    const first = new Date(y, m, 1);
    const title = first.toLocaleDateString(lang(), { month: 'long', year: 'numeric' });
    let h = '<div class="hp-month"><div class="hp-title">' + title + '</div><div class="hp-grid">';
    const mon = new Date(2024, 0, 1); // un lunedì
    for (let i = 0; i < 7; i++) {
      const d = new Date(mon); d.setDate(1 + i);
      h += '<span class="hp-dow">' + d.toLocaleDateString(lang(), { weekday: 'narrow' }) + '</span>';
    }
    const lead = (first.getDay() + 6) % 7;
    for (let i = 0; i < lead; i++) h += '<span></span>';
    const days = new Date(y, m + 1, 0).getDate();
    for (let d = 1; d <= days; d++) {
      const ds = y + '-' + pad(m + 1) + '-' + pad(d);
      const past = ds < todayStr, occ = isOcc(ds);
      const cls = ['hp-day'];
      if (past) cls.push('is-past');
      if (occ) cls.push('is-occ');
      if (occ && !past && start && !end && ds > start && !hasOcc(start, ds)) cls.push('is-co');
      if (ds === start) cls.push('is-start');
      if (ds === end) cls.push('is-end');
      if (start && end && ds > start && ds < end) cls.push('is-in');
      const off = past || (occ && !cls.includes('is-co'));
      h += '<button type="button" class="' + cls.join(' ') + '" data-d="' + ds + '"' + (off ? ' disabled' : '') + '>' + d + '</button>';
    }
    return h + '</div></div>';
  }

  function render() {
    const y = view.getFullYear(), m = view.getMonth();
    box.innerHTML = monthHTML(y, m) + monthHTML(m === 11 ? y + 1 : y, (m + 1) % 12);
    const now = new Date(); now.setDate(1); now.setHours(0, 0, 0, 0);
    $('hp-prev').disabled = view <= now;
    label();
  }

  function paintHover(ds) {
    box.querySelectorAll('.hp-day').forEach(b => {
      const d = b.dataset.d;
      b.classList.toggle('is-hover', !!(start && !end && ds && ds > start && d > start && d <= ds));
    });
  }

  function commit() {
    inCi.value = start || '';
    inCo.value = end || '';
  }

  function pick(ds) {
    tooShort = false;
    const setArrival = () => { end = null; tooShort = !fits(ds); start = tooShort ? null : ds; };
    if (!start || end || ds < start) setArrival();
    else if (hasOcc(start, ds)) { if (!isOcc(ds)) setArrival(); }
    else if (nights(start, ds) < MIN()) { tooShort = true; }     // sotto il soggiorno minimo: si sceglie un'altra partenza
    else { end = ds; }
    commit();
    render();
    if (start && end) setTimeout(close, 280);
  }

  function open() {
    if (start) { const d = parse(start); view.setFullYear(d.getFullYear(), d.getMonth(), 1); }
    render();
    pop.hidden = false;
    btn.setAttribute('aria-expanded', 'true');
    const f = box.querySelector('.hp-day.is-start') || box.querySelector('.hp-day:not([disabled])');
    if (f) f.focus({ preventScroll: true });
  }
  function close() {
    if (pop.hidden) return;
    pop.hidden = true;
    btn.setAttribute('aria-expanded', 'false');
    if (start && end) $('search-btn').focus({ preventScroll: true });
  }
  window.hpOpen = open;

  btn.addEventListener('click', () => (pop.hidden ? open() : close()));
  box.addEventListener('click', e => {
    const b = e.target.closest('.hp-day');
    if (b && !b.disabled) pick(b.dataset.d);
  });
  box.addEventListener('pointerover', e => {
    const b = e.target.closest('.hp-day');
    paintHover(b && !b.disabled ? b.dataset.d : null);
  });
  box.addEventListener('pointerleave', () => paintHover(null));
  $('hp-prev').addEventListener('click', () => { view.setMonth(view.getMonth() - 1); render(); });
  $('hp-next').addEventListener('click', () => { view.setMonth(view.getMonth() + 1); render(); });
  $('hp-clear').addEventListener('click', () => { start = end = null; tooShort = false; commit(); render(); });
  $('hp-done').addEventListener('click', close);
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !pop.hidden) { close(); btn.focus(); } });
  document.addEventListener('pointerdown', e => {
    if (!pop.hidden && !pop.contains(e.target) && !btn.contains(e.target)) close();
  });

  const prev = window.dbCalRefresh;
  window.dbCalRefresh = function () { if (prev) prev(); label(); if (!pop.hidden) render(); };
  label();
  document.addEventListener('DOMContentLoaded', label);
})();
