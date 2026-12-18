import crypto from 'node:crypto';
import { ExcursionError, validateId } from './excursion-utils.mjs';

export const OBSERVATION_STORE = 'farbatlas-student-observations-v1';
export const PHOTO_STORE = 'farbatlas-student-photos-v1';
export const observationId = value => {
  const text = String(value || '');
  if (!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(text)) throw new ExcursionError('Ungültige Beobachtungskennung.');
  return text.toLowerCase();
};
export const observationKey = (excursionId, id) => `observation-${validateId(excursionId)}-${observationId(id)}`;
export const photoKey = (excursionId, teamId, id, hash) => `photo-${validateId(excursionId)}-${validateId(teamId)}-${observationId(id)}-${String(hash||'').slice(0,64)}`;
const taxonField = (value, label) => {
  const v = String(value || '').trim().normalize('NFC');
  if (v.length > 100 || /[\x00-\x1f\x7f<>]/.test(v)) throw new ExcursionError(`${label}: ungültiger Wert.`);
  return v;
};
export function cleanTaxonomy(data = {}, { allowIncomplete = false } = {}) {
  const level = data.level || 'unbestimmt';
  if (!['unbestimmt', 'gruppe', 'familie', 'gattung', 'art'].includes(level)) throw new ExcursionError('Ungültige Bestimmungsstufe.');
  const candidate = Object.fromEntries(['group','family','genus','species','de','en'].map(k => [k, taxonField(data[k], k)]));
  const required = {gruppe:['group'],familie:['group','family'],gattung:['group','family','genus'],art:['group','family','genus','species']}[level] || [];
  if (!allowIncomplete && required.some(k => !candidate[k])) throw new ExcursionError('Bestimmung unvollständig.');
  const accepted = {unbestimmt:['group','family','genus','species','de','en'],gruppe:['group','de','en'],familie:['group','family','de','en'],gattung:['group','family','genus','de','en'],art:['group','family','genus','species','de','en']}[level];
  return { level, ...Object.fromEntries(Object.entries(candidate).map(([k,v])=>[k,allowIncomplete || accepted.includes(k) ? v : ''])),
    confidence: ['unsicher','wahrscheinlich','sicher'].includes(data.confidence) ? data.confidence : 'unsicher' };
}
export function cleanObservationMetadata(data = {}) {
  const photoDate = String(data.photoDate ?? '').trim();
  const match = photoDate ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(photoDate) : null;
  const year=Number(match?.[1]),month=Number(match?.[2]),day=Number(match?.[3]);
  const leap=year%4===0&&(year%100!==0||year%400===0);
  const days=[31,leap?29:28,31,30,31,30,31,31,30,31,30,31];
  if(photoDate&&(!match||month<1||month>12||day<1||day>days[month-1]))throw new ExcursionError('Aufnahmedatum ungültig.');
  return {
    place: taxonField(data.place, 'Fundort'),
    author: taxonField(data.author, 'Beschreiber'),
    photoDate,
  };
}
export function validatePhoto(data) {
  if (typeof data !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(data) || data.length > 600000) throw new ExcursionError('Komprimiertes JPEG fehlt oder ist zu groß.', 413);
  const bytes = Buffer.from(data, 'base64');
  if (bytes.length > 400 * 1024 || bytes.length < 100 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes.at(-2) !== 0xff || bytes.at(-1) !== 0xd9 || bytes.toString('base64') !== data) {
    throw new ExcursionError('Erforderlich: gültige JPEG-Datei bis 400 KB.', 413);
  }
  return bytes;
}
export const checksum = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
export const publicObservation = item => ({id:item.id,excursionId:item.excursionId,teamId:item.teamId,teamName:item.teamName,
  createdAt:item.createdAt,updatedAt:item.updatedAt,revision:item.revision,status:item.status,taxonomy:item.taxonomy,
  place:item.place||'',author:item.author||'',description:item.description,photoDate:item.photoDate||'',photoBytes:item.photoBytes});
export function cleanDescription(value) {
  const text = String(value || '').trim();
  if (text.length > 500 || /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(text)) throw new ExcursionError('Notiz darf höchstens 500 Zeichen haben.');
  return text;
}
