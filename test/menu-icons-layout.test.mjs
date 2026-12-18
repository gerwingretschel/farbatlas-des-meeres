import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

const source = await fs.readFile(new URL('../menu-icons.js', import.meta.url), 'utf8');

test('menu icon labels cannot expand mobile page width', () => {
  assert.match(source, /\.top \.menu-icon::after\{[^}]*right:0/);
  assert.match(source, /@media\(max-width:900px\)\{\.top \.menu-icon::after\{display:none\}\}/);
  assert.match(source, /aria-label/);
});

test('student workspace menu icon opens its panel and becomes active', () => {
  assert.match(source, /studentButton\.id = 'studentWorkspaceBtn'/);
  assert.match(source, /insertAdjacentElement\('afterend', studentButton\)/);
  assert.match(source, /isVisible\('atlas'\) && isVisible\('studentPanel'\)/);
  assert.match(source, /if \(panel\.classList\.contains\('hidden'\)\) toggle\.click\(\)/);
});

test('header shows and refreshes role indicators for active sessions', () => {
  for (const [key, abbreviation] of [
    ['farbatlasAdminTokenV09', 'Ad'],
    ['farbatlasCourseTokenV1', 'Kl'],
    ['farbatlasStudentTeamV1', 'T'],
  ]) {
    assert.ok(source.includes(`['${key}', '${abbreviation}'`));
  }
  assert.match(source, /id = 'authIndicators'/);
  assert.match(source, /farbatlas:student-team-session/);
  assert.match(source, /new MutationObserver\(updateAuthIndicators\)/);
});

test('role indicators invoke the matching existing logout action', () => {
  assert.match(source, /admin: '#adminLogoutBtn'/);
  assert.match(source, /course: '#courseLogout'/);
  assert.match(source, /team: '#excLogout'/);
  assert.match(source, /badge\.addEventListener\('click', \(\) => document\.querySelector\(logoutButtons\[className\]\)\.click\(\)\)/);
});
