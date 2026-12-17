import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = name => fs.readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');
const index = read('index.html');
const v10 = read('v10-client.js');
const excursions = read('excursions-client.js');
const student = read('student-workspace.js');
const course = read('course-leader-client.js');
const compression = read('image-compression-client.js');

test('Data-saver panel is placed after the access button stack', () => {
  assert.match(v10, /if \(accessStack && speedPanel\) accessStack\.append\(speedPanel\)/);
});

test('Main access buttons toggle their panels open and closed', () => {
  assert.ok(index.includes("$('#datasetToggle').onclick=()=>toggle('#datasetPanel',$('#datasetPanel').classList.contains('hidden'))"));
  assert.ok(index.includes("$('#adminToggle').onclick=()=>toggle('#adminPanel',$('#adminPanel').classList.contains('hidden'))"));
  assert.ok(index.includes("const show=$('#localCachePanel').classList.contains('hidden');toggle('#localCachePanel',show)"));
  assert.ok(index.includes("function openDatasetAdmin(){const show=$('#datasetAdminPanel').classList.contains('hidden');toggle('#datasetAdminPanel',show)"));
  assert.ok(index.includes("function toggleImport(){$('#importPanel').classList.toggle('collapsed')}"));
});

test('Opening or deleting a local dataset refreshes the page after success', () => {
  const deletion = index.slice(index.indexOf('async function deleteDatasetCacheEntry'), index.indexOf('async function openDatasetFromCache'));
  const opening = index.slice(index.indexOf('async function openDatasetFromCache'), index.indexOf('async function renderDatasetCacheList'));
  assert.match(deletion, /await renderDatasetCacheList\(\);window\.location\.reload\(\)/);
  assert.match(opening, /await renderDatasetCacheList\(\);window\.location\.reload\(\)/);
});

test('Workspace and administration buttons toggle their panels', () => {
  assert.match(excursions, /excToggle'\)\.onclick = \(\) => open\(q\('#excPanel'\)\.classList\.contains\('hidden'\)\)/);
  assert.match(student, /button\.onclick=\(\)=>\{const show=panel\.classList\.contains\('hidden'\);panel\.classList\.toggle\('hidden',!show\)/);
  assert.match(course, /courseToggle'\)\.onclick = \(\) => toggleCoursePanel\(\$c\('#coursePanel'\)\.classList\.contains\('hidden'\)\)/);
  assert.match(course, /courseAdminPanel'\);[\s\S]{0,80}classList\.toggle\('hidden', !show\)/);
  assert.match(compression, /imageCompressionPanel'\)\.classList\.toggle\('hidden'\)/);
  assert.match(v10, /thumbnailAdminPanel'\)\.classList\.toggle\('hidden'\)/);
});

test('Redundant panel close buttons have been removed', () => {
  const all = [index, v10, excursions, student, course, compression].join('\n');
  assert.doesNotMatch(all, /Zuklappen|closeDatasetPanel|closeLocalCachePanel|closeAdminPanel|closeDatasetAdminPanel|collapseImport|excClose|studentClose|closeCoursePanel|closeCourseAdminPanel|imageCompressionClose|thumbnailAdminClose/);
});
