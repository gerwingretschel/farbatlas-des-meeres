import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const server = fs.readFileSync(new URL('../netlify/functions/farbatlas.mjs', import.meta.url), 'utf8');
const client = fs.readFileSync(new URL('../v10-client.js', import.meta.url), 'utf8');

test('thumbnail upload keeps optimistic version protection enabled', () => {
  const start = server.indexOf('if (body.action === "upload-thumbnail")');
  const end = server.indexOf('if (body.action === "image-compression-runs")', start);
  const route = server.slice(start, end);

  assert.match(route, /!body\.expectedVersionTag/);
  assert.match(route, /body\.expectedVersionTag !== entry\.etag/);
  assert.match(route, /currentVersionTag: entry\.etag/);
  assert.match(route, /versionTag: attached\.versionTag/);
});

test('thumbnail metadata update uses compare-and-swap without silently rebasing', () => {
  const start = server.indexOf('async function attachThumbnail');
  const end = server.indexOf('async function markThumbnailStale', start);
  const attach = server.slice(start, end);

  assert.match(attach, /onlyIfMatch: entry\.etag/);
  assert.match(attach, /versionTag: saved\.etag/);
  assert.match(attach, /previousThumbnailKey/);
  assert.match(attach, /crypto\.randomUUID\(\)/);
  assert.match(attach, /images\.delete\(thumbnailKey\)/);
  assert.doesNotMatch(attach, /for \(let attempt = 0; attempt < 3/);
});

test('client advances its baseline only from the confirmed thumbnail write', () => {
  const start = client.indexOf('async function generateThumbnails');
  const end = client.indexOf('function installUi', start);
  const generate = client.slice(start, end);

  assert.match(generate, /expectedVersionTag: session\.versionTag/);
  assert.match(generate, /session\.versionTag = response\.versionTag/);
  assert.match(generate, /baseVersionTag: response\.versionTag/);
  assert.match(generate, /dbPut\(SYNC_STORE, syncKey\(session\.name\), pendingSync\)/);
});

test('normal dataset saves still enforce the existing version guard', () => {
  assert.match(server, /body\.expectedVersionTag && body\.expectedVersionTag !== existingEntry\.etag/);
  assert.match(client, /if \(expected && current\.versionTag !== expected\)/);
});