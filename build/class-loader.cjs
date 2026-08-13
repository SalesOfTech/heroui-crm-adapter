const acorn = require('acorn');
const walk = require('acorn-walk');

const manifestCache = new Map();

function rewriteTokenList(value, allowedTokens, classMap) {
  return value.replace(/[^\s]+/g, (token) =>
    allowedTokens.has(token) && classMap[token] ? classMap[token] : token,
  );
}

function isPropertyKey(node, ancestors) {
  const parent = ancestors.at(-2);
  return parent?.type === 'Property' && parent.key === node && parent.computed !== true;
}

function isModuleSpecifier(node, ancestors) {
  const parent = ancestors.at(-2);
  return (
    (parent?.type === 'ImportDeclaration' ||
      parent?.type === 'ExportAllDeclaration' ||
      parent?.type === 'ExportNamedDeclaration') &&
    parent.source === node
  );
}

function isSemanticAttributeValue(node, ancestors) {
  const parent = ancestors.at(-2);
  if (parent?.type !== 'Property' || parent.value !== node || parent.computed === true) {
    return false;
  }
  const key = parent.key?.name ?? parent.key?.value;
  return typeof key === 'string' && (key === 'slot' || key.startsWith('data-') || key.startsWith('aria-'));
}

function applyEdits(source, edits) {
  let output = source;
  for (const edit of edits.sort((left, right) => right.start - left.start)) {
    output = `${output.slice(0, edit.start)}${edit.value}${output.slice(edit.end)}`;
  }
  return output;
}

module.exports = function heroUiCrmClassLoader(source) {
  const options = this.getOptions();
  const cacheKey = `${options.namespace}\0${options.projectRoot}`;
  let manifest = manifestCache.get(cacheKey);
  if (!manifest) {
    const { createClassManifest } = require('./manifest.cjs');
    manifest = createClassManifest(options);
    manifestCache.set(cacheKey, manifest);
  }

  const normalizedResource = this.resourcePath.replaceAll('\\', '/');
  const isStylesModule = normalizedResource.startsWith(manifest.stylesDist.replaceAll('\\', '/'));
  const isReactModule = normalizedResource.startsWith(manifest.reactDist.replaceAll('\\', '/'));
  if (!isStylesModule && !isReactModule) {
    return source;
  }

  const allowedTokens = new Set(
    isStylesModule
      ? [...manifest.styleRuntimeClasses, ...manifest.styleUtilityRuntimeClasses]
      : manifest.reactStaticClasses,
  );
  const ast = acorn.parse(source, {
    allowHashBang: true,
    ecmaVersion: 'latest',
    sourceType: 'module',
  });
  const edits = [];
  walk.ancestor(ast, {
    Literal(node, ancestors) {
      if (
        typeof node.value !== 'string' ||
        isPropertyKey(node, ancestors) ||
        isModuleSpecifier(node, ancestors) ||
        isSemanticAttributeValue(node, ancestors)
      ) {
        return;
      }
      const rewritten = rewriteTokenList(node.value, allowedTokens, manifest.classMap);
      if (rewritten !== node.value) {
        edits.push({ start: node.start, end: node.end, value: JSON.stringify(rewritten) });
      }
    },
    TemplateElement(node) {
      const rewritten = rewriteTokenList(node.value.raw, allowedTokens, manifest.classMap);
      if (rewritten !== node.value.raw) {
        edits.push({ start: node.start, end: node.end, value: rewritten });
      }
    },
  });
  return applyEdits(source, edits);
};

module.exports.rewriteTokenList = rewriteTokenList;
