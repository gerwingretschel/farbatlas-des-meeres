import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {summarizeExcursion,teamChartsForSummary,csvForSummary,pdfForSummary} from '../netlify/functions/lib/excursion-report-utils.mjs';
const id1='AAAAAAAAAAAA',id2='BBBBBBBBBBBB',ex='CCCCCCCCCCCC',other='DDDDDDDDDDDD';
const excursion={id:ex,title:'Meeresschule',datasetName:'Meer',teams:[{id:id1,name:'Krabben',members:[{name:'Mia B.'}],tokenVersion:0},{id:id2,name:'Seesterne'}]};
const tax=(group,genus,species,level='art')=>({group,genus,species,level});
const obs=(teamId,id,level='art',status='freigegeben',species='cruentatus',group='Fische')=>({id,teamId,teamName:teamId,excursionId:ex,taxonomy:tax('Fische','Falsche','original'),review:{status,taxonomy:tax(group,'Gobius',species,level)},author:'private name',place:'secret',description:'private note'});
const items=[obs(id1,'1'),obs(id1,'2'),obs(id2,'3'),obs(id2,'4','gattung'),obs(id1,'5','art','in_pruefung'),{...obs(other,'6')}, {...obs(id1,'7'),deletedAt:'2026-12-18'}];
test('nur Freigaben; korrigierte Taxonomie; deduplizierte Arten und Teamgrenzen',()=>{
  const report=summarizeExcursion(excursion,items,'2026-12-18T20:00:00.000Z');
  assert.equal(report.totalReleased,4);assert.equal(report.distinctSpecies,1);assert.equal(report.withoutSpecies,1);
  assert.deepEqual(report.teams.map(t=>[t.name,t.observations,t.species,t.genera,t.groups]),[['Krabben',2,1,1,1],['Seesterne',2,1,1,1]]);
  assert.equal(report.species[0].name,'Gobius cruentatus');assert.equal(report.species[0].observations,3);
  assert.ok(!JSON.stringify(report).includes('Mia'));assert.ok(!JSON.stringify(report).includes('private'));
});
test('CSV maskiert Tabelleneinschleusung, PDF ist PDF mit gültigen Referenzen',()=>{
  const r=summarizeExcursion({...excursion,title:'=EVIL()'},items);
  const csv=csvForSummary(r);assert.ok(csv.startsWith('\ufeff'));assert.ok(csv.includes("'=EVIL()"));
  const pdf=pdfForSummary(r);assert.equal(pdf.subarray(0,8).toString('latin1'),'%PDF-1.4');
  const text=pdf.toString('latin1');assert.ok(text.includes('xref\n'));assert.ok(text.includes('%%EOF'));
});

test('Teamdiagramme zählen freigegebene Beobachtungen und eindeutige Arten je Team',()=>{
  const extra=[
    obs(id1,'8','art','freigegeben','rubra','Korallen'),
    obs(id1,'9','art','freigegeben','rubra','Korallen'),
    obs(id2,'10','art','freigegeben','rubra','Korallen'),
    obs(id2,'11','art','freigegeben','cruentatus','Korallen'),
    obs(id1,'12','art','in_pruefung','ignotus','Fische')
  ];
  const summary=summarizeExcursion(excursion,[...items,...extra]);
  const result=teamChartsForSummary(summary);
  assert.deepEqual(result.charts.map(c=>c.total),[8,4,2,2]);
  assert.deepEqual(result.charts.map(c=>c.segments.map(s=>s.value)),[[4,4],[2,2],[1,1],[1,1]]);
  assert.deepEqual(result.charts[0].segments.map(s=>s.color),result.charts[3].segments.map(s=>s.color));
  assert.notEqual(result.charts[0].segments[0].color,result.charts[0].segments[1].color);
  assert.ok(!JSON.stringify(result).includes('Mia'));
  const empty=teamChartsForSummary(summarizeExcursion(excursion,[]));
  assert.ok(empty.charts.every(c=>c.total===0&&c.segments.every(s=>s.value===0)));
});

test('PDF enthält vier farbige Kreisdiagramme und paginiert lange Teamlegenden',()=>{
  const teams=Array.from({length:60},(_,i)=>({id:String(i),name:'Team '+String(i).padStart(2,'0')+' '+('Langname '.repeat(12))}));
  const summary=summarizeExcursion({...excursion,teams},teams.map((team,i)=>obs(team.id,String(i))), '2026-12-18T20:00:00.000Z');
  const charts=teamChartsForSummary(summary);
  assert.equal(new Set(charts.charts[0].segments.map(s=>s.color)).size,60);
  const pdf=pdfForSummary(summary).toString('latin1');
  for(const chart of charts.charts)assert.ok(pdf.includes(`(${chart.title})`));
  assert.match(pdf,/ rg [\d.]+ [\d.]+ m [\d.]+ [\d.]+ l .* c h f/);
  assert.ok(Number(/\/Type \/Pages \/Count (\d+)/.exec(pdf)[1])>4);
  assert.ok(pdf.includes('%%EOF'));
  const empty=pdfForSummary(summarizeExcursion(excursion,[])).toString('latin1');
  assert.ok(empty.includes('(Keine Daten vorhanden.)'));
});

test('API schützt Zuständigkeit, CSV, alte nicht veröffentlichte Beobachtungen; PDF-Ordner nur eigene Exkursion',async()=>{
  const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
  const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'farbatlas-p4-api-'));
  await fs.mkdir(path.join(tmp,'lib'));await fs.writeFile(path.join(tmp,'package.json'),'{"type":"module"}');
  for(const file of ['excursion-utils.mjs','course-utils.mjs','student-observation-utils.mjs','excursion-report-utils.mjs'])await fs.copyFile(path.join(root,'netlify/functions/lib',file),path.join(tmp,'lib',file));
  const mock=`const stores=new Map();export function getStore(name){if(!stores.has(name))stores.set(name,new Map());const m=stores.get(name);return {get:async k=>m.get(k)||null,setJSON:async(k,v,o={})=>{if(o.onlyIfNew&&m.has(k))return {modified:false};m.set(k,structuredClone(v));return {modified:true};},list:async({prefix,cursor})=>{const keys=[...m.keys()].filter(k=>k.startsWith(prefix));const start=Number(cursor||0);return {blobs:keys.slice(start,start+2).map(key=>({key})),cursor:keys.length>start+2?String(start+2):null};}};}`;
  await fs.writeFile(path.join(tmp,'mock.mjs'),mock);
  const source=await fs.readFile(path.join(root,'netlify/functions/excursion-reports.mjs'),'utf8');
  await fs.writeFile(path.join(tmp,'excursion-reports.mjs'),source.replace("from '@netlify/blobs'","from './mock.mjs'"));
  const {default:handler}=await import(pathToFileURL(path.join(tmp,'excursion-reports.mjs')));
  const {getStore}=await import(pathToFileURL(path.join(tmp,'mock.mjs')));
  const {userKey}=await import(pathToFileURL(path.join(tmp,'lib/course-utils.mjs')));
  process.env.SESSION_SECRET='testing-secret-must-be-longer-than-32-characters';
  await getStore('farbatlas-excursions-v1').setJSON('excursion-'+ex,excursion);
  await getStore('farbatlas-excursions-v1').setJSON('excursion-'+other,{...excursion,id:other,title:'Other',datasetName:'NoAccess'});
  await getStore('farbatlas-course-leaders-v1').setJSON(userKey('lea'),{username:'lea',active:true,tokenVersion:1,datasets:['Meer']});
  for(const [i,o] of items.entries())await getStore('farbatlas-student-observations-v1').setJSON('observation-'+ex+'-'+i,o);
  function signed(c){const p=Buffer.from(JSON.stringify({...c,exp:Date.now()+3600000})).toString('base64url');return p+'.'+crypto.createHmac('sha256',process.env.SESSION_SECRET).update(p).digest('base64url');}
  const leader=signed({role:'courseLeader',username:'lea',tokenVersion:1});
  const student=signed({role:'studentTeam',excursionId:ex,teamId:id1,tokenVersion:0});
  const admin=signed({role:'admin'});
  const req=async(action,params={},credential=leader,excursionId=ex)=>{
    const response=await handler(new Request('https://example.org/api/excursion-reports',{method:'POST',headers:{authorization:'Bearer '+credential,'content-type':'application/json'},body:JSON.stringify({action,excursionId,...params})}));
    return {status:response.status,body:await response.json()};
  };
  assert.equal((await req('report-summary')).body.summary.totalReleased,4);
  assert.equal((await req('report-summary',{},student)).status,403);
  const chartResponse=await req('report-team-charts',{},student);
  assert.equal(chartResponse.status,200);
  assert.deepEqual(chartResponse.body.teamCharts.charts.map(c=>c.total),[4,2,2,0]);
  assert.ok(!JSON.stringify(chartResponse.body).includes('private'));
  assert.ok(!JSON.stringify(chartResponse.body).includes('cruentatus'));
  assert.equal((await req('report-team-charts',{},student,other)).status,403);
  assert.equal((await req('report-csv')).status,403);
  assert.equal((await req('report-csv',{},admin)).status,200);
  assert.equal((await req('report-summary',{},leader,other)).status,403);
  assert.equal((await req('report-list',{},student,other)).status,403);
  const published=await req('report-publish');assert.equal(published.status,200);
  const list=await req('report-list',{},student);assert.equal(list.body.reports.length,1);
  assert.equal((await req('report-download',{reportId:published.body.report.id},student)).status,200);
  assert.equal((await req('report-download',{reportId:crypto.randomUUID()},student)).status,404);
  assert.equal((await req('report-download',{reportId:'invalid'},student)).status,400);
  assert.equal((await req('report-publish',{},student)).status,403);
  assert.equal((await req('report-list',{},leader,other)).status,403);
  const changed=await getStore('farbatlas-student-observations-v1').get('observation-'+ex+'-0');
  changed.review.status='in_pruefung';await getStore('farbatlas-student-observations-v1').setJSON('observation-'+ex+'-0',changed);
  assert.equal((await req('report-list',{},student)).body.reports.length,0);
  assert.equal((await req('report-download',{reportId:published.body.report.id},student)).status,409);
});
