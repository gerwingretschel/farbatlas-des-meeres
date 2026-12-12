import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (file) => fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const server = read('netlify/functions/farbatlas.mjs');
const client = read('dataset-transfer-client.js');
const html = read('index.html');
const serviceWorker = read('farbatlas-sw.js');
const inject = read('inject-v10.mjs');

test('admin API stages folder imports and publishes only fully verified datasets', () => {
  for (const action of [
    'dataset-transfer-export-info',
    'dataset-transfer-export-history-file',
    'dataset-transfer-import-start',
    'dataset-transfer-import-chunk',
    'dataset-transfer-import-commit-image',
    'dataset-transfer-import-commit-material-chunk',
    'dataset-transfer-import-commit-history-file',
    'dataset-transfer-import-verify-file',
    'dataset-transfer-import-finish',
    'dataset-transfer-import-cleanup',
    'dataset-transfer-import-cleanup-file',
    'dataset-transfer-import-cleanup-finish',
  ]) assert.match(server, new RegExp(`body\\.action === ["']${action}["']`));
  assert.match(server, /TRANSFER_STAGING:/);
  assert.match(server, /validateDatasetTransferManifest/);
  assert.match(server, /hash\.digest\("hex"\) !== String\(file\.sha256\)\.toLowerCase\(\)/);
  assert.match(server, /Datensatzname bereits vergeben\. Es wurde nichts überschrieben\./);
  assert.match(server, /stores\.datasets\.setJSON\(datasetKey\(name\)[\s\S]{0,400}onlyIfNew: true/);
  assert.match(server, /requireAdmin\(actor\);[\s\S]*body\.action === "dataset-transfer-export-info"/);
  assert.match(server, /transferVerifiedKey\(transferId, file\.id\)/);
  assert.match(server, /transferId,\n\s+salt: validated\.credential\.salt/);
  assert.match(server, /const historyFiles = await datasetTransferHistory\(stores, sourceName\)/);
  assert.match(server, /historyImageTargets/);
  assert.match(server, /compressionBackupKey\(runId, imageKey\)/);
  assert.match(server, /cleanupExpiredDatasetTransfers/);
  assert.match(server, /expiresAt: new Date\(Date\.now\(\) \+ DATASET_TRANSFER_TTL_MS\)/);
  assert.match(server, /Datensatzname bereits vergeben\. Es wurde nichts überschrieben\./);
});

test('encrypted package carries dataset content, image variants and complete PDF files', () => {
  assert.match(client, /showDirectoryPicker\(\{ mode: 'readwrite'/);
  assert.match(client, /assets\/images\//);
  assert.match(client, /assets\/materials\//);
  assert.match(client, /material-download-chunk/);
  assert.match(client, /await sha256\(blob\) !== String\(node\.sha256\)\.toLowerCase\(\)/);
  assert.match(client, /manifest\.json/);
  assert.match(client, /webkitdirectory/);
  assert.match(client, /dataset-transfer-import-chunk/);
  assert.match(client, /dataset-transfer-import-commit-image/);
  assert.match(client, /dataset-transfer-import-commit-material-chunk/);
  assert.match(client, /dataset-transfer-export-history-file/);
  assert.match(client, /dataset-transfer-import-commit-history-file/);
  assert.match(client, /assets\/compression-backups\//);
  assert.match(client, /history\/\$\{id\}\.json/);
  assert.match(client, /dataset-transfer-import-verify-file/);
  assert.match(client, /dataset-transfer-import-finish/);
  assert.match(client, /dataset-transfer-import-cleanup/);
  assert.match(client, /PBKDF2-SHA-256/);
  assert.match(client, /AES-GCM/);
  assert.match(client, /\.farbatlas/);
  assert.match(client, /parent\.removeEntry\(folderName, \{ recursive: true \}\)/);
  assert.ok(client.indexOf('showDirectoryPicker') < client.indexOf('Neuer Name für die lokale Kopie'));
});

test('admin list rows gain local export and import actions and the script is shipped offline', () => {
  assert.match(client, /lokal exportieren/);
  assert.match(client, /von lokal importieren/);
  assert.match(html, /<script src="\/dataset-transfer-client\.js"><\/script>/);
  assert.match(inject, /dataset-transfer-client\.js/);
  assert.match(serviceWorker, /dataset-transfer-client\.js/);
});
