/* Farbatlas Students – Ausbaupaket 1: Exkursionsräume, Teams und QR/PIN-Anmeldung */
(() => {
  'use strict';
  const q = s => document.querySelector(s);
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const state = { excursions: [], current: null, teamToken: sessionStorage.getItem('farbatlasStudentTeamV1') || '' };
  const adminToken = () => sessionStorage.getItem('farbatlasAdminTokenV09') || '';
  const courseToken = () => sessionStorage.getItem('farbatlasCourseTokenV1') || '';
  const managerToken = () => adminToken() || courseToken();
  const isManager = () => Boolean(managerToken());
  const status = (message, error = false) => { const el = q('#excStatus'); if (el) { el.textContent = message; el.style.color = error ? '#a52c2c' : '#166346'; } };
  async function request(action, data = {}, token = managerToken()) {
    const response = await fetch('/api/excursions', { method: 'POST', headers: {
      'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {})
    }, body: JSON.stringify({ action, ...data }) });
    const body = await response.json();
    if (!response.ok) throw new Error(body.error || `HTTP ${response.status}`);
    return body;
  }
  function init() {
    if (!q('.access-stack') || q('#excToggle')) return;
    const joinParams = new URLSearchParams(window.location.search);
    const isJoin = joinParams.has('excursion') && joinParams.has('team');
    q('.access-stack').insertAdjacentHTML('afterbegin', `
      <button id="excToggle" class="access-toggle" style="background:#0b617e">🧭 Exkursion &amp; Teams</button>
      <section id="excPanel" class="access-panel hidden"><div class="access-card">
        <button id="excClose" class="btn">✕ Zuklappen</button><h3>Exkursionsverwaltung</h3>
        <p>Referenzatlas und Team-Arbeitsräume bleiben getrennt. Paket 1 verwaltet nur den Teamzugang.</p>
        <div id="excManager" hidden>
          <h4>Neuen Exkursionsraum anlegen</h4>
          <label class="exc-label">Exkursionsname <input id="excTitle" maxlength="80" placeholder="z. B. Meeresexkursion Pula"></label>
          <label class="exc-label">Vorhandener Referenzdatensatz <select id="excDataset"></select></label>
          <button id="excCreate" class="btn primary">Exkursion anlegen</button>
          <button id="excRefresh" class="btn">Exkursionen laden</button>
          <div id="excList" class="exc-grid"></div>
          <div id="excDetail" hidden>
            <h4 id="excDetailTitle"></h4>
            <label class="exc-label">Kurzer Teamname <input id="excTeamName" maxlength="24" placeholder="z. B. Seesterne"></label>
            <label class="exc-label">Mitglieder (eine Zeile: Vorname, Nachnamensinitiale) <textarea id="excMembers" rows="3" placeholder="Mia, K\nJonas, S"></textarea></label>
            <button id="excAddTeam" class="btn primary">Team mit 6-stelliger PIN anlegen</button>
            <div id="excTeams" class="exc-grid"></div>
          </div>
        </div>
        <div id="excJoin">
          <h4>Als Schülerteam anmelden</h4>
          <div id="excJoinContext"></div>
          <label class="exc-label">Exkursionskennung <input id="excJoinId" maxlength="12" autocomplete="off"></label>
          <label class="exc-label">Teamkennung <input id="excJoinTeam" maxlength="12" autocomplete="off"></label>
          <label class="exc-label">Team-PIN (6 Ziffern) <input id="excJoinPin" type="password" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" autocomplete="one-time-code"></label>
          <button id="excLogin" class="btn primary">Team anmelden</button>
          <button id="excLogout" class="btn">Team abmelden</button>
          <div id="excTeamSession"></div>
        </div>
        <div id="excStatus" role="status" aria-live="polite"></div>
      </div></section>
    `);
    const style = document.createElement('style');
    style.textContent = '.exc-label{display:block;font-weight:650;margin:9px 0}.exc-label input,.exc-label textarea,.exc-label select{display:block;width:100%;padding:10px;margin-top:4px;border:1px solid #a9cbd0;border-radius:8px;background:white}.exc-grid{display:grid;gap:9px;margin:12px 0}.exc-card{border:1px solid #b4d7dc;padding:12px;border-radius:11px;background:#f5fbfc;overflow-wrap:anywhere}.exc-card button{margin:5px 6px 0 0}.exc-code{display:grid;justify-content:center;gap:10px;margin-top:12px;text-align:center}.exc-code svg{max-width:100%;height:auto}.exc-link{overflow-wrap:anywhere}.exc-delete-dialog{max-width:min(36rem,calc(100% - 2rem));border:1px solid #a9cbd0;border-radius:12px;padding:20px}.exc-delete-dialog::backdrop{background:#102d38a8}.exc-delete-dialog form{display:grid;gap:12px}.exc-delete-dialog [data-delete-error]{color:#a52c2c;min-height:1.2em}.exc-delete-dialog button{padding:10px 14px}';
    document.head.appendChild(style);
    q('#excToggle').onclick = () => open(true);
    q('#excClose').onclick = () => open(false);
    q('#excRefresh').onclick = () => safe(loadList);
    q('#excCreate').onclick = event => safe(createExcursion, event.currentTarget);
    q('#excAddTeam').onclick = () => safe(addTeam);
    q('#excLogin').onclick = () => safe(login);
    q('#excLogout').onclick = () => { state.teamToken=''; sessionStorage.removeItem('farbatlasStudentTeamV1'); status('Team abgemeldet.'); renderSession(); };
    q('#excList').onclick = event => {
      const button = event.target.closest('[data-open-exc]');
      if (button) safe(() => openExcursion(button.dataset.openExc));
      const remove = event.target.closest('[data-delete-exc]');
      if (remove) safe(() => deleteExcursion(remove.dataset.deleteExc), remove);
    };
    q('#excTeams').onclick = event => {
      const qr = event.target.closest('[data-qr-team]');
      if (qr) showQr(qr.dataset.qrTeam);
      const reset = event.target.closest('[data-reset-team]');
      if (reset) safe(async () => {
        if (await window.FarbatlasDialogs.confirm('PIN neu erstellen? Der bisherige PIN und alle bestehenden Team-Sitzungen werden ungültig.')) {
          await resetPin(reset.dataset.resetTeam);
        }
      }, reset);
      const addMember = event.target.closest('[data-add-member]');
      if (addMember) safe(() => addMemberToTeam(addMember.dataset.addMember));
      const removeMember = event.target.closest('[data-remove-member]');
      if (removeMember) safe(() => removeMemberFromTeam(removeMember.dataset.removeMember, Number(removeMember.dataset.memberIndex)));
      const deleteTeamButton = event.target.closest('[data-delete-team]');
      if (deleteTeamButton) safe(() => deleteTeam(deleteTeamButton.dataset.deleteTeam));
    };
    q('#excJoinId').value = joinParams.get('excursion') || '';
    q('#excJoinTeam').value = joinParams.get('team') || '';
    if (isJoin) {
      open(true);
      safe(async () => { const r = await request('excursion-join-info', { excursionId: q('#excJoinId').value, teamId: q('#excJoinTeam').value }, '');
        q('#excJoinContext').textContent = `${r.title} – Team ${r.teamName}`; });
    }
    if (isManager()) safe(loadList);
    if (state.teamToken) safe(restoreSession);
  }
  function open(show) {
    q('#excPanel').classList.toggle('hidden', !show);
    q('#excManager').hidden = !isManager();
    if (show && isManager()) safe(loadList);
  }
  function safe(fn, button = null) {
    if (button?.disabled) return;
    if (button) button.disabled = true;
    Promise.resolve().then(fn).catch(error => status(error.message || String(error), true)).finally(() => {
      if (button?.isConnected) button.disabled = false;
    });
  }
  async function populateDatasets() {
    const select = q('#excDataset'), selectedName = select.value;
    select.replaceChildren();
    let datasets = [];
    if (adminToken()) {
      const response = await fetch('/api/farbatlas', { method:'POST', headers:{'content-type':'application/json', authorization:'Bearer '+adminToken()}, body:JSON.stringify({action:'list-datasets'}) });
      if (!response.ok) throw new Error('Datensatzliste nicht verfügbar.');
      datasets = (await response.json()).datasets || [];
    } else {
      const profile = JSON.parse(sessionStorage.getItem('farbatlasCourseProfileV1') || 'null');
      datasets = (profile?.datasets || []).map(name => ({ name }));
    }
    if (!datasets.length) {
      const option = document.createElement('option'); option.value = ''; option.textContent = 'Keine Referenzdatensätze verfügbar'; option.disabled = true; select.appendChild(option);
      q('#excCreate').disabled = true;
      return;
    }
    datasets.forEach(item => { const option = document.createElement('option'); option.value = item.name; option.textContent = item.name; select.appendChild(option); });
    select.value = datasets.some(item => item.name === selectedName) ? selectedName : datasets[0].name;
    q('#excCreate').disabled = false;
  }
  async function loadList() {
    if (!isManager()) { q('#excManager').hidden = true; return; }
    q('#excManager').hidden = false;
    await populateDatasets();
    const response = await request('excursion-list');
    state.excursions = response.excursions || [];
    renderExcursions();
    status(`${state.excursions.length} Exkursion(en).`);
  }
  function renderExcursions() {
    q('#excList').innerHTML = state.excursions.map(item => `<div class="exc-card"><strong>${esc(item.title)}</strong><br>${esc(item.datasetName)} · ${item.teamCount} Teams<br><button class="btn" data-open-exc="${esc(item.id)}">Teams verwalten</button><button class="btn" data-delete-exc="${esc(item.id)}">Exkursion löschen</button></div>`).join('') || '<p>Noch keine Exkursionen.</p>';
  }
  async function createExcursion() {
    const r = await request('excursion-create', { title: q('#excTitle').value, datasetName: q('#excDataset').value });
    await loadList(); await openExcursion(r.excursion.id);
    status('Exkursion wurde angelegt.');
  }
  async function openExcursion(id) {
    const response = await request('excursion-get', { excursionId: id });
    state.current = response.excursion;
    q('#excDetail').hidden = false;
    q('#excDetailTitle').textContent = state.current.title + ' – Teams';
    renderTeams();
  }
  function parseMembers() {
    return q('#excMembers').value.split('\n').map(row => row.trim()).filter(Boolean).map(line => {
      const parts = line.split(/[;,]/).map(v => v.trim());
      if (parts.length !== 2) throw new Error('Mitglieder als „Vorname, Anfangsbuchstabe“ zeilenweise eingeben.');
      return { firstName: parts[0], lastInitial: parts[1].replace(/\.$/, '') };
    });
  }
  async function addTeam() {
    const r = await request('excursion-team-add', { excursionId: state.current.id, name: q('#excTeamName').value, members: parseMembers() });
    const excursionId = state.current.id;
    await openExcursion(excursionId);
    // Teamdetails sind frisch vom Server; nur den lokalen Zähler synchronisieren.
    // Kein zweiter Listenaufruf: Die einmalig sichtbare neue PIN bleibt erhalten.
    const summary = state.excursions.find(item => item.id === excursionId);
    if (summary) {
      summary.teamCount = state.current.teamCount;
      renderExcursions();
    }
    q('#excTeamName').value = ''; q('#excMembers').value = '';
    showQr(r.team.id, r.pin);
    status('Team angelegt. PIN bitte sicher an die Gruppe weitergeben – sie wird nicht erneut angezeigt.');
  }
  function renderTeams() {
    q('#excTeams').innerHTML = state.current.teams.map(team => `<div class="exc-card"><strong>${esc(team.name)}</strong> (${team.members.length} Mitglieder)<br>${team.members.map((m,i)=>`<span>${esc(m.firstName)} ${esc(m.lastInitial)}. <button class="btn" data-remove-member="${esc(team.id)}" data-member-index="${i}" aria-label="${esc(m.firstName)} ${esc(m.lastInitial)}. entfernen">Entfernen</button></span>`).join('<br>')}<br><button class="btn" data-add-member="${esc(team.id)}">Mitglied hinzufügen</button><button class="btn" data-qr-team="${esc(team.id)}">QR-Code</button><button class="btn" data-reset-team="${esc(team.id)}">PIN neu vergeben</button><button class="btn" data-delete-team="${esc(team.id)}">Team löschen</button><div id="excQr-${esc(team.id)}"></div></div>`).join('') || '<p>Noch keine Teams.</p>';
  }
  function currentTeam(teamId) {
    const team = state.current?.teams.find(t => t.id === teamId);
    if (!team) throw new Error('Team nicht gefunden. Bitte Exkursion erneut laden.');
    return team;
  }
  async function membershipUpdated(action, teamId, data, message) {
    const excursionId = state.current.id;
    const result = await request(action, { excursionId, teamId, ...data });
    await openExcursion(excursionId);
    showQr(teamId, result.pin);
    status(message + ' Alte Team-PIN und sämtliche bisherigen Team-Sitzungen sind gesperrt. Die neue PIN wird nur jetzt angezeigt.');
  }
  async function addMemberToTeam(teamId) {
    const team = currentTeam(teamId);
    if (team.members.length >= 30) throw new Error('Das Team hat bereits 30 Mitglieder.');
    const firstName = await window.FarbatlasDialogs.prompt('Vorname des neuen Teammitglieds:');
    if (firstName === null) return;
    const lastInitial = await window.FarbatlasDialogs.prompt('Anfangsbuchstabe des Nachnamens:');
    if (lastInitial === null) return;
    if (!await window.FarbatlasDialogs.confirm('Mitglied hinzufügen? Dabei werden die bisherige Team-PIN und alle aktiven Team-Zugänge gesperrt. Die neue PIN muss an das Team verteilt werden.')) return;
    await membershipUpdated('excursion-team-member-add', teamId, {member:{firstName,lastInitial}}, 'Mitglied hinzugefügt.');
  }
  async function removeMemberFromTeam(teamId, index) {
    const team = currentTeam(teamId), member = team.members[index];
    if (!member) throw new Error('Mitglied nicht gefunden.');
    if (!await window.FarbatlasDialogs.confirm(`${member.firstName} ${member.lastInitial}. aus Team „${team.name}“ entfernen? Alle bisherigen Team-Zugänge und die Team-PIN werden gesperrt. Eine neue PIN wird erstellt.`)) return;
    await membershipUpdated('excursion-team-member-remove', teamId, {memberIndex:index,member}, 'Mitglied entfernt.');
  }
  async function deleteTeam(teamId) {
    const team = currentTeam(teamId);
    const name = await window.FarbatlasDialogs.prompt(`Team „${team.name}“ endgültig löschen? Alle Team-Zugänge werden gesperrt. Zur Bestätigung den Teamnamen exakt eingeben:`);
    if (name === null || name !== team.name) { if (name !== null) status('Löschvorgang abgebrochen: Teamname stimmt nicht überein.', true); return; }
    if (!await window.FarbatlasDialogs.confirm(`Team „${team.name}“ mit ${team.members.length} Mitgliedern löschen und alle zugehörigen Zugänge sperren?`)) return;
    const excursionId = state.current.id;
    await request('excursion-team-delete', {excursionId,teamId,confirmName:name,confirmDeletion:true});
    await openExcursion(excursionId);
    const summary = state.excursions.find(e => e.id === excursionId);
    if (summary) { summary.teamCount = state.current.teamCount; renderExcursions(); }
    status(`Team „${team.name}“ gelöscht. QR-Link, PIN und bestehende Team-Sitzungen sind ungültig.`);
  }
  async function deleteExcursion(excursionId) {
    const excursion = state.excursions.find(e => e.id === excursionId);
    if (!excursion) throw new Error('Exkursion nicht mehr in der Liste.');
    const title = await confirmExcursionDeletion(excursion);
    if (title === null) return;
    await request('excursion-delete', {excursionId,confirmTitle:title,confirmDeletion:true});
    if (state.current?.id === excursionId) { state.current = null; q('#excDetail').hidden = true; }
    await loadList();
    status(`Exkursion „${excursion.title}“ mit allen Teams gelöscht. Referenzdatensatz unverändert.`);
  }
  function confirmExcursionDeletion(excursion) {
    return new Promise(resolve => {
      const dialog = document.createElement('dialog');
      dialog.className = 'exc-delete-dialog';
      dialog.innerHTML = `<form method="dialog">
        <h3>Exkursion endgültig löschen?</h3>
        <p>„${esc(excursion.title)}“ und alle ${excursion.teamCount} Teams werden gelöscht. Team-Zugänge werden gesperrt; der Referenzdatensatz bleibt erhalten.</p>
        <label class="exc-label">Zum Bestätigen den Exkursionsnamen exakt eingeben
          <input required autocomplete="off" data-delete-title>
        </label>
        <p data-delete-error role="alert"></p>
        <div><button value="cancel">Abbrechen</button> <button value="confirm">Endgültig löschen</button></div>
      </form>`;
      const input = dialog.querySelector('[data-delete-title]');
      const error = dialog.querySelector('[data-delete-error]');
      let confirmedTitle = '';
      dialog.querySelector('form').addEventListener('submit', event => {
        if (event.submitter?.value !== 'confirm') return;
        if (input.value !== excursion.title) {
          event.preventDefault();
          error.textContent = 'Der eingegebene Exkursionsname stimmt nicht überein.';
          input.focus();
          return;
        }
        confirmedTitle = input.value;
      });
      dialog.addEventListener('close', () => {
        const confirmed = dialog.returnValue === 'confirm' ? confirmedTitle : null;
        dialog.remove();
        resolve(confirmed);
      }, { once: true });
      document.body.appendChild(dialog);
      dialog.showModal();
      input.focus();
    });
  }
  function showQr(teamId, pin = '') {
    const element = document.getElementById('excQr-'+teamId);
    if (!element) return;
    const url = new URL(window.location.pathname, window.location.origin);
    url.searchParams.set('excursion', state.current.id);
    url.searchParams.set('team', teamId);
    element.replaceChildren();
    const container = document.createElement('div'); container.className = 'exc-code';
    const graphic = document.createElement('div');
    graphic.innerHTML = window.FarbatlasQrSvg(url.toString());
    container.appendChild(graphic);
    const link = document.createElement('a'); link.className = 'exc-link'; link.href = url.toString(); link.textContent = 'Team-Anmeldelink öffnen / kopieren';
    container.appendChild(link);
    if (pin) { const p = document.createElement('strong'); p.textContent = 'Neue Team-PIN: '+pin+' (nur jetzt sichtbar)'; container.appendChild(p); }
    else { const note = document.createElement('small'); note.textContent = 'PIN getrennt mitteilen. Falls vergessen: PIN neu vergeben.'; container.appendChild(note); }
    element.appendChild(container);
  }
  async function resetPin(teamId) {
    const result = await request('excursion-team-reset-pin', { excursionId: state.current.id, teamId });
    await openExcursion(state.current.id);
    showQr(teamId, result.pin);
    status('Neue PIN erstellt; alte PIN und Team-Sitzungen ungültig.');
  }
  async function login() {
    const r = await request('excursion-team-login', { excursionId:q('#excJoinId').value, teamId:q('#excJoinTeam').value, pin:q('#excJoinPin').value }, '');
    state.teamToken = r.token;
    sessionStorage.setItem('farbatlasStudentTeamV1', r.token);
    q('#excJoinPin').value='';
    renderSession(r);
    status('Teamzugang aktiv. Beobachtungen und Uploads folgen mit Ausbaupaket 2.');
  }
  async function restoreSession() {
    try { const r = await request('excursion-team-session', {}, state.teamToken); renderSession(r); }
    catch (error) {
      state.teamToken = '';
      sessionStorage.removeItem('farbatlasStudentTeamV1');
      renderSession();
      status('Der bisherige Teamzugang ist nicht mehr gültig. Bitte mit aktueller PIN anmelden.', true);
    }
  }
  function renderSession(r = null) {
    q('#excTeamSession').textContent = state.teamToken && r ? `Angemeldet: ${r.team.name} · ${r.excursion.title}` : 'Kein Team angemeldet.';
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, {once:true}); else init();
})();
