import { getStore } from '@netlify/blobs';
import crypto from 'node:crypto';
import { datasetKey, userKey } from './lib/course-utils.mjs';
import { ExcursionError, validateId, newId, cleanLabel, cleanMembers, createPin, hashPin,
  verifyPin, publicTeam, publicExcursion, assertDatasetAssigned, checkUniqueTeam, memberName } from './lib/excursion-utils.mjs';

const STORE = 'farbatlas-excursions-v1';
const THROTTLE = 'farbatlas-excursion-login-throttle-v1';
const USERS = 'farbatlas-course-leaders-v1';
const DATASETS = 'farbatlas-datasets-v10';
const memberKey = value => memberName(value).normalize('NFC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('de-DE');
const HOUR = 60 * 60 * 1000;
const respond = (value, status = 200) => new Response(JSON.stringify(value), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' },
});
const secret = () => {
  const value = String(process.env.SESSION_SECRET || '');
  if (value.length < 32) throw new ExcursionError('SESSION_SECRET fehlt oder ist zu kurz.', 500);
  return value;
};
const signature = payload => crypto.createHmac('sha256', secret()).update(payload).digest('base64url');
const token = claims => {
  const payload = Buffer.from(JSON.stringify({ ...claims, iat: Date.now(), exp: Date.now() + 8 * HOUR, nonce: crypto.randomUUID() })).toString('base64url');
  return payload + '.' + signature(payload);
};
const readToken = req => {
  try {
    const authorization = String(req.headers.get('authorization') || '');
    const [payload, sig] = authorization.replace(/^Bearer\s+/i, '').split('.');
    if (!payload || !sig) return null;
    const expected = Buffer.from(signature(payload));
    const found = Buffer.from(sig);
    if (expected.length !== found.length || !crypto.timingSafeEqual(expected, found)) return null;
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return claims.exp > Date.now() ? claims : null;
  } catch { return null; }
};
async function leader(req) {
  const claims = readToken(req);
  if (claims?.role === 'admin') return { role: 'admin' };
  if (claims?.role !== 'courseLeader' || !claims.username) throw new ExcursionError('Kursleiter-/Admin-Anmeldung erforderlich.', 401);
  const user = await getStore(USERS).get(userKey(claims.username), { type: 'json', consistency: 'strong' });
  if (!user || !user.active || (user.expiresAt && Date.parse(user.expiresAt) <= Date.now()) || user.tokenVersion !== claims.tokenVersion) {
    throw new ExcursionError('Kursleiter-Sitzung abgelaufen oder widerrufen.', 401);
  }
  return { role: 'courseLeader', user };
}
const excursionKey = id => 'excursion-' + validateId(id);
async function getExcursion(store, id) {
  const item = await store.getWithMetadata(excursionKey(id), { type: 'json', consistency: 'strong' });
  if (!item || item.data.deletedAt) throw new ExcursionError('Exkursion nicht gefunden.', 404);
  return item;
}
async function allExcursions(store) {
  const keys = [];
  let cursor;
  do {
    const page = await store.list({ prefix: 'excursion-', ...(cursor ? { cursor } : {}) });
    keys.push(...page.blobs.map(blob => blob.key));
    cursor = page.cursor || null;
  } while (cursor);
  return Promise.all(keys.map(key => store.get(key, { type: 'json', consistency: 'strong' })));
}
async function editableExcursion(req, store, id) {
  const actor = await leader(req);
  const entry = await getExcursion(store, id);
  assertDatasetAssigned(actor, entry.data.datasetName);
  return entry;
}
async function mutate(store, id, change) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const entry = await getExcursion(store, id);
    const result = change(structuredClone(entry.data));
    const saved = await store.setJSON(excursionKey(id), result.item, { onlyIfMatch: entry.etag });
    if (saved.modified) return result.value;
  }
  throw new ExcursionError('Gleichzeitige Änderung: bitte erneut versuchen.', 409);
}
async function throttleLogin(req, id, teamId, outcome = 'check') {
  const ip = req.headers.get('x-nf-client-connection-ip') || req.headers.get('x-forwarded-for')?.split(',')[0] || 'unknown';
  const key = 'team-attempt-' + crypto.createHash('sha256').update(id + '|' + teamId + '|' + ip).digest('hex');
  const store = getStore(THROTTLE);
  const state = await store.get(key, { type: 'json', consistency: 'strong' });
  if (state?.blockedUntil > Date.now()) throw new ExcursionError('Bitte vor dem nächsten PIN-Versuch warten.', 429);
  if (outcome === 'check') return;
  if (outcome === 'success') { await store.delete(key); return; }
  const failures = Math.min(10, Number(state?.failures || 0) + 1);
  await store.setJSON(key, { failures, blockedUntil: Date.now() + Math.min(60000, 750 * 2 ** (failures - 1)) });
}
export default async req => {
  if (req.method !== 'POST') return respond({ error: 'Methode nicht erlaubt.' }, 405);
  try {
    const body = await req.json();
    if (!body || typeof body !== 'object') throw new ExcursionError('Ungültige Anfrage.');
    const store = getStore(STORE);
    if (body.action === 'excursion-join-info') {
      const entry = await getExcursion(store, body.excursionId);
      const teamId = validateId(body.teamId);
      const team = entry.data.teams.find(t => t.id === teamId);
      if (!team || entry.data.deletedAt) throw new ExcursionError('Team nicht gefunden.', 404);
      return respond({ title: entry.data.title, teamName: team.name });
    }
    if (body.action === 'excursion-team-login') {
      const id = validateId(body.excursionId), teamId = validateId(body.teamId);
      await throttleLogin(req, id, teamId, 'check');
      const entry = await getExcursion(store, id);
      const team = entry.data.teams.find(t => t.id === teamId);
      const good = !entry.data.deletedAt && team && team.members.length > 0 && verifyPin(body.pin, team);
      if (!good) { await throttleLogin(req, id, teamId, 'failure'); throw new ExcursionError('Team/PIN ungültig.', 401); }
      await throttleLogin(req, id, teamId, 'success');
      return respond({ token: token({ role: 'studentTeam', excursionId: id, teamId, tokenVersion: team.tokenVersion }),
        team: { id: team.id, name: team.name }, excursion: { id, title: entry.data.title } });
    }
    if (body.action === 'excursion-team-session') {
      const claims = readToken(req);
      if (claims?.role !== 'studentTeam') throw new ExcursionError('Team-Anmeldung erforderlich.', 401);
      const entry = await getExcursion(store, claims.excursionId);
      const team = entry.data.teams.find(t => t.id === claims.teamId);
      if (!team || !team.members.length || team.tokenVersion !== claims.tokenVersion) throw new ExcursionError('Team-Zugang nicht mehr gültig.', 401);
      return respond({ team: { id: team.id, name: team.name, members: team.members.map(member => ({ name: memberName(member) })) },
        excursion: { id: entry.data.id, title: entry.data.title }, status: 'bereit' });
    }
    if (body.action === 'excursion-list') {
      const actor = await leader(req);
      const entries = await allExcursions(store);
      return respond({ excursions: entries.filter(e => e && !e.deletedAt).filter(e => {
        try { assertDatasetAssigned(actor, e.datasetName); return true; } catch { return false; }
      }).map(e => publicExcursion(e)) });
    }
    if (body.action === 'excursion-create') {
      const actor = await leader(req);
      const title = cleanLabel(body.title, 'Exkursionsname', 80);
      const datasetName = cleanLabel(body.datasetName, 'Referenzdatensatz', 100);
      assertDatasetAssigned(actor, datasetName);
      // Existing dataset is checked without reading/modifying its payload.
      const key = datasetKey(datasetName);
      const existing = await getStore(DATASETS).get(key, { type: 'json', consistency: 'strong' });
      if (!existing) throw new ExcursionError('Referenzdatensatz nicht gefunden.', 404);
      const duplicate = (await allExcursions(store)).some(item => item && !item.deletedAt
        && item.datasetName === existing.name
        && item.title.normalize('NFC').toLocaleLowerCase('de-DE') === title.normalize('NFC').toLocaleLowerCase('de-DE'));
      if (duplicate) throw new ExcursionError('Eine Exkursion mit diesem Namen und Referenzdatensatz existiert bereits.', 409);
      const id = newId();
      const item = { id, title, datasetName: existing.name, teams: [], createdAt: new Date().toISOString() };
      const result = await store.setJSON(excursionKey(id), item, { onlyIfNew: true });
      if (!result.modified) throw new ExcursionError('ID-Kollision, bitte erneut versuchen.', 409);
      return respond({ excursion: publicExcursion(item, true) });
    }
    if (body.action === 'excursion-get') {
      const entry = await editableExcursion(req, store, body.excursionId);
      return respond({ excursion: publicExcursion(entry.data, true) });
    }
    if (body.action === 'excursion-team-add') {
      await editableExcursion(req, store, body.excursionId);
      const name = cleanLabel(body.name, 'Teamname', 24);
      const members = cleanMembers(body.members || []);
      const pin = createPin(), pinData = hashPin(pin), id = newId();
      const team = { id, name, members, ...pinData, tokenVersion: 1, createdAt: new Date().toISOString() };
      const result = await mutate(store, body.excursionId, item => {
        checkUniqueTeam(item.teams, name);
        if (item.teams.length >= 60) throw new ExcursionError('Höchstens 60 Teams pro Exkursion.');
        item.teams.push(team);
        return { item, value: publicTeam(team) };
      });
      return respond({ team: result, pin });
    }
    if (body.action === 'excursion-team-reset-pin') {
      await editableExcursion(req, store, body.excursionId);
      const teamId = validateId(body.teamId), pin = createPin(), credentials = hashPin(pin);
      const result = await mutate(store, body.excursionId, item => {
        const team = item.teams.find(t => t.id === teamId);
        if (!team) throw new ExcursionError('Team nicht gefunden.', 404);
        Object.assign(team, credentials, { tokenVersion: team.tokenVersion + 1 });
        return { item, value: publicTeam(team) };
      });
      return respond({ team: result, pin });
    }
    if (body.action === 'excursion-team-member-add') {
      await editableExcursion(req, store, body.excursionId);
      const member = cleanMembers([body.member])[0];
      const teamId = validateId(body.teamId), pin = createPin(), credentials = hashPin(pin);
      const result = await mutate(store, body.excursionId, item => {
        const team = item.teams.find(t => t.id === teamId);
        if (!team) throw new ExcursionError('Team nicht gefunden.', 404);
        if (team.members.length >= 30) throw new ExcursionError('Höchstens 30 Mitglieder pro Team.');
        if (team.members.some(existing => memberKey(existing) === memberKey(member))) {
          throw new ExcursionError('Dieses Mitglied ist bereits im Team.', 409);
        }
        team.members.push(member);
        Object.assign(team, credentials, { tokenVersion: team.tokenVersion + 1 });
        return { item, value: publicTeam(team) };
      });
      return respond({ team: result, pin });
    }
    if (body.action === 'excursion-team-member-remove') {
      await editableExcursion(req, store, body.excursionId);
      const teamId = validateId(body.teamId);
      const index = body.memberIndex;
      if (!Number.isInteger(index) || index < 0 || index >= 30) throw new ExcursionError('Ungültige Mitgliederposition.');
      const member = cleanMembers([body.member])[0];
      const pin = createPin(), credentials = hashPin(pin);
      const result = await mutate(store, body.excursionId, item => {
        const team = item.teams.find(t => t.id === teamId);
        if (!team) throw new ExcursionError('Team nicht gefunden.', 404);
        const existing = team.members[index];
        if (!existing || memberKey(existing) !== memberKey(member)) {
          throw new ExcursionError('Mitgliederliste wurde geändert. Bitte erneut laden.', 409);
        }
        if (team.members.length === 1) throw new ExcursionError('Letztes Mitglied: bitte das Team vollständig löschen.');
        team.members.splice(index, 1);
        Object.assign(team, credentials, { tokenVersion: team.tokenVersion + 1 });
        return { item, value: publicTeam(team) };
      });
      return respond({ team: result, pin });
    }
    if (body.action === 'excursion-team-delete') {
      await editableExcursion(req, store, body.excursionId);
      const teamId = validateId(body.teamId);
      const confirmation = cleanLabel(body.confirmName, 'Bestätigter Teamname', 24);
      if (body.confirmDeletion !== true) throw new ExcursionError('Löschbestätigung erforderlich.');
      await mutate(store, body.excursionId, item => {
        const index = item.teams.findIndex(t => t.id === teamId);
        if (index === -1) throw new ExcursionError('Team nicht gefunden.', 404);
        if (item.teams[index].name !== confirmation) throw new ExcursionError('Teamname stimmt nicht überein.', 409);
        item.teams.splice(index, 1);
        return { item, value: true };
      });
      return respond({ deleted: true });
    }
    if (body.action === 'excursion-delete') {
      await editableExcursion(req, store, body.excursionId);
      const id = validateId(body.excursionId);
      const confirmation = cleanLabel(body.confirmTitle, 'Bestätigter Exkursionsname', 80);
      if (body.confirmDeletion !== true) throw new ExcursionError('Löschbestätigung erforderlich.');
      // First revoke all team sessions atomically; deletion is performed only after the
      // revocation CAS. A deleted tombstone stays safe if the final delete fails.
      await mutate(store, id, item => {
        if (item.title !== confirmation) throw new ExcursionError('Exkursionsname stimmt nicht überein.', 409);
        item.teams = [];
        item.deletedAt = new Date().toISOString();
        return { item, value: true };
      });
      // A failed physical deletion leaves a hidden, inaccessible tombstone.
      await store.delete(excursionKey(id));
      return respond({ deleted: true });
    }
    throw new ExcursionError('Unbekannte Aktion.', 400);
  } catch (error) {
    if (!(error instanceof ExcursionError)) console.error('EXCURSION_SERVER_ERROR', error);
    return respond({ error: error instanceof ExcursionError ? error.message : 'Interner Serverfehler.' }, error.status || 500);
  }
};
export const config = { path: '/api/excursions' };
