import { getStore } from '@netlify/blobs';
import crypto from 'node:crypto';
import { ExcursionError, validateId, assertDatasetAssigned } from './lib/excursion-utils.mjs';
import { userKey } from './lib/course-utils.mjs';
import { OBSERVATION_STORE } from './lib/student-observation-utils.mjs';
import { summarizeExcursion, teamChartsForSummary, csvForSummary, pdfForSummary } from './lib/excursion-report-utils.mjs';

const EXCURSIONS='farbatlas-excursions-v1';
const USERS='farbatlas-course-leaders-v1';
const REPORTS='farbatlas-excursion-reports-v1';
const json=(value,status=200)=>new Response(JSON.stringify(value),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff'}});
function claims(req){
  const secret=String(process.env.SESSION_SECRET||'');
  if(secret.length<32)throw new ExcursionError('Sitzungskonfiguration fehlt.',500);
  const parts=String(req.headers.get('authorization')||'').replace(/^Bearer\s+/i,'').split('.');
  if(parts.length!==2||!parts[0]||!parts[1]||parts[0].length>4096||parts[1].length>256)throw new ExcursionError('Anmeldung erforderlich.',401);
  const expected=Buffer.from(crypto.createHmac('sha256',secret).update(parts[0]).digest('base64url'));
  const actual=Buffer.from(parts[1]);
  if(actual.length!==expected.length||!crypto.timingSafeEqual(expected,actual))throw new ExcursionError('Ungültige Sitzung.',401);
  let token;
  try{token=JSON.parse(Buffer.from(parts[0],'base64url').toString('utf8'));}catch{throw new ExcursionError('Ungültige Sitzung.',401);}
  if(!Number.isFinite(token.exp)||token.exp<=Date.now()||token.exp>Date.now()+9*3600000)throw new ExcursionError('Sitzung abgelaufen.',401);
  return token;
}
async function actorFor(req,excursionId){
  const c=claims(req),id=validateId(excursionId);
  const excursion=await getStore(EXCURSIONS).get('excursion-'+id,{type:'json',consistency:'strong'});
  if(!excursion||excursion.deletedAt)throw new ExcursionError('Exkursion nicht gefunden.',404);
  if(c.role==='studentTeam'){
    if(c.excursionId!==id)throw new ExcursionError('Fremde Exkursion.',403);
    const team=excursion.teams?.find(t=>t.id===c.teamId);
    if(!team||!team.members?.length||team.tokenVersion!==c.tokenVersion)throw new ExcursionError('Teamzugang widerrufen.',401);
    return {role:'studentTeam',excursion};
  }
  if(c.role==='admin')return {role:'admin',excursion};
  if(c.role==='courseLeader'&&c.username){
    const user=await getStore(USERS).get(userKey(c.username),{type:'json',consistency:'strong'});
    if(!user||!user.active||(user.expiresAt&&Date.parse(user.expiresAt)<=Date.now())||user.tokenVersion!==c.tokenVersion)throw new ExcursionError('Kursleiterzugang widerrufen.',401);
    assertDatasetAssigned({role:'courseLeader',user},excursion.datasetName);
    return {role:'courseLeader',excursion};
  }
  throw new ExcursionError('Rolle nicht berechtigt.',403);
}
async function allObservations(excursionId){
  const store=getStore(OBSERVATION_STORE),results=[];let cursor;
  do{
    const page=await store.list({prefix:`observation-${excursionId}-`,...(cursor?{cursor}:{})});
    const entries=await Promise.all(page.blobs.map(b=>store.get(b.key,{type:'json',consistency:'strong'})));
    results.push(...entries.filter(Boolean));cursor=page.cursor||null;
  }while(cursor);
  return results;
}
function reportId(value){
  if(typeof value!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(value))throw new ExcursionError('Ungültige Berichtkennung.',400);
  return value.toLowerCase();
}
const reportKey=(id,rid)=>`report-${id}-${reportId(rid)}`;
const reportPublic=r=>({id:r.id,title:r.title,createdAt:r.createdAt,observations:r.observations,species:r.species});
const releasedFingerprint=items=>crypto.createHash('sha256').update(JSON.stringify(items.filter(x=>!x.deletedAt&&x.review?.status==='freigegeben').map(x=>[x.id,x.revision]).sort((a,b)=>String(a[0]).localeCompare(String(b[0]))))).digest('hex');
export default async function handler(req){
  if(req.method!=='POST')return json({error:'Methode nicht erlaubt.'},405);
  try{
    if(Number(req.headers.get('content-length')||0)>10000)throw new ExcursionError('Anfrage zu groß.',413);
    const body=await req.json();
    if(!body||typeof body!=='object'||Array.isArray(body))throw new ExcursionError('Ungültige Anfrage.',400);
    const actor=await actorFor(req,body.excursionId),id=actor.excursion.id;
    if(body.action==='report-list'){
      const fingerprint=releasedFingerprint(await allObservations(id));
      const store=getStore(REPORTS),result=[];let cursor;
      do{
        const page=await store.list({prefix:`report-${id}-`,...(cursor?{cursor}:{})});
        const rows=await Promise.all(page.blobs.map(b=>store.get(b.key,{type:'json',consistency:'strong'})));
        result.push(...rows.filter(r=>r&&r.fingerprint===fingerprint).map(reportPublic));cursor=page.cursor||null;
      }while(cursor);
      return json({reports:result.sort((a,b)=>b.createdAt.localeCompare(a.createdAt))});
    }
    if(body.action==='report-download'){
      const report=await getStore(REPORTS).get(reportKey(id,body.reportId),{type:'json',consistency:'strong'});
      if(!report)throw new ExcursionError('Bericht nicht gefunden.',404);
      if(report.fingerprint!==releasedFingerprint(await allObservations(id)))throw new ExcursionError('Bericht nach Freigabeänderung veraltet; bitte neu veröffentlichen.',409);
      return json({title:report.title,filename:`farbatlas-auswertung-${id.slice(0,8)}-${report.createdAt.slice(0,10)}.pdf`,mime:'application/pdf',data:report.base64});
    }
    if(actor.role==='studentTeam'&&body.action!=='report-team-charts')throw new ExcursionError('Auswertung nur für Kursleitung oder Administrator.',403);
    if(!['report-team-charts','report-summary','report-csv','report-publish'].includes(body.action))throw new ExcursionError('Unbekannte Aktion.',400);
    if(body.action==='report-csv'&&actor.role!=='admin')throw new ExcursionError('CSV-Export ist Administratoren vorbehalten.',403);
    const observations=await allObservations(id);
    const summary=summarizeExcursion(actor.excursion,observations);
    if(body.action==='report-team-charts')return json({teamCharts:teamChartsForSummary(summary)});
    if(body.action==='report-summary')return json({summary,teamCharts:teamChartsForSummary(summary)});
    if(body.action==='report-csv')return json({filename:`farbatlas-auswertung-${id.slice(0,8)}.csv`,data:csvForSummary(summary)});
    const pdf=pdfForSummary(summary),now=new Date().toISOString(),rid=crypto.randomUUID();
    const report={id:rid,title:`Auswertung – ${actor.excursion.title} – ${now.slice(0,10)}`,createdAt:now,observations:summary.totalReleased,species:summary.distinctSpecies,base64:pdf.toString('base64'),fingerprint:releasedFingerprint(observations)};
    const saved=await getStore(REPORTS).setJSON(reportKey(id,rid),report,{onlyIfNew:true});
    if(!saved.modified)throw new ExcursionError('Bericht konnte nicht gespeichert werden.',409);
    return json({report:reportPublic(report)});
  }catch(error){
    if(!(error instanceof ExcursionError))console.error('EXCURSION_REPORT_ERROR',error);
    return json({error:error instanceof ExcursionError?error.message:'Interner Serverfehler.'},error.status||500);
  }
}
export const config={path:'/api/excursion-reports'};
