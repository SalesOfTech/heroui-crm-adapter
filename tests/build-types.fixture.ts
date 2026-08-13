import type { Plugin } from 'postcss';
import {
  createCrmUiAdapter,
  type CrmUiAdapter,
} from '@salesoftech/heroui-crm-adapter';
import {
  createHeroUiCrmBuild,
  type HeroUiCrmBuild,
  type HeroUiCrmManifest,
  type HeroUiCrmVerificationResult,
} from '@salesoftech/heroui-crm-adapter/build';

const build: HeroUiCrmBuild = createHeroUiCrmBuild({
  namespace: 'salesoftech-types-fixture',
  projectRoot: '.',
  components: 'all',
});
const manifest: HeroUiCrmManifest = build.manifest;
const vendorPlugin: Plugin | undefined = build.vendorPostcssPlugins[0];
const verification: HeroUiCrmVerificationResult = build.verifyCss('');
const runtimeAdapter: CrmUiAdapter = createCrmUiAdapter({
  namespace: 'salesoftech-types-fixture',
});

void manifest.styleUtilityRuntimeClasses;
void build.componentSelection.components;
void vendorPlugin;
void verification.requiredCssClassCount;
void runtimeAdapter.getPortalContainer;
