import React, { useEffect, useState } from 'react';
import { User } from 'firebase/auth';
import {
  isFirebaseAuthConfigured,
  signInWithGoogle,
  subscribeToAuthState,
} from '../../services/firebaseAuth';
import { BrandLogo } from '../atoms/BrandLogo';

export interface AuthGateProps {
  children: React.ReactNode;
  isConfigured?: () => boolean;
  subscribeAuth?: (callback: (user: User | null) => void) => () => void;
  onSignIn?: () => Promise<unknown>;
}

/**
 * Gates access to the OSCAR workspace behind Firebase Google Sign-In
 * when VITE_FIREBASE_API_KEY is configured. Bypasses cleanly in local
 * dev/test mode when Firebase Auth is unconfigured.
 */
export const AuthGate: React.FC<AuthGateProps> = ({
  children,
  isConfigured = isFirebaseAuthConfigured,
  subscribeAuth = subscribeToAuthState,
  onSignIn = signInWithGoogle,
}) => {
  const configured = isConfigured();
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(configured);
  const [isSigningIn, setIsSigningIn] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!configured) {
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    const unsubscribe = subscribeAuth((nextUser) => {
      setUser(nextUser);
      setIsLoading(false);
    });

    return () => {
      unsubscribe();
    };
  }, [configured, subscribeAuth]);

  if (!configured) {
    return <>{children}</>;
  }

  if (isLoading) {
    return (
      <main
        aria-busy="true"
        style={{
          minHeight: '100vh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: 'var(--oscar-bg)',
          color: 'var(--oscar-text)',
          padding: '1.5rem',
        }}
      >
        <div
          role="status"
          aria-live="polite"
          style={{
            backgroundColor: 'var(--oscar-surface)',
            border: '1px solid var(--oscar-border)',
            borderRadius: '12px',
            padding: '2rem',
            boxShadow: '0 4px 12px rgba(15, 23, 42, 0.06)',
            textAlign: 'center',
            fontSize: '0.95rem',
            color: 'var(--oscar-text-muted)',
          }}
        >
          Checking authentication...
        </div>
      </main>
    );
  }

  if (!user) {
    const handleGoogleSignIn = async () => {
      setError(null);
      setIsSigningIn(true);
      try {
        await onSignIn();
      } catch (err: unknown) {
        const message =
          err instanceof Error && err.message
            ? err.message
            : 'Google Sign-In failed. Please try again.';
        setError(message);
      } finally {
        setIsSigningIn(false);
      }
    };

    return (
      <main
        style={{
          minHeight: '100vh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: 'var(--oscar-bg)',
          color: 'var(--oscar-text)',
          padding: '1.5rem',
        }}
      >
        <section
          aria-labelledby="oscar-auth-heading"
          style={{
            width: '100%',
            maxWidth: '420px',
            backgroundColor: 'var(--oscar-surface)',
            border: '1px solid var(--oscar-border)',
            borderRadius: '12px',
            padding: '2rem',
            boxShadow: '0 4px 16px rgba(15, 23, 42, 0.08)',
            display: 'flex',
            flexDirection: 'column',
            gap: '1.25rem',
          }}
        >
          <div style={{ textAlign: 'center' }}>
            <h1
              id="oscar-auth-heading"
              style={{
                margin: 0,
                fontSize: '1.5rem',
                fontWeight: 800,
                color: 'var(--oscar-text)',
                letterSpacing: '-0.02em',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '0.5rem',
              }}
            >
              <BrandLogo size={28} />
              OSCAR
            </h1>
            <p
              style={{
                margin: '0.5rem 0 0',
                fontSize: '0.875rem',
                color: 'var(--oscar-text-muted)',
              }}
            >
              Sign in with your authorized Google account to access your confidential enclave.
            </p>
          </div>

          {error && (
            <div
              role="alert"
              aria-live="assertive"
              style={{
                backgroundColor: 'var(--oscar-danger-bg)',
                border: '1px solid var(--oscar-danger-border)',
                color: 'var(--oscar-danger-text)',
                borderRadius: '8px',
                padding: '0.75rem 1rem',
                fontSize: '0.875rem',
              }}
            >
              {error}
            </div>
          )}

          <button
            type="button"
            onClick={() => void handleGoogleSignIn()}
            disabled={isSigningIn}
            aria-busy={isSigningIn}
            aria-label="Sign in with Google"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '0.5rem',
              width: '100%',
              padding: '0.75rem 1.25rem',
              fontSize: '0.95rem',
              fontWeight: 600,
              color: 'var(--oscar-primary-text)',
              backgroundColor: 'var(--oscar-primary)',
              border: '1px solid var(--oscar-primary-active)',
              borderRadius: '8px',
              cursor: isSigningIn ? 'not-allowed' : 'pointer',
              opacity: isSigningIn ? 0.65 : 1,
            }}
          >
            {isSigningIn ? 'Signing in...' : 'Sign in with Google'}
          </button>
        </section>
      </main>
    );
  }

  return <>{children}</>;
};
