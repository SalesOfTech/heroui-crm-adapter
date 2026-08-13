const fs = require('node:fs');
const path = require('node:path');
const postcss = require('postcss');
const prefixSelector = require('postcss-prefix-selector');
const selectorParser = require('postcss-selector-parser');
const valueParser = require('postcss-value-parser');
const {
  collectEmittedCssClasses,
  createClassManifest,
  validateNamespace,
} = require('./manifest.cjs');
const {
  createComponentPrunePlugin,
  resolveComponentSelection,
  writeSelectedVendorCss,
} = require('./components.cjs');

const PLACEHOLDER_NAMESPACE = 'salesoftech-heroui-adapter-placeholder';

function replaceRemWithPixels(value) {
  return value.replace(/(-?(?:\d*\.)?\d+)rem\b/g, (_match, rawValue) => {
    const pixels = Number(rawValue) * 16;
    return `${Number(pixels.toFixed(4))}px`;
  });
}

function replaceExactIdentifier(value, originalName, scopedName) {
  const escapedName = originalName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return value.replace(
    new RegExp(`(^|[^a-zA-Z0-9_-])${escapedName}(?=$|[^a-zA-Z0-9_-])`, 'g'),
    `$1${scopedName}`,
  );
}

function createUnlayerPlugin(namespace) {
  return {
    postcssPlugin: `${namespace}-heroui-unlayer`,
    Once(root) {
      for (;;) {
        const layers = [];
        root.walkAtRules('layer', (atRule) => layers.push(atRule));
        if (layers.length === 0) {
          return;
        }
        for (const atRule of layers.reverse()) {
          if (atRule.nodes?.length) {
            atRule.replaceWith(...atRule.nodes);
          } else {
            atRule.remove();
          }
        }
      }
    },
  };
}

function createStabilizePlugin(namespace) {
  const tailwindPrefix = `--${namespace}-tw-`;
  const keyframePrefix = `${namespace}-heroui-`;
  const scopeTailwindProperties = (value) =>
    value.replace(/--tw-([a-zA-Z0-9_-]+)/g, `${tailwindPrefix}$1`);
  const scopeVendorProperties = (value) =>
    scopeTailwindProperties(value).replace(
      /--visual-viewport-height\b/g,
      `--${namespace}-visual-viewport-height`,
    );

  return {
    postcssPlugin: `${namespace}-heroui-stabilize`,
    Once(root) {
      const keyframes = new Map();
      root.walkAtRules('keyframes', (atRule) => {
        const originalName = atRule.params.trim();
        keyframes.set(originalName, `${keyframePrefix}${originalName}`);
      });

      root.walkDecls((declaration) => {
        declaration.prop = scopeVendorProperties(declaration.prop);
        declaration.value = scopeVendorProperties(replaceRemWithPixels(declaration.value));
        if (
          declaration.prop === 'animation' ||
          declaration.prop === 'animation-name' ||
          declaration.prop.startsWith('--animate-')
        ) {
          for (const [originalName, scopedName] of keyframes) {
            declaration.value = replaceExactIdentifier(
              declaration.value,
              originalName,
              scopedName,
            );
          }
        }
        if (declaration.prop === 'view-transition-class') {
          declaration.value = `${namespace}-heroui-view-${declaration.value.trim()}`;
        }
      });

      const retainedKeyframes = new Map();
      root.walkAtRules((atRule) => {
        atRule.params = scopeVendorProperties(replaceRemWithPixels(atRule.params));
        if (atRule.name === 'keyframes') {
          atRule.params = keyframes.get(atRule.params) ?? atRule.params;
          retainedKeyframes.get(atRule.params)?.remove();
          retainedKeyframes.set(atRule.params, atRule);
        }
      });

      // Document-level View Transition pseudo-elements cannot be selector-scoped to
      // one widget. The adapter uses ordinary scoped Toast animation instead.
      root.walkRules((rule) => {
        if (rule.selector.includes('::view-transition')) {
          rule.remove();
        }
      });
    },
  };
}

function createClassNamespacePlugin(manifest) {
  return {
    postcssPlugin: `${manifest.namespace}-heroui-class-namespace`,
    Rule(rule) {
      rule.selector = selectorParser((selectors) => {
        selectors.walkClasses((classNode) => {
          if (classNode.value === 'dark' || classNode.value === 'light' || classNode.value === 'default') {
            classNode.replaceWith(
              selectorParser.attribute({
                attribute: 'data-theme',
                operator: '=',
                quoteMark: "'",
                value: classNode.value === 'dark' ? 'dark' : 'light',
              }),
            );
            return;
          }
          const replacement = manifest.classMap[classNode.value];
          if (replacement) {
            classNode.value = replacement;
          }
        });
      }).processSync(rule.selector);
    },
  };
}

function createPlaceholderPlugin(namespace) {
  return {
    postcssPlugin: `${namespace}-heroui-adapter-placeholders`,
    Once(root) {
      root.walkRules((rule) => {
        rule.selector = rule.selector.replaceAll(PLACEHOLDER_NAMESPACE, namespace);
      });
      root.walkDecls((declaration) => {
        declaration.prop = declaration.prop.replaceAll(PLACEHOLDER_NAMESPACE, namespace);
        declaration.value = declaration.value.replaceAll(PLACEHOLDER_NAMESPACE, namespace);
      });
      root.walkAtRules((atRule) => {
        atRule.params = atRule.params.replaceAll(PLACEHOLDER_NAMESPACE, namespace);
      });
    },
  };
}

function createVendorPrefixPlugin(namespace) {
  const rootClass = `${namespace}__heroui-root`;
  const prefix = `.${rootClass}`;
  return prefixSelector({
    prefix,
    transform(_prefix, selector, prefixedSelector) {
      if (/^(?::root|:host|html|body)(?=$|[\s.:#[])/.test(selector)) {
        return selector.replace(/^(?::root|:host|html|body)/, prefix);
      }
      const classTheme = selector.match(/^\.(dark|light|default)(?=$|[\s.:#[])/);
      if (classTheme) {
        const theme = classTheme[1] === 'default' ? 'light' : classTheme[1];
        return selector.replace(classTheme[0], `${prefix}[data-theme='${theme}']`);
      }
      const dataTheme = selector.match(/^\[data-theme=(?:"|')?(dark|light|default)(?:"|')?\]/);
      if (dataTheme) {
        const theme = dataTheme[1] === 'default' ? 'light' : dataTheme[1];
        return selector.replace(dataTheme[0], `${prefix}[data-theme='${theme}']`);
      }
      return prefixedSelector;
    },
  });
}

const ANIMATION_KEYWORDS = new Set([
  'alternate',
  'alternate-reverse',
  'auto',
  'backwards',
  'both',
  'ease',
  'ease-in',
  'ease-in-out',
  'ease-out',
  'forwards',
  'inherit',
  'initial',
  'infinite',
  'linear',
  'none',
  'normal',
  'paused',
  'revert',
  'revert-layer',
  'reverse',
  'running',
  'step-end',
  'step-start',
  'unset',
]);

function collectAnimationNames(value, isNameOnly) {
  const names = new Set();
  valueParser(value).walk((node) => {
    if (node.type !== 'word' && node.type !== 'string') return;
    const token = node.value.trim();
    if (!token || ANIMATION_KEYWORDS.has(token)) return;
    if (!isNameOnly && /^-?(?:\d*\.)?\d+(?:ms|s)?$/.test(token)) return;
    if (token.startsWith('--')) return;
    names.add(token);
  });
  return names;
}

function verifyCss(css, manifest) {
  const root = postcss.parse(css);
  const rootClass = `${manifest.namespace}__heroui-root`;
  const overlayClass = `${manifest.namespace}__heroui-overlay-root`;
  const mappedClasses = new Set(Object.values(manifest.classMap));
  const requiredVendorClasses = new Set(
    manifest.emittedCssClasses.map((className) => manifest.classMap[className]),
  );
  const observedMappedClasses = new Set();
  const declaredKeyframes = new Set();
  const referencedKeyframes = new Set();
  const observedThemes = new Set();
  const errors = [];

  if (/@layer\b/.test(css)) errors.push('unresolved @layer');
  if (/\b-?(?:\d*\.)?\d+rem\b/.test(css)) errors.push('unresolved rem');
  if (/--tw-[a-zA-Z0-9_-]+/.test(css)) errors.push('raw --tw-*');
  if (/--visual-viewport-height\b/.test(css)) {
    errors.push('unscoped adapter custom property --visual-viewport-height');
  }
  if (css.includes(PLACEHOLDER_NAMESPACE)) errors.push('adapter placeholder');

  root.walkAtRules('keyframes', (atRule) => {
    if (!atRule.params.startsWith(`${manifest.namespace}-`)) {
      errors.push(`unscoped keyframe ${atRule.params}`);
    }
    if (declaredKeyframes.has(atRule.params)) {
      errors.push(`duplicate keyframe ${atRule.params}`);
    }
    declaredKeyframes.add(atRule.params);
  });
  root.walkAtRules('property', (atRule) => {
    if (!atRule.params.startsWith(`--${manifest.namespace}-`)) {
      errors.push(`unscoped @property ${atRule.params}`);
    }
  });
  root.walkDecls((declaration) => {
    const isAnimationName = declaration.prop === 'animation-name';
    if (
      !isAnimationName &&
      declaration.prop !== 'animation' &&
      !declaration.prop.startsWith('--animate-')
    ) {
      return;
    }
    for (const name of collectAnimationNames(declaration.value, isAnimationName)) {
      referencedKeyframes.add(name);
    }
  });
  root.walkRules((rule) => {
    if (rule.parent?.type === 'atrule' && rule.parent.name === 'keyframes') return;
    if (rule.selector.includes('::view-transition')) {
      errors.push(`global view-transition selector ${rule.selector}`);
      return;
    }
    selectorParser((selectors) => {
      selectors.each((selector) => {
        let hasBoundary = false;
        selector.walkNesting(() => {
          errors.push(`unresolved nesting selector ${selector.toString()}`);
        });
        selector.walkTags((tagNode) => {
          if (tagNode.value === 'html' || tagNode.value === 'body') {
            errors.push(`document selector ${selector.toString()}`);
          }
        });
        selector.walkAttributes((attributeNode) => {
          if (attributeNode.attribute === 'data-theme') {
            const theme = attributeNode.value?.replace(/^['"]|['"]$/g, '');
            if (theme === 'light' || theme === 'dark') observedThemes.add(theme);
          }
        });
        selector.walkClasses((classNode) => {
          if (classNode.value === rootClass || classNode.value === overlayClass) {
            hasBoundary = true;
          }
          if (manifest.classMap[classNode.value]) {
            errors.push(`bare HeroUI class .${classNode.value}`);
          }
          if (mappedClasses.has(classNode.value)) {
            observedMappedClasses.add(classNode.value);
          } else if (
            classNode.value !== rootClass &&
            classNode.value !== overlayClass &&
            !classNode.value.startsWith(`${manifest.namespace}__`)
          ) {
            errors.push(`unscoped class .${classNode.value}`);
          }
        });
        if (!hasBoundary) errors.push(`unscoped selector ${selector.toString()}`);
      });
    }).processSync(rule.selector);
  });

  for (const name of referencedKeyframes) {
    if (!declaredKeyframes.has(name)) {
      errors.push(`missing keyframe ${name}`);
    }
  }
  for (const theme of ['light', 'dark']) {
    if (!observedThemes.has(theme)) errors.push(`missing ${theme} theme selector`);
  }

  const missingVendorClasses = [...requiredVendorClasses].filter(
    (className) => !observedMappedClasses.has(className),
  );
  if (missingVendorClasses.length) {
    errors.push(`missing emitted HeroUI classes: ${missingVendorClasses.join(', ')}`);
  }
  if (errors.length) {
    throw new Error(`HeroUI CRM CSS verification failed:\n- ${[...new Set(errors)].join('\n- ')}`);
  }
  return {
    requiredCssClassCount: requiredVendorClasses.size,
    observedCssClassCount: observedMappedClasses.size,
    keyframeCount: declaredKeyframes.size,
  };
}

function createHeroUiCrmBuild({
  namespace,
  projectRoot,
  components = 'auto',
  sourceRoots,
}) {
  validateNamespace(namespace);
  const fullManifest = createClassManifest({ namespace, projectRoot });
  const componentSelection = resolveComponentSelection({
    manifest: fullManifest,
    projectRoot,
    sourceRoots,
    components,
  });
  const vendorCssPath = writeSelectedVendorCss({
    manifest: fullManifest,
    projectRoot,
    selection: componentSelection,
  });
  const manifest = Object.freeze({
    ...fullManifest,
    emittedCssClasses: Object.freeze(
      [...collectEmittedCssClasses(vendorCssPath)].sort((left, right) => left.localeCompare(right)),
    ),
    fullVendorCssPath: fullManifest.vendorCssPath,
    vendorCssPath,
  });
  const loaderPath = path.join(__dirname, 'class-loader.cjs');
  const vendorPostcssPlugins = [
    createUnlayerPlugin(namespace),
    createStabilizePlugin(namespace),
    createClassNamespacePlugin(manifest),
    createVendorPrefixPlugin(namespace),
  ];
  const localPostcssPlugins = [
    createPlaceholderPlugin(namespace),
    createComponentPrunePlugin(componentSelection),
    createClassNamespacePlugin(manifest),
  ];

  return Object.freeze({
    namespace,
    manifest,
    componentSelection,
    vendorCssPath,
    vendorPostcssPlugins,
    localPostcssPlugins,
    javascriptRule: {
      test: /\.js$/,
      include: [manifest.stylesDist, manifest.reactDist],
      enforce: 'pre',
      use: {
        loader: loaderPath,
        options: { namespace, projectRoot },
      },
    },
    resolveAlias: {
      '@salesoftech/heroui-crm-adapter/vendor.css$': vendorCssPath,
    },
    verifyCss: (css) => verifyCss(css, manifest),
  });
}

module.exports = {
  PLACEHOLDER_NAMESPACE,
  createClassNamespacePlugin,
  createHeroUiCrmBuild,
  createPlaceholderPlugin,
  createStabilizePlugin,
  createUnlayerPlugin,
  verifyCss,
};
