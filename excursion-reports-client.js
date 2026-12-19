/* Farbatlas des Meeres – Ausbaupaket 4: Auswertungen */
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const escapeHtml = value => String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const token = () => sessionStorage.getItem('farbatlasAdminTokenV09') || sessionStorage.getItem('farbatlasCourseTokenV1') || '';
  const studentToken = () => sessionStorage.getItem('farbatlasStudentTeamV1') || '';
  const state={excursions:[],selected:'',reports:[],summary:null};
  async function request(path,action,data={},credential=token()) {
    if(!credential)throw new Error('Bitte zuerst anmelden.');
    const response=await fetch(path,{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+credential},body:JSON.stringify({action,...data})});
    const result=await response.json();
    if(!response.ok)throw new Error(result.error||'Serverfehler '+response.status);
    return result;
  }
  const reports=(action,data={},credential)=>request('/api/excursion-reports',action,{excursionId:state.selected,...data},credential);
  const status=(message,bad=false)=>{if($('reportStatus')){$('reportStatus').textContent=message;$('reportStatus').style.color=bad?'#a82424':'#176646';}};
  async function safe(action){try{status('Bitte warten …');await action();}catch(error){status(error.message,true);}}
  function save(content,mime,name){
    const blob = content instanceof Blob?content:new Blob([content],{type:mime});
    const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;
    document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
  }
  function pdfBytes(base64){const binary=atob(base64),buffer=new Uint8Array(binary.length);for(let i=0;i<binary.length;i++)buffer[i]=binary.charCodeAt(i);return buffer;}
  function selectedId(){if(!state.selected)throw new Error('Bitte eine Exkursion auswählen.');return state.selected;}
  async function loadExcursions(){
    const credential=token()||studentToken();
    if(!credential)throw new Error('Bitte zuerst anmelden.');
    let rows=[];
    if(token())rows=(await request('/api/excursions','excursion-list',{},token())).excursions||[];
    else {const info=await request('/api/excursions','excursion-team-session',{},studentToken());rows=[info.excursion];}
    const old=state.selected;state.excursions=rows;state.selected=rows.find(e=>e.id===old)?.id||rows[0]?.id||'';
    const select=$('reportExcursion');select.replaceChildren();for(const e of rows){const option=document.createElement('option');option.value=e.id;option.textContent=e.title+' · '+(e.datasetName||'');select.append(option);}select.value=state.selected;
    state.summary=null;renderSummary();$('reportCharts').replaceChildren();state.reports=[];renderReports();
    status(rows.length+' Exkursion(en) verfügbar.');
  }
  function rows(items,head,fields){return items.map(row=>'<tr>'+fields.map((f,i)=>'<td data-label="'+escapeHtml(head[i])+'">'+escapeHtml(row[f])+'</td>').join('')+'</tr>').join('');}
  const table=(items,head,fields)=>'<div class="report-table-wrap"><table><thead><tr>'+head.map(h=>'<th scope="col">'+escapeHtml(h)+'</th>').join('')+'</tr></thead><tbody>'+rows(items,head,fields)+'</tbody></table></div>';
  function chart(groups){
    const max=Math.max(1,...groups.map(g=>g.observations));
    return '<div class="report-chart" role="img" aria-label="Balkendiagramm der freigegebenen Beobachtungen je Organismengruppe">'+groups.map(g=>`<div class="report-bar"><span>${escapeHtml(g.group)}</span><div style="--fill:${Math.round(100*g.observations/max)}%"><i></i></div><strong>${g.observations}</strong></div>`).join('')+'</div>';
  }
  function renderTeamCharts(data){
    const el=$('reportCharts');
    const charts=data.charts.map(chart=>{
      if(!Number.isFinite(chart.total)||chart.total<0||chart.segments.some(segment=>!/^#[0-9a-f]{6}$/i.test(segment.color)||!Number.isFinite(segment.value)||segment.value<0)||chart.segments.reduce((sum,segment)=>sum+segment.value,0)!==chart.total)throw new Error('Ungültige Diagrammdaten.');
      let position=0;
      const stops=chart.segments.filter(segment=>segment.value>0).map(segment=>{
        const start=position;position+=segment.value/chart.total*100;
        return `${segment.color} ${start}% ${position}%`;
      });
      const pie=chart.total?`conic-gradient(${stops.join(',')})`:'#e4f0f1';
      const legend=chart.segments.map(segment=>`<li><span class="report-pie-swatch" style="background:${escapeHtml(segment.color)}"></span><span>${escapeHtml(segment.name)}</span><strong>${segment.value}</strong></li>`).join('');
      return `<section class="report-pie-card"><h5>${escapeHtml(chart.title)}</h5><p>Summe über Teams: ${chart.total}</p><div class="report-pie" role="img" aria-label="${escapeHtml(chart.title)}: ${chart.total}" style="background:${pie}"></div>${chart.total?'':'<p>Keine Daten vorhanden.</p>'}<ul class="report-pie-legend">${legend}</ul></section>`;
    }).join('');
    el.innerHTML=`<h4>Teamdiagramme – ${escapeHtml(data.excursionTitle)}</h4><p class="report-method">${escapeHtml(data.methodology)}</p><div class="report-pies">${charts}</div>`;
  }
  function renderSummary(){
    const el=$('reportSummary');if(!el)return;
    const s=state.summary;if(!s){el.replaceChildren();return;}
    el.innerHTML=`<p><b>${escapeHtml(s.excursionTitle)}</b> · ${s.totalReleased} freigegebene Beobachtungen · ${s.distinctSpecies} Arten · ${s.withoutSpecies} ohne Artbestimmung</p>
      <h4>Teamvergleich (alphabetisch, keine Rangliste)</h4>${table(s.teams,['Team','Beobachtungen','Arten','Gattungen','Gruppen'],['name','observations','species','genera','groups'])}
      <h4>Organismengruppen</h4>${chart(s.groups)}${table(s.groups,['Gruppe','Beobachtungen'],['group','observations'])}
      <h4>Artenliste</h4>${table(s.species,['Gruppe','Gattung','Art','Funde','Teams'],['group','genus','species','observations','teams'])}
      <p class="report-method">${escapeHtml(s.methodology)}</p>`;
  }
  async function loadSummary(){
    const id=selectedId(),credential=token(),result=await reports('report-summary',{},credential);
    if(state.selected!==id||token()!==credential){status('Exkursion oder Anmeldung geändert; bitte erneut laden.');return;}
    state.summary=result.summary;renderSummary();renderTeamCharts(result.teamCharts);status('Auswertung aktualisiert.');
  }
  async function loadTeamCharts(){
    const id=selectedId(),credential=token()||studentToken(),result=await reports('report-team-charts',{},credential);
    if(state.selected!==id||(token()||studentToken())!==credential){status('Exkursion oder Anmeldung geändert; bitte erneut laden.');return;}
    renderTeamCharts(result.teamCharts);status('Teamdiagramme aktualisiert.');
  }
  async function exportCsv(){selectedId();const result=await reports('report-csv');save(result.data,'text/csv;charset=utf-8',result.filename);status('CSV erstellt.');}
  async function publish(){selectedId();const result=await reports('report-publish');await loadReports();status('PDF-Bericht im Exkursionsordner „Auswertungen“ gespeichert: '+result.report.title);}
  async function loadReports(){selectedId();const credential=token()||studentToken();state.reports=(await reports('report-list',{},credential)).reports||[];renderReports();status(state.reports.length+' Bericht(e) verfügbar.');}
  function renderReports(){
    const el=$('reportFiles');if(!el)return;el.replaceChildren();
    for(const row of state.reports){
      const wrap=document.createElement('div');wrap.className='report-file';
      const label=document.createElement('span');label.textContent=`${row.title} · ${row.observations} Funde / ${row.species} Arten`;
      const btn=document.createElement('button');btn.className='btn';btn.textContent='PDF herunterladen';btn.type='button';
      btn.onclick=()=>safe(async()=>{const result=await reports('report-download',{reportId:row.id},token()||studentToken());save(pdfBytes(result.data),'application/pdf',result.filename);status('PDF heruntergeladen.');});
      wrap.append(label,btn);el.append(wrap);
    }
    if(!state.reports.length)el.textContent='Noch keine veröffentlichten Berichte vorhanden.';
  }
  function init(){
    const stack=document.querySelector('.access-stack');if(!stack||$('reportToggle'))return;
    const toggle=document.createElement('button');toggle.id='reportToggle';toggle.type='button';toggle.className='access-toggle';toggle.textContent='📊 Auswertungen';toggle.style.background='#176b80';
    const panel=document.createElement('section');panel.id='reportPanel';panel.className='access-panel hidden';
    panel.innerHTML=`<div class="access-card report-workspace"><h3>Auswertungen – Exkursion</h3><p>Teamdiagramme aus freigegebenen Beobachtungen stehen allen angemeldeten Teams zur Verfügung. Kursleitung und Administration können zusätzlich Auswertungen und PDF-Berichte erstellen.</p>
      <div class="report-controls"><button id="reportLoadExc" class="btn" type="button">Exkursionen laden</button><label>Exkursion <select id="reportExcursion"></select></label><button id="reportLoadCharts" class="btn primary" type="button">Teamdiagramme laden</button><button id="reportLoad" class="btn primary" type="button">Auswertung laden</button><button id="reportCsv" class="btn" type="button">CSV (Admin)</button><button id="reportPublish" class="btn good" type="button">PDF veröffentlichen</button></div>
      <p id="reportStatus" role="status" aria-live="polite">Bitte anmelden und Exkursion laden.</p><div id="reportCharts"></div><div id="reportSummary"></div><h4>Auswertungen – PDF-Berichte</h4><button id="reportLoadFiles" class="btn" type="button">Berichte laden</button><div id="reportFiles"></div></div>`;
    stack.prepend(panel);stack.prepend(toggle);
    const style=document.createElement('style');style.textContent=`#reportPanel{min-width:0}.report-workspace{display:grid;grid-template-columns:minmax(0,1fr);gap:12px;min-width:0}.report-controls{display:flex;flex-wrap:wrap;gap:8px;align-items:end}.report-controls label{display:grid;gap:4px;flex:1 1 210px;min-width:0}.report-controls select{width:100%;padding:8px}.report-table-wrap{overflow-x:auto}.report-table-wrap table{border-collapse:collapse;width:100%;font-size:14px}.report-table-wrap th,.report-table-wrap td{padding:8px;border-bottom:1px solid #c9dfe1;text-align:left}.report-chart{display:grid;gap:7px}.report-bar{display:grid;grid-template-columns:minmax(70px,130px) minmax(0,1fr) 34px;align-items:center;gap:8px;font-size:13px}.report-bar div{height:17px;background:#e4f0f1;border-radius:4px}.report-bar i{display:block;background:#168d9a;width:var(--fill);height:100%;border-radius:4px}.report-file{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;border-bottom:1px solid #d2e3e4;padding:8px}.report-method{font-size:12px;color:#466}
    .report-pies{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,240px),1fr));gap:12px;margin-top:12px}.report-pie-card{min-width:0;padding:14px;background:#fff;border-radius:12px}.report-pie-card h5{font-size:16px;margin:0 0 6px}.report-pie-card p{margin:0 0 8px;font-size:13px}.report-pie{width:140px;height:140px;border-radius:50%;margin:12px auto}.report-pie-legend{list-style:none;padding:0;margin:0;display:grid;gap:5px}.report-pie-legend li{display:grid;grid-template-columns:12px minmax(0,1fr) auto;align-items:center;gap:8px;font-size:14px;overflow-wrap:anywhere}.report-pie-swatch{width:12px;height:12px;border-radius:3px}
    @media (max-width:600px) and (orientation:portrait){
      body:has(#atlas:not(.hidden) #reportPanel:not(.hidden)) header{padding:8px 12px}
      body:has(#atlas:not(.hidden) #reportPanel:not(.hidden)) .top{gap:6px}
      body:has(#atlas:not(.hidden) #reportPanel:not(.hidden)) .brand b{font-size:17px}
      body:has(#atlas:not(.hidden) #reportPanel:not(.hidden)) .brand small{font-size:12px}
      body:has(#atlas:not(.hidden) #reportPanel:not(.hidden)) .top .menu-icon{width:44px;height:44px}
      #reportPanel{padding:10px}
      .report-workspace{padding:12px;gap:10px}
      .report-workspace h3,.report-workspace p{margin:0}
      .report-controls label{flex-basis:100%}
      .report-controls .btn{flex:1 1 auto}
      #reportSummary{min-width:0;overflow-wrap:anywhere}
      #reportSummary h4{margin:18px 0 8px}
      .report-table-wrap{overflow:visible}
      .report-table-wrap table,.report-table-wrap tbody{display:block}
      .report-table-wrap thead{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
      .report-table-wrap tr{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin-bottom:8px;padding:10px;background:#fff;border-radius:10px}
      .report-table-wrap td{min-width:0;padding:0;border:0;overflow-wrap:anywhere}
      .report-table-wrap td:first-child{grid-column:1/-1;font-weight:700}
      .report-table-wrap td::before{content:attr(data-label);display:block;color:#466;font-size:12px;font-weight:400}
      .report-bar{grid-template-columns:minmax(0,90px) minmax(0,1fr) 24px}
      .report-bar span{overflow-wrap:anywhere}
    }`;document.head.append(style);
    toggle.onclick=()=>panel.classList.toggle('hidden');$('reportLoadExc').onclick=()=>safe(loadExcursions);
    $('reportLoad').onclick=()=>safe(loadSummary);$('reportLoadCharts').onclick=()=>safe(loadTeamCharts);$('reportCsv').onclick=()=>safe(exportCsv);
    $('reportPublish').onclick=()=>safe(publish);$('reportLoadFiles').onclick=()=>safe(loadReports);
    $('reportExcursion').onchange=()=>{state.selected=$('reportExcursion').value;state.summary=null;state.reports=[];renderSummary();$('reportCharts').replaceChildren();renderReports();};
    function roleUi(){const isTeam=Boolean(studentToken())&&!token();$('reportLoad').hidden=isTeam;$('reportCsv').hidden=isTeam;$('reportPublish').hidden=isTeam;if(isTeam){state.summary=null;renderSummary();}if(!token()&&!studentToken())$('reportCharts').replaceChildren();}
    toggle.addEventListener('click',roleUi);window.addEventListener('farbatlas:student-team-session',roleUi);roleUi();
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init,{once:true});else init();
})();
