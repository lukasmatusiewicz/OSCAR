import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { User } from 'firebase/auth';
import { AuthGate } from '../../../src/components/organisms/AuthGate';

describe('AuthGate Component', () => {
  it('bypasses gate and renders children immediately when Firebase Auth is unconfigured', () => {
    const subscribeAuth = vi.fn();

    render(
      <AuthGate isConfigured={() => false} subscribeAuth={subscribeAuth}>
        <div data-testid="protected-app">OSCAR Main App</div>
      </AuthGate>,
    );

    expect(screen.getByTestId('protected-app')).toBeInTheDocument();
    expect(subscribeAuth).not.toHaveBeenCalled();
  });

  it('shows loading state while auth state is resolving and unsubscribes on unmount', () => {
    const unsubscribe = vi.fn();
    const subscribeAuth = vi.fn().mockReturnValue(unsubscribe);

    const { unmount } = render(
      <AuthGate isConfigured={() => true} subscribeAuth={subscribeAuth}>
        <div data-testid="protected-app">OSCAR Main App</div>
      </AuthGate>,
    );

    expect(screen.getByRole('status')).toHaveTextContent(/checking authentication/i);
    expect(screen.queryByTestId('protected-app')).not.toBeInTheDocument();

    unmount();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });

  it('renders Google Sign-In UI when unauthenticated and calls onSignIn on click', async () => {
    let authCallback: ((user: User | null) => void) | undefined;
    const subscribeAuth = vi.fn((cb: (user: User | null) => void) => {
      authCallback = cb;
      cb(null);
      return vi.fn();
    });
    const onSignIn = vi.fn().mockImplementation(async () => {
      authCallback?.({ uid: 'uid-123' } as User);
    });

    render(
      <AuthGate isConfigured={() => true} subscribeAuth={subscribeAuth} onSignIn={onSignIn}>
        <div data-testid="protected-app">OSCAR Main App</div>
      </AuthGate>,
    );

    const signInButton = screen.getByRole('button', { name: /sign in with google/i });
    expect(signInButton).toHaveAttribute('type', 'button');
    expect(screen.queryByTestId('protected-app')).not.toBeInTheDocument();

    fireEvent.click(signInButton);

    await waitFor(() => {
      expect(onSignIn).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId('protected-app')).toBeInTheDocument();
    });
  });

  it('renders an accessible error banner when Google Sign-In fails', async () => {
    const subscribeAuth = vi.fn((cb: (user: User | null) => void) => {
      cb(null);
      return vi.fn();
    });
    const onSignIn = vi.fn().mockRejectedValueOnce(new Error('Popup closed by user'));

    render(
      <AuthGate isConfigured={() => true} subscribeAuth={subscribeAuth} onSignIn={onSignIn}>
        <div data-testid="protected-app">OSCAR Main App</div>
      </AuthGate>,
    );

    fireEvent.click(screen.getByRole('button', { name: /sign in with google/i }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Popup closed by user');
    });
    expect(screen.queryByTestId('protected-app')).not.toBeInTheDocument();
  });

  it('renders fallback error message when sign-in throws a non-Error value', async () => {
    const subscribeAuth = vi.fn((cb: (user: User | null) => void) => {
      cb(null);
      return vi.fn();
    });
    const onSignIn = vi.fn().mockRejectedValueOnce('unknown failure');

    render(
      <AuthGate isConfigured={() => true} subscribeAuth={subscribeAuth} onSignIn={onSignIn}>
        <div data-testid="protected-app">OSCAR Main App</div>
      </AuthGate>,
    );

    fireEvent.click(screen.getByRole('button', { name: /sign in with google/i }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(
        /google sign-in failed\. please try again\./i,
      );
    });
  });

  it('renders children when authenticated and returns to sign-in UI when signed out', () => {
    let authCallback: ((user: User | null) => void) | undefined;
    const subscribeAuth = vi.fn((cb: (user: User | null) => void) => {
      authCallback = cb;
      cb({ uid: 'uid-123' } as User);
      return vi.fn();
    });

    render(
      <AuthGate isConfigured={() => true} subscribeAuth={subscribeAuth}>
        <div data-testid="protected-app">OSCAR Main App</div>
      </AuthGate>,
    );

    expect(screen.getByTestId('protected-app')).toBeInTheDocument();

    act(() => {
      authCallback?.(null);
    });

    expect(screen.queryByTestId('protected-app')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /sign in with google/i })).toBeInTheDocument();
  });
});
