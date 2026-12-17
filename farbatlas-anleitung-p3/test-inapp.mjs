import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const pkg=path.dirname(fileURLToPath(import.meta.url));
const root=path.resolve(pkg,'..');
const chapters=JSON.parse(fs.readFileSync(path.join(pkg,'handbuch-kapitel.json'),'utf8'));
const html=fs.readFileSync(path.join(root,'index.html'),'utf8');
const sw=fs.readFileSync(path.join(root,'farbatlas-sw.js'),'utf8');
test('26 nummerierte, einmalige Kapitel aus Handbuch Ausbaustufe 3',()=>{
  assert.equal(chapters.length,26);
  assert.equal(new Set(chapters.map(x=>x.id)).size,26);
  chapters.forEach((c,i)=>{assert.equal(c.id,`kapitel-${String(i+1).padStart(2,'0')}`);assert.match(c.title,new RegExp(`^${i+1}\\.`));assert.ok(c.text.length>250);});
});
test('alle Kapitelbereiche enthalten',()=>{
  assert.deepEqual([...new Set(chapters.map(x=>x.group))],['Grundlagen','Schülerteams','Kursleitung','Administration','Nachschlagewerk']);
});
test('Kursleiterprüfung, Korrektur und Freigabe ausdrücklich dokumentiert',()=>{
  for(const number of [17,18,19,20])assert.ok(chapters[number-1].text.length>600);
  assert.match(chapters[17].text,/Korrektur speichern/);
  assert.match(chapters[18].text,/Freigeben/);
  assert.match(chapters[19].text,/Freigabe zurücknehmen/);
});
test('Lokale Beobachtungen sind kein Serverupload',()=>{
  assert.match(chapters[9].text,/Lokal speichern/);
  assert.match(chapters[9].text,/Server/);
});
test('Altes Hilfe-Fenster bleibt erhalten',()=>{
  for(const id of ['helpModal','helpBody','helpSearch','helpBtn','helpBack','helpHome','helpClose'])assert.ok(html.includes(`id="${id}"`));
  assert.equal(html.split('const HELP_CHAPTERS=').length,2);
});
test('Anleitung enthält alle Kapitel und 5 Bereiche',()=>{
  for(const c of chapters) assert.ok(html.includes(c.title),'Anleitungskapitel fehlt: '+c.title);
  assert.match(html,/function helpToc\(filter/);
  assert.match(html,/function openHelpChapter\(id/);
  assert.match(html,/data-help/);
});
test('Service Worker aktualisiert App-Cache ohne Änderung der Serveranfragen',()=>{
  assert.match(sw,/anleitung-p3-20261217/);
  assert.match(sw,/request\.method !== 'GET'/);
  assert.match(sw,/pathname\.startsWith\('\/api\/'\)/);
});
