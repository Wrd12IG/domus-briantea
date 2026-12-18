// Genera una pagina HTML statica per ogni articolo di articles.js, così i motori di
// ricerca e gli assistenti AI leggono il testo senza eseguire JavaScript.
// Uso: node scripts/build-articles.js   (rilanciare dopo ogni modifica ad articles.js)
const fs = require('fs'), path = require('path'), vm = require('vm');
const root = path.join(__dirname, '..');
const SITE = 'https://domusbriantea.com';
const ctx = {}; vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(root, 'articles.js'), 'utf8') + ';this.A=DB_ARTICLES;', ctx);
const tpl = fs.readFileSync(path.join(root, 'article.html'), 'utf8');
const esc = s => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const strip = s => String(s).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
// Data ISO con il fuso orario italiano (ora legale da aprile a ottobre), come chiede Google
const isoDate = ds => { const m = +ds.slice(5, 7); return ds + 'T09:00:00' + (m >= 4 && m <= 10 ? '+02:00' : '+01:00'); };
const fmtDate = ds => new Date(ds + 'T00:00:00').toLocaleDateString('it-IT', { day: 'numeric', month: 'long', year: 'numeric' });

const out = [];
for (const a of ctx.A) {
  const file = a.slug + '.html', url = SITE + '/' + file;
  const title = a.title.it, desc = strip(a.excerpt.it).slice(0, 160), img = /^https?:/.test(a.image) ? a.image : SITE + '/' + a.image;
  // <title> breve per Google (circa 60 caratteri); il titolo lungo resta nell'H1 e nei social
  const pageTitle = a.seoTitle || (title + ' — Domus Briantea');
  const ld = [{
    '@context': 'https://schema.org', '@type': 'Article', headline: title, description: desc,
    image: img, datePublished: isoDate(a.date), dateModified: isoDate(a.updated || a.date), inLanguage: 'it-IT',
    mainEntityOfPage: url, author: { '@type': 'Organization', name: 'Domus Briantea', url: SITE },
    publisher: { '@type': 'Organization', name: 'Domus Briantea', url: SITE }
  }, {
    '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Home', item: SITE + '/' },
      { '@type': 'ListItem', position: 2, name: 'Magazine', item: SITE + '/magazine.html' },
      { '@type': 'ListItem', position: 3, name: title, item: url }]
  }];
  // Domande frequenti: le stesse domande sono visibili in fondo al testo dell'articolo
  if (a.faq && a.faq.length) ld.push({
    '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: a.faq.map(([q, r]) => ({
      '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: r } }))
  });
  // Dati strutturati aggiuntivi dell'articolo (es. TouristTrip per gli itinerari)
  if (a.ld) ld.push(...a.ld);
  const head = `<title>${esc(pageTitle)}</title>
  <meta name="description" content="${esc(desc)}" />
  <link rel="canonical" href="${url}" />
  <meta property="og:type" content="article" />
  <meta property="og:title" content="${esc(title)}" />
  <meta property="og:description" content="${esc(desc)}" />
  <meta property="og:url" content="${url}" />
  <meta property="og:image" content="${img}" />
  <meta property="og:locale" content="it_IT" />
  <meta name="twitter:card" content="summary_large_image" />
  <link rel="icon" href="/favicon.svg?v=4" type="image/svg+xml" /><link rel="icon" href="/favicon.ico?v=4" sizes="32x32" /><link rel="apple-touch-icon" href="/apple-touch-icon.png?v=3" />
  <script type="application/ld+json">${JSON.stringify(ld)}</script>`;
  let h = tpl
    .replace(/<title>[\s\S]*?<\/title>\s*<meta name="description"[^>]*>/, head)
    .replace(/<meta name="robots"[^>]*>\s*/, '')
    .replace(/<!-- Error State -->[\s\S]*?<\/div>\s*(?=<!-- Article State -->)/, '')
    .replace('<article id="article-state" style="display: none;">', '<article id="article-state">')
    .replace('<span class="article-cat" id="art-cat"></span>', `<span class="article-cat" id="art-cat">${esc(a.category.it)}</span>`)
    .replace('<h1 class="article-title" id="art-title"></h1>', `<h1 class="article-title" id="art-title">${esc(title)}</h1>`)
    .replace('<div class="article-meta" id="art-date"></div>', `<div class="article-meta" id="art-date"><time datetime="${a.date}">${fmtDate(a.date)}</time>${a.updated ? ` · Aggiornato il <time datetime="${a.updated}">${fmtDate(a.updated)}</time>` : ''}</div>`)
    .replace('<img id="art-img" src="" alt="" />', `<img id="art-img" src="${a.image}" alt="${esc(a.imageAlt.it)}" />`)
    .replace('<div class="article-body" id="art-body"></div>', `<div class="article-body" id="art-body">${a.body.it}</div>`)
    .replace("const id = params.get('id');", `const id = '${a.id}';`)
    .replace(/\s*\/\/ Articolo trovato: porta alla pagina statica[\s\S]*?\/\/ fine redirect\n/, '\n');
  // In lingua italiana il testo è già nella pagina: il JS lo sostituisce solo se si cambia lingua.
  fs.writeFileSync(path.join(root, file), h);
  out.push({ file, title, date: a.date, desc });
}
fs.writeFileSync(path.join(root, 'scripts', 'articles-index.json'), JSON.stringify(out, null, 2));
console.log(out.map(o => o.file).join('\n'));

// Elenco statico degli articoli dentro magazine.html (il JS lo ridisegna, ma i crawler
// senza JavaScript vedono comunque i link a ogni articolo).
const magPath = path.join(root, 'magazine.html');
let mag = fs.readFileSync(magPath, 'utf8');
const cards = ctx.A.map(a => `
      <a href="${a.slug}.html" class="mag-card" aria-label="${esc(a.title.it)}">
        <div class="mag-card-img"><img src="${a.image}" alt="${esc(a.imageAlt.it)}" loading="lazy" /></div>
        <div class="mag-card-body">
          <p class="mag-card-cat">${esc(a.category.it)}</p>
          <h2 class="mag-card-title">${esc(a.title.it)}</h2>
          <p class="mag-card-excerpt">${esc(strip(a.excerpt.it))}</p>
          <div class="mag-card-footer"><span class="mag-card-date">${fmtDate(a.date)}</span></div>
        </div>
      </a>`).join('');
mag = mag.replace(/<div class="mag-grid" id="mag-grid">[\s\S]*?<\/div>\s*<!-- \/mag-grid -->|<div class="mag-grid" id="mag-grid"><\/div>/,
  `<div class="mag-grid" id="mag-grid">${cards}\n    </div><!-- /mag-grid -->`);
fs.writeFileSync(magPath, mag);
