const PROFILE_VALUES = new Set(['heroui', 'salesoftech']);
const THEME_VALUES = new Set(['auto', 'dark', 'light']);
const activeOverlayOwners = new WeakMap();

function getOverlayOwners(targetDocument) {
  let owners = activeOverlayOwners.get(targetDocument);
  if (!owners) {
    owners = new Map();
    activeOverlayOwners.set(targetDocument, owners);
  }
  return owners;
}

function validateNamespace(namespace) {
  if (!/^salesoftech-[a-z0-9]+(?:-[a-z0-9]+)*$/.test(namespace)) {
    throw new Error(
      `HeroUI CRM adapter namespace must match salesoftech-<product-slug>; received ${JSON.stringify(namespace)}`,
    );
  }
  return namespace;
}

function createAmoCrmThemeSource(targetDocument = document) {
  const documentElement = targetDocument.documentElement;
  const read = () =>
    documentElement.getAttribute('data-color-scheme') === 'dark' ? 'dark' : 'light';
  return {
    read,
    subscribe(listener) {
      const MutationObserverConstructor = targetDocument.defaultView?.MutationObserver ?? MutationObserver;
      const observer = new MutationObserverConstructor(() => listener(read()));
      observer.observe(documentElement, {
        attributes: true,
        attributeFilter: ['data-color-scheme'],
      });
      return () => observer.disconnect();
    },
  };
}

function createCrmUiAdapter(options) {
  const namespace = validateNamespace(options.namespace);
  const targetDocument = options.document ?? document;
  const themeSource = options.themeSource ?? createAmoCrmThemeSource(targetDocument);
  const names = Object.freeze({
    rootClass: `${namespace}__heroui-root`,
    overlayClass: `${namespace}__heroui-overlay-root`,
    overlayId: `${namespace}-heroui-overlay-root`,
    profileAttribute: `data-${namespace}-profile`,
    themeAttribute: `data-${namespace}-theme`,
  });
  const roots = new Set();
  const rootReferences = new Map();
  const overlayOwner = Symbol(namespace);
  let overlayRoot = null;
  let profile = options.profile ?? 'heroui';
  let requestedTheme = options.theme ?? 'auto';
  let effectiveTheme = requestedTheme === 'auto' ? themeSource.read() : requestedTheme;
  let stopThemeSubscription = null;
  let destroyed = false;

  if (!PROFILE_VALUES.has(profile)) throw new Error(`Unsupported HeroUI profile: ${profile}`);
  if (!THEME_VALUES.has(requestedTheme)) throw new Error(`Unsupported HeroUI theme: ${requestedTheme}`);

  const applyAppearance = (root) => {
    root.classList.add(names.rootClass);
    root.setAttribute(names.profileAttribute, profile);
    root.setAttribute(names.themeAttribute, effectiveTheme);
    root.setAttribute('data-theme', effectiveTheme);
  };

  const applyAll = () => {
    for (const root of roots) applyAppearance(root);
  };

  const ensureAlive = () => {
    if (destroyed) throw new Error('HeroUI CRM adapter has already been destroyed.');
  };

  const attachRoot = (root) => {
    ensureAlive();
    rootReferences.set(root, (rootReferences.get(root) ?? 0) + 1);
    roots.add(root);
    applyAppearance(root);
    let detached = false;
    return () => {
      if (detached) return;
      detached = true;
      const remaining = (rootReferences.get(root) ?? 1) - 1;
      if (remaining > 0) {
        rootReferences.set(root, remaining);
        return;
      }
      rootReferences.delete(root);
      roots.delete(root);
      removeAppearance(root);
    };
  };

  const ensureOverlayRoot = () => {
    ensureAlive();
    if (overlayRoot !== null) return overlayRoot;
    const owners = getOverlayOwners(targetDocument);
    const activeOwner = owners.get(namespace);
    if (activeOwner && activeOwner !== overlayOwner) {
      throw new Error(`HeroUI CRM overlay already has an active adapter for ${namespace}.`);
    }
    const existing = targetDocument.getElementById(names.overlayId);
    if (existing) {
      throw new Error(`HeroUI CRM overlay id is already occupied: ${names.overlayId}.`);
    }
    const element = targetDocument.createElement('div');
    element.id = names.overlayId;
    element.classList.add(names.overlayClass);
    element.setAttribute(`data-${namespace}-mount`, 'overlay');
    element.addEventListener('keydown', stopEscapePropagation);
    targetDocument.body.append(element);
    overlayRoot = element;
    owners.set(namespace, overlayOwner);
    roots.add(element);
    applyAppearance(element);
    return element;
  };

  function stopEscapePropagation(event) {
    if (event.key === 'Escape') event.stopPropagation();
  }

  function removeAppearance(root) {
    root.classList.remove(names.rootClass);
    root.removeAttribute(names.profileAttribute);
    root.removeAttribute(names.themeAttribute);
    root.removeAttribute('data-theme');
  }

  const setProfile = (nextProfile) => {
    ensureAlive();
    if (!PROFILE_VALUES.has(nextProfile)) throw new Error(`Unsupported HeroUI profile: ${nextProfile}`);
    profile = nextProfile;
    applyAll();
  };

  const setTheme = (nextTheme) => {
    ensureAlive();
    if (!THEME_VALUES.has(nextTheme)) throw new Error(`Unsupported HeroUI theme: ${nextTheme}`);
    requestedTheme = nextTheme;
    effectiveTheme = requestedTheme === 'auto' ? themeSource.read() : requestedTheme;
    applyAll();
  };

  stopThemeSubscription = themeSource.subscribe((nextTheme) => {
    if (destroyed || requestedTheme !== 'auto') return;
    effectiveTheme = nextTheme === 'dark' ? 'dark' : 'light';
    applyAll();
  });

  const destroy = () => {
    if (destroyed) return;
    destroyed = true;
    stopThemeSubscription?.();
    stopThemeSubscription = null;
    for (const root of roots) removeAppearance(root);
    roots.clear();
    rootReferences.clear();
    if (overlayRoot) {
      const owners = getOverlayOwners(targetDocument);
      if (owners.get(namespace) === overlayOwner) owners.delete(namespace);
      overlayRoot.removeEventListener('keydown', stopEscapePropagation);
      overlayRoot.remove();
      overlayRoot = null;
    }
  };

  return Object.freeze({
    namespace,
    names,
    attachRoot,
    ensureOverlayRoot,
    getPortalContainer: ensureOverlayRoot,
    setProfile,
    setTheme,
    getAppearance: () => ({ profile, requestedTheme, effectiveTheme }),
    destroy,
  });
}

module.exports = {
  createAmoCrmThemeSource,
  createCrmUiAdapter,
};
