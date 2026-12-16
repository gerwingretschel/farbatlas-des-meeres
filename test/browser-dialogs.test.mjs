import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

const root = new URL('../', import.meta.url);
const files = [
  'index.html',
  'v10-client.js',
  'course-leader-client.js',
  'image-compression-client.js',
  'learning-materials-client.js',
  'learning-materials-viewer.js',
  'dataset-transfer-client.js',
  'excursions-client.js',
  'student-workspace.js',
  'large-dataset-export-client.js',
  'menu-icons.js',
];

test('all app confirmations, prompts and notices use the in-page dialog helper', async () => {
  const contents = await Promise.all(files.map(file => fs.readFile(new URL(file, root), 'utf8')));
  const html = contents[0];
  assert.match(html, /window\.FarbatlasDialogs\s*=/);
  assert.match(html, /dialog\.showModal\(\)/);
  const nativeDialogCall = /(?<!FarbatlasDialogs\.)\b(?:confirm|prompt|alert)\(/;
  for (const [index, source] of contents.entries()) {
    assert.doesNotMatch(source, nativeDialogCall, `${files[index]} still calls a browser-native dialog`);
  }
});
