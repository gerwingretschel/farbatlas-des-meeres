// Ausbaupaket 4: Nur freigegebene Beobachtungen; kein Referenzatlas und keine Teammitglieder.
const text = value => String(value ?? '').normalize('NFC').trim();
const compare = (a, b) => a.localeCompare(b, 'de', {sensitivity:'base'});
const key = parts => parts.map(v=>text(v).toLocaleLowerCase('de-DE')).join('\u001f');
export function summarizeExcursion(excursion, observations, generatedAt = new Date().toISOString()) {
  const teams = (excursion.teams || []).map(team => ({id:team.id,name:team.name,observations:0,species:new Set(),genera:new Set(),groups:new Set()}));
  const byTeam = new Map(teams.map(team=>[team.id,team]));
  const speciesMap = new Map(), groupsMap = new Map();
  let released = 0, withoutSpecies = 0;
  for (const observation of observations) {
    if (observation?.deletedAt || observation?.review?.status !== 'freigegeben') continue;
    const team = byTeam.get(observation.teamId);
    if (!team) continue; // nie Daten aus fremden/gelöschten Teams mischen
    const t = observation.review.taxonomy || observation.taxonomy || {};
    released++;team.observations++;
    const group = text(t.group) || 'Unbestimmt';
    team.groups.add(key([group]));
    const groupEntry=groupsMap.get(key([group]))||{group,observations:0};
    groupEntry.observations++;groupsMap.set(key([group]),groupEntry);
    if ((t.level==='gattung'||t.level==='art') && text(t.genus)) team.genera.add(key([t.genus]));
    if (t.level !== 'art' || !text(t.genus) || !text(t.species)) {withoutSpecies++;continue;}
    const name = `${text(t.genus)} ${text(t.species)}`;
    const speciesKey=key([t.genus,t.species]);
    const row=speciesMap.get(speciesKey)||{name,group,genus:text(t.genus),species:text(t.species),observations:0,teamIds:new Set()};
    row.observations++;row.teamIds.add(team.id);speciesMap.set(speciesKey,row);
    team.species.add(speciesKey);
  }
  const species=[...speciesMap.values()].map(row=>({name:row.name,group:row.group,genus:row.genus,species:row.species,observations:row.observations,teams:row.teamIds.size})).sort((a,b)=>compare(a.group,b.group)||compare(a.name,b.name));
  const teamStats=teams.map(row=>({id:row.id,name:row.name,observations:row.observations,species:row.species.size,genera:row.genera.size,groups:row.groups.size})).sort((a,b)=>compare(a.name,b.name));
  const groups=[...groupsMap.values()].sort((a,b)=>compare(a.group,b.group));
  return {excursionId:excursion.id,excursionTitle:excursion.title,datasetName:excursion.datasetName,generatedAt,
    methodology:'Nur aktuell freigegebene Teambeobachtungen. Arten = eindeutige Gattung + Art; Funde ohne Artbestimmung separat. Mehrere Fotos derselben Art zählen einmal pro Team. Kein Ranking.',
    totalReleased:released,distinctSpecies:species.length,withoutSpecies,teams:teamStats,groups,species};
}
export function csvForSummary(summary) {
  const quote = value => '"'+String(value??'').replaceAll('"','""').replace(/^[=+\-@\t\r\n]/,'\'$&')+'"';
  const rows=[['Typ','Exkursion','Team','Organismengruppe','Gattung','Art','Beobachtungen','Artenzahl','Gattungen','Gruppen','Teams mit Art']];
  for (const team of summary.teams) rows.push(['Team',summary.excursionTitle,team.name,'','','',team.observations,team.species,team.genera,team.groups,'']);
  for (const group of summary.groups) rows.push(['Gruppe',summary.excursionTitle,'',group.group,'','',group.observations,'','','','']);
  for (const species of summary.species) rows.push(['Art',summary.excursionTitle,'',species.group,species.genus,species.species,species.observations,'','','',species.teams]);
  return '\ufeff'+rows.map(row=>row.map(quote).join(';')).join('\r\n')+'\r\n';
}
// PDF 1.4, Standard-Helvetica/WinAnsi: generiert ohne Netzwerk oder externe Bibliotheken.
const cp1252 = new Map([[0x20ac,128],[0x201a,130],[0x0192,131],[0x201e,132],[0x2026,133],[0x2020,134],[0x2021,135],[0x02c6,136],[0x2030,137],[0x0160,138],[0x2039,139],[0x0152,140],[0x017d,142],[0x2018,145],[0x2019,146],[0x201c,147],[0x201d,148],[0x2022,149],[0x2013,150],[0x2014,151],[0x02dc,152],[0x2122,153],[0x0161,154],[0x203a,155],[0x0153,156],[0x017e,158],[0x0178,159]]);
function encoded(s) {
  const bytes=[];
  for(const c of String(s)) {const n=c.codePointAt(0);bytes.push(n<=255?n:cp1252.get(n)??63);}
  return Buffer.from(bytes);
}
const escaped = value => encoded(value).toString('latin1').replaceAll('\\','\\\\').replaceAll('(','\\(').replaceAll(')','\\)');
export function pdfForSummary(summary) {
  const pages=[];let page=[],y=795;
  function newPage() {page=[];pages.push(page);y=795;line('Farbatlas des Meeres | Auswertungen',14,true);y-=13;}
  function line(value,size=10,bold=false) {
    if(y<54)newPage();
    // separate lange Zeilen, niemals außerhalb des rechten Seitenrandes zeichnen
    const max=Math.max(22,Math.floor(95*10/size));
    let str=String(value);while(str.length>max){const part=str.slice(0,max);write(part,size,bold);str=str.slice(max);}
    write(str,size,bold);
  }
  function write(value,size,bold) {page.push(`BT /${bold?'F2':'F1'} ${size} Tf 48 ${y} Td (${escaped(value)}) Tj ET`);y-=size+7;}
  newPage();line(summary.excursionTitle,16,true);line('Erstellt: '+summary.generatedAt.slice(0,16).replace('T',' ')+' UTC');
  line('Datensatz: '+summary.datasetName);y-=9;
  line('Freigegebene Funde: '+summary.totalReleased+' | Arten: '+summary.distinctSpecies+' | ohne Artbestimmung: '+summary.withoutSpecies,11,true);
  y-=10;line('Teamvergleich (alphabetisch, keine Rangliste)',12,true);
  for(const t of summary.teams)line(`${t.name}: ${t.observations} Funde, ${t.species} Arten, ${t.genera} Gattungen, ${t.groups} Gruppen`);
  y-=8;line('Organismengruppen',12,true);
  for(const g of summary.groups)line(`${g.group}: ${g.observations} Beobachtungen`);
  y-=8;line('Artenliste (eindeutige Gattung + Art)',12,true);
  if(!summary.species.length)line('Keine freigegebenen Artbestimmungen.');
  for(const s of summary.species)line(`${s.group} | ${s.name} | ${s.observations} Funde | ${s.teams} Teams`);
  y-=8;line('Methodik:',11,true);
  line(summary.methodology);
  const objects=[null,'<< /Type /Catalog /Pages 2 0 R >>',null,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>'];
  const kids=[];
  for(const lines of pages){
    const p=objects.length,c=p+1;kids.push(`${p} 0 R`);
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${c} 0 R >>`);
    const stream=Buffer.from(lines.join('\n'),'latin1');
    objects.push({stream});
  }
  objects[2]=`<< /Type /Pages /Count ${pages.length} /Kids [${kids.join(' ')}] >>`;
  const parts=[Buffer.from('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n','latin1')],offsets=[0];let size=parts[0].length;
  for(let i=1;i<objects.length;i++){
    offsets.push(size);const obj=objects[i];
    const bytes=typeof obj==='string'?Buffer.from(`${i} 0 obj\n${obj}\nendobj\n`,'latin1'):
      Buffer.concat([Buffer.from(`${i} 0 obj\n<< /Length ${obj.stream.length} >>\nstream\n`),obj.stream,Buffer.from('\nendstream\nendobj\n')]);
    parts.push(bytes);size+=bytes.length;
  }
  const xref=size;const trailer=`xref\n0 ${objects.length}\n0000000000 65535 f \n${offsets.slice(1).map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('')}trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  parts.push(Buffer.from(trailer));return Buffer.concat(parts);
}
