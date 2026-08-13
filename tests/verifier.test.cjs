const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const postcss = require('postcss');
const { createHeroUiCrmBuild } = require('../build/index.cjs');

const namespace = 'salesoftech-heroui-compat';
const projectRoot = path.resolve(__dirname, '..');
const build = createHeroUiCrmBuild({ namespace, projectRoot, components: 'all' });
const rootClass = `${namespace}__heroui-root`;

const vendorCssPromise = postcss(build.vendorPostcssPlugins)
  .process(fs.readFileSync(build.vendorCssPath, 'utf8'), { from: build.vendorCssPath })
  .then((result) => result.css);

test('verifier checks every comma-separated selector branch', async () => {
  const vendorCss = await vendorCssPromise;
  assert.throws(
    () => build.verifyCss(`${vendorCss}\n.${rootClass} .${namespace}__probe, body { color: red; }`),
    /(?:document|unscoped) selector\s+body/,
  );
  assert.throws(
    () =>
      build.verifyCss(
        `${vendorCss}\n.${rootClass} .${namespace}__probe, .foreign-widget { color: red; }`,
      ),
    /unscoped (?:class \.foreign-widget|selector \.foreign-widget)/,
  );
});

test('verifier rejects unresolved nesting and undeclared animation names', async () => {
  const vendorCss = await vendorCssPromise;
  assert.throws(
    () => build.verifyCss(`${vendorCss}\n.${rootClass} & .${namespace}__probe { color: red; }`),
    /unresolved nesting selector/,
  );
  assert.throws(
    () =>
      build.verifyCss(
        `${vendorCss}\n.${rootClass} .${namespace}__probe { animation: missing 1s linear; }`,
      ),
    /missing keyframe missing/,
  );
});

test('verifier rejects the legacy unscoped adapter viewport variable', async () => {
  const vendorCss = await vendorCssPromise;
  assert.throws(
    () =>
      build.verifyCss(
        `${vendorCss}\n.${rootClass} { --visual-viewport-height: 100vh; min-height: var(--visual-viewport-height); }`,
      ),
    /unscoped adapter custom property --visual-viewport-height/,
  );
});

test('verifier rejects duplicate keyframes and missing theme branches', async () => {
  const vendorCss = await vendorCssPromise;
  assert.throws(
    () =>
      build.verifyCss(
        `${vendorCss}\n@keyframes ${namespace}-heroui-spin { to { opacity: 1; } }`,
      ),
    /duplicate keyframe/,
  );
  assert.throws(
    () =>
      build.verifyCss(
        vendorCss.replace(/data-theme=(?:'dark'|"dark"|dark)/g, 'data-theme=night'),
      ),
    /missing dark theme selector/,
  );
});

test('vendor preflight roots never remain document descendants', async () => {
  const result = await postcss(build.vendorPostcssPlugins).process(
    'html, body, :root, :host { --probe: 1rem; }',
    { from: undefined },
  );
  assert.doesNotMatch(result.css, /\b(?:html|body)\b/);
  assert.doesNotMatch(result.css, new RegExp(`\\.${rootClass}\\s+(?:html|body)`));
  assert.equal((result.css.match(new RegExp(`\\.${rootClass}`, 'g')) ?? []).length, 4);
});
