import {
  AES_GCM_ALGORITHM,
  AES_GCM_IV_BYTES,
  AES_GCM_KEY_BYTES,
  AES_GCM_TAG_BITS,
  PBKDF2_MIN_ITERATIONS,
  Pbkdf2RecoveryKeySlot,
  VaultKeyBundle,
  VaultKeyBundleSchema,
  VaultKeySlot,
  WebAuthnPrfKeySlot,
} from '@oscar/shared';
import { ClientCryptoService } from './ClientCryptoService';
import { logger } from '../utils/logger';

const PRF_SALT_BYTES = 32;
const PBKDF2_SALT_BYTES = 16;
const HKDF_INFO = 'oscar-vault-kek-v1';
export const PBKDF2_MAX_ITERATIONS = 10_000_000;
export const MIN_RECOVERY_PASSPHRASE_LENGTH = 12;

export interface VaultKeyDependencies {
  crypto?: Crypto;
  credentials?: Pick<CredentialsContainer, 'create' | 'get'>;
  rpId?: string;
}

function getCrypto(deps?: VaultKeyDependencies): Crypto {
  const cryptoObj =
    deps?.crypto ||
    globalThis.crypto ||
    (typeof window !== 'undefined' ? window.crypto : undefined);
  if (!cryptoObj?.subtle || typeof cryptoObj.getRandomValues !== 'function') {
    throw new Error('WebCrypto API is not available in this browser environment');
  }
  return cryptoObj;
}

function getCredentials(deps?: VaultKeyDependencies): Pick<CredentialsContainer, 'create' | 'get'> {
  if (deps?.credentials) {
    return deps.credentials;
  }
  if (
    typeof navigator !== 'undefined' &&
    navigator.credentials &&
    typeof navigator.credentials.create === 'function' &&
    typeof navigator.credentials.get === 'function'
  ) {
    return navigator.credentials;
  }
  throw new Error(
    'WebAuthn is not supported in this browser or context (requires HTTPS or localhost).',
  );
}

function getRpId(deps?: VaultKeyDependencies): string {
  if (deps?.rpId) return deps.rpId;
  const envRpId =
    typeof import.meta !== 'undefined' ? import.meta.env?.VITE_WEBAUTHN_RP_ID : undefined;
  if (typeof envRpId === 'string' && envRpId.trim().length > 0) {
    return envRpId.trim();
  }
  if (typeof window !== 'undefined' && window.location?.hostname) {
    return window.location.hostname;
  }
  return 'localhost';
}

const ALLOWED_TRANSPORTS: readonly NonNullable<WebAuthnPrfKeySlot['transports']>[number][] = [
  'usb',
  'nfc',
  'ble',
  'internal',
  'hybrid',
];

type AllowedTransport = (typeof ALLOWED_TRANSPORTS)[number];

function resolveCredentialTransports(created: PublicKeyCredential): AllowedTransport[] {
  const response = created.response as AuthenticatorAttestationResponse | undefined;
  const raw = typeof response?.getTransports === 'function' ? response.getTransports() : undefined;
  const filtered = raw?.filter((t): t is AllowedTransport =>
    (ALLOWED_TRANSPORTS as readonly string[]).includes(t),
  );
  if (!filtered || filtered.length === 0) {
    return ['usb', 'nfc', 'ble'];
  }
  if (filtered.length === 1 && filtered[0] === 'internal') {
    return ['internal'];
  }
  return Array.from(new Set<AllowedTransport>([...filtered, 'usb', 'nfc']));
}

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function fromBase64(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function toBase64Url(bytes: Uint8Array): string {
  return toBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(base64Url: string): Uint8Array {
  const base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/');
  const pad = base64.length % 4 === 0 ? '' : '='.repeat(4 - (base64.length % 4));
  return fromBase64(`${base64}${pad}`);
}

function assertValidDek(dek: Uint8Array): void {
  if (!(dek instanceof Uint8Array) || dek.byteLength !== AES_GCM_KEY_BYTES) {
    throw new Error(`Invalid DEK: expected ${AES_GCM_KEY_BYTES} bytes`);
  }
}

async function deriveKekFromPrf(
  cryptoObj: Crypto,
  prfOutput: BufferSource,
  prfSalt: Uint8Array,
): Promise<CryptoKey> {
  const ikm = await cryptoObj.subtle.importKey('raw', prfOutput, 'HKDF', false, ['deriveKey']);
  return cryptoObj.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: prfSalt as unknown as BufferSource,
      info: new TextEncoder().encode(HKDF_INFO) as unknown as BufferSource,
    },
    ikm,
    { name: AES_GCM_ALGORITHM, length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

async function deriveKekFromPassphrase(
  cryptoObj: Crypto,
  passphrase: string,
  salt: Uint8Array,
  iterations: number,
): Promise<CryptoKey> {
  const baseKey = await cryptoObj.subtle.importKey(
    'raw',
    new TextEncoder().encode(passphrase) as unknown as BufferSource,
    'PBKDF2',
    false,
    ['deriveKey'],
  );
  return cryptoObj.subtle.deriveKey(
    {
      name: 'PBKDF2',
      hash: 'SHA-256',
      salt: salt as unknown as BufferSource,
      iterations,
    },
    baseKey,
    { name: AES_GCM_ALGORITHM, length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

async function wrapDekWithKek(
  cryptoObj: Crypto,
  kek: CryptoKey,
  dek: Uint8Array,
): Promise<{ wrappedDek: string; iv: string }> {
  const iv = cryptoObj.getRandomValues(new Uint8Array(AES_GCM_IV_BYTES));
  const encrypted = await cryptoObj.subtle.encrypt(
    {
      name: AES_GCM_ALGORITHM,
      iv: iv as unknown as BufferSource,
      tagLength: AES_GCM_TAG_BITS,
    },
    kek,
    dek as unknown as BufferSource,
  );
  return {
    wrappedDek: toBase64(new Uint8Array(encrypted)),
    iv: toBase64(iv),
  };
}

async function unwrapDekWithKek(
  cryptoObj: Crypto,
  kek: CryptoKey,
  wrappedDekB64: string,
  ivB64: string,
): Promise<Uint8Array> {
  const wrappedDek = fromBase64(wrappedDekB64);
  const iv = fromBase64(ivB64);
  if (iv.byteLength !== AES_GCM_IV_BYTES) {
    throw new Error('Corrupted key slot: invalid IV length');
  }

  const decrypted = await cryptoObj.subtle.decrypt(
    {
      name: AES_GCM_ALGORITHM,
      iv: iv as unknown as BufferSource,
      tagLength: AES_GCM_TAG_BITS,
    },
    kek,
    wrappedDek as unknown as BufferSource,
  );

  const dek = new Uint8Array(decrypted);
  assertValidDek(dek);
  return dek;
}

function createSlotId(prefix: string, cryptoObj: Crypto): string {
  const suffix = cryptoObj.randomUUID().replaceAll('-', '').slice(0, 12);
  return `${prefix}_${suffix}`;
}

/**
 * Client-side Zero-Knowledge Vault Key Wrapping service (v1.5b).
 * Supports WebAuthn PRF hardware keys (YubiKey 5+) and PBKDF2-SHA256 recovery passphrases
 * without ever exposing plaintext DEK, passphrases, or PRF outputs to the server.
 */
export class VaultKeyService {
  /**
   * Generates a fresh 256-bit AES-GCM Data Encryption Key (DEK).
   */
  public static generateDek(): Uint8Array {
    return ClientCryptoService.generateKey();
  }

  /**
   * Enrolls a WebAuthn PRF-capable hardware security key (e.g. YubiKey) and wraps the DEK.
   */
  public static async enrollYubiKey(
    dek: Uint8Array,
    label: string,
    existingCredentialIds: string[] = [],
    deps?: VaultKeyDependencies,
  ): Promise<WebAuthnPrfKeySlot> {
    assertValidDek(dek);
    const trimmedLabel = label.trim();
    if (!trimmedLabel) {
      throw new Error('Hardware key label must not be empty');
    }

    const cryptoObj = getCrypto(deps);
    const credentials = getCredentials(deps);
    const prfSalt = cryptoObj.getRandomValues(new Uint8Array(PRF_SALT_BYTES));
    const challenge = cryptoObj.getRandomValues(new Uint8Array(32));
    const userId = cryptoObj.getRandomValues(new Uint8Array(16));

    const extensions: AuthenticationExtensionsClientInputs = {
      prf: { eval: { first: prfSalt as unknown as BufferSource } },
    };

    const excludeCredentials: PublicKeyCredentialDescriptor[] = existingCredentialIds
      .filter((id) => id.trim().length > 0)
      .map((id) => ({
        id: fromBase64Url(id) as unknown as BufferSource,
        type: 'public-key',
      }));

    const created = (await credentials.create({
      publicKey: {
        challenge: challenge as unknown as BufferSource,
        rp: { name: 'OSCAR Confidential Enclave', id: getRpId(deps) },
        user: {
          id: userId as unknown as BufferSource,
          name: 'oscar-vault-owner',
          displayName: 'OSCAR Vault Owner',
        },
        pubKeyCredParams: [
          { type: 'public-key', alg: -7 },
          { type: 'public-key', alg: -257 },
        ],
        authenticatorSelection: {
          authenticatorAttachment: 'cross-platform',
          residentKey: 'preferred',
          userVerification: 'required',
        },
        excludeCredentials,
        extensions,
      },
    })) as PublicKeyCredential | null;

    if (!created) {
      throw new Error('Hardware key registration was cancelled or returned no credential');
    }

    const credentialId = toBase64Url(new Uint8Array(created.rawId));
    const extResults = created.getClientExtensionResults();
    let prfOutput = extResults?.prf?.results?.first;

    // Some authenticators return { prf: { enabled: true } } on create() and evaluate PRF on get()
    if (!prfOutput && extResults?.prf?.enabled) {
      const assertionChallenge = cryptoObj.getRandomValues(new Uint8Array(32));
      const assertion = (await credentials.get({
        publicKey: {
          challenge: assertionChallenge as unknown as BufferSource,
          rpId: getRpId(deps),
          allowCredentials: [
            {
              id: new Uint8Array(created.rawId) as unknown as BufferSource,
              type: 'public-key',
              transports: ['usb', 'nfc', 'ble'],
            },
          ],
          userVerification: 'required',
          extensions,
        },
      })) as PublicKeyCredential | null;

      const assertionResults = assertion?.getClientExtensionResults();
      prfOutput = assertionResults?.prf?.results?.first;
    }

    if (!prfOutput || prfOutput.byteLength === 0) {
      throw new Error(
        'This authenticator or browser does not support the WebAuthn PRF extension. Please use a PRF-capable hardware key or configure a Recovery Passphrase.',
      );
    }

    const kek = await deriveKekFromPrf(cryptoObj, prfOutput, prfSalt);
    const { wrappedDek, iv } = await wrapDekWithKek(cryptoObj, kek, dek);

    logger.info('VaultKeyService', 'Enrolled WebAuthn PRF hardware key slot');

    return {
      id: createSlotId('slot_yk', cryptoObj),
      type: 'webauthn-prf',
      label: trimmedLabel,
      credentialId,
      prfSalt: toBase64(prfSalt),
      wrappedDek,
      iv,
      transports: resolveCredentialTransports(created),
      createdAt: new Date().toISOString(),
    };
  }

  /**
   * Unwraps the DEK using an enrolled WebAuthn PRF hardware key slot.
   */
  public static async unwrapWithYubiKey(
    slot: WebAuthnPrfKeySlot,
    deps?: VaultKeyDependencies,
  ): Promise<Uint8Array> {
    const cryptoObj = getCrypto(deps);
    const credentials = getCredentials(deps);
    const prfSalt = fromBase64(slot.prfSalt);
    const challenge = cryptoObj.getRandomValues(new Uint8Array(32));

    const extensions: AuthenticationExtensionsClientInputs = {
      prf: { eval: { first: prfSalt as unknown as BufferSource } },
    };

    const allowCredential: PublicKeyCredentialDescriptor = {
      id: fromBase64Url(slot.credentialId) as unknown as BufferSource,
      type: 'public-key',
      ...(slot.transports && slot.transports.length > 0 ? { transports: slot.transports } : {}),
    };

    const assertion = (await credentials.get({
      publicKey: {
        challenge: challenge as unknown as BufferSource,
        rpId: getRpId(deps),
        allowCredentials: [allowCredential],
        userVerification: 'required',
        extensions,
      },
    })) as PublicKeyCredential | null;

    if (!assertion) {
      throw new Error('Hardware key verification was cancelled or returned no assertion');
    }

    const extResults = assertion.getClientExtensionResults();
    const prfOutput = extResults?.prf?.results?.first;
    if (!prfOutput || prfOutput.byteLength === 0) {
      throw new Error(
        'WebAuthn PRF output was not returned by the authenticator. Use your Recovery Passphrase if PRF is unavailable.',
      );
    }

    const kek = await deriveKekFromPrf(cryptoObj, prfOutput, prfSalt);
    try {
      return await unwrapDekWithKek(cryptoObj, kek, slot.wrappedDek, slot.iv);
    } catch {
      throw new Error('Failed to unwrap vault key with this hardware key');
    }
  }

  /**
   * Wraps the DEK with a user-supplied Recovery Passphrase using PBKDF2-SHA256 (>= 600,000 iterations).
   */
  public static async enrollRecoveryPassphrase(
    dek: Uint8Array,
    passphrase: string,
    label = 'Recovery Passphrase',
    deps?: VaultKeyDependencies,
  ): Promise<Pbkdf2RecoveryKeySlot> {
    assertValidDek(dek);
    if (!passphrase || passphrase.trim().length < MIN_RECOVERY_PASSPHRASE_LENGTH) {
      throw new Error(
        `Recovery passphrase must be at least ${MIN_RECOVERY_PASSPHRASE_LENGTH} characters long`,
      );
    }

    const cryptoObj = getCrypto(deps);
    const salt = cryptoObj.getRandomValues(new Uint8Array(PBKDF2_SALT_BYTES));
    const iterations = PBKDF2_MIN_ITERATIONS;
    const kek = await deriveKekFromPassphrase(cryptoObj, passphrase, salt, iterations);
    const { wrappedDek, iv } = await wrapDekWithKek(cryptoObj, kek, dek);

    logger.info('VaultKeyService', 'Enrolled PBKDF2 recovery passphrase slot');

    return {
      id: createSlotId('slot_rec', cryptoObj),
      type: 'pbkdf2-recovery',
      label: label.trim() || 'Recovery Passphrase',
      salt: toBase64(salt),
      iterations,
      wrappedDek,
      iv,
      createdAt: new Date().toISOString(),
    };
  }

  /**
   * Unwraps the DEK using an enrolled PBKDF2-SHA256 Recovery Passphrase slot.
   */
  public static async unwrapWithRecoveryPassphrase(
    slot: Pbkdf2RecoveryKeySlot,
    passphrase: string,
    deps?: VaultKeyDependencies,
  ): Promise<Uint8Array> {
    if (!passphrase) {
      throw new Error('Recovery passphrase is required');
    }
    if (
      !Number.isInteger(slot.iterations) ||
      slot.iterations < PBKDF2_MIN_ITERATIONS ||
      slot.iterations > PBKDF2_MAX_ITERATIONS
    ) {
      throw new Error(
        `Invalid PBKDF2 iteration count: must be an integer between ${PBKDF2_MIN_ITERATIONS} and ${PBKDF2_MAX_ITERATIONS}`,
      );
    }
    const cryptoObj = getCrypto(deps);
    const salt = fromBase64(slot.salt);
    const kek = await deriveKekFromPassphrase(cryptoObj, passphrase, salt, slot.iterations);
    try {
      return await unwrapDekWithKek(cryptoObj, kek, slot.wrappedDek, slot.iv);
    } catch {
      throw new Error('Incorrect recovery passphrase or corrupted key slot');
    }
  }

  /**
   * Creates a new VaultKeyBundle from an initial enrolled slot.
   */
  public static createVaultKeyBundle(initialSlot: VaultKeySlot): VaultKeyBundle {
    return VaultKeyBundleSchema.parse({
      version: 1,
      slots: [initialSlot],
      updatedAt: new Date().toISOString(),
    });
  }

  /**
   * Appends a new key-wrapping slot to an existing bundle without rotating the DEK.
   */
  public static addSlotToBundle(bundle: VaultKeyBundle, slot: VaultKeySlot): VaultKeyBundle {
    const filtered = bundle.slots.filter((existing) => existing.id !== slot.id);
    return VaultKeyBundleSchema.parse({
      ...bundle,
      slots: [...filtered, slot],
      updatedAt: new Date().toISOString(),
    });
  }

  /**
   * Removes a slot from the bundle while guarding that at least one slot remains.
   */
  public static removeSlotFromBundle(bundle: VaultKeyBundle, slotId: string): VaultKeyBundle {
    if (bundle.slots.length <= 1) {
      throw new Error('Cannot remove the last remaining key slot from the vault bundle');
    }
    const nextSlots = bundle.slots.filter((slot) => slot.id !== slotId);
    if (nextSlots.length === bundle.slots.length) {
      throw new Error(`Key slot "${slotId}" was not found in the vault bundle`);
    }
    return VaultKeyBundleSchema.parse({
      ...bundle,
      slots: nextSlots,
      updatedAt: new Date().toISOString(),
    });
  }

  /**
   * Updates the human-readable label of an existing slot without modifying cryptographic material.
   */
  public static relabelSlotInBundle(
    bundle: VaultKeyBundle,
    slotId: string,
    newLabel: string,
  ): VaultKeyBundle {
    const trimmed = newLabel.trim();
    if (!trimmed) {
      throw new Error('Slot label must not be empty');
    }
    let found = false;
    const nextSlots = bundle.slots.map((slot) => {
      if (slot.id === slotId) {
        found = true;
        return { ...slot, label: trimmed };
      }
      return slot;
    });
    if (!found) {
      throw new Error(`Key slot "${slotId}" was not found in the vault bundle`);
    }
    return VaultKeyBundleSchema.parse({
      ...bundle,
      slots: nextSlots,
      updatedAt: new Date().toISOString(),
    });
  }

  /**
   * Replaces any existing recovery passphrase slot (or adds it if none exists) without rotating the DEK.
   */
  public static replaceRecoverySlot(
    bundle: VaultKeyBundle,
    newRecoverySlot: Pbkdf2RecoveryKeySlot,
  ): VaultKeyBundle {
    const nonRecoverySlots = bundle.slots.filter((slot) => slot.type !== 'pbkdf2-recovery');
    return VaultKeyBundleSchema.parse({
      ...bundle,
      slots: [...nonRecoverySlots, newRecoverySlot],
      updatedAt: new Date().toISOString(),
    });
  }
}
