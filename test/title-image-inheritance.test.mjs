import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const index = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const titleStart = index.indexOf('function titleKey(');
const titleEnd = index.indexOf('function chooseTitleImage(', titleStart);
const taxaStart = index.indexOf('function taxa(', titleEnd);
const taxaEnd = index.indexOf('function hasKnowledgeText(', taxaStart);

function createRenderer(titleImages) {
  const sandbox = {
    titleImages,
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
  })([record], 'genus', 'Gattungen');
  const speciesCard = createRenderer({
    'group:Fische': 'group-preview.jpg',
    'family:Serranidae': 'family-preview.jpg',
    'genus:Epinephelus': 'genus-preview.jpg',
  })([record], 'species', 'Arten');

  assert.match(genusCard, /src="family-preview\.jpg" alt="Titelbild" style="filter:grayscale\(1\)"/);
  assert.doesNotMatch(genusCard, /src="group-preview\.jpg"/);
  assert.match(speciesCard, /src="genus-preview\.jpg" alt="Titelbild" style="filter:grayscale\(1\)"/);
});

test('taxon cards fall back to the next ancestor with an image, or keep the diamond', () => {
  const inherited = createRenderer({ 'group:Fische': 'group-preview.jpg' })([record], 'species', 'Arten');
  const empty = createRenderer({})([record], 'species', 'Arten');

  assert.match(inherited, /src="group-preview\.jpg" alt="Titelbild" style="filter:grayscale\(1\)"/);
  assert.match(empty, /◆/);
  assert.doesNotMatch(empty, /<img class="title-cover"/);
});

test('an image assigned directly to a card stays in full color', () => {
  const own = createRenderer({
    'species:marginatus': 'species-preview.jpg',
    'genus:Epinephelus': 'genus-preview.jpg',
  })([record], 'species', 'Arten');

  assert.match(own, /src="species-preview\.jpg" alt="Titelbild"/);
  assert.doesNotMatch(own, /filter:grayscale/);
});
