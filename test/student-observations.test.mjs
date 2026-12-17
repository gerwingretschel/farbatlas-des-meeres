import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import crypto from 'node:crypto';
import {datasetKey,userKey} from '../netlify/functions/lib/course-utils.mjs';
import {cleanTaxonomy,cleanObservationMetadata,validatePhoto} from '../netlify/functions/lib/student-observation-utils.mjs';

const here=path.dirname(fileURLToPath(import.meta.url));
const dir=await fs.mkdtemp(path.join(os.tmpdir(),'farbatlas-p2-'));
await fs.mkdir(path.join(dir,'lib'));
for(const f of ['course-utils.mjs','excursion-utils.mjs','student-observation-utils.mjs']) await fs.copyFile(path.join(here,'../netlify/functions/lib',f),path.join(dir,'lib',f));
const storeMock=`
const stores=new Map();export const audit=[];
export function getStore(name){if(!stores.has(name))stores.set(name,new Map());const m=stores.get(name);
 return {
 get:async(k,opts)=>{const x=m.get(k);return x ? opts?.type==='arrayBuffer'?x.data:x.data:null;},
 getMetadata:async(k)=>m.has(k)?{metadata:m.get(k).metadata||{}}:null,
 getWithMetadata:async(k)=>m.has(k)?{data:m.get(k).data,etag:String(m.get(k).revision)}:null,
 set:async(k,bytes,opts={})=>{m.set(k,{data:bytes,metadata:opts.metadata,revision:1});audit.push({name,method:'set',key:k});return {modified:true};},
 setJSON:async(k,data,opts={})=>{const old=m.get(k);if(opts.onlyIfNew&&old)return {modified:false};if(opts.onlyIfMatch&&String(old?.revision)!==opts.onlyIfMatch)return {modified:false};m.set(k,{data:structuredClone(data),revision:(old?.revision||0)+1});audit.push({name,method:'setJSON',key:k});return {modified:true};},
 list:async({prefix})=>({blobs:[...m.keys()].filter(k=>k.startsWith(prefix)).map(key=>({key})),cursor:null}),
 delete:async(k)=>{m.delete(k);audit.push({name,method:'delete',key:k});return true;}
 };
}
`;
await fs.writeFile(path.join(dir,'mock-store.mjs'),storeMock);
const source=await fs.readFile(path.join(here,'../netlify/functions/student-observations.mjs'),'utf8');
await fs.writeFile(path.join(dir,'student-observations.mjs'),source.replace("from '@netlify/blobs'","from './mock-store.mjs'"));
const {default:handler}=await import(pathToFileURL(path.join(dir,'student-observations.mjs')));
const {getStore,audit}=await import(pathToFileURL(path.join(dir,'mock-store.mjs')));
process.env.SESSION_SECRET='P2 integration secret sufficiently long: test-only!';
const exc='AAAAAAAAAAAA',team='BBBBBBBBBBBB',otherTeam='CCCCCCCCCCCC',otherExc='DDDDDDDDDDDD';
function sign(claims){const payload=Buffer.from(JSON.stringify({...claims,exp:Date.now()+3600000})).toString('base64url');return payload+'.'+crypto.createHmac('sha256',process.env.SESSION_SECRET).update(payload).digest('base64url');}
const t1=sign({role:'studentTeam',excursionId:exc,teamId:team,tokenVersion:1});
const t2=sign({role:'studentTeam',excursionId:exc,teamId:otherTeam,tokenVersion:1});
const teacher=sign({role:'courseLeader',username:'lehrkraft',tokenVersion:2});
const admin=sign({role:'admin'});
async function api(action,data={},bearer=t1){const response=await handler(new Request('https://example.org/api/student-observations',{method:'POST',headers:{'content-type':'application/json',authorization:bearer?'Bearer '+bearer:''},body:JSON.stringify({action,...data})}));return {status:response.status,body:await response.json()};}
function photo(){return Buffer.concat([Buffer.from([255,216]),Buffer.alloc(300,15),Buffer.from([255,217])]).toString('base64');}
const obsId=crypto.randomUUID();
const taxon={level:'art',group:'Fische',family:'Gobiidae',genus:'Gobius',species:'cruentatus',de:'Rotlippengrundel',confidence:'unsicher'};
await getStore('farbatlas-excursions-v1').setJSON('excursion-'+exc,{id:exc,title:'Kurs',datasetName:'Meeresschule',teams:[{id:team,name:'Krabben',members:[{firstName:'Mia'}],tokenVersion:1},{id:otherTeam,name:'Algen',members:[{firstName:'Kai'}],tokenVersion:1}]});
await getStore('farbatlas-course-leaders-v1').setJSON(userKey('lehrkraft'),{username:'lehrkraft',active:true,tokenVersion:2,datasets:['Meeresschule']});
const existingDataset={name:'Meeresschule',payload:{images:[{name:'Gobiidae#Gobius#cruentatus#Rotlippengrundel#Redlip_Goby#xxx#xxx#xxx#001.jpg',imageKey:'original-image',thumbnailKey:'reference-thumb'}],groupMoves:{'Gobiidae#Gobius#cruentatus#Rotlippengrundel#Redlip_Goby#xxx#xxx#xxx#001.jpg':'Fische'}}};
await getStore('farbatlas-datasets-v10').setJSON(datasetKey('Meeresschule'),existingDataset);
await getStore('farbatlas-images-v10').set('original-image',Buffer.from([0xff,0xd8,0x01,0xff,0xd9]),{metadata:{dataset:datasetKey('Meeresschule')}});
await getStore('farbatlas-images-v10').set('reference-thumb',Buffer.from([0xff,0xd8,0x01,0xff,0xd9]),{metadata:{dataset:datasetKey('Meeresschule')}});
const original=structuredClone(existingDataset);
const auditStart=audit.length;

test('JPEG and partial determination validation',()=>{
 assert.equal(validatePhoto(photo()).length,304);
 assert.throws(()=>validatePhoto('AAAA'));assert.throws(()=>validatePhoto('!bad!'));
 assert.equal(cleanTaxonomy({level:'gruppe',group:'Fische',species:'Fake'}).species,'');
 assert.throws(()=>cleanTaxonomy({level:'art',group:'Fische',species:'cruentatus'}));
 assert.equal(cleanTaxonomy({level:'unbestimmt',species:'Fake'}).species,'Fake');
 assert.deepEqual(cleanObservationMetadata({place:'  Kvarner Bucht  ',author:'Team Blau'}),{place:'Kvarner Bucht',author:'Team Blau',photoDate:''});
 assert.equal(cleanObservationMetadata({photoDate:'2026-02-28'}).photoDate,'2026-02-28');
 assert.throws(()=>cleanObservationMetadata({photoDate:'2026-02-30'}));
 assert.throws(()=>cleanObservationMetadata({place:'<script>'}));
});
test('reference list and image are read-only and scoped to team',async()=>{
 assert.equal((await api('student-reference-list',{},'')).status,401);
 const result=await api('student-reference-list');assert.equal(result.status,200);assert.equal(result.body.references.length,1);
 assert.equal(result.body.references[0].name,original.payload.images[0].name);assert.equal(result.body.references[0].group,'Fische');assert.match(result.body.references[0].tag,/^[a-f0-9]{16}$/);
 const image=await api('student-reference-image',{index:0});assert.equal(image.status,200);assert.equal(image.body.type,'image/jpeg');
 assert.equal((await api('student-reference-image',{index:1})).status,400);
 assert.equal((await api('student-reference-list',{},admin)).status,403);
});
test('create, idempotent retry, team separation, image and revision conflict',async()=>{
 assert.equal((await api('observation-create',{id:obsId,photo:photo(),taxonomy:taxon,place:'Kvarner Bucht',author:'Team Blau',photoDate:'2026-12-14'})).status,201);
 const repeat=await api('observation-create',{id:obsId,photo:photo(),taxonomy:taxon});assert.equal(repeat.status,200);assert.equal(repeat.body.duplicate,true);
 const foreign=await api('observation-create',{id:obsId,photo:photo(),taxonomy:taxon},t2);assert.equal(foreign.status,403);
 const own=await api('observations-list');assert.equal(own.body.observations.length,1);assert.equal(own.body.observations[0].teamName,'Krabben');assert.equal(own.body.observations[0].place,'Kvarner Bucht');assert.equal(own.body.observations[0].author,'Team Blau');
 assert.equal((await api('observations-list',{},t2)).body.observations.length,0);
 assert.equal((await api('observation-photo',{id:obsId},t2)).status,403);
 assert.equal((await api('observation-photo',{id:obsId})).body.data,photo());
 const updated=await api('observation-update',{id:obsId,expectedRevision:1,taxonomy:{level:'gattung',group:'Fische',family:'Gobiidae',genus:'Gobius'},place:'Pula',author:'Team Rot',description:'Abbildung verglichen'});
 assert.equal(updated.status,200);assert.equal(updated.body.observation.taxonomy.species,'');assert.equal(updated.body.observation.place,'Pula');assert.equal(updated.body.observation.author,'Team Rot');assert.equal(updated.body.observation.photoDate,'2026-12-14');
 assert.equal((await api('observation-update',{id:obsId,expectedRevision:1,taxonomy:taxon})).status,409);
 assert.equal((await api('observation-delete',{id:obsId,expectedRevision:2},t2)).status,403);
 assert.equal((await api('observation-delete',{id:obsId,expectedRevision:2})).status,200);
 assert.equal((await api('observation-delete',{id:obsId,expectedRevision:2})).status,404);
 assert.equal((await api('observations-list')).body.observations.length,0);
 const groupId=crypto.randomUUID();
 assert.equal((await api('observation-create',{id:groupId,photo:photo(),taxonomy:{level:'gruppe',group:'Fische',de:'Rotmaulgrundel'},photoDate:'2026-12-15'})).status,201);
 const savedGroupObservation=(await api('observations-list')).body.observations.find(item=>item.id===groupId);
 assert.equal(savedGroupObservation.taxonomy.group,'Fische');
 assert.equal(savedGroupObservation.taxonomy.de,'Rotmaulgrundel');
 assert.equal(savedGroupObservation.photoDate,'2026-12-15');
 const unknownId=crypto.randomUUID();
 assert.equal((await api('observation-create',{id:unknownId,photo:photo(),taxonomy:{level:'unbestimmt',group:'Lippfische',de:'Grauer Lippfisch'}})).status,201);
 const savedUnknownObservation=(await api('observations-list')).body.observations.find(item=>item.id===unknownId);
 assert.equal(savedUnknownObservation.taxonomy.level,'unbestimmt');
 assert.equal(savedUnknownObservation.taxonomy.group,'Lippfische');
 assert.equal(savedUnknownObservation.taxonomy.de,'Grauer Lippfisch');
});
test('leader scoped list and revocation; original dataset and images never changed',async()=>{
 assert.equal((await api('observations-list',{excursionId:exc},teacher)).status,200);
 assert.equal((await api('observations-list',{excursionId:otherExc},teacher)).status,403);
 assert.equal((await api('observations-list',{excursionId:exc},admin)).status,200);
 assert.equal((await api('observation-create',{id:crypto.randomUUID(),photo:photo(),taxonomy:taxon},admin)).status,403);
 assert.deepEqual(await getStore('farbatlas-datasets-v10').get(datasetKey('Meeresschule')),original);
 assert.equal(audit.slice(auditStart).some(e=>e.name==='farbatlas-datasets-v10'||e.name==='farbatlas-images-v10'),false);
 const excursion=await getStore('farbatlas-excursions-v1').get('excursion-'+exc);
 excursion.teams[0].tokenVersion=2;
 await getStore('farbatlas-excursions-v1').setJSON('excursion-'+exc,excursion);
 assert.equal((await api('observations-list')).status,401);
});
