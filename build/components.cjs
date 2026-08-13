const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const acorn = require('acorn');
const postcss = require('postcss');
const selectorParser = require('postcss-selector-parser');
const ts = require('typescript');

const SOURCE_EXTENSIONS = new Set(['.js', '.jsx', '.mjs', '.cjs', '.ts', '.tsx', '.mts', '.cts']);
const IGNORED_DIRECTORIES = new Set([
  '.git',
  '.salesoftech-cache',
  'artifacts',
  'build',
  'coverage',
  'dist',
  'node_modules',
  'releases',
]);

function listSourceFiles(roots) {
  const files = [];
  const visit = (entryPath) => {
    if (!fs.existsSync(entryPath)) return;
    const stat = fs.statSync(entryPath);
    if (stat.isFile()) {
      if (SOURCE_EXTENSIONS.has(path.extname(entryPath)) && !entryPath.endsWith('.d.ts')) {
        files.push(path.resolve(entryPath));
      }
      return;
    }
    for (const entry of fs.readdirSync(entryPath, { withFileTypes: true })) {
      if (entry.isDirectory() && IGNORED_DIRECTORIES.has(entry.name)) continue;
      visit(path.join(entryPath, entry.name));
    }
  };
  for (const root of roots) visit(root);
  return [...new Set(files)].sort((left, right) => left.localeCompare(right));
}

function getExportName(specifier) {
  if (specifier.exported?.type === 'Identifier') return specifier.exported.name;
  if (specifier.exported?.type === 'Literal') return String(specifier.exported.value);
  return null;
}

function collectPackageExports(indexPath, componentPattern) {
  const source = fs.readFileSync(indexPath, 'utf8');
  const ast = acorn.parse(source, {
    allowHashBang: true,
    ecmaVersion: 'latest',
    sourceType: 'module',
  });
  const result = new Map();
  for (const statement of ast.body) {
    if (statement.type !== 'ExportNamedDeclaration' || !statement.source) continue;
    const moduleName = String(statement.source.value);
    const match = moduleName.match(componentPattern);
    for (const specifier of statement.specifiers) {
      const exportName = getExportName(specifier);
      if (exportName) result.set(exportName, match?.[1] ?? null);
    }
  }
  return result;
}

function createExportMap(manifest) {
  const reactExports = collectPackageExports(
    path.join(manifest.reactDist, 'index.js'),
    /^\.\/components\/([^/]+)\//,
  );
  const styleExports = collectPackageExports(
    path.join(manifest.stylesDist, 'index.js'),
    /^\.\/components\/([^/]+)\//,
  );
  for (const [name, component] of styleExports) {
    if (reactExports.has(name) && reactExports.get(name) === null && component) {
      reactExports.set(name, component);
    }
  }
  return reactExports;
}

function getModuleName(node) {
  return node && ts.isStringLiteralLike(node) ? node.text : null;
}

function componentFromSubpath(moduleName, availableComponents) {
  if (!moduleName.startsWith('@heroui/react/')) return null;
  const component = moduleName.slice('@heroui/react/'.length).split('/')[0];
  if (!availableComponents.has(component)) {
    throw new Error(`Unknown @heroui/react component subpath: ${moduleName}`);
  }
  return component;
}

function collectImportedComponents({ files, exportMap, availableComponents, allowOpaqueImports }) {
  const components = new Set();
  const opaqueImports = [];
  const importedExports = [];

  const addRootExport = (name, file) => {
    if (!exportMap.has(name)) {
      throw new Error(`Unknown @heroui/react export ${name} in ${file}`);
    }
    const component = exportMap.get(name);
    importedExports.push({ component, exportName: name, file });
    if (component) components.add(component);
  };

  for (const file of files) {
    const sourceText = fs.readFileSync(file, 'utf8');
    const sourceFile = ts.createSourceFile(
      file,
      sourceText,
      ts.ScriptTarget.Latest,
      true,
      file.endsWith('.tsx') || file.endsWith('.jsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
    );

    const visit = (node) => {
      if (ts.isImportDeclaration(node)) {
        const moduleName = getModuleName(node.moduleSpecifier);
        if (moduleName === '@heroui/react') {
          const clause = node.importClause;
          if (!clause || clause.isTypeOnly) return;
          if (clause.name) opaqueImports.push(`${file}: default import`);
          if (clause.namedBindings && ts.isNamespaceImport(clause.namedBindings)) {
            opaqueImports.push(`${file}: namespace import`);
          }
          if (clause.namedBindings && ts.isNamedImports(clause.namedBindings)) {
            for (const element of clause.namedBindings.elements) {
              if (!element.isTypeOnly) addRootExport((element.propertyName ?? element.name).text, file);
            }
          }
          return;
        }
        if (moduleName) {
          const component = componentFromSubpath(moduleName, availableComponents);
          if (component && !node.importClause?.isTypeOnly) components.add(component);
        }
      } else if (ts.isExportDeclaration(node)) {
        const moduleName = getModuleName(node.moduleSpecifier);
        if (moduleName === '@heroui/react') {
          if (node.isTypeOnly) return;
          if (!node.exportClause || ts.isNamespaceExport(node.exportClause)) {
            opaqueImports.push(`${file}: namespace re-export`);
          } else {
            for (const element of node.exportClause.elements) {
              if (!element.isTypeOnly) addRootExport((element.propertyName ?? element.name).text, file);
            }
          }
          return;
        }
        if (moduleName) {
          const component = componentFromSubpath(moduleName, availableComponents);
          if (component && !node.isTypeOnly) components.add(component);
        }
      } else if (ts.isCallExpression(node)) {
        const isRequire = ts.isIdentifier(node.expression) && node.expression.text === 'require';
        const isDynamicImport = node.expression.kind === ts.SyntaxKind.ImportKeyword;
        if ((isRequire || isDynamicImport) && node.arguments.length === 1) {
          const moduleName = getModuleName(node.arguments[0]);
          if (moduleName === '@heroui/react' || moduleName?.startsWith('@heroui/react/')) {
            opaqueImports.push(`${file}: ${isRequire ? 'require' : 'dynamic import'}(${moduleName})`);
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sourceFile);
  }

  if (opaqueImports.length && !allowOpaqueImports) {
    throw new Error(
      `HeroUI component auto-detection cannot resolve opaque imports:\n- ${opaqueImports.join('\n- ')}\n` +
        "Use named static imports or pass an explicit components array (or components: 'all' only for a catalog fixture).",
    );
  }
  return { components, importedExports, opaqueImports };
}

function resolveRelativeModule(importer, specifier) {
  if (!specifier.startsWith('.')) return null;
  const unresolved = path.resolve(path.dirname(importer), specifier);
  for (const candidate of [unresolved, `${unresolved}.js`, path.join(unresolved, 'index.js')]) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
  }
  return null;
}

function collectModuleSources(file) {
  const ast = acorn.parse(fs.readFileSync(file, 'utf8'), {
    allowHashBang: true,
    ecmaVersion: 'latest',
    sourceType: 'module',
  });
  const result = [];
  for (const statement of ast.body) {
    if (
      (statement.type === 'ImportDeclaration' ||
        statement.type === 'ExportNamedDeclaration' ||
        statement.type === 'ExportAllDeclaration') &&
      statement.source
    ) {
      result.push(String(statement.source.value));
    }
  }
  return result;
}

function addReactDependencyClosure(manifest, components) {
  const componentRoot = path.join(manifest.reactDist, 'components');
  const selected = new Set(components);
  const queue = [];
  const visitedFiles = new Set();
  for (const component of selected) {
    const entry = path.join(componentRoot, component, 'index.js');
    if (fs.existsSync(entry)) queue.push(entry);
  }
  while (queue.length) {
    const file = queue.shift();
    const resolvedFile = path.resolve(file);
    if (visitedFiles.has(resolvedFile)) continue;
    visitedFiles.add(resolvedFile);
    const relative = path.relative(componentRoot, resolvedFile);
    if (!relative.startsWith('..') && !path.isAbsolute(relative)) {
      const pathParts = relative.split(path.sep);
      const dependencyComponent = pathParts.length > 1 ? pathParts[0] : null;
      if (dependencyComponent) selected.add(dependencyComponent);
    }
    for (const specifier of collectModuleSources(resolvedFile)) {
      const dependency = resolveRelativeModule(resolvedFile, specifier);
      if (!dependency) continue;
      const relativeToReact = path.relative(manifest.reactDist, dependency);
      if (!relativeToReact.startsWith('..') && !path.isAbsolute(relativeToReact)) {
        queue.push(dependency);
      }
    }
  }
  return selected;
}

function collectComponentClassOwners(stylesDist) {
  const componentRoot = path.join(stylesDist, 'components');
  const owners = new Map();
  const files = fs
    .readdirSync(componentRoot, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.css') && entry.name !== 'index.css')
    .map((entry) => path.join(componentRoot, entry.name))
    .sort((left, right) => left.localeCompare(right));
  for (const file of files) {
    const component = path.basename(file, '.css');
    const root = postcss.parse(fs.readFileSync(file, 'utf8'), { from: file });
    root.walkRules((rule) => {
      if (rule.selector.includes('::view-transition')) return;
      selectorParser((selectors) => {
        selectors.walkClasses((classNode) => {
          if (!owners.has(classNode.value)) owners.set(classNode.value, new Set());
          owners.get(classNode.value).add(component);
        });
      }).processSync(rule.selector);
    });
  }
  return owners;
}

function addCssDependencyClosure(stylesDist, components, owners) {
  const selected = new Set(components);
  let changed = true;
  while (changed) {
    changed = false;
    for (const component of [...selected]) {
      const file = path.join(stylesDist, 'components', `${component}.css`);
      if (!fs.existsSync(file)) continue;
      const root = postcss.parse(fs.readFileSync(file, 'utf8'), { from: file });
      root.walkRules((rule) => {
        if (rule.selector.includes('::view-transition')) return;
        selectorParser((selectors) => {
          selectors.walkClasses((classNode) => {
            for (const owner of owners.get(classNode.value) ?? []) {
              if (!selected.has(owner)) {
                selected.add(owner);
                changed = true;
              }
            }
          });
        }).processSync(rule.selector);
      });
    }
  }
  return selected;
}

function normalizeRoots(projectRoot, sourceRoots) {
  const roots = sourceRoots ?? [path.join(projectRoot, 'src')];
  if (!Array.isArray(roots) || roots.length === 0 || roots.some((root) => typeof root !== 'string')) {
    throw new Error('sourceRoots must be a non-empty array of paths');
  }
  return roots.map((root) => path.resolve(projectRoot, root));
}

function resolveComponentSelection({ manifest, projectRoot, sourceRoots, components = 'auto' }) {
  const componentRoot = path.join(manifest.reactDist, 'components');
  const availableComponents = new Set(
    fs
      .readdirSync(componentRoot, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name),
  );
  const owners = collectComponentClassOwners(manifest.stylesDist);
  for (const ownerSet of owners.values()) {
    for (const owner of ownerSet) availableComponents.add(owner);
  }
  const allComponents = [...availableComponents].sort((left, right) => left.localeCompare(right));
  if (components === 'all') {
    return Object.freeze({
      namespace: manifest.namespace,
      mode: 'all',
      directComponents: Object.freeze(allComponents),
      components: Object.freeze(allComponents),
      sourceFiles: Object.freeze([]),
      componentClassOwners: owners,
    });
  }
  const explicit = Array.isArray(components);
  if (!explicit && components !== 'auto' && components !== undefined) {
    throw new Error("components must be 'auto', 'all', or an array of component slugs");
  }
  if (explicit) {
    for (const component of components) {
      if (typeof component !== 'string' || !availableComponents.has(component)) {
        throw new Error(`Unknown HeroUI component in components option: ${JSON.stringify(component)}`);
      }
    }
  }
  const roots = normalizeRoots(projectRoot, sourceRoots);
  const files = listSourceFiles(roots);
  if (!explicit && files.length === 0) {
    throw new Error(
      `HeroUI component auto-detection found no source files under: ${roots.join(', ')}. ` +
        'Pass sourceRoots or an explicit components array.',
    );
  }
  const discovered = collectImportedComponents({
    files,
    exportMap: createExportMap(manifest),
    availableComponents,
    allowOpaqueImports: explicit,
  });
  const direct = new Set(explicit ? components : discovered.components);
  let selected = addReactDependencyClosure(manifest, direct);
  selected = addCssDependencyClosure(manifest.stylesDist, selected, owners);
  if (explicit) {
    const missing = [...discovered.components].filter((component) => !selected.has(component));
    if (missing.length) {
      throw new Error(
        `Explicit HeroUI components list does not cover source imports: ${missing.sort().join(', ')}`,
      );
    }
  }
  return Object.freeze({
    namespace: manifest.namespace,
    mode: explicit ? 'explicit' : 'auto',
    directComponents: Object.freeze([...direct].sort()),
    components: Object.freeze([...selected].sort()),
    sourceFiles: Object.freeze(files),
    opaqueImports: Object.freeze(discovered.opaqueImports),
    componentClassOwners: owners,
  });
}

function filterSelectorForComponents(container, owners, selected, namespace) {
  const scopedPrefix = `${namespace}__heroui-`;
  for (const node of [...(container.nodes ?? [])]) {
    if (node.type === 'class') {
      const sourceClass = node.value.startsWith(scopedPrefix)
        ? node.value.slice(scopedPrefix.length)
        : node.value;
      const classOwners = owners.get(sourceClass);
      if (classOwners && ![...classOwners].some((owner) => selected.has(owner))) return false;
      continue;
    }
    if (node.type !== 'pseudo' || !node.nodes) continue;
    for (const nestedSelector of [...node.nodes]) {
      if (!filterSelectorForComponents(nestedSelector, owners, selected, namespace)) {
        nestedSelector.remove();
      }
    }
    if (node.nodes.length === 0) return false;
  }
  return true;
}

function removeEmptyConditionalAtRules(root) {
  let changed = true;
  const removable = new Set(['container', 'layer', 'media', 'starting-style', 'supports']);
  while (changed) {
    changed = false;
    root.walkAtRules((atRule) => {
      if (removable.has(atRule.name) && atRule.nodes && atRule.nodes.length === 0) {
        atRule.remove();
        changed = true;
      }
    });
  }
}

function createComponentPrunePlugin(selection) {
  const selected = new Set(selection.components);
  const owners = selection.componentClassOwners;
  return {
    postcssPlugin: 'salesoftech-heroui-component-prune',
    Rule(rule) {
      if (rule.parent?.type === 'atrule' && rule.parent.name === 'keyframes') return;
      if (rule.selector.includes('::view-transition')) return;
      rule.selector = selectorParser((selectors) => {
        for (const selector of [...selectors.nodes]) {
          if (!filterSelectorForComponents(selector, owners, selected, selection.namespace)) {
            selector.remove();
          }
        }
      }).processSync(rule.selector);
      if (!rule.selector.trim()) rule.remove();
    },
    OnceExit(root) {
      removeEmptyConditionalAtRules(root);
    },
  };
}

function writeSelectedVendorCss({ manifest, projectRoot, selection }) {
  if (selection.mode === 'all') return manifest.vendorCssPath;
  const source = fs.readFileSync(manifest.vendorCssPath, 'utf8');
  const result = postcss([createComponentPrunePlugin(selection)]).process(source, {
    from: manifest.vendorCssPath,
  });
  result.sync();
  const digest = crypto
    .createHash('sha256')
    .update(manifest.fingerprint)
    .update('\0')
    .update(selection.components.join('\0'))
    .digest('hex')
    .slice(0, 16);
  const cacheRoot = path.join(path.resolve(projectRoot), 'node_modules', '.cache', 'heroui-crm-adapter');
  const outputPath = path.join(cacheRoot, `vendor-${digest}.css`);
  fs.mkdirSync(cacheRoot, { recursive: true });
  if (!fs.existsSync(outputPath) || fs.readFileSync(outputPath, 'utf8') !== result.css) {
    fs.writeFileSync(outputPath, result.css.replaceAll('\r\n', '\n'), 'utf8');
  }
  return outputPath;
}

module.exports = {
  createComponentPrunePlugin,
  resolveComponentSelection,
  writeSelectedVendorCss,
};

