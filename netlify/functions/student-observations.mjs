import { getStore } from '@netlify/blobs';
import crypto from 'node:crypto';
import { ExcursionError } from './lib/excursion-utils.mjs';
import { observationId, observationKey, photoKey, OBSERVATION_STORE, PHOTO_STORE,
  cleanTaxonomy, cleanObservationMetadata, validatePhoto, checksum, cleanDescription, publicObservation } from './lib/student-observation-utils.mjs';
import { userKey, datasetKey } from './lib/course-utils.mjs';

const EXCURSIONS = 'farbatlas-excursions-v1';
const DATASETS = 'farbatlas-datasets-v10';
const IMAGES = 'farbatlas-images-v10';
const USERS = 'farbatlas-course-leaders-v1';
const HOUR = 3600000;
const reply = (data, status = 200) => new Response(JSON.stringify(data), {
  status, headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff'}
});
function session(req) {
  const secret = String(process.env.SESSION_SECRET || '');
  if (secret.length < 32) throw new ExcursionError('Sitzungskonfiguration fehlt.', 500);
  const value = String(req.headers.get('authorization') || '').replace(/^Bearer\s+/i,'');
  const [payload, signature] = value.split('.');
  if (!payload || !signature) throw new ExcursionError('Anmeldung erforderlich.',401);
  const expected = Buffer.from(crypto.createHmac('sha256',secret).update(payload).digest('base64url'));
  const actual = Buffer.from(signature);
  if (actual.length !== expected.length || !crypto.timingSafeEqual(actual,expected)) throw new ExcursionError('Ungültige Sitzung.',401);
  let claims;
  try { claims=JSON.parse(Buffer.from(payload,'base64url').toString('utf8')); } catch { throw new ExcursionError('Ungültige Sitzung.',401); }
  if (!Number.isFinite(claims.exp) || claims.exp <= Date.now() || claims.exp > Date.now()+9*HOUR) throw new ExcursionError('Sitzung abgelaufen.',401);
  return claims;
}
async function context(req) {
  const claims = session(req);
  if (claims.role === 'studentTeam') {
    const entry = await getStore(EXCURSIONS).get('excursion-'+claims.excursionId,{type:'json',consistency:'strong'});
    if (!entry || entry.deletedAt) throw new ExcursionError('Exkursion beendet.',401);
    const team = entry.teams?.find(item=>item.id===claims.teamId);
    if (!team || !team.members?.length || team.tokenVersion !== claims.tokenVersion) throw new ExcursionError('Teamzugang widerrufen.',401);
    return {role:'studentTeam',excursionId:entry.id,team,excursion:entry};
  }
  if (claims.role === 'admin') return {role:'admin'};
  if (claims.role === 'courseLeader') {
    const user = await getStore(USERS).get(userKey(claims.username),{type:'json',consistency:'strong'});
    if (!user || !user.active || (user.expiresAt && Date.parse(user.expiresAt)<=Date.now()) || user.tokenVersion !== claims.tokenVersion) throw new ExcursionError('Kursleiterzugang widerrufen.',401);
    return {role:'courseLeader',user};
  }
  throw new ExcursionError('Unzulässige Rolle.',403);
}
async function authorizeItem(actor, item) {
  if (actor.role === 'studentTeam') {
    if (item.excursionId !== actor.excursionId || item.teamId !== actor.team.id) throw new ExcursionError('Fremde Teambeobachtung.',403);
    return;
  }
  if (actor.role === 'courseLeader') {
    const entry = await getStore(EXCURSIONS).get('excursion-'+item.excursionId,{type:'json',consistency:'strong'});
    if (!entry || entry.deletedAt || !(actor.user.datasets || []).some(name => name.toLowerCase() === entry.datasetName.toLowerCase())) throw new ExcursionError('Datensatz nicht zugewiesen.',403);
  }
}
async function readItem(body, actor) {
  const id = observationId(body.id);
  const excursionId = actor.role==='studentTeam' ? actor.excursionId : body.excursionId;
  if (!/^[a-zA-Z0-9_-]{12}$/.test(String(excursionId||''))) throw new ExcursionError('Exkursion fehlt.');
  const store = getStore(OBSERVATION_STORE);
  const item = await store.getWithMetadata(observationKey(excursionId,id),{type:'json',consistency:'strong'});
  if (!item || item.data.deletedAt) throw new ExcursionError('Beobachtung nicht gefunden.',404);
  await authorizeItem(actor,item.data);
  return {store,item};
}
export default async req => {
  if (req.method !== 'POST') return reply({error:'Methode nicht erlaubt.'},405);
  try {
    const len=Number(req.headers.get('content-length') || 0);
    if (len > 650000) throw new ExcursionError('Anfrage zu groß.',413);
    const body=await req.json();
    const actor=await context(req);
    if (body.action==='student-reference-list' || body.action==='student-reference-image') {
      if (actor.role!=='studentTeam') throw new ExcursionError('Schülerteam-Anmeldung erforderlich.',403);
      const entry=await getStore(DATASETS).get(datasetKey(actor.excursion.datasetName),{type:'json',consistency:'strong'});
      // Dataset keys originate in course-utils, not from input supplied by the student.
      if (!entry?.payload?.images) throw new ExcursionError('Referenzdatensatz nicht verfügbar.',404);
      const references=entry.payload.images.filter(image=>image && image.imageKey && !String(image.name||'').startsWith('dummy_'));
      if (body.action==='student-reference-list') {
        const familyKey=value=>String(value||'').normalize('NFC').replaceAll('_',' ').trim().toLocaleLowerCase('de-DE');
        const customGroups=new Map();
        for (const [group,data] of Object.entries(entry.payload.savedGroups||{})) {
          for (const family of data?.families||[]) customGroups.set(familyKey(family),group);
        }
        return reply({datasetName:actor.excursion.datasetName,
          references:references.map((item,index)=>{
            const family=String(item.name||'').split('#')[0];
            const group=entry.payload.groupMoves?.[item.name]||customGroups.get(familyKey(family))||'';
            return {index,name:String(item.name||'').slice(0,350),group,hasThumbnail:Boolean(item.thumbnailKey),
              tag:crypto.createHash('sha256').update(item.thumbnailKey||item.imageKey).digest('hex').slice(0,16)};
          })});
      }
      if (!Number.isInteger(body.index) || body.index<0 || body.index>=references.length) throw new ExcursionError('Referenzbild ungültig.',400);
      const ref=references[body.index];
      if (!ref.thumbnailKey) throw new ExcursionError('Für dieses Referenzbild fehlt noch eine kleine Vorschau.',404);
      const bytes=await getStore(IMAGES).get(ref.thumbnailKey,{type:'arrayBuffer'});
      if (!bytes) throw new ExcursionError('Referenzbild fehlt.',404);
      const metadata=await getStore(IMAGES).getMetadata(ref.thumbnailKey);
      if (metadata?.metadata?.dataset!==datasetKey(actor.excursion.datasetName)) throw new ExcursionError('Referenzbild ist nicht zugeordnet.',403);
      return reply({type:'image/jpeg',data:Buffer.from(bytes).toString('base64')});
    }
    if (body.action==='observations-list') {
      let excursionId=actor.excursionId;
      if (actor.role!=='studentTeam') {
        excursionId=body.excursionId;
        if (!/^[a-zA-Z0-9_-]{12}$/.test(String(excursionId||''))) throw new ExcursionError('Exkursion fehlt.');
        await authorizeItem(actor,{excursionId});
      }
      const store=getStore(OBSERVATION_STORE), observations=[];
      let cursor;
      do {
        const page=await store.list({prefix:`observation-${excursionId}-`,...(cursor?{cursor}:{})});
        const items=await Promise.all(page.blobs.map(b=>store.get(b.key,{type:'json',consistency:'strong'})));
        observations.push(...items.filter(item => item && !item.deletedAt && (actor.role!=='studentTeam' || item.teamId===actor.team.id)).map(publicObservation));
        cursor=page.cursor||null;
      } while(cursor);
      return reply({observations});
    }
    if (body.action==='observation-create') {
      if (actor.role!=='studentTeam') throw new ExcursionError('Nur Schülerteams dürfen Beobachtungen erfassen.',403);
      const id=observationId(body.id), bytes=validatePhoto(body.photo), taxonomy=cleanTaxonomy(body.taxonomy);
      const metadata=cleanObservationMetadata(body);
      const key=observationKey(actor.excursionId,id);
      const store=getStore(OBSERVATION_STORE), photos=getStore(PHOTO_STORE), hash=checksum(bytes);
      const existing=await store.get(key,{type:'json',consistency:'strong'});
      if (existing) {
        await authorizeItem(actor,existing);
        if (existing.photoHash!==hash) throw new ExcursionError('Diese Beobachtungskennung ist bereits belegt.',409);
        return reply({observation:publicObservation(existing),duplicate:true});
      }
      // Deterministischer Bildschlüssel erlaubt Wiederaufnahme nach Verbindungsabbruch.
      await photos.set(photoKey(actor.excursionId,actor.team.id,id,hash),bytes,{metadata:{contentType:'image/jpeg',sha256:hash}});
      const now=new Date().toISOString();
      const item={id,excursionId:actor.excursionId,teamId:actor.team.id,teamName:actor.team.name,
        photoHash:hash,photoBytes:bytes.length,createdAt:now,updatedAt:now,revision:1,status:'eingereicht',taxonomy,...metadata,
        description:cleanDescription(body.description)};
      const saved=await store.setJSON(key,item,{onlyIfNew:true});
      if (!saved.modified) {
        const conflict=await store.get(key,{type:'json',consistency:'strong'});
        if (!conflict) throw new ExcursionError('Gleichzeitige Änderung. Bitte erneut versuchen.',409);
        await authorizeItem(actor,conflict);
        if (conflict.photoHash!==hash) throw new ExcursionError('Kennung bereits anderweitig verwendet.',409);
        return reply({observation:publicObservation(conflict),duplicate:true});
      }
      return reply({observation:publicObservation(item)},201);
    }
    if (body.action==='observation-photo') {
      const {item}=await readItem(body,actor);
      const bytes=await getStore(PHOTO_STORE).get(photoKey(item.data.excursionId,item.data.teamId,item.data.id,item.data.photoHash),{type:'arrayBuffer'});
      if (!bytes) throw new ExcursionError('Foto fehlt.',404);
      return reply({type:'image/jpeg',data:Buffer.from(bytes).toString('base64')});
    }
    if (body.action==='observation-update' || body.action==='observation-delete') {
      if (actor.role!=='studentTeam') throw new ExcursionError('Nur das eigene Team darf bearbeiten.',403);
      const {store,item}=await readItem(body,actor);
      if (item.data.teamId!==actor.team.id) throw new ExcursionError('Fremde Teambeobachtung.',403);
      // P3_REVIEW_GUARD: freigegebene/korrigierte Teambeobachtungen schützen.
      if (['freigegeben','korrigiert'].includes(item.data.review?.status))
        throw new ExcursionError('Beobachtung wird von der Kursleitung geprüft oder ist freigegeben. Bitte Kursleitung kontaktieren.',409);
      if (!Number.isInteger(body.expectedRevision) || item.data.revision!==body.expectedRevision) throw new ExcursionError('Beobachtung wurde geändert. Bitte neu laden.',409);
      const next={...item.data,revision:item.data.revision+1,updatedAt:new Date().toISOString()};
      if (next.review?.status==='in_pruefung') next.review={status:'offen',history:next.review.history||[],updatedAt:next.updatedAt};
      if (body.action==='observation-update') {
        next.taxonomy=cleanTaxonomy(body.taxonomy);
        Object.assign(next,cleanObservationMetadata({
          place:body.place??item.data.place,
          author:body.author??item.data.author,
          photoDate:body.photoDate??item.data.photoDate,
        }));
        next.description=cleanDescription(body.description);
        next.status='eingereicht';
      } else next.deletedAt=next.updatedAt;
      const saved=await store.setJSON(observationKey(next.excursionId,next.id),next,{onlyIfMatch:item.etag});
      if (!saved.modified) throw new ExcursionError('Gleichzeitige Änderung. Bitte neu laden.',409);
      return reply({observation:publicObservation(next),deleted:Boolean(next.deletedAt)});
    }
    throw new ExcursionError('Unbekannte Aktion.',400);
  } catch(error) {
    if (!(error instanceof ExcursionError)) console.error('STUDENT_OBSERVATIONS_ERROR',error);
    return reply({error:error instanceof ExcursionError?error.message:'Interner Serverfehler.'},error.status||500);
  }
};
export const config={path:'/api/student-observations'};
