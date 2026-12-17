import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const script = fs.readFileSync(new URL('../atlas-menu-reset.js', import.meta.url), 'utf8');
const v10Client = fs.readFileSync(new URL('../v10-client.js', import.meta.url), 'utf8');

class MockClassList {
  constructor(...classes) {
    this.classes = new Set(classes);
  }
  add(...classes) {
    classes.forEach(value => this.classes.add(value));
  }
  contains(value) {
    return this.classes.has(value);
  }
}

class MockElement {
  constructor(...classes) {
    this.classList = new MockClassList(...classes);
    this.listeners = {};
    this.open = false;
  }
  addEventListener(type, listener) {
    this.listeners[type] = listener;
  }
}

function setup() {
  const atlas = new MockElement();
  const atlasButton = new MockElement();
  const importPanel = new MockElement();
  const panels = [new MockElement(), new MockElement('hidden')];
  const details = [new MockElement()];
  details[0].open = true;
  const observers = [];
  const elements = { '#atlas': atlas, '#atlasBtn': atlasButton, '#importPanel': importPanel };
  const document = {
    querySelector: selector => elements[selector] || null,
    querySelectorAll(selector) {
      if (selector === '.access-stack section:not(.hidden)') {
        return panels.filter(panel => !panel.classList.contains('hidden'));
      }
      if (selector === '.access-stack details[open]') {
        return details.filter(item => item.open);
      }
      return [];
    },
  };
  class TestMutationObserver {
    constructor(callback) {
      this.callback = callback;
      observers.push(this);
    }
    observe() {}
  }

  vm.runInNewContext(script, { document, MutationObserver: TestMutationObserver });
  return { atlas, atlasButton, importPanel, panels, details, observers };
}

test('clicking Atlas closes open menus and collapses import/export', () => {
  const { atlasButton, importPanel, panels, details } = setup();
  atlasButton.listeners.click();
  assert.ok(panels[0].classList.contains('hidden'));
  assert.ok(panels[1].classList.contains('hidden'));
  assert.ok(importPanel.classList.contains('collapsed'));
  assert.equal(details[0].open, false);
});

test('returning to the Atlas view closes any open menus', () => {
  const { atlas, panels, observers } = setup();
  atlas.classList.add('hidden');
  observers[0].callback();
  assert.equal(panels[0].classList.contains('hidden'), false);

  atlas.classList.classes.delete('hidden');
  observers[0].callback();
  assert.ok(panels[0].classList.contains('hidden'));
});

test('data saver panel sits after the menu stack and stays outside menu reset behavior', () => {
  assert.match(v10Client, /accessStack\.insertAdjacentElement\('afterend', speedPanel\)/);
  assert.match(script, /querySelectorAll\('\.access-stack section:not\(\.hidden\)'\)/);
});
