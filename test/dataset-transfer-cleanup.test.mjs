import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { cleanupDatasetTransfer, cleanupExpiredDatasetTransfers } from '../netlify/functions/farbatlas.mjs';
import { datasetKey } from '../netlify/functions/lib/course-utils.mjs';

class MemoryStore {
  constructor(entries = {}) { this.values = new Map(Object.entries(entries)); this.deleted = []; this.failDeleteOnce = new Set(); }
  async get(key) { return this.values.get(key) ?? null; }
  async getWithMetadata(key) {
    const data = this.values.get(key);
    return data == null ? null : { data, etag: 'etag', metadata: {} };
  }
  async delete(key) {
    if (this.failDeleteOnce.delete(key)) throw new Error(`temporary delete failure: ${key}`);
    this.deleted.push(key);
    this.values.delete(key);
  }
  async list({ prefix = '' } = {}) {
    return { blobs: [...this.values.keys()].filter((key) => key.startsWith(prefix)).map((key) => ({ key })) };
  }
}

const transferId = 'transfer-12345678-1234-1234-1234-123456789abc';
const fileId = 'file-000001';
const targetImage = 'image-12345678-1234-1234-1234-123456789abc';
const manifest = {
  format: 'farbatlas-dataset',
  version: 1,
  datasetName: 'Bereinigungstest',
  credential: { salt: 'a'.repeat(32), passwordHash: 'b'.repeat(64) },
  payload: { images: [{ name: 'Bild.jpg', imageKey: 'source-image' }] },
  materials: { schema: 1, dataset: 'Bereinigungstest', version: 1, nodes: [] },
  files: [{
    id: fileId,
    path: `assets/images/${fileId}.bin`,
    kind: 'image',
    ownerIndex: 0,
    variant: 'teaching',
    bytes: 3,
    sha256: crypto.createHash('sha256').update('abc').digest('hex'),
    contentType: 'image/jpeg',
  }],
};

function stores({ published = false, expired = false } = {}) {
  const meta = {
    transferId,
    datasetName: manifest.datasetName,
    manifest,
    imageTargets: { 0: { imageKey: targetImage, thumbnailKey: null } },
    materialTargets: {},
    historyTargets: {},
    historyImageTargets: {},
    createdAt: new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString(),
    expiresAt: new Date(Date.now() + (expired ? -1 : 1) * 60 * 60 * 1000).toISOString(),
  };
  return {
    datasets: new MemoryStore(published ? { [datasetKey(manifest.datasetName)]: { name: manifest.datasetName, transferId } } : {}),
    images: new MemoryStore({ [targetImage]: Buffer.from('abc') }),
    materialFiles: new MemoryStore(),
    imageBackups: new MemoryStore(),
    audit: new MemoryStore(),
    materialAudit: new MemoryStore(),
    transferStaging: new MemoryStore({
      [`${transferId}-meta`]: meta,
      [`${transferId}-${fileId}-0`]: Buffer.from('abc'),
      [`${transferId}-${fileId}-verified`]: '1',
    }),
  };
}

test('atomic abort removes staged and already adopted files for an unpublished import', async () => {
  const state = stores();
  const result = await cleanupDatasetTransfer(state, transferId, { abort: true });
  assert.equal(result.published, false);
  assert.equal(state.images.values.has(targetImage), false);
  assert.equal(state.transferStaging.values.size, 0);
});

test('cleanup never removes adopted files after the dataset was published', async () => {
  const state = stores({ published: true });
  const result = await cleanupDatasetTransfer(state, transferId, { abort: true });
  assert.equal(result.published, true);
  assert.equal(state.images.values.has(targetImage), true);
  assert.equal(state.transferStaging.values.size, 0);
});

test('expiry sweep rolls back abandoned imports without a client cleanup call', async () => {
  const state = stores({ expired: true });
  const result = await cleanupExpiredDatasetTransfers(state, Date.now());
  assert.equal(result.cleaned, 1);
  assert.equal(state.images.values.has(targetImage), false);
  assert.equal(state.transferStaging.values.size, 0);
});

test('expiry sweep leaves active imports untouched', async () => {
  const state = stores({ expired: false });
  const result = await cleanupExpiredDatasetTransfers(state, Date.now());
  assert.equal(result.cleaned, 0);
  assert.equal(state.images.values.has(targetImage), true);
  assert.equal(state.transferStaging.values.size, 3);
});

test('failed cleanup retains transfer metadata so a later sweep can retry', async () => {
  const state = stores({ expired: true });
  state.images.failDeleteOnce.add(targetImage);
  await assert.rejects(() => cleanupExpiredDatasetTransfers(state, Date.now()), /temporary delete failure/);
  assert.equal(state.transferStaging.values.has(`${transferId}-meta`), true);
  const result = await cleanupExpiredDatasetTransfers(state, Date.now());
  assert.equal(result.cleaned, 1);
  assert.equal(state.images.values.has(targetImage), false);
  assert.equal(state.transferStaging.values.size, 0);
});
