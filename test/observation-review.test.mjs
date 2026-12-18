import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const temp=await fs.mkdtemp(path.join(os.tmpdir(),'farbatlas-review-p3-'));
await fs.mkdir(path.join(temp,'lib'),{recursive:true});
for(const f of ['course-utils.mjs','excursion-utils.mjs','student-observation-utils.mjs','observation-review-utils.mjs'])await fs.copyFile(path.join(root,'netlify/functions/lib',f),path.join(temp,'lib',f));
await fs.writeFile(path.join(temp,'package.json'),'{"type":"module"}');
const mock=`const stores=new Map(); export const writes=[];
export function getStore(name){if(!stores.has(name))stores.set(name,new Map());const m=stores.get(name);
 return {get:async(k)=>m.get(k)?.data||null,
 getWithMetadata:async(k)=>m.has(k)?{data:m.get(k).data,etag:String(m.get(k).revision)}:null,
 setJSON:async(k,data,o={})=>{const old=m.get(k);if(o.onlyIfMatch&&String(old?.revision)!==o.onlyIfMatch)return {modified:false};m.set(k,{data:structuredClone(data),revision:(old?.revision||0)+1});writes.push({name,k});return {modified:true};},
 set:async(k,v)=>{m.set(k,{data:v,revision:1});writes.push({name,k});},
 list:async({prefix,cursor})=>{const a=[...m.keys()].filter(k=>k.startsWith(prefix));const start=cursor?Number(cursor):0;return {blobs:a.slice(start,start+2).map(key=>({key})),cursor:a.length>start+2?String(start+2):null};}
 };}
`;
await fs.writeFile(path.join(temp,'mock.mjs'),mock);
const source=await fs.readFile(path.join(root,'netlify/functions/observation-reviews.mjs'),'utf8');
await fs.writeFile(path.join(temp,'observation-reviews.mjs'),source.replace("from '@netlify/blobs'","from './mock.mjs'"));
const {default:handler}=await import(pathToFileURL(path.join(temp,'observation-reviews.mjs')));
const {getStore,writes}=await import(pathToFileURL(path.join(temp,'mock.mjs')));
const {userKey}=await import(pathToFileURL(path.join(temp,'lib/course-utils.mjs')));
const {photoKey,observationKey}=await import(pathToFileURL(path.join(temp,'lib/student-observation-utils.mjs')));
process.env.SESSION_SECRET='P3 integration-testing secret above thirty-two chars!';
const excursion='AAAAAAAAAAAA',otherExc='EEEEEEEEEEEE',team='BBBBBBBBBBBB',otherTeam='CCCCCCCCCCCC';
const id=crypto.randomUUID(),id2=crypto.randomUUID(),id3=crypto.randomUUID(),tax={level:'art',group:'Fische',family:'Gobiidae',genus:'Gobius',species:'cruentatus',confidence:'unsicher'};
function sign(claims){const payload=Buffer.from(JSON.stringify({...claims,exp:Date.now()+3600000})).toString('base64url');return payload+'.'+crypto.createHmac('sha256',process.env.SESSION_SECRET).update(payload).digest('base64url');}
const leader=sign({role:'courseLeader',username:'lehrkraft',tokenVersion:2}),outsider=sign({role:'courseLeader',username:'andere',tokenVersion:2});
const student=sign({role:'studentTeam',excursionId:excursion,teamId:team,tokenVersion:1});
const otherStudent=sign({role:'studentTeam',excursionId:excursion,teamId:otherTeam,tokenVersion:1});
const badStudent=sign({role:'studentTeam',excursionId:otherExc,teamId:otherTeam,tokenVersion:1});
async function api(action,data={},token=leader){const response=await handler(new Request('https://example.org/api/observation-reviews',{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify({action,excursionId:excursion,...data})}));return {status:response.status,body:await response.json()};}
await getStore('farbatlas-excursions-v1').setJSON('excursion-'+excursion,{id:excursion,title:'Kurs',datasetName:'Meeresschule',teams:[{id:team,tokenVersion:1,members:[{name:'Mia'}]},{id:otherTeam,tokenVersion:1,members:[{name:'Kai'}]}]});
await getStore('farbatlas-excursions-v1').setJSON('excursion-'+otherExc,{id:otherExc,title:'Andere',datasetName:'Andere',teams:[]});
await getStore('farbatlas-course-leaders-v1').setJSON(userKey('lehrkraft'),{username:'lehrkraft',active:true,tokenVersion:2,datasets:['Meeresschule']});
await getStore('farbatlas-course-leaders-v1').setJSON(userKey('andere'),{username:'andere',active:true,tokenVersion:2,datasets:['Andere']});
for(const [index,obsId] of [id,id2,id3].entries()){
  const o={id:obsId,excursionId:excursion,teamId:team,teamName:'Krabben',revision:1,status:'eingereicht',taxonomy:tax,place:'Pula',author:'Mia',description:'Eingereicht',photoHash:'a'.repeat(64),photoBytes:300,photoDate:'2026-12-15',createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()};
  await getStore('farbatlas-student-observations-v1').setJSON(observationKey(excursion,obsId),o);
  await getStore('farbatlas-student-photos-v1').set(photoKey(excursion,team,obsId,o.photoHash),Buffer.from([255,216,255,217]));
}
test('scoped list, pagination and private photo access',async()=>{
  const reviewList=await api('review-list');
  assert.equal(reviewList.body.observations.length,3);
  assert.equal(reviewList.body.observations.find(item=>item.id===id).photoDate,'2026-12-15');
  assert.equal((await api('review-list',{},student)).status,403);
  assert.equal((await api('review-list',{},outsider)).status,403);
  assert.equal((await api('review-list',{excursionId:otherExc})).status,403);
  assert.equal((await api('shared-list',{},otherStudent)).body.observations.length,0);
  assert.equal((await api('shared-photo',{id},otherStudent)).status,403);
  assert.equal((await api('shared-photo',{id},badStudent)).status,403);
  assert.equal((await api('shared-photo',{id},student)).status,200);
});
test('correction is private, release shares corrected data and photo, withdrawal hides again',async()=>{
  const taxonomy={level:'gattung',group:'Fische',family:'Gobiidae',genus:'Gobius',confidence:'wahrscheinlich'};
  const corrected=await api('review-save',{id,expectedRevision:1,taxonomy,place:'Riff',description:'Kontrolliert',note:'Art nicht sicher'});
  assert.equal(corrected.status,200);assert.equal(corrected.body.observation.reviewStatus,'korrigiert');
  assert.equal((await api('shared-list',{},otherStudent)).body.observations.length,0);
  assert.equal((await api('review-approve',{id,expectedRevision:1})).status,409);
  const released=await api('review-approve',{id,expectedRevision:2});assert.equal(released.status,200);
  const shared=await api('shared-list',{},otherStudent);assert.equal(shared.body.observations.length,1);
  assert.equal(shared.body.observations[0].taxonomy.level,'gattung');assert.equal(shared.body.observations[0].place,'Riff');
  assert.equal(shared.body.observations[0].photoDate,'2026-12-15');
  assert.ok(!('original' in shared.body.observations[0]));assert.ok(!('review' in shared.body.observations[0]));
  assert.equal((await api('shared-photo',{id},otherStudent)).status,200);
  assert.equal((await api('review-save',{id,expectedRevision:3,taxonomy})).status,409);
  assert.equal((await api('review-withdraw',{id,expectedRevision:3})).status,200);
  assert.equal((await api('shared-list',{},otherStudent)).body.observations.length,0);
  assert.equal((await api('shared-photo',{id},otherStudent)).status,403);
  assert.equal((await api('review-withdraw',{id,expectedRevision:4})).status,409);
});
test('revocation, no dataset writes, validation and malicious cross-team actions',async()=>{
  const partial=await api('review-save',{id:id3,expectedRevision:1,taxonomy:{level:'art',group:'Fische',family:'Gobiidae',genus:'Gobius'}});
  assert.equal(partial.status,200);assert.equal(partial.body.observation.review.taxonomy.species,'');
  assert.equal((await api('review-save',{id:id3,expectedRevision:2,taxonomy:{level:'art',species:'x'.repeat(101)}})).status,400);
  assert.equal((await api('review-approve',{id:id2,expectedRevision:1},student)).status,403);
  assert.equal((await api('review-approve',{id:id2,expectedRevision:1},outsider)).status,403);
  await getStore('farbatlas-course-leaders-v1').setJSON(userKey('lehrkraft'),{username:'lehrkraft',active:false,tokenVersion:3,datasets:['Meeresschule']});
  assert.equal((await api('review-list')).status,401);
  assert.ok(!writes.some(w=>w.name==='farbatlas-datasets-v10'||w.name==='farbatlas-images-v10'));
});

// Existing endpoint regression: protected observations cannot be silently overwritten or deleted by teams.
const existingSource=await fs.readFile(path.join(root,'netlify/functions/student-observations.mjs'),'utf8');
await fs.writeFile(path.join(temp,'student-observations.mjs'),existingSource.replace("from '@netlify/blobs'","from './mock.mjs'"));
const {default:studentHandler}=await import(pathToFileURL(path.join(temp,'student-observations.mjs')));
async function studentApi(action,data={},token=student){const response=await studentHandler(new Request('https://example.org/api/student-observations',{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify({action,...data})}));return {status:response.status,body:await response.json()};}
test('existing student endpoint enforces review locks and resets withdrawn review when edited',async()=>{
  // Restore leader for the sequence (prior test revokes them).
  await getStore('farbatlas-course-leaders-v1').setJSON(userKey('lehrkraft'),{username:'lehrkraft',active:true,tokenVersion:2,datasets:['Meeresschule']});
  const corrected=await api('review-save',{id:id2,expectedRevision:1,taxonomy:tax,place:'Riff',description:'Korrigiert'});
  assert.equal(corrected.status,200);
  const ownEdit={id:id2,expectedRevision:2,taxonomy:tax,place:'Pula',description:'Eigene Änderung'};
  assert.equal((await studentApi('observation-update',ownEdit)).status,409);
  assert.equal((await studentApi('observation-delete',{id:id2,expectedRevision:2})).status,409);
  assert.equal((await api('review-approve',{id:id2,expectedRevision:2})).status,200);
  assert.equal((await studentApi('observation-update',{...ownEdit,expectedRevision:3})).status,409);
  assert.equal((await api('review-withdraw',{id:id2,expectedRevision:3})).status,200);
  const updated=await studentApi('observation-update',{...ownEdit,expectedRevision:4});
  assert.equal(updated.status,200);
  const stored=await getStore('farbatlas-student-observations-v1').get(observationKey(excursion,id2));
  assert.equal(stored.review.status,'offen');
  assert.equal((await api('shared-list',{},otherStudent)).body.observations.length,0);
});
