import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import { datasetKey, userKey } from '../netlify/functions/lib/course-utils.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'farbatlas-management-'));
await fs.mkdir(path.join(tmp, 'lib'));
for (const file of ['course-utils.mjs', 'excursion-utils.mjs']) {
  await fs.copyFile(path.join(here, '../netlify/functions/lib', file), path.join(tmp, 'lib', file));
}
await fs.writeFile(path.join(tmp, 'mock-store.mjs'), `
const caches = new Map();
export const audit = [];
export function getStore(name) {
 if (!caches.has(name)) caches.set(name,new Map());
 const m=caches.get(name);
 return {
  get:async key=>m.get(key)?.data || null,
  getWithMetadata:async key=>m.has(key)?{data:m.get(key).data,etag:String(m.get(key).version)}:null,
  setJSON:async(key,data,options={})=>{
   const old=m.get(key);
   if(options.onlyIfNew && old)return {modified:false};
   if(options.onlyIfMatch && String(old?.version)!==options.onlyIfMatch)return {modified:false};
   const version=(old?.version||0)+1;
   m.set(key,{data:structuredClone(data),version});audit.push({name,method:'set',key});
   return {modified:true,etag:String(version)};
  },
  delete:async key=>{audit.push({name,method:'delete',key});return m.delete(key)},
  list:async({prefix})=>({blobs:[...m.keys()].filter(key=>key.startsWith(prefix)).map(key=>({key})),cursor:null}),
 };
}
`);
const source=await fs.readFile(path.join(here,'../netlify/functions/excursions.mjs'),'utf8');
await fs.writeFile(path.join(tmp,'excursions.mjs'),source.replace("from '@netlify/blobs'","from './mock-store.mjs'"));
const [{default:handler},{getStore,audit}]=await Promise.all([
 import(pathToFileURL(path.join(tmp,'excursions.mjs'))),
 import(pathToFileURL(path.join(tmp,'mock-store.mjs'))),
]);
process.env.SESSION_SECRET='management-test-secret-of-at-least-32-chars';
const session=claims=>{
 const payload=Buffer.from(JSON.stringify({...claims,exp:Date.now()+3600000})).toString('base64url');
 return payload+'.'+crypto.createHmac('sha256',process.env.SESSION_SECRET).update(payload).digest('base64url');
};
const admin=session({role:'admin'});
const anonymous='';
async function api(action,data={},auth=admin) {
 const req=new Request('https://example.org/api/excursions',{method:'POST',headers:{'content-type':'application/json','x-nf-client-connection-ip':'test-client-'+crypto.randomUUID(),...(auth?{authorization:'Bearer '+auth}:{})},body:JSON.stringify({action,...data})});
 const res=await handler(req);return {...await res.json(),status:res.status};
}
const member=(firstName,lastInitial)=>({name:`${firstName} ${lastInitial}.`});
const immutable={name:'Meeresschule',payload:{images:[{name:'Original.jpg'}],notes:['unverändert']}};
await getStore('farbatlas-datasets-v10').setJSON(datasetKey('Meeresschule'),immutable);
const second={name:'Atlantik',payload:{images:[]}};
await getStore('farbatlas-datasets-v10').setJSON(datasetKey('Atlantik'),second);
const fixture=async(title='Forschungsfahrt')=>{
 const created=await api('excursion-create',{title,datasetName:'Meeresschule'});
 assert.equal(created.status,200);
 const excursionId=created.excursion.id;
 const added=await api('excursion-team-add',{excursionId,name:'Seesterne',members:[member('Mia','K'),member('Jonas','S')]});
 assert.equal(added.status,200);
 return {excursionId,teamId:added.team.id,pin:added.pin};
};
const assertDatasetsUntouched=async()=>{
 assert.deepEqual(await getStore('farbatlas-datasets-v10').get(datasetKey('Meeresschule')),immutable);
 assert.deepEqual(await getStore('farbatlas-datasets-v10').get(datasetKey('Atlantik')),second);
 assert.equal(audit.filter(entry=>entry.name==='farbatlas-datasets-v10' && entry.method==='delete').length,0);
};

test('excursion names are unique per reference dataset',async()=>{
 const title='Einmalige Testexkursion';
 assert.equal((await api('excursion-create',{title,datasetName:'Meeresschule'})).status,200);
 assert.equal((await api('excursion-create',{title,datasetName:'Meeresschule'})).status,409);
 assert.equal((await api('excursion-create',{title,datasetName:'Atlantik'})).status,200);
});

test('member management revokes prior sessions and PIN on every membership change',async()=>{
 const {excursionId,teamId,pin}=await fixture();
 const valid=await api('excursion-team-login',{excursionId,teamId,pin},anonymous);
 assert.equal(valid.status,200);
 assert.equal((await api('excursion-team-member-add',{excursionId,teamId,member:member('Leo','T')},anonymous)).status,401);
 const added=await api('excursion-team-member-add',{excursionId,teamId,member:member('Leo','T')});
 assert.equal(added.status,200);
 assert.equal(added.team.members.length,3);
 assert.match(added.pin,/^\d{6}$/);
 assert.equal((await api('excursion-team-session',{},valid.token)).status,401);
 assert.equal((await api('excursion-team-login',{excursionId,teamId,pin},anonymous)).status,401);
 const fresh=await api('excursion-team-login',{excursionId,teamId,pin:added.pin},anonymous);
 assert.equal(fresh.status,200);
 assert.equal((await api('excursion-team-member-remove',{excursionId,teamId,memberIndex:0,member:member('not Mia','K')})).status,409);
 assert.equal((await api('excursion-team-member-remove',{excursionId,teamId,memberIndex:99,member:member('Mia','K')})).status,400);
 const removed=await api('excursion-team-member-remove',{excursionId,teamId,memberIndex:0,member:member('Mia','K')});
 assert.equal(removed.status,200);
 assert.deepEqual(removed.team.members,[member('Jonas','S'),member('Leo','T')]);
 assert.equal((await api('excursion-team-session',{},fresh.token)).status,401);
 assert.equal((await api('excursion-team-login',{excursionId,teamId,pin:added.pin},anonymous)).status,401);
 assert.equal((await api('excursion-team-login',{excursionId,teamId,pin:removed.pin},anonymous)).status,200);
 assert.equal((await api('excursion-get',{excursionId})).excursion.teamCount,1);
 assert.ok(!(JSON.stringify(await api('excursion-get',{excursionId}))).includes(removed.pin));
 await assertDatasetsUntouched();
});

test('free-form member names can be added and removed',async()=>{
 const {excursionId,teamId}=await fixture('Freie Mitgliedsnamen');
 const name='Team 4 / Am Blauen Riff';
 const added=await api('excursion-team-member-add',{excursionId,teamId,member:{name}});
 assert.equal(added.status,200);
 assert.equal(added.team.members[2].name,name);
 const removed=await api('excursion-team-member-remove',{excursionId,teamId,memberIndex:2,member:{name}});
 assert.equal(removed.status,200);
 assert.equal(removed.team.members.some(existing=>existing.name===name),false);
});

test('team delete requires exact confirmation and permanently revokes QR, PIN and sessions',async()=>{
 const {excursionId,teamId,pin}=await fixture('Team löschen');
 const active=(await api('excursion-team-login',{excursionId,teamId,pin},anonymous)).token;
 const confirmation={excursionId,teamId,confirmName:'Seesterne',confirmDeletion:true};
 assert.equal((await api('excursion-team-delete',{...confirmation,confirmDeletion:false})).status,400);
 assert.equal((await api('excursion-team-delete',{...confirmation,confirmName:'Falscher Name'})).status,409);
 assert.equal((await api('excursion-team-session',{},active)).status,200);
 assert.equal((await api('excursion-team-delete',confirmation,anonymous)).status,401);
 assert.equal((await api('excursion-team-delete',confirmation)).status,200);
 assert.equal((await api('excursion-get',{excursionId})).excursion.teamCount,0);
 assert.equal((await api('excursion-team-session',{},active)).status,401);
 assert.equal((await api('excursion-team-login',{excursionId,teamId,pin},anonymous)).status,401);
 assert.equal((await api('excursion-join-info',{excursionId,teamId},anonymous)).status,404);
 await assertDatasetsUntouched();
});

test('excursion deletion cascades to all teams and leaves other excursions and datasets untouched',async()=>{
 const {excursionId,teamId,pin}=await fixture('Exkursion A');
 const secondTeam=await api('excursion-team-add',{excursionId,name:'Krebse',members:[member('Eva','J')]});
 const other=await fixture('Exkursion B');
 const a=(await api('excursion-team-login',{excursionId,teamId,pin},anonymous)).token;
 const b=(await api('excursion-team-login',{excursionId,teamId:secondTeam.team.id,pin:secondTeam.pin},anonymous)).token;
 const c=(await api('excursion-team-login',{excursionId:other.excursionId,teamId:other.teamId,pin:other.pin},anonymous)).token;
 const confirmation={excursionId,confirmTitle:'Exkursion A',confirmDeletion:true};
 assert.equal((await api('excursion-delete',{...confirmation,confirmDeletion:false})).status,400);
 assert.equal((await api('excursion-delete',{...confirmation,confirmTitle:'Falsch'})).status,409);
 assert.equal((await api('excursion-delete',confirmation,anonymous)).status,401);
 assert.equal((await api('excursion-delete',confirmation)).status,200);
 assert.equal((await api('excursion-get',{excursionId})).status,404);
 assert.equal((await api('excursion-join-info',{excursionId,teamId},anonymous)).status,404);
 for(const token of [a,b]) assert.equal((await api('excursion-team-session',{},token)).status,404);
 assert.equal((await api('excursion-team-login',{excursionId,teamId,pin},anonymous)).status,404);
 assert.equal((await api('excursion-team-session',{},c)).status,200);
 const listed=(await api('excursion-list')).excursions;
 assert.ok(!listed.some(e=>e.id===excursionId));
 assert.ok(listed.some(e=>e.id===other.excursionId));
 await assertDatasetsUntouched();
});

test('assigned course leaders can manage their excursions, outsiders and students cannot',async()=>{
 const {excursionId,teamId}=await fixture('Berechtigungen');
 const user={username:'leiter',active:true,tokenVersion:1,datasets:['Atlantik']};
 await getStore('farbatlas-course-leaders-v1').setJSON(userKey(user.username),user);
 const leader=session({role:'courseLeader',username:'leiter',tokenVersion:1});
 assert.equal((await api('excursion-team-delete',{excursionId,teamId,confirmName:'Seesterne',confirmDeletion:true},leader)).status,403);
 assert.equal((await api('excursion-team-member-add',{excursionId,teamId,member:member('Pia','Z')},leader)).status,403);
 assert.equal((await api('excursion-delete',{excursionId,confirmTitle:'Berechtigungen',confirmDeletion:true},leader)).status,403);
 assert.equal((await api('excursion-get',{excursionId})).status,200);
 await assertDatasetsUntouched();
});
