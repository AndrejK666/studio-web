/**
 * Sign-in screen — the prototype's front door, carried over (ADR-0069).
 *
 * One centred column on a dark field: the mark, the headline, and a panel
 * with e-mail and password on the left and GitHub on the right. The password
 * goes from here to the IdP's token endpoint (`login({ type: 'password' })`);
 * whatever that grant cannot finish continues on the IdP's own page with the
 * e-mail filled in. GitHub goes through Keycloak with `kc_idp_hint`, so no
 * Keycloak page is drawn on the way. Constructor (the IdP behind Constructor
 * Research, keycloak/CONSTRUCTOR_SSO.md) goes the same way beside it, but only
 * where the deployment says its realm brokers it (`env.constructorSignIn`):
 * a hint naming a broker the realm does not have ends on a Keycloak error page.
 * GitLab (gitlab.com or a self-hosted one, keycloak/GITLAB_SSO.md) follows the
 * same rule (`env.gitlabSignIn`).
 *
 * Lives in the light DOM with its own stylesheet: the art is literal colours
 * for the dark field in both themes (see LoginScreen.css).
 *
 * The collapsed developer path accepts a static token for the backend's
 * static-auth profiles and validates it against /me first. It exists only in
 * dev builds — Vite eliminates the branch from production bundles.
 */

import React, { useState } from 'react';
import { useFrontX } from '@gears-frontx/react';
import type { AuthLoginInput } from '@gears-frontx/auth';
import { ACCOUNTS_API_BASE_URL } from '@constructor-studio/mfe-shared';
import { env } from '@/app/config/env';
import { useShellText } from '@/app/i18n/shellTranslations';
import { keycloakOidcProvider, PasswordRejectedError } from './keycloakOidcProvider';
import './LoginScreen.css';

const PRODUCT_MARK = '/constructor-symbol.svg';

export interface LoginScreenProps {
  sessionExpired?: boolean;
  initialError?: string;
}

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

const GitHubGlyph: React.FC = () => (
  <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true">
    <path d="M12 .5A11.5 11.5 0 0 0 .5 12a11.5 11.5 0 0 0 7.9 10.9c.6.1.8-.2.8-.5v-2c-3.2.7-3.9-1.4-3.9-1.4-.5-1.3-1.3-1.7-1.3-1.7-1-.7.1-.7.1-.7 1.2.1 1.8 1.2 1.8 1.2 1 1.8 2.7 1.3 3.4 1 .1-.8.4-1.3.7-1.6-2.6-.3-5.3-1.3-5.3-5.7 0-1.3.4-2.3 1.2-3.1-.1-.3-.5-1.5.1-3.1 0 0 1-.3 3.2 1.2a11 11 0 0 1 5.8 0C19.3 4.7 20.3 5 20.3 5c.6 1.6.2 2.8.1 3.1.8.8 1.2 1.8 1.2 3.1 0 4.4-2.7 5.4-5.3 5.7.4.4.8 1.1.8 2.2v3.2c0 .3.2.6.8.5A11.5 11.5 0 0 0 23.5 12 11.5 11.5 0 0 0 12 .5z" />
  </svg>
);

/** GitLab's tanuki, in the button's text colour like the GitHub mark. */
const GitLabGlyph: React.FC = () => (
  <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true">
    <path d="m23.6 9.6-.03-.09-3.3-8.6a.86.86 0 0 0-.34-.41.88.88 0 0 0-1 .05.88.88 0 0 0-.29.45l-2.22 6.8H7.58L5.36 1a.86.86 0 0 0-.29-.45.88.88 0 0 0-1-.05.86.86 0 0 0-.34.41L.43 9.5l-.03.09a6.1 6.1 0 0 0 2.02 7.05l.01.01.03.02 5.02 3.76 2.49 1.88 1.51 1.14a1.02 1.02 0 0 0 1.23 0l1.51-1.14 2.49-1.88 5.05-3.78.01-.01a6.1 6.1 0 0 0 2.02-7.04z" />
  </svg>
);

/** Google's four-colour G: the mark Google asks a sign-in button to carry. */
const GoogleGlyph: React.FC = () => (
  <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
    <path fill="#4285F4" d="M23.5 12.27c0-.85-.08-1.67-.22-2.45H12v4.63h6.46a5.52 5.52 0 0 1-2.4 3.62v3h3.88c2.27-2.09 3.56-5.17 3.56-8.8z" />
    <path fill="#34A853" d="M12 24c3.24 0 5.96-1.07 7.94-2.91l-3.88-3.01c-1.07.72-2.45 1.15-4.06 1.15-3.13 0-5.78-2.11-6.72-4.95H1.27v3.11A12 12 0 0 0 12 24z" />
    <path fill="#FBBC05" d="M5.28 14.28a7.2 7.2 0 0 1 0-4.56V6.61H1.27a12 12 0 0 0 0 10.78l4.01-3.11z" />
    <path fill="#EA4335" d="M12 4.77c1.76 0 3.34.61 4.59 1.8l3.44-3.44A11.5 11.5 0 0 0 12 0 12 12 0 0 0 1.27 6.61l4.01 3.11C6.22 6.88 8.87 4.77 12 4.77z" />
  </svg>
);

/** Apple's mark, in the button's text colour like the GitHub mark. */
const AppleGlyph: React.FC = () => (
  <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true">
    <path d="M16.37 12.63c-.02-2.3 1.88-3.4 1.96-3.46-1.07-1.56-2.73-1.78-3.32-1.8-1.41-.14-2.76.83-3.47.83-.72 0-1.82-.81-3-.79-1.54.02-2.96.9-3.75 2.27-1.6 2.78-.41 6.9 1.15 9.15.76 1.1 1.67 2.34 2.86 2.3 1.15-.05 1.58-.74 2.97-.74 1.38 0 1.77.74 2.98.72 1.23-.02 2.01-1.12 2.76-2.23.87-1.28 1.23-2.52 1.25-2.58-.03-.01-2.39-.92-2.41-3.67zM14.1 5.88c.63-.77 1.06-1.83.94-2.88-.91.04-2.01.6-2.66 1.37-.58.67-1.09 1.75-.96 2.78 1.02.08 2.05-.52 2.68-1.27z" />
  </svg>
);

/** Microsoft's four squares. */
const MicrosoftGlyph: React.FC = () => (
  <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
    <path fill="#F25022" d="M1 1h10.5v10.5H1z" />
    <path fill="#7FBA00" d="M12.5 1H23v10.5H12.5z" />
    <path fill="#00A4EF" d="M1 12.5h10.5V23H1z" />
    <path fill="#FFB900" d="M12.5 12.5H23V23H12.5z" />
  </svg>
);

/** The Constructor mark: the symbol the screen's brand line shows. */
const ConstructorGlyph: React.FC = () => (
  <img src={PRODUCT_MARK} alt="" width={16} height={16} aria-hidden="true" />
);

export const LoginScreen: React.FC<LoginScreenProps> = ({ sessionExpired, initialError }) => {
  const { auth } = useFrontX();
  const t = useShellText();
  const constructorOffered = env.constructorSignIn;
  const gitlabOffered = env.gitlabSignIn;
  const googleOffered = env.googleSignIn;
  const microsoftOffered = env.microsoftSignIn;
  const appleSignIn = env.appleSignIn;
  const [error, setError] = useState<string | undefined>(
    initialError ?? (sessionExpired ? 'Session expired — please sign in again.' : undefined)
  );
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<'sign-in' | 'create'>('sign-in');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  // DEV-gated so the default token string is eliminated from prod bundles.
  const [devToken, setDevToken] = useState(import.meta.env.DEV ? 'studio-admin-token' : '');

  /** A login that may hand the browser to the IdP. */
  const run = async (input: AuthLoginInput) => {
    setBusy(true);
    setError(undefined);
    try {
      const transition = await auth?.login?.(input);
      if (transition?.type === 'redirect') {
        window.location.href = transition.redirectUrl;
        return; // navigating away
      }
    } catch (e) {
      setError(e instanceof PasswordRejectedError ? e.message : message(e));
    }
    setBusy(false);
  };

  const github = () => void run({ type: 'oauth', payload: { idpHint: 'github' } });
  const signInWithConstructor = () => void run({ type: 'oauth', payload: { idpHint: 'constructor' } });
  const signInWithGitLab = () => void run({ type: 'oauth', payload: { idpHint: 'gitlab' } });
  const signInWithGoogle = () => void run({ type: 'oauth', payload: { idpHint: 'google' } });
  const signInWithMicrosoft = () => void run({ type: 'oauth', payload: { idpHint: 'microsoft' } });
  const signInWithApple = () => void run({ type: 'oauth', payload: { idpHint: 'apple' } });

  const signIn = (event: React.FormEvent) => {
    event.preventDefault();
    void run({ type: 'password', payload: { username: email.trim(), password } });
  };

  const forgotPassword = () => {
    window.location.href = keycloakOidcProvider.resetPasswordUrl();
  };

  const devSignIn = async (event: React.FormEvent) => {
    event.preventDefault();
    const token = devToken.trim();
    if (!token) return;
    setBusy(true);
    setError(undefined);
    try {
      // Validate before establishing the session, so a typo'd token never
      // momentarily mounts the authenticated app.
      const res = await fetch(`${ACCOUNTS_API_BASE_URL}/me`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        setError(res.status === 401 ? 'Invalid token' : `Sign-in failed: HTTP ${res.status}`);
        return;
      }
      await auth?.login?.({ type: 'static-token', payload: { token } });
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };

  const githubButton = (
    <button
      type="button"
      className="auth-provider"
      title="GitHub (via Keycloak identity federation)"
      disabled={busy}
      onClick={github}
    >
      <GitHubGlyph />
      GitHub
    </button>
  );

  const constructorButton = constructorOffered ? (
    <button
      type="button"
      className="auth-provider"
      title={t('login_constructor_title')}
      disabled={busy}
      onClick={signInWithConstructor}
    >
      <ConstructorGlyph />
      {t('login_constructor')}
    </button>
  ) : null;

  const googleButton = googleOffered ? (
    <button
      type="button"
      className="auth-provider"
      title={t('login_google_title')}
      disabled={busy}
      onClick={signInWithGoogle}
    >
      <GoogleGlyph />
      {t('login_google')}
    </button>
  ) : null;

  const microsoftButton = microsoftOffered ? (
    <button
      type="button"
      className="auth-provider"
      title={t('login_microsoft_title')}
      disabled={busy}
      onClick={signInWithMicrosoft}
    >
      <MicrosoftGlyph />
      {t('login_microsoft')}
    </button>
  ) : null;

  // `soon`: the button is shown, switched off, until the installation has an
  // Apple Developer membership (Services ID + key) to broker `apple` with.
  const appleButton =
    appleSignIn === 'off' ? null : (
      <button
        type="button"
        className="auth-provider"
        title={appleSignIn === 'soon' ? t('login_apple_soon_title') : t('login_apple_title')}
        disabled={busy || appleSignIn === 'soon'}
        onClick={signInWithApple}
      >
        <AppleGlyph />
        {t('login_apple')}
        {appleSignIn === 'soon' && <span className="auth-soon">{t('login_soon')}</span>}
      </button>
    );

  const gitlabButton = gitlabOffered ? (
    <button
      type="button"
      className="auth-provider"
      title={t('login_gitlab_title')}
      disabled={busy}
      onClick={signInWithGitLab}
    >
      <GitLabGlyph />
      {t('login_gitlab')}
    </button>
  ) : null;

  return (
    <div className="auth-shell">
      <div className="auth-column">
        <p className="auth-brand">
          <img src={PRODUCT_MARK} alt="" width={40} height={40} />
          {env.productName}
        </p>
        <h1 className="auth-title">
          Open-source <span className="auth-accent">AI fabric</span> <br />
          for Software as a Service.
        </h1>

        <div className="auth-panel">
          <div className="auth-local">
            <div className="auth-tabs" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'sign-in'}
                className={tab === 'sign-in' ? 'active' : ''}
                onClick={() => setTab('sign-in')}
              >
                Sign in
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'create'}
                className={tab === 'create' ? 'active' : ''}
                onClick={() => setTab('create')}
              >
                Create account
              </button>
            </div>

            {tab === 'sign-in' ? (
              <form className="auth-form" onSubmit={signIn}>
                <label className="auth-field">
                  <span>Work email</span>
                  <input
                    type="text"
                    autoComplete="username"
                    placeholder="name@company.com"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                </label>
                <label className="auth-field">
                  <span className="auth-field-head">
                    Password
                    <button type="button" className="auth-link" onClick={forgotPassword}>
                      Forgot password?
                    </button>
                  </span>
                  <span className="auth-password">
                    <input
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="current-password"
                      placeholder="Enter your password"
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                    />
                    <button
                      type="button"
                      className="auth-eye"
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      onClick={() => setShowPassword((v) => !v)}
                    >
                      <svg
                        viewBox="0 0 24 24"
                        width="16"
                        height="16"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.8"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden="true"
                      >
                        <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" />
                        <circle cx="12" cy="12" r="3" />
                        {!showPassword && <path d="m3 3 18 18" />}
                      </svg>
                    </button>
                  </span>
                </label>
                <button type="submit" className="auth-submit" disabled={busy}>
                  {busy ? 'Signing in…' : 'Sign in'}
                </button>
              </form>
            ) : (
              // Studio accounts are not opened from a form: the first GitHub
              // sign-in creates the identity, and an organization owner then
              // lets it in. Saying so beats a form that ends in a refusal.
              <div className="auth-form">
                <p className="auth-copy">
                  Your Studio account is created the first time you sign in with GitHub. An
                  organization owner then invites you to its workspaces.
                </p>
                {githubButton}
                {googleButton}
                {microsoftButton}
                {appleButton}
                {gitlabButton}
                {constructorButton}
              </div>
            )}

            {error && (
              <div className="auth-error" role="alert">
                {error}
              </div>
            )}

            {import.meta.env.DEV && (
              <details className="auth-dev">
                <summary>Developer sign-in (static token)</summary>
                <form onSubmit={(e) => void devSignIn(e)}>
                  <input
                    value={devToken}
                    onChange={(e) => setDevToken(e.target.value)}
                    placeholder="static token"
                  />
                  <button type="submit" className="auth-provider" disabled={busy} style={{ width: 'auto' }}>
                    Sign in
                  </button>
                </form>
              </details>
            )}
          </div>

          <div className="auth-federated">
            <p className="auth-kicker">Or continue with</p>
            {githubButton}
            {googleButton}
            {microsoftButton}
            {appleButton}
            {gitlabButton}
            {constructorButton}
          </div>
        </div>
      </div>
    </div>
  );
};

LoginScreen.displayName = 'LoginScreen';
