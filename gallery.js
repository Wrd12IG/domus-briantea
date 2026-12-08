// Galleria foto della dimora con visualizzazione a schermo intero
(function () {
  const PHOTOS = [
    ['foto/soggiorno-pranzo.jpg', 'Soggiorno con zona pranzo'],
    ['foto/camera.jpg', 'Camera matrimoniale'],
    ['foto/cucina.jpg', 'Cucina attrezzata'],
    ['foto/bagno-doccia.jpg', 'Bagno con doccia in cristallo'],
    ['foto/soggiorno-divano.jpg', 'Soggiorno con divano letto'],
    ['foto/zona-pranzo.jpg', 'Zona pranzo e TV'],
    ['foto/soggiorno-cucina.jpg', 'Soggiorno e cucina a vista'],
    ['foto/camera-2.jpg', 'Camera matrimoniale con TV'],
    ['foto/divano-letto.jpg', 'Divano letto aperto'],
    ['foto/cucina-dettaglio.jpg', 'Cucina con forno e microonde'],
    ['foto/piano-cottura.jpg', 'Piano a induzione e macchina del caffè'],
    ['foto/bagno.jpg', 'Bagno'],
    ['foto/camera-dettaglio.jpg', 'Dettaglio camera'],
    ['foto/corridoio.jpg', 'Corridoio con armadi a muro']
  ];
  window.DB_PHOTOS = PHOTOS;
  let idx = 0, box = null;

  function build() {
    box = document.createElement('div');
    box.className = 'lb-overlay';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.innerHTML =
      '<button class="lb-close" aria-label="Chiudi">✕</button>' +
      '<button class="lb-nav lb-prev" aria-label="Foto precedente">‹</button>' +
      '<figure class="lb-figure"><img class="lb-img" alt="" /><figcaption class="lb-cap"></figcaption></figure>' +
      '<button class="lb-nav lb-next" aria-label="Foto successiva">›</button>';
    document.body.appendChild(box);
    box.querySelector('.lb-close').onclick = close;
    box.querySelector('.lb-prev').onclick = e => { e.stopPropagation(); show(idx - 1); };
    box.querySelector('.lb-next').onclick = e => { e.stopPropagation(); show(idx + 1); };
    box.addEventListener('click', e => { if (e.target === box) close(); });
    let x0 = null;
    box.addEventListener('touchstart', e => { x0 = e.touches[0].clientX; }, { passive: true });
    box.addEventListener('touchend', e => {
      if (x0 === null) return;
      const dx = e.changedTouches[0].clientX - x0;
      if (Math.abs(dx) > 40) show(idx + (dx < 0 ? 1 : -1));
      x0 = null;
    });
  }
  function show(i) {
    idx = (i + PHOTOS.length) % PHOTOS.length;
    const [src, cap] = PHOTOS[idx];
    const img = box.querySelector('.lb-img');
    img.src = src; img.alt = cap;
    box.querySelector('.lb-cap').textContent = cap + '  ·  ' + (idx + 1) + ' / ' + PHOTOS.length;
  }
  function open(i) {
    if (!box) build();
    show(i || 0);
    box.classList.add('open');
    document.body.style.overflow = 'hidden';
  }
  function close() {
    box.classList.remove('open');
    document.body.style.overflow = '';
  }
  document.addEventListener('keydown', e => {
    if (!box || !box.classList.contains('open')) return;
    if (e.key === 'Escape') close();
    if (e.key === 'ArrowRight') show(idx + 1);
    if (e.key === 'ArrowLeft') show(idx - 1);
  });
  document.addEventListener('click', e => {
    const t = e.target.closest('[data-gallery]');
    if (!t) return;
    e.preventDefault(); e.stopPropagation();
    open(parseInt(t.dataset.gallery, 10) || 0);
  });
  window.openGallery = open;
})();
