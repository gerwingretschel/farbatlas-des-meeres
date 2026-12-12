import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';
import { TextEncoder, TextDecoder } from 'node:util';

const source = fs.readFileSync(new URL('../dataset-transfer-client.js', import.meta.url), 'utf8');

function makeClient({ picker, prompts = [], confirmValue = true, fetchImpl } = {}) {
  const status = { textContent: '', style: {} };
  const links = [];
  const listeners = new Map();
  const events = [];
  const body = {
    append(node) { node.parent = this; if (node.tagName === 'A') links.push(node); },
  };
  const document = {
    body,
    head: { append() {} },
    querySelector(selector) {
      if (selector === '#datasetListStatus') return status;
      if (selector === '#datasetAdminList') return { querySelectorAll() { return []; } };
      return null;
    },
    querySelectorAll() { return []; },
    createElement(tag) {
      const node = {
        tagName: tag.toUpperCase(),
        style: {},
        dataset: {},
        hidden: false,
        files: [],
        addEventListener() {},
        setAttribute() {},
        append() {},
        remove() { node.removed = true; },
        click() { node.clicked = true; },
        querySelector() { return { onclick: null }; },
      };
      return node;
    },
  };
  const sessionStorage = { getItem: () => 'admin-token' };
  const urls = [];
  const URL = {
    createObjectURL(blob) { urls.push(blob); return `blob:test-${urls.length}`; },
    revokeObjectURL() {},
  };
  const window = {
    __FARBATLAS_TEST__: true,
    isSecureContext: Boolean(picker),
    showDirectoryPicker: picker ? (...args) => { events.push('picker'); return picker(...args); } : undefined,
    addEventListener(type, callback) { listeners.set(type, callback); },
  };
  const context = vm.createContext({
    window,
    document,
    sessionStorage,
    MutationObserver: class { observe() {} },
    Blob,
    TextEncoder,
    TextDecoder,
    crypto: webcrypto,
    atob: (value) => Buffer.from(value, 'base64').toString('binary'),
    btoa: (value) => Buffer.from(value, 'binary').toString('base64'),
    prompt: () => { events.push('prompt'); return prompts.shift() ?? null; },
    confirm: () => confirmValue,
    fetch: fetchImpl || (async () => { throw new Error('unexpected fetch'); }),
    URL,
    setTimeout: (callback) => { callback(); return 1; },
    console,
  });
  vm.runInContext(source, context, { filename: 'dataset-transfer-client.js' });
  return { api: window.FarbatlasDatasetTransfer, status, links, urls, listeners, events, window };
}

function response(body, ok = true, status = 200) {
  return { ok, status, async text() { return JSON.stringify(body); } };
}

function emptyBundle() {
  return {
    format: 'farbatlas-dataset',
    version: 1,
    datasetName: 'Geschützte Kopie',
    credential: { salt: 'a'.repeat(32), passwordHash: 'b'.repeat(64) },
    payload: { images: [], recordEdits: {} },
    materials: { schema: 1, dataset: 'Geschützte Kopie', version: 1, nodes: [] },
    historyFiles: [],
  };
}

test('directory picker is called before prompts, preserving transient user activation', async () => {
  const parent = {};
  const client = makeClient({
    picker: async () => parent,
    prompts: [null],
  });
  await client.api.exportDataset('Test');
  assert.deepEqual(client.events.slice(0, 2), ['picker', 'prompt']);
  assert.equal(client.status.textContent, 'Bitte den lokalen Speicherort auswählen …');
});

test('download fallback creates an encrypted .farbatlas archive without plaintext metadata', async () => {
  const client = makeClient({
    prompts: ['Geschützte Kopie', 'Streng geheim 123!', 'Streng geheim 123!'],
    fetchImpl: async (_url, options) => {
      const body = JSON.parse(options.body);
      assert.equal(body.action, 'dataset-transfer-export-info');
      return response(emptyBundle());
    },
  });
  await client.api.exportDataset('Test');
  assert.equal(client.urls.length, 1);
  assert.equal(client.links.at(-1).download, 'Geschützte Kopie.farbatlas');
  const archive = client.urls[0];
  const bytes = Buffer.from(await archive.arrayBuffer());
  assert.equal(bytes.includes(Buffer.from('Geschützte Kopie')), false);
  assert.equal(bytes.includes(Buffer.from('Streng geheim 123!')), false);

  const files = await client.api.__test.archiveFiles(archive);
  const publicManifest = JSON.parse(await files.get('manifest.json').text());
  assert.equal(publicManifest.format, 'farbatlas-dataset-encrypted');
  assert.equal(publicManifest.crypto.algorithm, 'AES-GCM');
});

test('AES-GCM package encryption round-trips and rejects a wrong password', async () => {
  const client = makeClient();
  const salt = webcrypto.getRandomValues(new Uint8Array(16));
  const key = await client.api.__test.deriveBackupKey('richtig', salt, 100000);
  const encrypted = await client.api.__test.encryptBlob(new Blob(['Farbatlas-Inhalt']), key);
  const decrypted = await client.api.__test.decryptBlob(encrypted.blob, key, encrypted.iv);
  assert.equal(await decrypted.text(), 'Farbatlas-Inhalt');

  const wrong = await client.api.__test.deriveBackupKey('falsch', salt, 100000);
  await assert.rejects(() => client.api.__test.decryptBlob(encrypted.blob, wrong, encrypted.iv), /falsch|beschädigt/);
});

test('encrypted archive import decrypts, uploads, publishes and performs atomic cleanup', async () => {
  const actions = [];
  let uploaded;
  const transferId = 'transfer-12345678-1234-1234-1234-123456789abc';
  const client = makeClient({
    prompts: ['Sicherungs-Passwort'],
    fetchImpl: async (_url, options) => {
      const body = JSON.parse(options.body);
      actions.push(body.action);
      if (body.action === 'dataset-transfer-import-start') return response({ transferId, chunkSize: 384 * 1024 });
      if (body.action === 'dataset-transfer-import-chunk') { uploaded = Buffer.from(body.data, 'base64').toString(); return response({ uploaded: 1, chunkCount: 1 }); }
      if (body.action === 'dataset-transfer-import-finish') return response({ name: 'Importiert', message: 'vollständig importiert' });
      return response({ cleaned: true });
    },
  });
  const plain = new Blob(['Bildinhalt'], { type: 'image/jpeg' });
  const digest = Buffer.from(await webcrypto.subtle.digest('SHA-256', await plain.arrayBuffer())).toString('hex');
  const logical = {
    format: 'farbatlas-dataset',
    version: 1,
    datasetName: 'Importiert',
    credential: { salt: 'a'.repeat(32), passwordHash: 'b'.repeat(64) },
    payload: { images: [{ name: 'Bild.jpg', imageKey: 'source' }] },
    materials: { schema: 1, dataset: 'Importiert', version: 1, nodes: [] },
    files: [{ id: 'file-000001', path: 'assets/images/file-000001.bin', kind: 'image', ownerIndex: 0, variant: 'teaching', bytes: plain.size, sha256: digest, contentType: 'image/jpeg' }],
  };
  const salt = webcrypto.getRandomValues(new Uint8Array(16));
  const key = await client.api.__test.deriveBackupKey('Sicherungs-Passwort', salt, 100000);
  const asset = await client.api.__test.encryptBlob(plain, key);
  const metadata = await client.api.__test.encryptBlob(new Blob([JSON.stringify(logical)]), key);
  const manifest = {
    format: 'farbatlas-dataset-encrypted',
    version: 2,
    crypto: { algorithm: 'AES-GCM', kdf: 'PBKDF2-SHA-256', iterations: 100000, salt: Buffer.from(salt).toString('base64') },
    metadata: { path: 'encrypted/metadata.bin', iv: metadata.iv, bytes: metadata.bytes, sha256: metadata.sha256 },
    files: [{ path: 'encrypted/file-000001.bin', iv: asset.iv, bytes: asset.bytes, sha256: asset.sha256 }],
  };
  const archive = client.api.__test.createArchive(manifest, [
    { path: 'encrypted/file-000001.bin', blob: asset.blob },
    { path: 'encrypted/metadata.bin', blob: metadata.blob },
  ]);
  await client.api.importPackage(await client.api.__test.archiveFiles(archive));
  assert.equal(uploaded, 'Bildinhalt');
  assert.deepEqual(actions, [
    'dataset-transfer-import-start',
    'dataset-transfer-import-chunk',
    'dataset-transfer-import-commit-image',
    'dataset-transfer-import-finish',
    'dataset-transfer-import-cleanup',
  ]);
  assert.match(client.status.textContent, /vollständig importiert/);
});

test('failed export removes a newly created incomplete folder recursively', async () => {
  const calls = [];
  const directory = {};
  const parent = {
    async getDirectoryHandle(name, options) {
      calls.push(['getDirectoryHandle', name, options]);
      if (!options) { const error = new Error('missing'); error.name = 'NotFoundError'; throw error; }
      return directory;
    },
    async removeEntry(name, options) { calls.push(['removeEntry', name, options]); },
  };
  const client = makeClient({
    picker: async () => parent,
    prompts: ['Fehlerkopie', 'passwort', 'passwort'],
    fetchImpl: async (_url, options) => {
      const body = JSON.parse(options.body);
      if (body.action === 'dataset-transfer-export-info') {
        const bundle = emptyBundle();
        bundle.payload.images = [{ name: 'Bild.jpg', imageKey: 'image-1' }];
        return response(bundle);
      }
      return response({ error: 'Bild nicht lesbar' }, false, 500);
    },
  });
  await client.api.exportDataset('Test');
  assert.equal(calls.at(-1)[0], 'removeEntry');
  assert.equal(calls.at(-1)[1], 'Fehlerkopie');
  assert.equal(calls.at(-1)[2].recursive, true);
  assert.match(client.status.textContent, /Export fehlgeschlagen: Bild nicht lesbar/);
});

test('server metadata failure occurs before a target folder is created', async () => {
  let created = false;
  const parent = {
    async getDirectoryHandle(_name, options) { if (options?.create) created = true; const error = new Error('missing'); error.name = 'NotFoundError'; throw error; },
  };
  const client = makeClient({
    picker: async () => parent,
    prompts: ['Kopie', 'passwort', 'passwort'],
    fetchImpl: async () => response({ error: 'Serverfehler' }, false, 500),
  });
  await client.api.exportDataset('Test');
  assert.equal(created, false);
});
