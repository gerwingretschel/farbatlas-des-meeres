(() => {
  const icons = {
    atlas: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M5 12c2.4-3.8 6.7-4.1 10-1.4l3-2.1v7l-3-2.1c-3.3 2.7-7.6 2.4-10-1.4Z"/><circle cx="8.5" cy="11.5" r=".55" fill="currentColor" stroke="none"/></svg>',
    learn: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m2 9 10-5 10 5-10 5L2 9Z"/><path d="M6 11v5c3.7 3 8.3 3 12 0v-5M22 9v6"/></svg>',
    help: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M9.6 9a2.5 2.5 0 1 1 4.7 1.2c-.8 1.1-2.3 1.2-2.3 3M12 17h.01"/></svg>',
    login: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.7-3.5 3-5.2 6.5-5.2s5.8 1.7 6.5 5.2M16 8h6m-2 0v3m-3-3v2"/></svg>',
    student: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="7" cy="7" r="3"/><path d="M1.5 20v-1a5.5 5.5 0 0 1 11 0v1M14 10l4 2.5 4-2.5v9l-4 2-4-2zM18 12.5V21"/></svg>'
  };

  const style = document.createElement('style');
  style.textContent = `
    .top .menu-icon{position:relative;width:46px;height:46px;padding:10px;display:grid;place-items:center;flex:0 0 auto;background:#ffffff18;color:#fff;border:1px solid #ffffff3b}
    .top .menu-icon svg{width:24px;height:24px}
    .top .menu-icon::after{content:attr(data-label);position:absolute;top:calc(100% + 8px);right:0;transform:translateY(-4px);max-width:calc(100vw - 36px);padding:7px 10px;border-radius:8px;background:#062d40;color:#fff;font-size:14px;font-weight:700;line-height:1.2;white-space:normal;box-shadow:0 4px 12px #0004;opacity:0;visibility:hidden;pointer-events:none;transition:opacity .15s,transform .15s,visibility .15s;z-index:20}
    .top .menu-icon:hover::after,.top .menu-icon:focus-visible::after{opacity:1;visibility:visible;transform:translateY(0)}
    @media(max-width:900px){.top .menu-icon::after{display:none}}
    .top .menu-icon[aria-current="page"]{background:#24bfd0;color:#062d40;border-color:#24bfd0}
    .top .menu-icon:focus-visible{outline:3px solid #24bfd0;outline-offset:2px}
    .auth-indicators{display:inline-flex;align-items:center;gap:5px;margin-right:4px}
    .auth-indicators[hidden]{display:none}
    .auth-indicator{display:grid;place-items:center;width:27px;height:27px;padding:0;border:1px solid #ffffff80;border-radius:50%;font:inherit;font-size:10px;font-weight:850;line-height:1;cursor:pointer}
    .auth-indicator.admin{background:#f2c14e;color:#062d40}
    .auth-indicator.course{background:#80c8ee;color:#062d40}
    .auth-indicator.team{background:#7bd6a4;color:#062d40}
    .auth-indicator:focus-visible{outline:2px solid #fff;outline-offset:2px}
    .page-scroll-top-wrap{display:flex;justify-content:center;margin:26px 0 8px}
    .page-scroll-top{position:relative;width:46px;height:46px;padding:10px;border:0;border-radius:50%;display:grid;place-items:center;background:#062d40;color:#fff;cursor:pointer}
    .page-scroll-top svg{width:24px;height:24px}
    .page-scroll-top::after{content:attr(data-label);position:absolute;left:50%;bottom:calc(100% + 8px);transform:translate(-50%,4px);padding:7px 10px;border-radius:8px;background:#062d40;color:#fff;font-size:14px;font-weight:700;line-height:1.2;white-space:nowrap;box-shadow:0 4px 12px #0004;opacity:0;visibility:hidden;pointer-events:none;transition:opacity .15s,transform .15s,visibility .15s;z-index:20}
    .page-scroll-top:hover::after,.page-scroll-top:focus-visible::after{opacity:1;visibility:visible;transform:translate(-50%,0)}
    .page-scroll-top:focus-visible{outline:3px solid #24bfd0;outline-offset:2px}
    .access-stack#login-section{scroll-margin-top:120px}
  `;
  document.head.append(style);

  function addPageTopButton(container, scrollTarget = window) {
    if (!container || container.querySelector(':scope > .page-scroll-top-wrap')) return;
    const wrapper = document.createElement('div');
    wrapper.className = 'page-scroll-top-wrap';
    wrapper.innerHTML = '<button class="page-scroll-top" type="button" data-label="Gehe zum Anfang der Seite" aria-label="Gehe zum Anfang der Seite"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5m-6 6 6-6 6 6M5 3h14"/></svg></button>';
    wrapper.querySelector('button').addEventListener('click', () => {
      scrollTarget.scrollTo({ top: 0, behavior: 'smooth' });
    });
    container.append(wrapper);
  }

  window.FarbatlasAddPageTopButton = addPageTopButton;

  function installPageTopButtons() {
    addPageTopButton(document.getElementById('atlas'));
    addPageTopButton(document.getElementById('learning'));
    const helpBody = document.getElementById('helpBody');
    if (helpBody) {
      const helpObserver = new MutationObserver(() => addPageTopButton(helpBody, helpBody));
      helpObserver.observe(helpBody, { childList: true });
      addPageTopButton(helpBody, helpBody);
    }
  }

  function updateActiveMenu() {
    const isVisible = (id) => {
      const section = document.getElementById(id);
      return section && !section.classList.contains('hidden');
    };
    const activeId = isVisible('helpModal')
      ? 'helpBtn'
      : isVisible('learningMaterials')
        ? 'learningMaterialsBtn'
        : isVisible('learning')
          ? 'learnBtn'
          : isVisible('atlas') && isVisible('studentPanel')
            ? 'studentWorkspaceBtn'
            : 'atlasBtn';
    document.querySelectorAll('.top .menu-icon').forEach((button) => {
      if (button.id === activeId) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    });
  }

  document.addEventListener('click', (event) => {
    if (!(event.target instanceof Element)) return;
    if (event.target.closest('.top a[href="#login-section"]')) {
      document.getElementById('atlas')?.classList.remove('hidden');
      document.getElementById('learning')?.classList.add('hidden');
      document.getElementById('learningMaterials')?.classList.add('hidden');
      document.getElementById('helpModal')?.classList.add('hidden');
      updateActiveMenu();
      return;
    }
    if (event.target.closest('.top .menu-icon, #studentToggle, #materialsClose, #exit, #home, #helpClose') || event.target.id === 'helpModal') {
      setTimeout(updateActiveMenu, 0);
    }
  }, true);
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') setTimeout(updateActiveMenu, 0);
  }, true);
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      updateActiveMenu();
      installPageTopButtons();
    }, { once: true });
  } else {
    updateActiveMenu();
    installPageTopButtons();
  }

  [
    ['#atlasBtn', 'Atlas', icons.atlas],
    ['#learnBtn', 'Lernmodus', icons.learn],
    ['#helpBtn', 'Anleitung', icons.help]
  ].forEach(([selector, label, icon]) => {
    const button = document.querySelector(selector);
    if (!button) return;
    button.classList.add('menu-icon');
    button.dataset.label = label;
    button.setAttribute('aria-label', label);
    button.innerHTML = icon;
  });

  const studentButton = document.createElement('button');
  studentButton.id = 'studentWorkspaceBtn';
  studentButton.type = 'button';
  studentButton.className = 'btn ghost menu-icon';
  studentButton.dataset.label = 'Schülerarbeitsplatz';
  studentButton.setAttribute('aria-label', 'Schülerarbeitsplatz');
  studentButton.innerHTML = icons.student;
  document.querySelector('#atlasBtn')?.insertAdjacentElement('afterend', studentButton);
  studentButton.addEventListener('click', () => {
    document.querySelector('#atlasBtn')?.click();
    document.querySelector('#learningMaterials')?.classList.add('hidden');
    document.querySelector('#helpModal')?.classList.add('hidden');
    window.setTimeout(() => {
      const panel = document.querySelector('#studentPanel');
      const toggle = document.querySelector('#studentToggle');
      if (!panel || !toggle) return;
      if (panel.classList.contains('hidden')) toggle.click();
      panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
      updateActiveMenu();
    }, 0);
  });

  const login = document.createElement('a');
  login.href = '#login-section';
  login.className = 'btn ghost menu-icon';
  login.dataset.label = 'Arbeitsbereiche';
  login.setAttribute('aria-label', 'Zum Kursleiter- und Adminlogin');
  login.innerHTML = icons.login;
  document.querySelector('.top')?.append(login);

  function installAuthIndicators() {
    const top = document.querySelector('.top');
    const brand = top?.querySelector('.brand');
    if (!top || !brand || document.querySelector('#authIndicators')) return;
    const indicators = document.createElement('span');
    indicators.id = 'authIndicators';
    indicators.className = 'auth-indicators';
    indicators.hidden = true;
    indicators.setAttribute('role', 'group');
    indicators.setAttribute('aria-live', 'polite');
    indicators.setAttribute('aria-label', 'Angemeldete Bereiche');
    brand.insertAdjacentElement('afterend', indicators);
    const logoutButtons = {
      admin: '#adminLogoutBtn',
      course: '#courseLogout',
      team: '#excLogout',
    };

    function updateAuthIndicators() {
      const active = [
        ['farbatlasAdminTokenV09', 'Ad', 'Administrator', 'admin'],
        ['farbatlasCourseTokenV1', 'Kl', 'Kursleitung', 'course'],
        ['farbatlasStudentTeamV1', 'T', 'Team', 'team'],
      ].filter(([key]) => Boolean(sessionStorage.getItem(key)));
      indicators.replaceChildren();
      for (const [, abbreviation, label, className] of active) {
        const badge = document.createElement('button');
        badge.type = 'button';
        badge.className = `auth-indicator ${className}`;
        badge.textContent = abbreviation;
        badge.title = `${label} angemeldet – zum Abmelden klicken`;
        badge.setAttribute('aria-label', `${label} angemeldet. Zum Abmelden klicken.`);
        badge.addEventListener('click', () => document.querySelector(logoutButtons[className]).click());
        indicators.append(badge);
      }
      indicators.hidden = active.length === 0;
      indicators.setAttribute('aria-label', active.length
        ? `Angemeldet: ${active.map(([, , label]) => label).join(', ')}`
        : 'Niemand angemeldet');
    }

    updateAuthIndicators();
    window.addEventListener('storage', updateAuthIndicators);
    window.addEventListener('farbatlas:student-team-session', updateAuthIndicators);
    new MutationObserver(updateAuthIndicators).observe(document.body, {
      attributes: true,
      attributeFilter: ['class'],
    });
  }
  installAuthIndicators();

  document.addEventListener('DOMContentLoaded', () => {
    const accessStack = document.querySelector('.access-stack');
    if (accessStack) accessStack.id = 'login-section';
  }, { once: true });

  document.addEventListener('click', (event) => {
    if (!(event.target instanceof Element)) return;
    const adminToggle = event.target.closest('#adminToggle');
    const courseToggle = event.target.closest('#courseToggle');
    const datasetToggle = event.target.closest('#datasetToggle');
    if (!adminToggle && !courseToggle && !datasetToggle) return;

    const panel = document.querySelector(adminToggle ? '#adminPanel' : courseToggle ? '#coursePanel' : '#datasetPanel');
    if (!panel) return;
    if (!panel.classList.contains('hidden')) {
      panel.classList.add('hidden');
      event.stopImmediatePropagation();
      return;
    }

    if (adminToggle) {
      document.querySelector('#adminPassword').value = '';
    }
    if (courseToggle) {
      document.querySelector('#courseUsername').value = '';
      document.querySelector('#coursePassword').value = '';
    }
  }, true);
})();
