import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (file) => fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const server = read('netlify/functions/farbatlas.mjs');
const robustClient = read('large-dataset-export-client.js');
const transferClient = read('dataset-transfer-client.js');
const html = read('index.html');
const inject = read('inject-v10.mjs');
const serviceWorker = read('farbatlas-sw.js');

test('server exposes bounded export preparation and image chunks', () => {
  for (const action of [
    'dataset-transfer-export-core-chunk',
    'dataset-transfer-export-image-chunk',
    'dataset-transfer-export-history-list',
    'dataset-transfer-export-compression-run-page',
    'dataset-transfer-export-history-describe',
  ]) assert.match(server, new RegExp(`body\\.action === ["']${action}["']`));
  assert.match(server, /const chunkSize = 192 \* 1024/);
  assert.match(server, /requireAdmin\(actor\);[\s\S]*FARBTALAS_LARGE_EXPORT_V1/);
});

test('browser layer retries timeouts and resumes encrypted cached sections', () => {
  assert.match(robustClient, /MAX_ATTEMPTS = 5/);
  assert.match(robustClient, /REQUEST_TIMEOUT_MS = 45000/);
  assert.match(robustClient, /inactivity timeout/i);
  assert.match(robustClient, /PBKDF2_ITERATIONS = 310000/);
  assert.match(robustClient, /AES-GCM/);
  assert.match(robustClient, /\.farbatlas-export-resume/);
  assert.match(robustClient, /Unterbrochener Export wird fortgesetzt/);
  assert.match(robustClient, /completed/);
});

test('existing transfer implementation and import remain installed', () => {
  assert.match(transferClient, /dataset-transfer-import-start/);
  assert.match(transferClient, /dataset-transfer-import-finish/);
  assert.match(transferClient, /manifest\.json/);
});

test('new browser module is included in direct, built and offline variants', () => {
  assert.match(html, /large-dataset-export-client\.js/);
  assert.match(inject, /large-dataset-export-client\.js/);
  assert.match(serviceWorker, /large-dataset-export-client\.js/);
  assert.match(serviceWorker, /large-export-v1/);
});
