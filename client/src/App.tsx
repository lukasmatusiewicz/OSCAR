import React, { useState, useEffect } from 'react';
import { VaultKeyBundle } from '@oscar/shared';
import { VaultView } from './views/VaultView';
import { TasksView } from './views/TasksView';
import { PrivacyLabView } from './views/PrivacyLabView';
import { SettingsView } from './views/SettingsView';
import { useTasks } from './hooks/useTasks';
import { usePrivacyShield } from './hooks/usePrivacyShield';
import { useTheme } from './hooks/useTheme';
import { BrandLogo } from './components/atoms/BrandLogo';
import { InstallPrompt } from './components/atoms/InstallPrompt';
import { AuthGate } from './components/organisms/AuthGate';
import { VaultUnlockModal } from './components/organisms/VaultUnlockModal';
import { ClientCryptoService } from './services/ClientCryptoService';
import { DeviceTrustStorage } from './services/DeviceTrustStorage';
import { gatewayClient } from './services/GatewayClient';
import { isFirebaseAuthConfigured, signOutUser } from './services/firebaseAuth';

export type AppTab = 'vault' | 'tasks' | 'privacy-lab' | 'settings';

const AuthenticatedApp: React.FC = () => {
  const [activeTab, setActiveTab] = useState<AppTab>('vault');
  const [simulateOffline, setSimulateOffline] = useState(false);
  const [vaultBundle, setVaultBundle] = useState<VaultKeyBundle | null>(null);
  const [needsVaultUnlock, setNeedsVaultUnlock] = useState(false);
  const { theme, setTheme } = useTheme();

  const {
    hasActiveKey,
    totalTokensMasked,
    tokensByType,
    sessionRiskLevel,
    recordMaskedTokens,
    logoutAndZeroKey,
    initializeKey,
  } = usePrivacyShield();

  const {
    tasks,
    decryptedPayloads,
    undecryptableIds,
    isLoading,
    fetchError,
    unsyncedIds,
    syncError,
    addTask,
    updateTaskStatus,
    updateTaskPriority,
    updateTaskPayload,
    deleteTask,
    fetchTasks,
    toggleSubtask,
    decryptAllTasks,
    clearDecryptedPayloads,
    draftsCount,
  } = useTasks([], hasActiveKey);

  useEffect(() => {
    let cancelled = false;
    // Restore trusted DEK or initialize ephemeral session key BEFORE fetching tasks on mount
    const initializeAndHydrate = async () => {
      if (ClientCryptoService.hasSessionKey()) {
        setNeedsVaultUnlock(false);
        void fetchTasks();
        try {
          const bundle = await gatewayClient.getVaultKeyBundle();
          if (!cancelled) {
            setVaultBundle(bundle);
          }
        } catch {
          // Ignore vault bundle fetch error in offline / local test mode
        }
        return;
      }

      let bundle: VaultKeyBundle | null = null;
      try {
        bundle = await gatewayClient.getVaultKeyBundle();
      } catch {
        // Fallback to ephemeral session mode when vault endpoint is unavailable (e.g., offline / local dev)
        bundle = null;
      }

      if (cancelled) return;
      setVaultBundle(bundle);

      if (bundle !== null) {
        const restored = await DeviceTrustStorage.restoreTrustedDek();
        if (cancelled) return;
        if (restored) {
          initializeKey(restored.dek);
          setNeedsVaultUnlock(false);
        } else {
          setNeedsVaultUnlock(true);
          return;
        }
      } else {
        initializeKey();
        setNeedsVaultUnlock(false);
      }

      if (!cancelled) {
        await fetchTasks();
      }
    };
    void initializeAndHydrate();
    return () => {
      cancelled = true;
    };
  }, [initializeKey, fetchTasks]);

  const handleLockAndZero = () => {
    logoutAndZeroKey();
    clearDecryptedPayloads();
    if (vaultBundle !== null) {
      setNeedsVaultUnlock(true);
    }
  };

  const handleForgetDeviceAndLock = async (): Promise<boolean> => {
    const cleared = await DeviceTrustStorage.forgetDevice();
    handleLockAndZero();
    return cleared;
  };

  const handleVaultUnlocked = (dek: Uint8Array) => {
    initializeKey(dek);
    setNeedsVaultUnlock(false);
    void fetchTasks();
  };

  const handleInitKey = () => {
    initializeKey();
    void decryptAllTasks(tasks);
  };

  return (
    <div
      style={{
        minHeight: '100vh',
        backgroundColor: 'var(--oscar-bg)',
        color: 'var(--oscar-text)',
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      {/* Top Application Header */}
      <header
        className="oscar-app-header"
        style={{
          backgroundColor: 'var(--oscar-surface)',
          borderBottom: '1px solid var(--oscar-border)',
          padding: '0.75rem 1.5rem',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '0.75rem',
          width: '100%',
          maxWidth: '100%',
          boxSizing: 'border-box',
          boxShadow: '0 1px 2px rgba(0,0,0,0.03)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '1.25rem', flexWrap: 'wrap' }}>
          <div>
            <h1
              style={{
                margin: 0,
                fontSize: '1.25rem',
                fontWeight: 800,
                color: 'var(--oscar-text)',
                letterSpacing: '-0.02em',
                display: 'flex',
                alignItems: 'center',
                gap: '0.45rem',
              }}
            >
              <BrandLogo size={24} />
              OSCAR
              <span
                style={{
                  fontSize: '0.7rem',
                  fontWeight: 600,
                  color: 'var(--oscar-info-text)',
                  backgroundColor: 'var(--oscar-info-bg)',
                  padding: '0.1rem 0.4rem',
                  borderRadius: '4px',
                  border: '1px solid var(--oscar-info-border)',
                }}
              >
                CLIENT ENCLAVE
              </span>
            </h1>
            <p style={{ margin: 0, fontSize: '0.75rem', color: 'var(--oscar-text-muted)' }}>
              Confidential Document Vault &amp; Privacy Assistant • Client-Side WebCrypto
              AES-256-GCM
            </p>
          </div>
        </div>

        {/* Header Actions */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
          <InstallPrompt />
          {isFirebaseAuthConfigured() && (
            <button
              type="button"
              onClick={() => void signOutUser()}
              aria-label="Sign Out"
              style={{
                padding: '0.4rem 0.85rem',
                fontSize: '0.8125rem',
                fontWeight: 600,
                color: 'var(--oscar-text)',
                backgroundColor: 'var(--oscar-surface-muted)',
                border: '1px solid var(--oscar-border-strong)',
                borderRadius: '6px',
                cursor: 'pointer',
              }}
            >
              Sign Out
            </button>
          )}
        </div>
      </header>

      {/* Primary View Switcher Bar */}
      <div className="oscar-view-switcher-bar" data-testid="view-switcher-bar">
        <div className="oscar-view-switcher-inner" data-testid="view-switcher-inner">
          <nav aria-label="Primary navigation" className="oscar-nav-switcher">
            <button
              type="button"
              aria-current={activeTab === 'vault' ? 'page' : undefined}
              onClick={() => setActiveTab('vault')}
              className={`oscar-nav-pill${activeTab === 'vault' ? ' oscar-nav-pill--active' : ''}`}
            >
              Vault
            </button>
            <button
              type="button"
              aria-current={activeTab === 'tasks' ? 'page' : undefined}
              onClick={() => setActiveTab('tasks')}
              className={`oscar-nav-pill${activeTab === 'tasks' ? ' oscar-nav-pill--active' : ''}`}
            >
              Tasks
            </button>
            <button
              type="button"
              aria-current={activeTab === 'privacy-lab' ? 'page' : undefined}
              onClick={() => setActiveTab('privacy-lab')}
              className={`oscar-nav-pill${activeTab === 'privacy-lab' ? ' oscar-nav-pill--active' : ''}`}
            >
              Privacy Lab
            </button>
            <button
              type="button"
              aria-current={activeTab === 'settings' ? 'page' : undefined}
              onClick={() => setActiveTab('settings')}
              className={`oscar-nav-pill${activeTab === 'settings' ? ' oscar-nav-pill--active' : ''}`}
            >
              Settings
            </button>
          </nav>
        </div>
      </div>

      {/* Main Content Area */}
      <div
        style={{
          flex: 1,
          padding: '1rem 0',
          width: '100%',
          maxWidth: '100%',
          boxSizing: 'border-box',
        }}
      >
        {activeTab === 'vault' ? (
          <VaultView
            hasActiveKey={hasActiveKey}
            isEphemeralMode={isFirebaseAuthConfigured() && vaultBundle === null}
            onNavigateToSettings={() => setActiveTab('settings')}
          />
        ) : activeTab === 'tasks' ? (
          <TasksView
            tasks={tasks}
            decryptedPayloads={decryptedPayloads}
            hasActiveKey={hasActiveKey}
            undecryptableIds={undecryptableIds}
            unsyncedIds={unsyncedIds}
            isLoadingTasks={isLoading}
            fetchError={fetchError}
            syncError={syncError}
            onRetryFetch={fetchTasks}
            onTaskCreated={addTask}
            onStatusChange={updateTaskStatus}
            onPriorityChange={updateTaskPriority}
            onSubtaskToggle={toggleSubtask}
            onTaskUpdate={updateTaskPayload}
            onDelete={deleteTask}
          />
        ) : activeTab === 'privacy-lab' ? (
          <PrivacyLabView
            hasActiveKey={hasActiveKey}
            totalTokensMasked={totalTokensMasked}
            tokensByType={tokensByType}
            sessionRiskLevel={sessionRiskLevel}
            draftsCount={draftsCount}
            recordMaskedTokens={recordMaskedTokens}
            onTaskCreated={addTask}
            onLogoutAndZeroKey={handleLockAndZero}
            onInitializeKey={handleInitKey}
            simulateOffline={simulateOffline}
            onToggleSimulateOffline={() => setSimulateOffline((prev) => !prev)}
          />
        ) : (
          <SettingsView
            bundle={vaultBundle}
            hasActiveKey={hasActiveKey}
            onBundleUpdated={setVaultBundle}
            onForgetDeviceAndLock={handleForgetDeviceAndLock}
            onKeyInitialized={(dek) => initializeKey(dek)}
            theme={theme}
            onThemeChange={setTheme}
          />
        )}
      </div>

      {vaultBundle !== null && needsVaultUnlock && !hasActiveKey && (
        <VaultUnlockModal bundle={vaultBundle} onUnlocked={handleVaultUnlocked} />
      )}

      {/* Footer */}
      <footer
        style={{
          borderTop: '1px solid var(--oscar-border)',
          backgroundColor: 'var(--oscar-surface)',
          padding: '0.75rem 1.5rem',
          textAlign: 'center',
          fontSize: '0.75rem',
          color: 'var(--oscar-text-muted)',
          width: '100%',
          maxWidth: '100%',
          boxSizing: 'border-box',
        }}
      >
        OSCAR Confidential Computing • Zero Cleartext PII to Cloud • EU AI Act Articles 13 & 14
        Human Oversight Compliant
      </footer>
    </div>
  );
};

export const App: React.FC = () => (
  <AuthGate>
    <AuthenticatedApp />
  </AuthGate>
);

export default App;
