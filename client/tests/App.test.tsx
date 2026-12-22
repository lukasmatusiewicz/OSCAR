import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, act, within } from '@testing-library/react';
import { App } from '../src/App';
import { ClientCryptoService } from '../src/services/ClientCryptoService';
import { DeviceTrustStorage } from '../src/services/DeviceTrustStorage';
import { VaultKeyService } from '../src/services/VaultKeyService';
import { gatewayClient } from '../src/services/GatewayClient';
import * as firebaseAuth from '../src/services/firebaseAuth';
import { TaskEntity } from '@oscar/shared';
import { User } from 'firebase/auth';

describe('App Root Component', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    ClientCryptoService.logout();
    vi.spyOn(gatewayClient, 'fetchTasks').mockResolvedValue([]);
    vi.spyOn(gatewayClient, 'listVaultDocuments').mockResolvedValue([]);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    window.sessionStorage.clear();
    ClientCryptoService.logout();
  });

  it('renders application header, tabs, and automatically initializes session key', async () => {
    render(<App />);

    await waitFor(() => {
      expect(gatewayClient.fetchTasks).toHaveBeenCalledTimes(1);
    });

    expect(screen.getByRole('heading', { name: /oscar/i })).toBeInTheDocument();
    const header = screen.getByRole('banner');
    const switcherBar = screen.getByTestId('view-switcher-bar');
    const switcherInner = screen.getByTestId('view-switcher-inner');
    const nav = screen.getByRole('navigation', { name: /primary navigation/i });
    expect(switcherBar).toHaveClass('oscar-view-switcher-bar');
    expect(switcherInner).toHaveClass('oscar-view-switcher-inner');
    expect(nav).toBeInTheDocument();
    expect(nav).toHaveClass('oscar-nav-switcher');
    expect(switcherBar).toContainElement(switcherInner);
    expect(switcherInner).toContainElement(nav);
    expect(header).not.toContainElement(nav);
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
    expect(screen.queryByRole('tab')).not.toBeInTheDocument();

    const vaultBtn = screen.getByRole('button', { name: /^vault$/i });
    const tasksBtn = screen.getByRole('button', { name: /^tasks$/i });
    const privacyLabBtn = screen.getByRole('button', { name: /^privacy lab$/i });
    const settingsBtn = screen.getByRole('button', { name: /^settings$/i });
    expect(vaultBtn).toHaveClass('oscar-nav-pill', 'oscar-nav-pill--active');
    expect(tasksBtn).toHaveClass('oscar-nav-pill');
    expect(tasksBtn).not.toHaveClass('oscar-nav-pill--active');
    expect(privacyLabBtn).toHaveClass('oscar-nav-pill');
    expect(settingsBtn).toHaveClass('oscar-nav-pill');
    expect(vaultBtn).toHaveAttribute('aria-current', 'page');
    expect(tasksBtn).not.toHaveAttribute('aria-current');

    // Verify session key initialized automatically and VaultView is rendered by default
    expect(ClientCryptoService.hasSessionKey()).toBe(true);
    expect(screen.getByTestId('vault-view')).toBeInTheDocument();

    // Verify top header is clean (privacy badge, offline toggle, and lock/key button moved to PrivacyAuditPanel)
    expect(within(header).queryByTestId('simulate-offline-toggle')).not.toBeInTheDocument();
    expect(within(header).queryByText(/no pii detected/i)).not.toBeInTheDocument();
    expect(within(header).queryByRole('button', { name: /zero session key & logout/i })).not.toBeInTheDocument();
    expect(within(header).queryByRole('button', { name: /init session key/i })).not.toBeInTheDocument();
  });

  it('automatically hydrates and decrypts existing persisted tasks from backend on mount', async () => {
    ClientCryptoService.initializeSessionKey();
    const encryptedPayload = await ClientCryptoService.encrypt({
      title: 'Hydrated Firestore Review Task',
      summary: 'Persisted across page reload (F5)',
      subtasks: [{ title: 'Verify Firestore hydration', completed: false }],
    });

    const persistedTask: TaskEntity = {
      id: 'task_hydrated_mount_001',
      memoId: 'memo_hydrated_mount_001',
      userId: 'usr_default_session_01',
      encryptedPayload,
      category: 'WORK',
      priority: 'HIGH',
      status: 'PENDING',
      scheduledDate: null,
      tags: ['hydrated-tag'],
      provenance: 'GEMINI_FLASH',
      modelVersion: 'gemini-2.5-flash-001',
      createdAt: '2026-11-09T10:00:00.000Z',
      updatedAt: '2026-11-09T10:00:00.000Z',
    };

    vi.spyOn(gatewayClient, 'fetchTasks').mockResolvedValueOnce([persistedTask]);

    render(<App />);

    expect(gatewayClient.fetchTasks).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: /^tasks$/i }));

    await waitFor(() => {
      expect(screen.getByText('Hydrated Firestore Review Task')).toBeInTheDocument();
    });
    expect(screen.getByText('#hydrated-tag')).toBeInTheDocument();
  });

  it('switches between Vault, Tasks (List & Board), Privacy Lab, and Settings tabs', async () => {
    render(<App />);
    await waitFor(() => {
      expect(gatewayClient.fetchTasks).toHaveBeenCalledTimes(1);
    });

    const switcherBar = screen.getByTestId('view-switcher-bar');
    const switcherInner = screen.getByTestId('view-switcher-inner');
    const nav = screen.getByRole('navigation', { name: /primary navigation/i });
    expect(switcherBar).toHaveClass('oscar-view-switcher-bar');
    expect(switcherInner).toHaveClass('oscar-view-switcher-inner');
    expect(nav).toHaveClass('oscar-nav-switcher');

    const vaultBtn = screen.getByRole('button', { name: /^vault$/i });
    const tasksBtn = screen.getByRole('button', { name: /^tasks$/i });
    const privacyLabBtn = screen.getByRole('button', { name: /^privacy lab$/i });
    expect(vaultBtn).toHaveClass('oscar-nav-pill', 'oscar-nav-pill--active');
    expect(vaultBtn).toHaveAttribute('aria-current', 'page');

    fireEvent.click(tasksBtn);
    expect(tasksBtn).toHaveAttribute('aria-current', 'page');
    expect(tasksBtn).toHaveClass('oscar-nav-pill', 'oscar-nav-pill--active');
    expect(vaultBtn).not.toHaveAttribute('aria-current');
    expect(screen.getByTestId('tasks-view')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /board view/i }));
    expect(screen.getByTestId('taskboard-column-draft')).toBeInTheDocument();

    fireEvent.click(privacyLabBtn);
    expect(privacyLabBtn).toHaveAttribute('aria-current', 'page');
    expect(screen.getByText(/new confidential voice\/text memo/i)).toBeInTheDocument();
  });

  it('locks session and zeroes key only after lock confirmation in PrivacyAuditPanel', async () => {
    render(<App />);
    await waitFor(() => {
      expect(gatewayClient.fetchTasks).toHaveBeenCalledTimes(1);
    });

    fireEvent.click(screen.getByRole('button', { name: /^privacy lab$/i }));
    const auditPanel = screen.getByRole('complementary', {
      name: /privacy and security audit panel/i,
    });
    const lockBtn = within(auditPanel).getByTestId('logout-zero-key-btn');
    fireEvent.click(lockBtn);

    // Confirmation dialog opens without zeroing key immediately
    const confirmDialog = within(auditPanel).getByTestId('lock-confirm-dialog');
    expect(confirmDialog).toHaveAttribute('role', 'alertdialog');
    expect(confirmDialog).toHaveTextContent(/irreversible/i);
    expect(ClientCryptoService.hasSessionKey()).toBe(true);

    // Cancelling preserves the key
    fireEvent.click(within(auditPanel).getByTestId('cancel-lock-key-btn'));
    expect(within(auditPanel).queryByTestId('lock-confirm-dialog')).not.toBeInTheDocument();
    expect(ClientCryptoService.hasSessionKey()).toBe(true);
    expect(window.sessionStorage.getItem('oscar_session_key')).toBeTruthy();

    // Confirming zeroes both RAM and sessionStorage
    fireEvent.click(within(auditPanel).getByTestId('logout-zero-key-btn'));
    fireEvent.click(within(auditPanel).getByTestId('confirm-lock-key-btn'));

    expect(ClientCryptoService.hasSessionKey()).toBe(false);
    expect(window.sessionStorage.getItem('oscar_session_key')).toBeNull();
    const initBtn = within(auditPanel).getByRole('button', { name: /init session key/i });
    expect(initBtn).toBeInTheDocument();
    fireEvent.click(initBtn);
    expect(ClientCryptoService.hasSessionKey()).toBe(true);
    expect(window.sessionStorage.getItem('oscar_session_key')).toBeTruthy();
  });

  it('persists created tasks across tabs and displays them in Tasks Board View', async () => {
    render(<App />);
    await waitFor(() => {
      expect(gatewayClient.fetchTasks).toHaveBeenCalledTimes(1);
    });

    // In Privacy Lab, submit a new memo
    fireEvent.click(screen.getByRole('button', { name: /^privacy lab$/i }));
    const textarea = screen.getByLabelText(/confidential memo input/i);
    fireEvent.change(textarea, {
      target: { value: 'Launch project kickoff meeting with team' },
    });

    const submitBtn = screen.getByRole('button', { name: /encrypt & process/i });
    fireEvent.click(submitBtn);

    // Switch to Tasks tab and Board View
    fireEvent.click(screen.getByRole('button', { name: /^tasks$/i }));
    await waitFor(() => {
      expect(screen.getByText('#voice-memo')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: /board view/i }));

    // Verify task is present on the Task Board immediately without re-fetching
    expect(screen.getAllByText('Launch project kickoff meeting with team').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('#voice-memo')).toBeInTheDocument();

    // Switch to Privacy Lab to lock & zero key via PrivacyAuditPanel, then return to Tasks
    fireEvent.click(screen.getByRole('button', { name: /^privacy lab$/i }));

    const lockBtn = screen.getByTestId('logout-zero-key-btn');
    fireEvent.click(lockBtn);
    fireEvent.click(screen.getByTestId('confirm-lock-key-btn'));

    fireEvent.click(screen.getByRole('button', { name: /^tasks$/i }));

    // Once locked and zeroed, cleartext payload is cleared
    expect(ClientCryptoService.hasSessionKey()).toBe(false);
    expect(screen.queryAllByText('Launch project kickoff meeting with team').length).toBe(0);
    expect(screen.getByText('🔒 Encrypted Task Content')).toBeInTheDocument();
  });

  it('renders install app button in header when beforeinstallprompt event is dispatched', async () => {
    render(<App />);
    await waitFor(() => {
      expect(gatewayClient.fetchTasks).toHaveBeenCalledTimes(1);
    });

    expect(screen.queryByRole('button', { name: /install oscar app/i })).not.toBeInTheDocument();

    const promptMock = vi.fn().mockResolvedValue(undefined);
    const event = new Event('beforeinstallprompt', {
      bubbles: true,
      cancelable: true,
    });
    Object.assign(event, {
      platforms: ['web'],
      prompt: promptMock,
      userChoice: Promise.resolve({ outcome: 'accepted', platform: 'web' }),
    });

    act(() => {
      window.dispatchEvent(event);
    });

    const installBtn = screen.getByRole('button', { name: /install oscar app/i });
    expect(installBtn).toBeInTheDocument();
  });

  it('initializes session key before fetchTasks on F5 reload so stale tasks enter undecryptable state', async () => {
    // Simulate a task encrypted with a previous session's key (lost on F5 reload)
    ClientCryptoService.initializeSessionKey();
    const staleEncryptedPayload = await ClientCryptoService.encrypt({
      title: 'Previous Session Secret Task',
      summary: 'Encrypted before F5 reload',
      subtasks: [{ title: 'Should not decrypt with new key', completed: false }],
    });
    ClientCryptoService.logout();

    const staleTask: TaskEntity = {
      id: 'task_stale_f5_001',
      memoId: 'memo_stale_f5_001',
      userId: 'usr_default_session_01',
      encryptedPayload: staleEncryptedPayload,
      category: 'WORK',
      priority: 'MEDIUM',
      status: 'PENDING',
      scheduledDate: null,
      tags: ['stale-key'],
      provenance: 'GEMINI_FLASH',
      modelVersion: 'gemini-2.5-flash-001',
      createdAt: '2026-11-13T10:00:00.000Z',
      updatedAt: '2026-11-13T10:00:00.000Z',
    };

    const callOrder: string[] = [];
    const origInit = ClientCryptoService.initializeSessionKey.bind(ClientCryptoService);
    vi.spyOn(ClientCryptoService, 'initializeSessionKey').mockImplementation((key) => {
      callOrder.push('initializeSessionKey');
      return origInit(key);
    });

    vi.spyOn(gatewayClient, 'fetchTasks').mockImplementation(async () => {
      callOrder.push('fetchTasks');
      expect(ClientCryptoService.hasSessionKey()).toBe(true);
      return [staleTask];
    });

    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: /^tasks$/i }));

    await waitFor(() => {
      expect(
        screen.getByText(/cannot decrypt: encrypted with a previous session key \(lost on page reload\)\./i),
      ).toBeInTheDocument();
    });

    expect(
      screen.queryByText(/active session key required to view cleartext/i),
    ).not.toBeInTheDocument();
    expect(callOrder.indexOf('initializeSessionKey')).toBeLessThan(
      callOrder.indexOf('fetchTasks'),
    );
  });

  it('restores session key from sessionStorage across same-tab F5 reload and decrypts persisted tasks', async () => {
    ClientCryptoService.initializeSessionKey();
    const persistedKeyBase64 = window.sessionStorage.getItem('oscar_session_key');
    expect(persistedKeyBase64).toBeTruthy();

    const encryptedPayload = await ClientCryptoService.encrypt({
      title: 'Survived Tab Reload Task',
      summary: 'Decrypted automatically via sessionStorage key after F5',
      subtasks: [{ title: 'Verify seamless F5 decryption', completed: false }],
    });

    // Simulate same-tab F5 reload: RAM KEY_STORE wiped without calling logout(), sessionStorage preserved
    (ClientCryptoService as unknown as { KEY_STORE: Uint8Array | null }).KEY_STORE = null;
    expect(ClientCryptoService.hasSessionKey()).toBe(false);
    expect(window.sessionStorage.getItem('oscar_session_key')).toBe(persistedKeyBase64);

    const persistedTask: TaskEntity = {
      id: 'task_f5_restored_001',
      memoId: 'memo_f5_restored_001',
      userId: 'usr_default_session_01',
      encryptedPayload,
      category: 'WORK',
      priority: 'HIGH',
      status: 'PENDING',
      scheduledDate: null,
      tags: ['f5-restored'],
      provenance: 'GEMINI_FLASH',
      modelVersion: 'gemini-2.5-flash-001',
      createdAt: '2026-11-14T00:00:00.000Z',
      updatedAt: '2026-11-14T00:00:00.000Z',
    };

    vi.spyOn(gatewayClient, 'fetchTasks').mockImplementation(async () => {
      expect(ClientCryptoService.hasSessionKey()).toBe(true);
      expect(ClientCryptoService.exportKeyForHeader()).toBe(persistedKeyBase64);
      return [persistedTask];
    });

    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: /^tasks$/i }));

    await waitFor(() => {
      expect(screen.getByText('Survived Tab Reload Task')).toBeInTheDocument();
    });
    expect(screen.getByText('#f5-restored')).toBeInTheDocument();
    expect(
      screen.queryByText(/cannot decrypt: encrypted with a previous session key/i),
    ).not.toBeInTheDocument();
  });

  describe('Firebase AuthGate integration', () => {
    it('gates App behind Google Sign-In when Firebase Auth is configured and user is unauthenticated', () => {
      vi.spyOn(firebaseAuth, 'isFirebaseAuthConfigured').mockReturnValue(true);
      vi.spyOn(firebaseAuth, 'subscribeToAuthState').mockImplementation((cb) => {
        cb(null);
        return () => {};
      });

      render(<App />);

      expect(screen.getByRole('button', { name: /sign in with google/i })).toBeInTheDocument();
      expect(gatewayClient.fetchTasks).not.toHaveBeenCalled();
    });

    it('renders main App and Sign Out button in header when Firebase Auth is configured and user is authenticated', async () => {
      vi.spyOn(firebaseAuth, 'isFirebaseAuthConfigured').mockReturnValue(true);
      vi.spyOn(firebaseAuth, 'subscribeToAuthState').mockImplementation((cb) => {
        cb({ uid: 'allowed-user-uid' } as User);
        return () => {};
      });
      const signOutSpy = vi.spyOn(firebaseAuth, 'signOutUser').mockResolvedValue(undefined);

      render(<App />);

      await waitFor(() => {
        expect(gatewayClient.fetchTasks).toHaveBeenCalledTimes(1);
      });

      const header = screen.getByRole('banner');
      const signOutBtn = within(header).getByRole('button', { name: /sign out/i });
      expect(signOutBtn).toHaveAttribute('type', 'button');

      fireEvent.click(signOutBtn);

      await waitFor(() => {
        expect(signOutSpy).toHaveBeenCalledTimes(1);
      });
    });
  });

  describe('Vault Key Bundle & Settings tab (v1.5b)', () => {
    it('navigates to Settings tab and renders Vault & Device Trust Settings', async () => {
      vi.spyOn(gatewayClient, 'getVaultKeyBundle').mockResolvedValueOnce(null);
      render(<App />);

      await waitFor(() => {
        expect(gatewayClient.fetchTasks).toHaveBeenCalledTimes(1);
      });

      const settingsBtn = screen.getByRole('button', { name: /^settings$/i });
      fireEvent.click(settingsBtn);

      expect(settingsBtn).toHaveAttribute('aria-current', 'page');
      expect(screen.getByRole('heading', { name: /vault & device trust settings/i })).toBeInTheDocument();
    });

    it('shows VaultUnlockModal when a VaultKeyBundle is enrolled and device is not trusted', async () => {
      const dek = ClientCryptoService.generateKey();
      vi.spyOn(gatewayClient, 'getVaultKeyBundle').mockResolvedValueOnce({
        version: 1,
        slots: [
          {
            id: 'slot_rec_1',
            type: 'pbkdf2-recovery',
            label: 'Recovery Passphrase',
            salt: 'c2FsdA==',
            iterations: 600_000,
            wrappedDek: 'd3JhcA==',
            iv: 'aXY=',
            createdAt: '2026-12-01T00:00:00.000Z',
          },
        ],
        updatedAt: '2026-12-01T00:00:00.000Z',
      });
      vi.spyOn(DeviceTrustStorage, 'restoreTrustedDek').mockResolvedValueOnce(null);
      vi.spyOn(VaultKeyService, 'unwrapWithRecoveryPassphrase').mockResolvedValueOnce(dek);
      vi.spyOn(DeviceTrustStorage, 'trustDevice').mockResolvedValueOnce(null);

      render(<App />);

      const dialog = await screen.findByRole('dialog');
      expect(dialog).toBeInTheDocument();
      expect(gatewayClient.fetchTasks).not.toHaveBeenCalled();

      fireEvent.change(within(dialog).getByLabelText(/recovery passphrase/i), {
        target: { value: 'my-passphrase' },
      });
      fireEvent.click(within(dialog).getByRole('button', { name: /unlock with recovery passphrase/i }));

      await waitFor(() => {
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      });
      await waitFor(() => {
        expect(gatewayClient.fetchTasks).toHaveBeenCalledTimes(1);
      });
      expect(ClientCryptoService.hasSessionKey()).toBe(true);
    });

    it('auto-restores DEK from DeviceTrustStorage when device is trusted', async () => {
      const dek = ClientCryptoService.generateKey();
      vi.spyOn(gatewayClient, 'getVaultKeyBundle').mockResolvedValueOnce({
        version: 1,
        slots: [
          {
            id: 'slot_rec_1',
            type: 'pbkdf2-recovery',
            label: 'Recovery Passphrase',
            salt: 'c2FsdA==',
            iterations: 600_000,
            wrappedDek: 'd3JhcA==',
            iv: 'aXY=',
            createdAt: '2026-12-01T00:00:00.000Z',
          },
        ],
        updatedAt: '2026-12-01T00:00:00.000Z',
      });
      vi.spyOn(DeviceTrustStorage, 'restoreTrustedDek').mockResolvedValueOnce({
        dek,
        expiresAt: '2027-01-01T00:00:00.000Z',
        ttlDays: 30,
      });

      render(<App />);

      await waitFor(() => {
        expect(gatewayClient.fetchTasks).toHaveBeenCalledTimes(1);
      });
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(ClientCryptoService.getSessionKey()).toEqual(dek);

      // Navigate to Settings and click Forget This Device / Lock Vault
      const forgetSpy = vi.spyOn(DeviceTrustStorage, 'forgetDevice').mockResolvedValueOnce(true);
      fireEvent.click(screen.getByRole('button', { name: /^settings$/i }));
      fireEvent.click(screen.getByRole('button', { name: /forget this device \/ lock vault/i }));

      await waitFor(() => {
        expect(forgetSpy).toHaveBeenCalledTimes(1);
      });
      expect(ClientCryptoService.hasSessionKey()).toBe(false);
      expect(await screen.findByRole('dialog')).toBeInTheDocument();
    });

    it('populates vaultBundle when session key is already active on mount', async () => {
      ClientCryptoService.initializeSessionKey();
      vi.spyOn(gatewayClient, 'getVaultKeyBundle').mockResolvedValueOnce({
        version: 1,
        slots: [
          {
            id: 'slot_rec_1',
            type: 'pbkdf2-recovery',
            label: 'Recovery Passphrase',
            salt: 'c2FsdA==',
            iterations: 600_000,
            wrappedDek: 'd3JhcA==',
            iv: 'aXY=',
            createdAt: '2026-12-01T00:00:00.000Z',
          },
        ],
        updatedAt: '2026-12-01T00:00:00.000Z',
      });

      render(<App />);
      await waitFor(() => {
        expect(gatewayClient.getVaultKeyBundle).toHaveBeenCalledTimes(1);
      });
      fireEvent.click(screen.getByRole('button', { name: /^settings$/i }));
      expect(await screen.findByTestId('vault-slot-slot_rec_1')).toBeInTheDocument();

      // Locking on Privacy Lab when vaultBundle is enrolled re-opens VaultUnlockModal
      fireEvent.click(screen.getByRole('button', { name: /^privacy lab$/i }));
      fireEvent.click(screen.getByTestId('logout-zero-key-btn'));
      fireEvent.click(screen.getByTestId('confirm-lock-key-btn'));
      expect(await screen.findByRole('dialog')).toBeInTheDocument();
    });
  });
});
