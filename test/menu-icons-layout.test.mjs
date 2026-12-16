import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

const source = await fs.readFile(new URL('../menu-icons.js', import.meta.url), 'utf8');

test('menu icon labels cannot expand mobile page width', () => {
  assert.match(source, /\.top \.menu-icon::after\{[^}]*right:0/);
  assert.match(source, /@media\(max-width:900px\)\{\.top \.menu-icon::after\{display:none\}\}/);
  assert.match(source, /aria-label/);
});
