import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanLabel, cleanMembers, createPin, hashPin, verifyPin, newId, checkUniqueTeam,
 publicTeam, assertDatasetAssigned } from '../netlify/functions/lib/excursion-utils.mjs';

test('Team PIN has exactly 6 digits and verifies through PBKDF2', () => {
 const pin = createPin(); assert.match(pin,/^\d{6}$/);
 const credentials = hashPin(pin); assert.ok(!JSON.stringify(credentials).includes(pin));
 assert.equal(verifyPin(pin,credentials),true);
 assert.equal(verifyPin('00000X',credentials),false);
 assert.equal(verifyPin('1234567',credentials),false);
});
test('IDs unpredictable format; no team secret in public result', () => {
 const id = newId(); assert.match(id,/^[A-Za-z0-9_-]{12}$/);
 const team = {id, name:'Meeresforscher', members:[{firstName:'Mia',lastInitial:'K'}], ...hashPin('123456'), tokenVersion:1};
 assert.ok(!JSON.stringify(publicTeam(team)).includes(team.pinHash));
 assert.equal(publicTeam(team).name,'Meeresforscher');
});
test('team fields accept free-form member names and legacy member data', () => {
 assert.deepEqual(cleanMembers([{name:'  Team Seestern 4  '}]),[{name:'Team Seestern 4'}]);
 assert.deepEqual(cleanMembers([{firstName:' Mia ',lastInitial:'k'}]),[{name:'Mia K.'}]);
 assert.throws(()=>cleanMembers([{name:''}]));
 assert.throws(()=>cleanLabel('<script>','Team'));
 assert.throws(()=>checkUniqueTeam([{name:'Seesterne'}],'SEESTERNE'));
});
test('course leaders are restricted to assigned reference datasets', () => {
 assertDatasetAssigned({role:'admin'}, 'Meeresschule');
 assertDatasetAssigned({role:'courseLeader',user:{datasets:['Meeresschule']}}, 'meeresschule');
 assert.throws(()=>assertDatasetAssigned({role:'courseLeader',user:{datasets:['Pula']}}, 'Rotes Meer'));
 assert.throws(()=>assertDatasetAssigned({role:'studentTeam'}, 'Pula'));
});
