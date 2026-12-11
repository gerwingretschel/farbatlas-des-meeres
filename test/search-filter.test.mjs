import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const index = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');

test('atlas search matches taxonomy, German and English names, and organism group', () => {
  const start = index.indexOf('function matchesSearch(');
  const end = index.indexOf('\n', start);
  assert.ok(start >= 0 && end > start, 'search matching helper should exist');

  const sandbox = {
    norm: (value) => String(value ?? '').trim().toLowerCase(),
  };
  vm.runInNewContext(`${index.slice(start, end)}\nglobalThis.matchesSearch = matchesSearch;`, sandbox);

  const record = {
    family: 'Serranidae',
    genus: 'Epinephelus',
    species: 'marginatus',
    de: 'Brauner Zackenbarsch',
    en: 'Dusky grouper',
    knowledge: 'A nocturnal hunter near rocky reefs',
    place: 'Western Mediterranean',
    author: 'Marine Biologist',
    date: '2023',
    original: 'fish-photo.jpg',
    group: 'Tiere',
  };

  for (const query of ['serranidae', 'epinephelus', 'marginatus', 'brauner zackenbarsch', 'dusky grouper', 'tiere']) {
    assert.equal(sandbox.matchesSearch(record, query), true, `expected a match for ${query}`);
  }
  for (const query of ['nocturnal hunter', 'mediterranean', 'biologist', '2023', 'fish-photo.jpg']) {
    assert.equal(sandbox.matchesSearch(record, query), false, `unexpected match for ${query}`);
  }
});
