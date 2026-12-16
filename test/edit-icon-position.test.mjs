import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

const html = await fs.readFile(new URL('../index.html', import.meta.url), 'utf8');

test('organism group edit button is anchored at the card top-right', () => {
  assert.match(html, /\.card\{position:relative\}/);
  assert.match(html, /\.group-head\{display:block;position:static\}/);
  assert.match(html, /\.edit-group\{position:absolute;top:10px;right:10px;z-index:6/);
  assert.match(html, /\.group-title-row\{padding-right:0\}/);
});

test('species edit icon remains centered and fixed-size in the orange button', () => {
  assert.match(html, /\.round\{display:flex;align-items:center;justify-content:center;flex:0 0 39px;padding:0;line-height:1\}/);
  assert.match(html, /\.round\.move\{font-size:21px\}/);
});
