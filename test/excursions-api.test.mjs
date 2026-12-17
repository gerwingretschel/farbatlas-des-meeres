import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import { datasetKey, userKey } from '../netlify/functions/lib/course-utils.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const source = await fs.readFile(path.join(here, '../netlify/functions/excursions.mjs'), 'utf8');
const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'farbatlas-excursion-api-'));
await fs.mkdir(path.join(tmp, 'lib'));
for (const name of ['course-utils.mjs', 'excursion-utils.mjs']) await fs.copyFile(path.join(here, '../netlify/functions/lib', name), path.join(tmp, 'lib', name));
await fs.writeFile(path.join(tmp, 'mock-store.mjs'), `
const caches = new Map();
export function getStore(name) {
 if (!caches.has(name)) caches.set(name, new Map());
 const m=caches.get(name);
 return {
  get: async key => m.get(key)?.data || null,
  getWithMetadata: async key => m.has(key) ? {data:m.get(key).data,etag:String(m.get(key).version)} : null,
  setJSON: async (key,data,options={}) => {
   const old=m.get(key);
   if(options.onlyIfNew && old) return {modified:false};
   if(options.onlyIfMatch && String(old?.version) !== options.onlyIfMatch) return {modified:false};
   const version=(old?.version || 0)+1;m.set(key,{data,version});return {modified:true,etag:String(version)};
  },
  delete: async key=>m.delete(key),
  list: async ({prefix})=>({blobs:[...m.keys()].filter(k=>k.startsWith(prefix)).map(key=>({key})),cursor:null}),
 }; }
`);
await fs.writeFile(path.join(tmp, 'excursions.mjs'), source.replace("from '@netlify/blobs'", "from './mock-store.mjs'"));
const { default: handler } = await import(pathToFileURL(path.join(tmp, 'excursions.mjs')));
const {getStore} = await import(pathToFileURL(path.join(tmp, 'mock-store.mjs')));
process.env.SESSION_SECRET = 'very-secure-test-secret-at-least-32-characters!';
function session(claims) {
 const payload = Buffer.from(JSON.stringify({ ...claims, exp: Date.now()+3600000 })).toString('base64url');
 return payload+'.'+crypto.createHmac('sha256', process.env.SESSION_SECRET).update(payload).digest('base64url');
}
const admin=session({role:'admin'}), wrong=session({role:'studentTeam',excursionId:'AAAAAAAAAAAA',teamId:'BBBBBBBBBBBB'});
async function api(action, data={}, token='') {
 const request = new Request('https://example.org/api/excursions', {method:'POST',headers:{'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{})},body:JSON.stringify({action,...data})});
 const response=await handler(request);return {status:response.status,body:await response.json()};
}

test('create and join: admin can manage; student PIN not leaked and reference atlas is immutable', async () => {
 const original={name:'Meeresschule',payload:{images:[{name:'Original.jpg'}]}};
 await getStore('farbatlas-datasets-v10').setJSON(datasetKey('Meeresschule'),original,{onlyIfNew:true});
 assert.equal((await api('excursion-create',{title:'Exkursion',datasetName:'Meeresschule'})).status,401);
 const made=await api('excursion-create',{title:'Exkursion',datasetName:'Meeresschule'},admin);
 assert.equal(made.status,200);
 const excursionId=made.body.excursion.id;
 assert.equal((await api('excursion-list',{},wrong)).status,401);
 const added=await api('excursion-team-add',{excursionId,name:'Krabben',members:[{firstName:'Mia',lastInitial:'K'}]},admin);
 assert.equal(added.status,200);
 const teamId=added.body.team.id;
 assert.match(added.body.pin,/^\d{6}$/);
 assert.ok(!JSON.stringify((await api('excursion-get',{excursionId},admin)).body).includes(added.body.pin));
 const info=await api('excursion-join-info',{excursionId,teamId});
 assert.equal(info.body.teamName,'Krabben');
 const signed=await api('excursion-team-login',{excursionId,teamId,pin:added.body.pin});
 assert.equal(signed.status,200);
 const teamSession=await api('excursion-team-session',{},signed.body.token);
 assert.equal(teamSession.status,200);
 assert.deepEqual(teamSession.body.team.members,[{name:'Mia K.'}]);
 const reset=await api('excursion-team-reset-pin',{excursionId,teamId},admin);
 assert.equal(reset.status,200);
 assert.equal((await api('excursion-team-session',{},signed.body.token)).status,401);
 assert.equal((await api('excursion-team-login',{excursionId,teamId,pin:reset.body.pin})).status,200);
 assert.equal((await api('excursion-team-login',{excursionId,teamId,pin:'aabbcc'})).status,401);
 assert.deepEqual(await getStore('farbatlas-datasets-v10').get(datasetKey('Meeresschule')),original);
});

test('course leaders cannot manage other reference datasets or use revoked sessions', async () => {
 const user={username:'test.leader',active:true,tokenVersion:3,datasets:['Meeresschule']};
 await getStore('farbatlas-course-leaders-v1').setJSON(userKey(user.username),user,{onlyIfNew:true});
 const leaderToken=session({role:'courseLeader',username:user.username,tokenVersion:3});
 assert.equal((await api('excursion-create',{title:'OK',datasetName:'Meeresschule'},leaderToken)).status,200);
 assert.equal((await api('excursion-create',{title:'Fehler',datasetName:'Rotes Meer'},leaderToken)).status,403);
 await getStore('farbatlas-course-leaders-v1').setJSON(userKey(user.username),{...user,tokenVersion:4});
 assert.equal((await api('excursion-list',{},leaderToken)).status,401);
});
