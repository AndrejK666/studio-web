/**
 * Runtime environment for the portal.
 *
 * Resolution order: `window.__STUDIO_ENV__` (`/env.js`, written at container
 * start by docker/10-runtime-env.sh — the same image runs in every environment
 * without a rebuild — and served by the dev server for the stand it faces,
 * scripts/lib/stands.ts) wins over the build-time `VITE_*` variables, the
 * fallback for a build served without either. Both may be absent — callers
 * own defaults.
 */

export interface StudioRuntimeEnv {
  OIDC_ISSUER?: string;
  OIDC_CLIENT_ID?: string;
  DISCORD_URL?: string;
  /**
   * `"true"` where the realm brokers the Constructor IdP (alias
   * `constructor`): the deployment says so, because nothing the browser can
   * ask before sign-in lists a realm's brokers.
   */
  CONSTRUCTOR_SIGN_IN?: string;
  /** `"true"` where the realm brokers GitLab (alias `gitlab`), for the same reason. */
  GITLAB_SIGN_IN?: string;
  /** `"true"` where the realm brokers Google (alias `google`), for the same reason. */
  GOOGLE_SIGN_IN?: string;
  /** `"true"` where the realm brokers Microsoft (alias `microsoft`), for the same reason. */
  MICROSOFT_SIGN_IN?: string;
  /**
   * Apple: `"true"` where the realm brokers `apple`; `"soon"` shows the
   * button switched off with a Coming soon mark; anything else hides it.
   */
  APPLE_SIGN_IN?: string;
  /**
   * The installation's edition, as the backend's `STUDIO_EDITION`
   * (`studio`, `glasshouse`): it names the product in the top bar, the
   * sign-in screen and the browser tab.
   */
  EDITION?: string;
  /**
   * `"true"` where the backend opens an IDE only in Construct Browser
   * (`STUDIO_IDE_REQUIRES_CONSTRUCT`, `studio_session/device.rs`): the portal
   * then offers no Open IDE in another browser instead of failing on the click.
   */
  IDE_REQUIRES_CONSTRUCT?: string;
  /** `"true"` shows FrontX's developer panel in a production build (`STUDIO_DEV_OVERLAY`). */
  DEV_OVERLAY?: string;
  /**
   * The browser the installation opens an IDE in, by name
   * (`STUDIO_REQUIRED_BROWSER_NAME`, set by the edition's values): the IDE tab
   * names it to a browser that is not it. Unset: a neutral wording.
   */
  REQUIRED_BROWSER_NAME?: string;
  /**
   * Where that browser is downloaded from (`STUDIO_REQUIRED_BROWSER_DOWNLOAD_URL`,
   * or the deprecated `STUDIO_CONSTRUCT_DOWNLOAD_URL`). Unset: no download button.
   */
  REQUIRED_BROWSER_DOWNLOAD_URL?: string;
}

/** The product's name per edition; an edition with none is Constructor Studio. */
const PRODUCT_NAMES: Readonly<Record<string, string>> = {
  studio: 'Constructor Studio',
  glasshouse: 'Glasshouse',
};

/** The product's name for `edition`. */
export function productNameOf(edition: string | undefined): string {
  return PRODUCT_NAMES[(edition ?? '').trim().toLowerCase()] ?? PRODUCT_NAMES.studio;
}

declare global {
  interface Window {
    __STUDIO_ENV__?: StudioRuntimeEnv;
  }
}

function runtime(): StudioRuntimeEnv {
  return typeof window !== 'undefined' ? (window.__STUDIO_ENV__ ?? {}) : {};
}

export const env = {
  get oidcIssuer(): string | undefined {
    return runtime().OIDC_ISSUER || (import.meta.env.VITE_OIDC_ISSUER as string | undefined);
  },
  get oidcClientId(): string | undefined {
    return runtime().OIDC_CLIENT_ID || (import.meta.env.VITE_OIDC_CLIENT_ID as string | undefined);
  },
  get discordUrl(): string | undefined {
    return runtime().DISCORD_URL || (import.meta.env.VITE_DISCORD_URL as string | undefined);
  },
  /** Whether the sign-in screen offers Constructor. Off unless said, never guessed. */
  get constructorSignIn(): boolean {
    const raw =
      runtime().CONSTRUCTOR_SIGN_IN ??
      (import.meta.env.VITE_CONSTRUCTOR_SIGN_IN as string | undefined);
    return raw?.trim().toLowerCase() === 'true';
  },
  /** The installation's edition (`studio` unless said). */
  get edition(): string {
    return runtime().EDITION || (import.meta.env.VITE_EDITION as string | undefined) || 'studio';
  },
  /** The product's name: "Constructor Studio", or "Glasshouse" on that edition. */
  get productName(): string {
    return productNameOf(this.edition);
  },
  /** Whether a production build shows FrontX's developer panel. Off unless said. */
  get devOverlay(): boolean {
    return (runtime().DEV_OVERLAY ?? '').trim().toLowerCase() === 'true';
  },
  /** The name of the browser the installation opens an IDE in; `undefined` unless the installation says. */
  get requiredBrowserName(): string | undefined {
    const raw =
      runtime().REQUIRED_BROWSER_NAME ||
      (import.meta.env.VITE_REQUIRED_BROWSER_NAME as string | undefined);
    return raw?.trim() || undefined;
  },
  /** Where that browser is downloaded from; `undefined` unless the installation says. */
  get requiredBrowserDownloadUrl(): string | undefined {
    const raw =
      runtime().REQUIRED_BROWSER_DOWNLOAD_URL ||
      (import.meta.env.VITE_REQUIRED_BROWSER_DOWNLOAD_URL as string | undefined);
    return raw?.trim() || undefined;
  },
  /** Whether the backend opens an IDE only in Construct Browser. Off unless said. */
  get ideRequiresConstruct(): boolean {
    const raw =
      runtime().IDE_REQUIRES_CONSTRUCT ??
      (import.meta.env.VITE_IDE_REQUIRES_CONSTRUCT as string | undefined);
    return raw?.trim().toLowerCase() === 'true';
  },
  /** Whether the sign-in screen offers GitLab. Off unless said, never guessed. */
  get gitlabSignIn(): boolean {
    const raw =
      runtime().GITLAB_SIGN_IN ?? (import.meta.env.VITE_GITLAB_SIGN_IN as string | undefined);
    return raw?.trim().toLowerCase() === 'true';
  },
  /** Whether the sign-in screen offers Google. Off unless said, never guessed. */
  get googleSignIn(): boolean {
    const raw =
      runtime().GOOGLE_SIGN_IN ?? (import.meta.env.VITE_GOOGLE_SIGN_IN as string | undefined);
    return raw?.trim().toLowerCase() === 'true';
  },
  /** Whether the sign-in screen offers Microsoft. Off unless said, never guessed. */
  get microsoftSignIn(): boolean {
    const raw =
      runtime().MICROSOFT_SIGN_IN ??
      (import.meta.env.VITE_MICROSOFT_SIGN_IN as string | undefined);
    return raw?.trim().toLowerCase() === 'true';
  },
  /** Apple on the sign-in screen: offered, shown as coming soon, or absent. */
  get appleSignIn(): 'on' | 'soon' | 'off' {
    const raw = (
      runtime().APPLE_SIGN_IN ?? (import.meta.env.VITE_APPLE_SIGN_IN as string | undefined)
    )
      ?.trim()
      .toLowerCase();
    return raw === 'true' ? 'on' : raw === 'soon' ? 'soon' : 'off';
  },
};
