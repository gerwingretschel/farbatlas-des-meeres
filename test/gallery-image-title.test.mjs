import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const index = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const renderStart = index.indexOf('function renderGalleryModal()');
const renderEnd = index.indexOf('function showPreviousGalleryImage()', renderStart);

function render(record) {
  const elements = {
    '#modalContent': {},
    '#modal': { classList: { remove() {} } },
    '#modal .modalbox': {},
    '#galleryBack': {},
  };
  const sandbox = {
    gallerySet: [record],
    galleryIndex: 0,
    galleryInfo: false,
    esc: (value) => String(value ?? '').replace(/[&<>"]/g, (char) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;',
    })[char]),
    title: (value) => String(value || 'Nicht angegeben'),
    sci: (item) => [item.genus, item.species].filter(Boolean).join(' '),
    fmt: () => '',
    setupAtlasMagnifier: () => {},
    $: (selector) => elements[selector] || null,
  };
  vm.createContext(sandbox);
  vm.runInContext(
    `${index.slice(renderStart, renderEnd)}globalThis.render = renderGalleryModal;`,
    sandbox,
  );
  sandbox.render();
  return elements['#modalContent'].innerHTML;
}

test('large photo views show the German name and scientific name in a centered overlay', () => {
  const markup = render({
    de: 'Blauer Fisch',
    genus: 'Chromis',
    species: 'chromis',
    src: '/fish.jpg',
  });

  assert.match(markup, /class="gallery-image-title"[^>]*>Blauer Fisch - <i>Chromis chromis<\/i>/);
  assert.match(markup, /left:50%;transform:translateX\(-50%\)/);
});

test('large photo title escapes names before inserting them into markup', () => {
  const markup = render({
    de: '<script>Fehler</script>',
    genus: 'Genus',
    species: 'species',
    src: '/fish.jpg',
  });

  assert.match(markup, /&lt;script&gt;Fehler&lt;\/script&gt; - <i>Genus species<\/i>/);
  assert.doesNotMatch(markup, /<script>/);
});

test('shared photo captions show only the German name and a separately colored team name', () => {
  const markup = render({
    de: 'Koralle',
    genus: 'Corallium',
    species: 'rubrum',
    teamName: 'Blau',
    src: '/shared.jpg',
  });

  assert.match(markup, /Koralle<span style="display:inline-block;margin-left:\.65em;color:#9be3d3[^"]*">Team Blau<\/span>/);
  assert.doesNotMatch(markup, /Koralle - <i>Corallium rubrum<\/i>/);
});

test('large photo views use the same press-and-hold fullscreen magnifier behavior', () => {
  assert.match(index, /function setupAtlasMagnifier\(\)/);
  assert.match(index, /id='atlasMagnifier'/);
  assert.match(index, /source\.onpointerdown=event/);
  assert.match(index, /document\.addEventListener\('pointermove'/);
  assert.match(index, /document\.addEventListener\('pointerup',close,true\)/);
  assert.match(index, /document\.addEventListener\('pointercancel',close,true\)/);
  assert.match(index, /magnifiedWidth=width\*scale\*2/);
  assert.match(index, /\.gallery-stage img\.full\{cursor:zoom-in/);
});

test('shared observations open their collection in the existing titled, navigable gallery', () => {
  assert.match(index, /window\.FarbatlasOpenGallery=.*galleryInfo=false;renderGalleryModal\(\)/);
  const renderer = index.slice(renderStart, renderEnd);
  assert.match(renderer, /gallery-image-title/);
  assert.match(renderer, /gallerySet\.length>1/);
  assert.match(renderer, /setupAtlasMagnifier\(\)/);
  assert.match(index, /function showPreviousGalleryImage\(\)/);
  assert.match(index, /function showNextGalleryImage\(\)/);
});
