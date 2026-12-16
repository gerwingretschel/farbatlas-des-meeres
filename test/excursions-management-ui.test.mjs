import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

const ui = await fs.readFile(new URL('../excursions-client.js', import.meta.url), 'utf8');
const api = await fs.readFile(new URL('../netlify/functions/excursions.mjs', import.meta.url), 'utf8');

test('management UI provides explicit member, team and excursion actions', () => {
  for (const action of ['add-member','remove-member','delete-team','delete-exc']) {
    assert.ok(ui.includes(`data-${action}`), `${action} button/action missing`);
  }
  for (const action of ['excursion-team-member-add','excursion-team-member-remove','excursion-team-delete','excursion-delete']) {
    assert.ok(ui.includes(`'${action}'`));
    assert.ok(api.includes(`'${action}'`));
  }
  assert.match(ui, /confirmDeletion:true/g);
  assert.match(ui, /window\.FarbatlasDialogs\.confirm/);
  assert.match(ui, /window\.FarbatlasDialogs\.prompt/);
  assert.match(ui, /showQr\(teamId, result\.pin\)/);
});

test('member names can be entered freely, one per line', () => {
  assert.match(ui, /Mitgliedsnamen \(je eine Zeile\)/);
  assert.ok(ui.includes('placeholder="Mia K.\\nTeam Seestern 4"'));
  assert.match(ui, /map\(name => \(\{ name \}\)\)/);
  assert.match(ui, /prompt\('Name des neuen Teammitglieds:'\)/);
  assert.doesNotMatch(ui, /Vorname, Nachnamensinitiale|Anfangsbuchstabe des Nachnamens/);
});

test('team management does not call reference dataset mutation endpoints', () => {
  assert.doesNotMatch(api, /getStore\(DATASETS\)\.set|\.delete\(datasetKey\(/);
  assert.doesNotMatch(ui, /'delete-dataset'|'save-dataset'/);
});

test('excursion management preserves the selected dataset and guards repeat actions', () => {
  assert.match(ui, /select\.value = datasets\.some\(item => item\.name === selectedName\) \? selectedName : datasets\[0\]\.name/);
  assert.match(ui, /safe\(createExcursion, event\.currentTarget\)/);
  assert.match(api, /Eine Exkursion mit diesem Namen und Referenzdatensatz existiert bereits/);
  assert.match(ui, /confirmExcursionDeletion\(excursion\)/);
  assert.match(ui, /dialog\.showModal\(\)/);
});
