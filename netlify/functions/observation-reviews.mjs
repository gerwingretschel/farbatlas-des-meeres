import { getStore } from '@netlify/blobs';
import crypto from 'node:crypto';
import { ExcursionError, validateId, assertDatasetAssigned } from './lib/excursion-utils.mjs';
import { userKey } from './lib/course-utils.mjs';
import { observationKey, observationId, photoKey, OBSERVATION_STORE, PHOTO_STORE } from './lib/student-observation-utils.mjs';
import { effectiveObservation, publicReviewItem, reviewChange } from './lib/observation-review-utils.mjs';

const EXCURSIONS='farbatlas-excursions-v1', USERS='farbatlas-course-leaders-v1';
const reply=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{
  'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff'
}});
function claims(req) {
  const secret=String(process.env.SESSION_SECRET||'');
  if(secret.length<32)throw new ExcursionError('Sitzungskonfiguration fehlt.',500);
  const value=String(req.headers.get('authorization')||'').replace(/^Bearer\s+/i,'');
  const [payload,sig,...extra]=value.split('.');
  if(!payload||!sig||extra.length||payload.length>4096||sig.length>256)throw new ExcursionError('Anmeldung erforderlich.',401);
  const expected=Buffer.from(crypto.createHmac('sha256',secret).update(payload).digest('base64url'));
  const actual=Buffer.from(sig);
  if(actual.length!==expected.length||!crypto.timingSafeEqual(actual,expected))throw new ExcursionError('Ungültige Sitzung.',401);
  let valueClaims;
  try {valueClaims=JSON.parse(Buffer.from(payload,'base64url').toString('utf8'));} catch {throw new ExcursionError('Ungültige Sitzung.',401);}
  if(!Number.isFinite(valueClaims.exp)||valueClaims.exp<=Date.now()||valueClaims.exp>Date.now()+9*3600000)throw new ExcursionError('Sitzung abgelaufen.',401);
  return valueClaims;
}
async function scope(req,excursionId){
  const c=claims(req),id=validateId(excursionId);
  const entry=await getStore(EXCURSIONS).get('excursion-'+id,{type:'json',consistency:'strong'});
  if(!entry||entry.deletedAt)throw new ExcursionError('Exkursion nicht gefunden.',404);
  if(c.role==='studentTeam'){
    if(c.excursionId!==id)throw new ExcursionError('Fremde Exkursion.',403);
    const team=entry.teams?.find(t=>t.id===c.teamId);
    if(!team||!team.members?.length||team.tokenVersion!==c.tokenVersion)throw new ExcursionError('Teamzugang widerrufen.',401);
    return {role:'studentTeam',teamId:team.id,excursion:entry};
  }
  if(c.role==='admin')return {role:'admin',reviewer:'Administrator',excursion:entry};
  if(c.role==='courseLeader'&&c.username){
    const user=await getStore(USERS).get(userKey(c.username),{type:'json',consistency:'strong'});
    if(!user||!user.active||(user.expiresAt&&Date.parse(user.expiresAt)<=Date.now())||user.tokenVersion!==c.tokenVersion)throw new ExcursionError('Kursleiterzugang widerrufen.',401);
    assertDatasetAssigned({role:'courseLeader',user},entry.datasetName);
    return {role:'courseLeader',reviewer:user.username,excursion:entry};
  }
  throw new ExcursionError('Rolle nicht berechtigt.',403);
}
async function allItems(id){
  const store=getStore(OBSERVATION_STORE),result=[];let cursor;
  do {
    const page=await store.list({prefix:`observation-${id}-`,...(cursor?{cursor}:{})});
    const items=await Promise.all(page.blobs.map(b=>store.get(b.key,{type:'json',consistency:'strong'})));
    result.push(...items.filter(x=>x&&!x.deletedAt));cursor=page.cursor||null;
  }while(cursor);
  return result;
}
export default async function handler(req){
  if(req.method!=='POST')return reply({error:'Methode nicht erlaubt.'},405);
  try{
    if(Number(req.headers.get('content-length')||0)>20000)throw new ExcursionError('Anfrage zu groß.',413);
    const body=await req.json();
    if(!body||typeof body!=='object'||Array.isArray(body))throw new ExcursionError('Ungültige Anfrage.');
    const actor=await scope(req,body.excursionId);
    if(body.action==='review-list'){
      if(actor.role==='studentTeam')throw new ExcursionError('Kursleitung erforderlich.',403);
      return reply({observations:(await allItems(actor.excursion.id)).map(publicReviewItem)});
    }
    if(body.action==='shared-list'){
      // Student teams only see explicitly released records in their own excursion; no private notes or original data.
      return reply({observations:(await allItems(actor.excursion.id))
        .filter(x=>x.review?.status==='freigegeben').map(effectiveObservation)});
    }
    if(!['review-save','review-approve','review-withdraw','shared-photo'].includes(body.action))throw new ExcursionError('Unbekannte Aktion.',400);
    const id=observationId(body.id),key=observationKey(actor.excursion.id,id),store=getStore(OBSERVATION_STORE);
    const entry=await store.getWithMetadata(key,{type:'json',consistency:'strong'});
    if(!entry?.data||entry.data.deletedAt)throw new ExcursionError('Beobachtung nicht gefunden.',404);
    const item=entry.data;
    if(body.action==='shared-photo'){
      if(actor.role==='studentTeam'&&item.teamId!==actor.teamId&&item.review?.status!=='freigegeben')throw new ExcursionError('Nicht freigegeben.',403);
      const bytes=await getStore(PHOTO_STORE).get(photoKey(item.excursionId,item.teamId,item.id,item.photoHash),{type:'arrayBuffer'});
      if(!bytes)throw new ExcursionError('Foto fehlt.',404);
      return reply({type:'image/jpeg',data:Buffer.from(bytes).toString('base64')});
    }
    if(actor.role==='studentTeam')throw new ExcursionError('Kursleitung erforderlich.',403);
    const next=reviewChange(item,body.action,body,actor.reviewer);
    const saved=await store.setJSON(key,next,{onlyIfMatch:entry.etag});
    if(!saved.modified)throw new ExcursionError('Gleichzeitige Änderung. Bitte neu laden.',409);
    return reply({observation:publicReviewItem(next)});
  }catch(error){
    if(!(error instanceof ExcursionError))console.error('OBSERVATION_REVIEW_ERROR',error);
    return reply({error:error instanceof ExcursionError?error.message:'Interner Serverfehler.'},error.status||500);
  }
}
export const config={path:'/api/observation-reviews'};
