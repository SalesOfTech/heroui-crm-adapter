const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const acorn = require('acorn');
const postcss = require('postcss');
const selectorParser = require('postcss-selector-parser');

const SUPPORTED = Object.freeze({
  heroUiReact: '3.2.4',
  heroUiStyles: '3.2.4',
  fingerprint: 'E164B102DD3CECCC92CA0A4957C1B94A03E67F561304B6B1DB14FC74B91C173B',
  cssClasses: 595,
  emittedCssClasses: 585,
  styleRuntimeClasses: 593,
  styleUtilityRuntimeClasses: 11,
});

const RESERVED_THEME_CLASSES = new Set(['dark', 'default', 'light']);
const REACT_STATIC_CLASSES = Object.freeze([
  'badge-anchor',
  'calendar--day-view',
  'calendar--week-view',
  'pagination__link--nav',
  'range-calendar--day-view',
  'range-calendar--week-view',
  'range-calendar__cell-button',
  'table__resizable-container',
]);
const STYLE_UTILITY_EXPORTS = Object.freeze([
  'ariaDisabledClasses',
  'disabledClasses',
  'focusRingClasses',
]);
const STYLE_UTILITY_RUNTIME_CLASSES = Object.freeze([
  'aria-disabled:cursor-not-allowed',
  'aria-disabled:opacity-[var(--disabled-opacity)]',
  'aria-disabled:pointer-events-none',
  'disabled:cursor-not-allowed',
  'disabled:opacity-[var(--disabled-opacity)]',
  'disabled:pointer-events-none',
  'focus-visible:outline-none',
  'focus-visible:ring-2',
  'focus-visible:ring-focus',
  'focus-visible:ring-offset-2',
  'focus-visible:ring-offset-background',
]);

function validateNamespace(namespace) {
  if (!/^salesoftech-[a-z0-9]+(?:-[a-z0-9]+)*$/.test(namespace)) {
    throw new Error(
      `HeroUI CRM adapter namespace must match salesoftech-<product-slug>; received ${JSON.stringify(namespace)}`,
    );
  }
  return namespace;
}

function listFiles(root, predicate) {
  const result = [];
  const visit = (directory) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const fullPath = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        visit(fullPath);
      } else if (predicate(fullPath)) {
        result.push(fullPath);
      }
    }
  };
  visit(root);
  return result.sort((left, right) => left.localeCompare(right));
}

function resolvePackage(projectRoot, packageName) {
  const packageJsonPath = require.resolve(`${packageName}/package.json`, { paths: [projectRoot] });
  return {
    packageJsonPath,
    packageRoot: path.dirname(packageJsonPath),
    packageJson: JSON.parse(fs.readFileSync(packageJsonPath, 'utf8')),
  };
}

function computeFingerprint(stylesDist, reactDist, nodeModulesRoot) {
  const files = [
    ...listFiles(
      stylesDist,
      (file) => file.endsWith('.css') || file.endsWith('.js'),
    ),
    ...listFiles(reactDist, (file) => file.endsWith('.js')),
  ].sort((left, right) => left.localeCompare(right));
  const hash = crypto.createHash('sha256');
  for (const file of files) {
    hash.update(path.relative(nodeModulesRoot, file).replaceAll('\\', '/'));
    hash.update('\0');
    hash.update(fs.readFileSync(file));
    hash.update('\0');
  }
  return hash.digest('hex').toUpperCase();
}

function collectCssClasses(stylesDist) {
  const classes = new Set();
  const files = listFiles(
    stylesDist,
    (file) => file.endsWith('.css') && !file.endsWith('heroui.min.css'),
  );
  for (const file of files) {
    const root = postcss.parse(fs.readFileSync(file, 'utf8'), { from: file });
    root.walkRules((rule) => {
      try {
        selectorParser((selectors) => {
          selectors.walkClasses((classNode) => classes.add(classNode.value));
        }).processSync(rule.selector);
      } catch (error) {
        throw new Error(`Cannot parse HeroUI selector in ${file}: ${rule.selector}\n${error.message}`);
      }
    });
  }
  for (const reserved of RESERVED_THEME_CLASSES) {
    classes.delete(reserved);
  }
  return classes;
}

function collectStyleRuntimeClasses(stylesDist, cssClasses) {
  const runtimeClasses = new Set();
  const quotedString = /(["'])([^"'\\]*(?:\\.[^"'\\]*)*)\1/g;
  for (const file of listFiles(stylesDist, (candidate) => candidate.endsWith('.styles.js'))) {
    const source = fs.readFileSync(file, 'utf8');
    for (const match of source.matchAll(quotedString)) {
      for (const token of match[2].split(/\s+/)) {
        // styles.js содержит только конфигурации tailwind-variants. Большинство
        // runtime classes присутствуют в CSS, но 3.2.4 также выдаёт несколько
        // slot/variant tokens без собственного selector (например,
        // disclosure__heading). Они всё равно обязаны получить namespace,
        // иначе host CSS может зацепить реальный DOM.
        if (cssClasses.has(token) || /(?:__|--)/.test(token)) {
          runtimeClasses.add(token);
        }
      }
    }
  }
  return runtimeClasses;
}

function collectEmittedCssClasses(vendorCssPath) {
  const classes = new Set();
  const root = postcss.parse(fs.readFileSync(vendorCssPath, 'utf8'), {
    from: vendorCssPath,
  });
  root.walkRules((rule) => {
    if (rule.selector.includes('::view-transition-')) return;
    selectorParser((selectors) => {
      selectors.walkClasses((classNode) => classes.add(classNode.value));
    }).processSync(rule.selector);
  });
  for (const reserved of RESERVED_THEME_CLASSES) classes.delete(reserved);
  return classes;
}

function collectStyleUtilityRuntimeClasses(stylesDist, emittedCssClasses) {
  const utilityPath = path.join(stylesDist, 'utils', 'index.js');
  const ast = acorn.parse(fs.readFileSync(utilityPath, 'utf8'), {
    allowHashBang: true,
    ecmaVersion: 'latest',
    sourceType: 'module',
  });
  const requiredExports = new Set(STYLE_UTILITY_EXPORTS);
  const declarations = new Map();
  const exportedNames = new Set();

  for (const statement of ast.body) {
    if (statement.type === 'VariableDeclaration') {
      for (const declarator of statement.declarations) {
        if (declarator.id.type !== 'Identifier' || !requiredExports.has(declarator.id.name)) {
          continue;
        }
        if (declarator.init?.type !== 'Literal' || typeof declarator.init.value !== 'string') {
          throw new Error(
            `HeroUI style utility ${declarator.id.name} is no longer a static string in ${utilityPath}`,
          );
        }
        if (declarations.has(declarator.id.name)) {
          throw new Error(`Duplicate HeroUI style utility declaration: ${declarator.id.name}`);
        }
        declarations.set(declarator.id.name, declarator.init.value);
      }
    }
    if (statement.type === 'ExportNamedDeclaration' && statement.source === null) {
      for (const specifier of statement.specifiers) {
        if (
          specifier.type === 'ExportSpecifier' &&
          specifier.local.type === 'Identifier' &&
          specifier.exported.type === 'Identifier' &&
          requiredExports.has(specifier.exported.name)
        ) {
          if (specifier.local.name !== specifier.exported.name) {
            throw new Error(
              `HeroUI style utility export ${specifier.exported.name} was renamed from ${specifier.local.name}`,
            );
          }
          exportedNames.add(specifier.exported.name);
        }
      }
    }
  }

  const missingDeclarations = [...requiredExports].filter((name) => !declarations.has(name));
  const missingExports = [...requiredExports].filter((name) => !exportedNames.has(name));
  if (missingDeclarations.length || missingExports.length) {
    throw new Error(
      `HeroUI style utility contract drifted; missing declarations: ${missingDeclarations.join(', ') || 'none'}; missing exports: ${missingExports.join(', ') || 'none'}`,
    );
  }

  const runtimeClasses = new Set();
  for (const name of STYLE_UTILITY_EXPORTS) {
    for (const token of declarations.get(name).split(/\s+/).filter(Boolean)) {
      if (!emittedCssClasses.has(token)) {
        throw new Error(`HeroUI style utility ${name} emits a class absent from vendor CSS: ${token}`);
      }
      runtimeClasses.add(token);
    }
  }

  const actualClasses = [...runtimeClasses].sort((left, right) => left.localeCompare(right));
  const expectedClasses = [...STYLE_UTILITY_RUNTIME_CLASSES].sort((left, right) =>
    left.localeCompare(right),
  );
  if (
    actualClasses.length !== expectedClasses.length ||
    actualClasses.some((token, index) => token !== expectedClasses[index])
  ) {
    throw new Error(
      `HeroUI style utility class inventory drifted: ${actualClasses.join(', ')}; expected ${expectedClasses.join(', ')}`,
    );
  }
  return runtimeClasses;
}

function createClassManifest({ namespace, projectRoot }) {
  validateNamespace(namespace);
  const styles = resolvePackage(projectRoot, '@heroui/styles');
  const react = resolvePackage(projectRoot, '@heroui/react');
  if (styles.packageJson.version !== SUPPORTED.heroUiStyles) {
    throw new Error(
      `Unsupported @heroui/styles ${styles.packageJson.version}; expected ${SUPPORTED.heroUiStyles}`,
    );
  }
  if (react.packageJson.version !== SUPPORTED.heroUiReact) {
    throw new Error(
      `Unsupported @heroui/react ${react.packageJson.version}; expected ${SUPPORTED.heroUiReact}`,
    );
  }

  const stylesDist = path.join(styles.packageRoot, 'dist');
  const reactDist = path.join(react.packageRoot, 'dist');
  const vendorCssPath = path.join(stylesDist, 'heroui.min.css');
  const nodeModulesRoot = path.dirname(path.dirname(styles.packageRoot));
  const fingerprint = computeFingerprint(stylesDist, reactDist, nodeModulesRoot);
  if (fingerprint !== SUPPORTED.fingerprint) {
    throw new Error(
      `HeroUI upstream fingerprint drifted: ${fingerprint}; expected ${SUPPORTED.fingerprint}`,
    );
  }

  const cssClasses = collectCssClasses(stylesDist);
  if (cssClasses.size !== SUPPORTED.cssClasses) {
    throw new Error(
      `HeroUI CSS class coverage drifted: ${cssClasses.size}; expected ${SUPPORTED.cssClasses}`,
    );
  }
  const styleRuntimeClasses = collectStyleRuntimeClasses(stylesDist, cssClasses);
  if (styleRuntimeClasses.size !== SUPPORTED.styleRuntimeClasses) {
    throw new Error(
      `HeroUI runtime class coverage drifted: ${styleRuntimeClasses.size}; expected ${SUPPORTED.styleRuntimeClasses}`,
    );
  }
  for (const token of REACT_STATIC_CLASSES) {
    if (!cssClasses.has(token)) {
      throw new Error(`Pinned React runtime class is absent from HeroUI CSS: ${token}`);
    }
  }

  const emittedCssClasses = collectEmittedCssClasses(vendorCssPath);
  if (emittedCssClasses.size !== SUPPORTED.emittedCssClasses) {
    throw new Error(
      `HeroUI emitted CSS class coverage drifted: ${emittedCssClasses.size}; expected ${SUPPORTED.emittedCssClasses}`,
    );
  }
  const styleUtilityRuntimeClasses = collectStyleUtilityRuntimeClasses(
    stylesDist,
    emittedCssClasses,
  );
  if (styleUtilityRuntimeClasses.size !== SUPPORTED.styleUtilityRuntimeClasses) {
    throw new Error(
      `HeroUI style utility class coverage drifted: ${styleUtilityRuntimeClasses.size}; expected ${SUPPORTED.styleUtilityRuntimeClasses}`,
    );
  }

  const knownClasses = new Set([
    ...cssClasses,
    ...emittedCssClasses,
    ...styleRuntimeClasses,
    ...styleUtilityRuntimeClasses,
    ...REACT_STATIC_CLASSES,
  ]);
  const classMap = Object.fromEntries(
    [...knownClasses]
      .sort((left, right) => left.localeCompare(right))
      .map((token) => [token, `${namespace}__heroui-${token}`]),
  );
  return Object.freeze({
    namespace,
    classMap: Object.freeze(classMap),
    cssClasses: Object.freeze([...cssClasses].sort()),
    emittedCssClasses: Object.freeze([...emittedCssClasses].sort()),
    styleRuntimeClasses: Object.freeze([...styleRuntimeClasses].sort()),
    styleUtilityRuntimeClasses: Object.freeze([...styleUtilityRuntimeClasses].sort()),
    reactStaticClasses: REACT_STATIC_CLASSES,
    stylesDist,
    reactDist,
    vendorCssPath,
    fingerprint,
  });
}

module.exports = {
  REACT_STATIC_CLASSES,
  STYLE_UTILITY_EXPORTS,
  STYLE_UTILITY_RUNTIME_CLASSES,
  SUPPORTED,
  collectEmittedCssClasses,
  createClassManifest,
  validateNamespace,
};
