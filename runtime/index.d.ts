export type CrmUiProfile = 'heroui' | 'salesoftech';
export type CrmUiTheme = 'light' | 'dark';
export type CrmUiThemePreference = 'auto' | CrmUiTheme;

export interface CrmUiThemeSource {
  read(): CrmUiTheme;
  subscribe(listener: (theme: CrmUiTheme) => void): () => void;
}

export interface CrmUiAdapter {
  readonly namespace: string;
  readonly names: {
    readonly rootClass: string;
    readonly overlayClass: string;
    readonly overlayId: string;
    readonly profileAttribute: string;
    readonly themeAttribute: string;
  };
  attachRoot(root: HTMLElement): () => void;
  ensureOverlayRoot(): HTMLElement;
  getPortalContainer(): HTMLElement;
  setProfile(profile: CrmUiProfile): void;
  setTheme(theme: CrmUiThemePreference): void;
  getAppearance(): {
    profile: CrmUiProfile;
    requestedTheme: CrmUiThemePreference;
    effectiveTheme: CrmUiTheme;
  };
  destroy(): void;
}

export function createAmoCrmThemeSource(document?: Document): CrmUiThemeSource;
export function createCrmUiAdapter(options: {
  namespace: string;
  document?: Document;
  themeSource?: CrmUiThemeSource;
  profile?: CrmUiProfile;
  theme?: CrmUiThemePreference;
}): CrmUiAdapter;

import type { ReactElement, ReactNode } from 'react';
