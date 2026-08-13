import type { Plugin } from 'postcss';

export interface HeroUiCrmManifest {
  readonly namespace: string;
  readonly classMap: Readonly<Record<string, string>>;
  readonly cssClasses: readonly string[];
  readonly emittedCssClasses: readonly string[];
  readonly styleRuntimeClasses: readonly string[];
  readonly styleUtilityRuntimeClasses: readonly string[];
  readonly reactStaticClasses: readonly string[];
  readonly stylesDist: string;
  readonly reactDist: string;
  readonly fullVendorCssPath: string;
  readonly vendorCssPath: string;
  readonly fingerprint: string;
}

export type HeroUiCrmComponentMode = 'auto' | 'all' | readonly string[];

export interface HeroUiCrmComponentSelection {
  readonly namespace: string;
  readonly mode: 'auto' | 'explicit' | 'all';
  readonly directComponents: readonly string[];
  readonly components: readonly string[];
  readonly sourceFiles: readonly string[];
  readonly opaqueImports?: readonly string[];
}

export interface HeroUiCrmVerificationResult {
  readonly requiredCssClassCount: number;
  readonly observedCssClassCount: number;
  readonly keyframeCount: number;
}

export interface HeroUiCrmJavascriptRule {
  readonly test: RegExp;
  readonly include: readonly string[];
  readonly enforce: 'pre';
  readonly use: {
    readonly loader: string;
    readonly options: {
      readonly namespace: string;
      readonly projectRoot: string;
    };
  };
}

export interface HeroUiCrmBuild {
  readonly namespace: string;
  readonly manifest: HeroUiCrmManifest;
  readonly componentSelection: HeroUiCrmComponentSelection;
  readonly vendorCssPath: string;
  readonly vendorPostcssPlugins: readonly Plugin[];
  readonly localPostcssPlugins: readonly Plugin[];
  readonly javascriptRule: HeroUiCrmJavascriptRule;
  readonly resolveAlias: Readonly<Record<string, string>>;
  verifyCss(css: string): HeroUiCrmVerificationResult;
}

export const PLACEHOLDER_NAMESPACE: 'salesoftech-heroui-adapter-placeholder';

export function createHeroUiCrmBuild(options: {
  namespace: string;
  projectRoot: string;
  components?: HeroUiCrmComponentMode;
  sourceRoots?: readonly string[];
}): HeroUiCrmBuild;

export function createClassNamespacePlugin(manifest: HeroUiCrmManifest): Plugin;
export function createPlaceholderPlugin(namespace: string): Plugin;
export function createStabilizePlugin(namespace: string): Plugin;
export function createUnlayerPlugin(namespace: string): Plugin;
export function verifyCss(
  css: string,
  manifest: HeroUiCrmManifest,
): HeroUiCrmVerificationResult;
