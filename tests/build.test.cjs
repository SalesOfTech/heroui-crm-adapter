const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const postcss = require('postcss');
const { createHeroUiCrmBuild } = require('../build/index.cjs');
const classLoader = require('../build/class-loader.cjs');

const projectRoot = path.resolve(__dirname, '..');
const namespace = 'salesoftech-heroui-compat';
const escapeRegExp = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

test('pinned HeroUI manifest has exhaustive stable coverage', () => {
  const build = createHeroUiCrmBuild({ namespace, projectRoot, components: 'all' });
  assert.equal(build.manifest.cssClasses.length, 595);
  assert.equal(build.manifest.emittedCssClasses.length, 585);
  assert.equal(build.manifest.styleRuntimeClasses.length, 593);
  assert.equal(build.manifest.styleUtilityRuntimeClasses.length, 11);
  assert.equal(build.manifest.reactStaticClasses.length, 8);
  assert.equal(
    build.manifest.fingerprint,
    'E164B102DD3CECCC92CA0A4957C1B94A03E67F561304B6B1DB14FC74B91C173B',
  );
  assert.equal(build.manifest.classMap.tabs, `${namespace}__heroui-tabs`);
  assert.equal(
    build.manifest.classMap.disclosure__heading,
    `${namespace}__heroui-disclosure__heading`,
  );
});

test('vendor CSS is fully scoped, stabilized and class-namespaced', async () => {
  const build = createHeroUiCrmBuild({ namespace, projectRoot, components: 'all' });
  const source = fs.readFileSync(build.vendorCssPath, 'utf8');
  const result = await postcss(build.vendorPostcssPlugins).process(source, {
    from: build.vendorCssPath,
  });
  assert.deepEqual(build.verifyCss(result.css), {
    requiredCssClassCount: 585,
    observedCssClassCount: 585,
    keyframeCount: 13,
  });
  assert.match(result.css, new RegExp(`${namespace}__heroui-tabs`));
  assert.doesNotMatch(result.css, /(^|[\s,{])\.tabs(?=[\s.:#,[{])/);
  assert.doesNotMatch(result.css, /--tw-/);
  assert.doesNotMatch(result.css, /\drem\b/);
  assert.doesNotMatch(result.css, /@layer\b/);
  assert.doesNotMatch(result.css, /::view-transition/);
});

test('adapter compatibility and Sales of Tech theme join the verified bundle', async () => {
  const build = createHeroUiCrmBuild({ namespace, projectRoot, components: 'all' });
  const vendor = await postcss(build.vendorPostcssPlugins).process(
    fs.readFileSync(build.vendorCssPath, 'utf8'),
    { from: build.vendorCssPath },
  );
  const localFiles = [
    path.resolve(__dirname, '../styles/compat.css'),
    path.resolve(__dirname, '../styles/salesoftech-theme.css'),
  ];
  const localResults = [];
  for (const file of localFiles) {
    localResults.push(
      await postcss(build.localPostcssPlugins).process(fs.readFileSync(file, 'utf8'), {
        from: file,
      }),
    );
  }
  const bundledCss = [vendor.css, ...localResults.map((result) => result.css)].join('\n');

  assert.deepEqual(build.verifyCss(bundledCss), {
    requiredCssClassCount: 585,
    observedCssClassCount: 588,
    keyframeCount: 14,
  });
  assert.match(bundledCss, new RegExp(`${namespace}__heroui-input-group__input`));
  assert.match(bundledCss, new RegExp(`data-${namespace}-profile=['"]salesoftech['"]`));
  assert.doesNotMatch(bundledCss, /salesoftech-heroui-adapter-placeholder/);
  assert.doesNotMatch(bundledCss, /--visual-viewport-height\b/);
  assert.match(
    bundledCss,
    new RegExp(`--${namespace}-visual-viewport-height:\\s*100(?:d)?vh`),
  );
  assert.match(bundledCss, /view-transition-name:\s*none\s*!important/);
});

test('runtime loader rewrites only pinned class tokens', () => {
  const stylesResource = path.join(
    projectRoot,
    'node_modules/@heroui/styles/dist/components/tabs/tabs.styles.js',
  );
  const reactResource = path.join(
    projectRoot,
    'node_modules/@heroui/react/dist/components/pagination/pagination.js',
  );
  const context = (resourcePath) => ({
    resourcePath,
    getOptions: () => ({ namespace, projectRoot }),
  });
  const stylesOutput = classLoader.call(
    context(stylesResource),
    'const value = "tabs tabs__panel"; const key = {"tabs":"unchanged-key"};',
  );
  assert.match(stylesOutput, new RegExp(`${namespace}__heroui-tabs__panel`));
  assert.match(stylesOutput, /{"tabs":"unchanged-key"}/);

  const reactOutput = classLoader.call(
    context(reactResource),
    'const nav = `${slot} pagination__link--nav`; const type = "button";',
  );
  assert.match(reactOutput, new RegExp(`${namespace}__heroui-pagination__link--nav`));
  assert.match(reactOutput, /const type = "button"/);

  const badgeResource = path.join(
    projectRoot,
    'node_modules/@heroui/react/dist/components/badge/badge.js',
  );
  const badgeOutput = classLoader.call(
    context(badgeResource),
    'const props = {className: cx("badge-anchor"), "data-slot": "badge-anchor"};',
  );
  assert.match(badgeOutput, new RegExp(`className: cx\\("${namespace}__heroui-badge-anchor"\\)`));
  assert.match(badgeOutput, /"data-slot": "badge-anchor"/);

  const utilityResource = path.join(
    projectRoot,
    'node_modules/@heroui/styles/dist/utils/index.js',
  );
  const utilityOutput = classLoader.call(
    context(utilityResource),
    fs.readFileSync(utilityResource, 'utf8'),
  );
  const build = createHeroUiCrmBuild({ namespace, projectRoot, components: 'all' });
  for (const token of build.manifest.styleUtilityRuntimeClasses) {
    assert.match(utilityOutput, new RegExp(escapeRegExp(build.manifest.classMap[token])));
    assert.doesNotMatch(
      utilityOutput,
      new RegExp(`(["'\\s])${escapeRegExp(token)}(?=["'\\s])`),
    );
  }

  const colorSwatchResource = path.join(
    projectRoot,
    'node_modules/@heroui/styles/dist/components/color-swatch-picker/color-swatch-picker.styles.js',
  );
  const colorSwatchOutput = classLoader.call(
    context(colorSwatchResource),
    fs.readFileSync(colorSwatchResource, 'utf8'),
  );
  assert.match(colorSwatchOutput, /layout:\s*"grid"/);
  assert.doesNotMatch(colorSwatchOutput, new RegExp(`${namespace}__heroui-grid`));
});

test('namespace validation fails closed', () => {
  assert.throws(
    () => createHeroUiCrmBuild({ namespace: 'sot-widget', projectRoot }),
    /salesoftech-<product-slug>/,
  );
});

test('auto mode detects named imports and emits a component CSS subset', async () => {
  const sourceRoot = path.resolve(__dirname, 'fixtures/auto');
  const build = createHeroUiCrmBuild({ namespace, projectRoot, sourceRoots: [sourceRoot] });
  assert.equal(build.componentSelection.mode, 'auto');
  assert.deepEqual(build.componentSelection.directComponents, ['button', 'select']);
  assert.ok(build.componentSelection.components.includes('button'));
  assert.ok(build.componentSelection.components.includes('select'));
  assert.ok(!build.componentSelection.components.includes('calendar'));
  assert.ok(fs.statSync(build.vendorCssPath).size < fs.statSync(build.manifest.fullVendorCssPath).size);

  const source = fs.readFileSync(build.vendorCssPath, 'utf8');
  const result = await postcss(build.vendorPostcssPlugins).process(source, {
    from: build.vendorCssPath,
  });
  const verification = build.verifyCss(result.css);
  assert.ok(verification.requiredCssClassCount < 585);
  assert.match(result.css, new RegExp(`${namespace}__heroui-button`));
  assert.match(result.css, new RegExp(`${namespace}__heroui-select`));
  assert.doesNotMatch(result.css, new RegExp(`${namespace}__heroui-calendar(?:[_{:.]|\\b)`));

  const themePath = path.resolve(__dirname, '../styles/salesoftech-theme.css');
  const theme = await postcss(build.localPostcssPlugins).process(
    fs.readFileSync(themePath, 'utf8'),
    { from: themePath },
  );
  assert.match(theme.css, new RegExp(`${namespace}__heroui-select__trigger`));
  assert.doesNotMatch(theme.css, new RegExp(`${namespace}__heroui-input-group(?:[_{:.]|\\b)`));
});

test('explicit mode verifies ordinary source imports and permits opaque imports', () => {
  const sourceRoot = path.resolve(__dirname, 'fixtures/opaque');
  const build = createHeroUiCrmBuild({
    namespace,
    projectRoot,
    sourceRoots: [sourceRoot],
    components: ['button'],
  });
  assert.equal(build.componentSelection.mode, 'explicit');
  assert.deepEqual(build.componentSelection.directComponents, ['button']);
  assert.equal(build.componentSelection.opaqueImports.length, 1);
});

test('auto mode fails closed for namespace imports', () => {
  const sourceRoot = path.resolve(__dirname, 'fixtures/opaque');
  assert.throws(
    () => createHeroUiCrmBuild({ namespace, projectRoot, sourceRoots: [sourceRoot] }),
    /cannot resolve opaque imports/,
  );
});

test('explicit mode fails when its list misses a statically imported component', () => {
  const sourceRoot = path.resolve(__dirname, 'fixtures/auto');
  assert.throws(
    () =>
      createHeroUiCrmBuild({
        namespace,
        projectRoot,
        sourceRoots: [sourceRoot],
        components: ['button'],
      }),
    /does not cover source imports: select/,
  );
});
