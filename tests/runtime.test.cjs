const assert = require('node:assert/strict');
const test = require('node:test');
const { createCrmUiAdapter } = require('../runtime/index.js');

class FakeClassList {
  constructor() {
    this.values = new Set();
  }
  add(...values) {
    values.forEach((value) => this.values.add(value));
  }
  remove(...values) {
    values.forEach((value) => this.values.delete(value));
  }
  contains(value) {
    return this.values.has(value);
  }
}

class FakeElement {
  constructor(ownerDocument) {
    this.ownerDocument = ownerDocument;
    this.classList = new FakeClassList();
    this.attributes = new Map();
    this.listeners = new Map();
    this.id = '';
    this.removed = false;
  }
  setAttribute(name, value) {
    this.attributes.set(name, String(value));
  }
  getAttribute(name) {
    return this.attributes.get(name) ?? null;
  }
  removeAttribute(name) {
    this.attributes.delete(name);
  }
  addEventListener(name, listener) {
    this.listeners.set(name, listener);
  }
  removeEventListener(name) {
    this.listeners.delete(name);
  }
  remove() {
    this.removed = true;
    this.ownerDocument.elements.delete(this.id);
  }
}

function createFakeDocument() {
  const elements = new Map();
  const targetDocument = {
    elements,
    documentElement: null,
    body: {
      append(element) {
        elements.set(element.id, element);
      },
    },
    createElement() {
      return new FakeElement(targetDocument);
    },
    getElementById(id) {
      return elements.get(id) ?? null;
    },
  };
  targetDocument.documentElement = new FakeElement(targetDocument);
  return targetDocument;
}

test('adapter synchronizes profile/theme and cleans overlay idempotently', () => {
  const targetDocument = createFakeDocument();
  let listener = null;
  let stopped = false;
  const themeSource = {
    read: () => 'light',
    subscribe(nextListener) {
      listener = nextListener;
      return () => {
        stopped = true;
      };
    },
  };
  const adapter = createCrmUiAdapter({
    namespace: 'salesoftech-orders',
    document: targetDocument,
    themeSource,
  });
  const main = targetDocument.createElement('main');
  const detach = adapter.attachRoot(main);
  const overlay = adapter.ensureOverlayRoot();

  assert.equal(adapter.ensureOverlayRoot(), overlay);
  assert(main.classList.contains('salesoftech-orders__heroui-root'));
  assert(overlay.classList.contains('salesoftech-orders__heroui-overlay-root'));
  assert.equal(main.getAttribute('data-theme'), 'light');

  adapter.setProfile('salesoftech');
  listener('dark');
  assert.equal(main.getAttribute('data-salesoftech-orders-profile'), 'salesoftech');
  assert.equal(overlay.getAttribute('data-theme'), 'dark');

  detach();
  assert(!main.classList.contains('salesoftech-orders__heroui-root'));
  adapter.destroy();
  adapter.destroy();
  assert(stopped);
  assert(overlay.removed);
});

test('adapter reference-counts repeated main-root attachment', () => {
  const targetDocument = createFakeDocument();
  const themeSource = { read: () => 'light', subscribe: () => () => {} };
  const adapter = createCrmUiAdapter({
    namespace: 'salesoftech-repeat',
    document: targetDocument,
    themeSource,
  });
  const main = targetDocument.createElement('main');
  const detachFirst = adapter.attachRoot(main);
  const detachSecond = adapter.attachRoot(main);

  detachFirst();
  detachFirst();
  assert(main.classList.contains('salesoftech-repeat__heroui-root'));
  detachSecond();
  assert(!main.classList.contains('salesoftech-repeat__heroui-root'));
  adapter.destroy();
});

test('adapter rejects foreign and concurrently owned overlay roots', () => {
  const targetDocument = createFakeDocument();
  const themeSource = { read: () => 'light', subscribe: () => () => {} };
  const foreign = targetDocument.createElement('div');
  foreign.id = 'salesoftech-foreign-heroui-overlay-root';
  targetDocument.body.append(foreign);
  const foreignAdapter = createCrmUiAdapter({
    namespace: 'salesoftech-foreign',
    document: targetDocument,
    themeSource,
  });
  assert.throws(() => foreignAdapter.ensureOverlayRoot(), /overlay id is already occupied/);
  foreignAdapter.destroy();
  assert.equal(foreign.removed, false);

  const first = createCrmUiAdapter({
    namespace: 'salesoftech-shared',
    document: targetDocument,
    themeSource,
  });
  const second = createCrmUiAdapter({
    namespace: 'salesoftech-shared',
    document: targetDocument,
    themeSource,
  });
  const firstOverlay = first.ensureOverlayRoot();
  assert.throws(() => second.ensureOverlayRoot(), /already has an active adapter/);
  first.destroy();
  assert(firstOverlay.removed);
  const secondOverlay = second.ensureOverlayRoot();
  assert.notEqual(secondOverlay, firstOverlay);
  second.destroy();
});
