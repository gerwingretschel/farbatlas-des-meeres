import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const index = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const titleStart = index.indexOf('function titleKey(');
const titleEnd = index.indexOf('function chooseTitleImage(', titleStart);
const taxaStart = index.indexOf('function taxa(', titleEnd);
const taxaEnd = index.indexOf('function hasKnowledgeText(', taxaStart);

function createRenderer(titleImages, path = [], groups = {}) {
  const sandbox = {
    titleImages,
    path,
    GROUPS: groups,
    esc: (value) => String(value ?? ''),
    title: (value) => String(value ?? ''),
  };
  vm.runInNewContext(
    `${index.slice(titleStart, titleEnd)}${index.slice(taxaStart, taxaEnd)}globalThis.renderTaxa = taxa;`,
    sandbox,
  );
  return sandbox.renderTaxa;
}

const record = {
  group: 'Fische',
  family: 'Serranidae',
  genus: 'Epinephelus',
  species: 'marginatus',
};

test('taxon preview cards inherit the nearest available ancestor image in grayscale', () => {
  const genusCard = createRenderer({
    'group:Fische': 'group-preview.jpg',
    'family:Serranidae': 'family-preview.jpg',
  }, ['Fische', 'Serranidae'])([record], 'genus', 'Gattungen');
  const speciesCard = createRenderer({
    'group:Fische': 'group-preview.jpg',
    'family:Serranidae': 'family-preview.jpg',
    'genus:Epinephelus': 'genus-preview.jpg',
  }, ['Fische', 'Serranidae', 'Epinephelus'])([record], 'species', 'Arten');

  assert.match(genusCard, /src="family-preview\.jpg" alt="Titelbild" style="filter:grayscale\(1\)"/);
  assert.doesNotMatch(genusCard, /src="group-preview\.jpg"/);
  assert.match(speciesCard, /src="genus-preview\.jpg" alt="Titelbild" style="filter:grayscale\(1\)"/);
});

test('taxon cards fall back to the next ancestor with an image, or keep the diamond', () => {
  const inherited = createRenderer({ 'group:Fische': 'group-preview.jpg' }, ['Fische', 'Serranidae', 'Epinephelus'], { Fische: ['🐠'] })([record], 'species', 'Arten');
  const empty = createRenderer({}, ['Fische', 'Serranidae', 'Epinephelus'], { Fische: ['🐠'] })([record], 'species', 'Arten');

  assert.match(inherited, /src="group-preview\.jpg" alt="Titelbild" style="filter:grayscale\(1\)"/);
  assert.match(empty, /🐠/);
  assert.match(empty, /filter:grayscale\(1\)/);
  assert.doesNotMatch(empty, /<img class="title-cover"/);
});

test('an image assigned directly to a card stays in full color', () => {
  const own = createRenderer({
    'species:marginatus': 'species-preview.jpg',
    'genus:Epinephelus': 'genus-preview.jpg',
  }, ['Fische', 'Serranidae', 'Epinephelus'])([record], 'species', 'Arten');

  assert.match(own, /src="species-preview\.jpg" alt="Titelbild"/);
  assert.doesNotMatch(own, /filter:grayscale/);
});

test('group images inherit into family cards for every configured organism group', () => {
  const groups = [
    'Tiere', 'Pflanzen', 'Fische', 'Schwämme', 'Korallen', 'Weichkorallen',
    'Röhrenwürmer', 'Krebse', 'Weichtiere', 'Stachelhäuter', 'Nesseltiere', 'Sonstige',
  ];

  for (const group of groups) {
    const markup = createRenderer({ [`group:${group}`]: `${group}-preview.jpg` }, [group])(
      [{ ...record, group, family: `${group} family` }],
      'family',
      'Familien',
    );
    assert.ok(markup.includes(`src="${group}-preview.jpg"`), group);
    assert.ok(markup.includes('filter:grayscale(1)'), group);
  }
});

test('new groups and later group-image uploads are resolved dynamically', () => {
  const group = 'Zukünftige Seescheiden';
  const images = {};
  const groups = { [group]: ['🪼'] };
  const renderTaxa = createRenderer(images, [group], groups);
  const futureRecord = { ...record, group, family: 'Neue Familie' };
  const withoutImage = renderTaxa([futureRecord], 'family', 'Familien');

  assert.match(withoutImage, /🪼/);
  assert.match(withoutImage, /filter:grayscale\(1\)/);

  groups[group][0] = '🐟';
  const changedSymbol = renderTaxa([futureRecord], 'family', 'Familien');
  assert.match(changedSymbol, /🐟/);
  assert.doesNotMatch(changedSymbol, /🪼/);

  images[`group:${group}`] = 'first-upload.jpg';
  const firstUpload = renderTaxa([futureRecord], 'family', 'Familien');
  assert.match(firstUpload, /src="first-upload\.jpg" alt="Titelbild" style="filter:grayscale\(1\)"/);

  images[`group:${group}`] = 'replacement-upload.jpg';
  const replacement = renderTaxa([futureRecord], 'family', 'Familien');
  assert.match(replacement, /src="replacement-upload\.jpg" alt="Titelbild" style="filter:grayscale\(1\)"/);
  assert.doesNotMatch(replacement, /src="first-upload\.jpg"/);
});
