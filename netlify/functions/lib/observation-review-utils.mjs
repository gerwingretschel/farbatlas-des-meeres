import { ExcursionError } from './excursion-utils.mjs';
import { cleanTaxonomy, cleanObservationMetadata, cleanDescription } from './student-observation-utils.mjs';
// Nur Prüfkorrekturen: Anzeigenamen dürfen auch bei Gruppe/Familie/Gattung
// erhalten bleiben. Die bestehende Taxonomievalidierung prüft ALLE Eingabefelder
// bereits auf Länge, Steuerzeichen und HTML-Zeichen, verwirft sie jedoch bei
// den gröberen Bestimmungsstufen. Schüler-Eingaben bleiben unverändert.
export function cleanReviewTaxonomy(data) {
  const validated = cleanTaxonomy(data);
  if (validated.level === 'unbestimmt') return validated;
  return {
    ...validated,
    de: String(data.de ?? '').trim().normalize('NFC'),
    en: String(data.en ?? '').trim().normalize('NFC')
  };
}
export function revisionMatches(item, expected) {
  if (!Number.isInteger(expected) || expected < 1 || item.revision !== expected) {
    throw new ExcursionError('Beobachtung wurde zwischenzeitlich geändert. Bitte neu laden.', 409);
  }
}
export function effectiveObservation(item) {
  const review = item.review;
  const isReleased = review?.status === 'freigegeben';
  return {
    id:item.id, excursionId:item.excursionId, teamId:item.teamId, teamName:item.teamName,
    createdAt:item.createdAt, updatedAt:item.updatedAt, revision:item.revision,
    status:isReleased ? 'freigegeben' : item.status,
    taxonomy:isReleased ? review.taxonomy : item.taxonomy,
    place:isReleased ? review.place : (item.place || ''),
    description:isReleased ? review.description : (item.description || ''),
    reviewStatus:review?.status || 'offen',
    reviewedAt:review?.updatedAt || null,
    photoBytes:item.photoBytes
  };
}
export function publicReviewItem(item) {
  return {...effectiveObservation(item), original:{taxonomy:item.taxonomy,place:item.place||'',description:item.description||'',author:item.author||''},
    review:item.review || null};
}
export function reviewChange(item, action, data, reviewer, now = new Date().toISOString()) {
  revisionMatches(item, data.expectedRevision);
  const prior = item.review || null;
  if (action === 'review-save' && prior?.status === 'freigegeben') throw new ExcursionError('Freigabe vor Korrektur zurücknehmen.',409);
  if (action === 'review-approve' && prior?.status === 'freigegeben') throw new ExcursionError('Bereits freigegeben.',409);
  if (action === 'review-withdraw' && prior?.status !== 'freigegeben') throw new ExcursionError('Nur eine Freigabe kann zurückgenommen werden.',409);
  const history = Array.isArray(prior?.history) ? prior.history : [];
  if (history.length >= 150) throw new ExcursionError('Prüfverlauf voll: Archivierung durch Administration erforderlich.',409);
  let review;
  if (action === 'review-save') {
    if(!data.taxonomy || typeof data.taxonomy !== 'object' || Array.isArray(data.taxonomy)) throw new ExcursionError('Bestimmung fehlt.',400);
    const taxonomy = cleanReviewTaxonomy(data.taxonomy);
    const {place} = cleanObservationMetadata({place:data.place ?? item.place, author:''});
    review={status:'korrigiert',taxonomy,place,description:cleanDescription(data.description ?? item.description),
      note:cleanDescription(data.note),reviewer,updatedAt:now};
  } else if (action === 'review-approve') {
    review={status:'freigegeben',taxonomy:prior?.taxonomy || item.taxonomy,
      place:prior?.place ?? item.place ?? '',description:prior?.description ?? item.description ?? '',
      note:prior?.note||'',reviewer,updatedAt:now};
  } else if (action === 'review-withdraw') {
    review={...prior,status:'in_pruefung',reviewer,updatedAt:now};
  } else throw new ExcursionError('Unbekannte Prüfaktion.',400);
  const event={action,at:now,by:reviewer,revision:item.revision+1};
  return {...item,revision:item.revision+1,updatedAt:now,review:{...review,history:[...history,event]}};
}
