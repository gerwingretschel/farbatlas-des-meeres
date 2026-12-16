import crypto from 'node:crypto';

export class ExcursionError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}
export function validateId(value) {
  const id = String(value || '');
  if (!/^[a-zA-Z0-9_-]{12}$/.test(id)) throw new ExcursionError('Ungültige Kennung.');
  return id;
}
export function newId() { return crypto.randomBytes(9).toString('base64url'); }
export function cleanLabel(value, label, max = 60) {
  const text = String(value ?? '').normalize('NFC').trim().replace(/\s+/g, ' ');
  if (!text || text.length > max || /[\x00-\x1f\x7f<>]/.test(text)) {
    throw new ExcursionError(`${label}: 1 bis ${max} Zeichen, keine Steuer- oder HTML-Zeichen.`);
  }
  return text;
}
export function memberName(member) {
  if (typeof member?.name === 'string') return member.name;
  const firstName = String(member?.firstName ?? '').trim();
  const lastInitial = String(member?.lastInitial ?? '').trim();
  const suffix = lastInitial && /^\p{L}$/u.test(lastInitial)
    ? `${lastInitial.toLocaleUpperCase('de-DE')}.` : lastInitial;
  return [firstName, suffix].filter(Boolean).join(' ');
}
export function cleanMembers(members) {
  if (!Array.isArray(members) || members.length < 1 || members.length > 30) throw new ExcursionError('Bitte 1 bis 30 Teammitglieder eingeben.');
  return members.map((member) => {
    const name = cleanLabel(memberName(member), 'Mitgliedsname', 60);
    return { name };
  });
}
export function createPin() { return String(crypto.randomInt(0, 1000000)).padStart(6, '0'); }
export function hashPin(pin, salt = crypto.randomBytes(16).toString('hex')) {
  return { salt, pinHash: crypto.pbkdf2Sync(pin, salt, 210000, 32, 'sha256').toString('hex') };
}
export function verifyPin(pin, credentials) {
  if (!/^\d{6}$/.test(String(pin || '')) || !credentials?.salt || !credentials?.pinHash) return false;
  const candidate = Buffer.from(hashPin(pin, credentials.salt).pinHash, 'hex');
  const expected = Buffer.from(credentials.pinHash, 'hex');
  return expected.length === candidate.length && crypto.timingSafeEqual(expected, candidate);
}
export function publicTeam(team) {
  return { id: team.id, name: team.name, members: team.members, createdAt: team.createdAt, pinSet: Boolean(team.pinHash) };
}
export function publicExcursion(item, includeTeams = false) {
  return { id: item.id, title: item.title, datasetName: item.datasetName, createdAt: item.createdAt,
    teams: includeTeams ? item.teams.map(publicTeam) : undefined, teamCount: item.teams.length };
}
export function assertDatasetAssigned(actor, name) {
  if (actor.role === 'admin') return;
  if (actor.role !== 'courseLeader' || !(actor.user.datasets || []).some(
    (assigned) => assigned.normalize('NFC').trim().toLocaleLowerCase('de-DE') === name.normalize('NFC').trim().toLocaleLowerCase('de-DE')
  )) throw new ExcursionError('Datensatz nicht zugewiesen.', 403);
}
export function checkUniqueTeam(teams, name) {
  if (teams.some(t => t.name.toLocaleLowerCase('de-DE') === name.toLocaleLowerCase('de-DE'))) {
    throw new ExcursionError('Teamname ist in dieser Exkursion bereits vergeben.', 409);
  }
}
