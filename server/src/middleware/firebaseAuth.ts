import type { RequestHandler } from 'express';
import { getApps, initializeApp, type App } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { logger } from '../utils/logger.js';

export const LOCAL_DEV_USER_UID = 'local-dev-user';

export interface AuthContext {
  uid: string;
}

declare module 'express-serve-static-core' {
  interface Request {
    auth?: AuthContext;
  }
}

export interface DecodedIdTokenLike {
  uid: string;
}

export type VerifyIdTokenFn = (
  token: string,
  checkRevoked?: boolean,
) => Promise<DecodedIdTokenLike>;

export interface FirebaseAuthOptions {
  allowedUid?: string;
  verifyIdToken?: VerifyIdTokenFn;
  nodeEnv?: string;
  allowAuthBypass?: boolean;
}

/**
 * Determines whether the server is running in a production runtime.
 * Checks both `NODE_ENV === 'production'` and Cloud Run's `K_SERVICE` indicator.
 */
export function isProductionRuntime(nodeEnv?: string): boolean {
  return (
    (nodeEnv ?? process.env.NODE_ENV) === 'production' || Boolean(process.env.K_SERVICE?.trim())
  );
}

function getAdminApp(): App {
  const apps = getApps();
  if (apps.length > 0) {
    return apps[0] as App;
  }
  const projectId =
    process.env.FIREBASE_PROJECT_ID?.trim() || process.env.GOOGLE_CLOUD_PROJECT?.trim() || '';
  return projectId ? initializeApp({ projectId }) : initializeApp();
}

const defaultVerifyIdToken: VerifyIdTokenFn = async (token: string, checkRevoked = true) => {
  const decoded = await getAuth(getAdminApp()).verifyIdToken(token, checkRevoked);
  return { uid: decoded.uid };
};

/**
 * Creates an Express middleware enforcing single-user Firebase ID token verification
 * against the configured `ALLOWED_USER_UID` allowlist.
 *
 * - In production (`isProductionRuntime()`), ALWAYS fails closed if `ALLOWED_USER_UID` is unset/empty,
 *   even if `OSCAR_ALLOW_AUTH_BYPASS=1` is set.
 * - Outside production, bypasses auth (`LOCAL_DEV_USER_UID`) ONLY when explicitly opted in via
 *   `options.allowAuthBypass === true` or `OSCAR_ALLOW_AUTH_BYPASS === '1'`.
 * - Otherwise, returns HTTP 500 `AUTH_MISCONFIGURED` so misconfigured servers never silently accept traffic.
 * - When `ALLOWED_USER_UID` is set, requires `Authorization: Bearer <token>`,
 *   verifies the token via `firebase-admin/auth`, and enforces `decodedToken.uid === ALLOWED_USER_UID`.
 */
export function createFirebaseAuthMiddleware(options: FirebaseAuthOptions = {}): RequestHandler {
  const verifyIdToken = options.verifyIdToken ?? defaultVerifyIdToken;

  return async (req, res, next) => {
    const nodeEnv = options.nodeEnv ?? process.env.NODE_ENV;
    const allowedUid = (options.allowedUid ?? process.env.ALLOWED_USER_UID ?? '').trim();

    if (allowedUid.length === 0) {
      const isProd = isProductionRuntime(nodeEnv);
      const bypassEnabled =
        !isProd && (options.allowAuthBypass ?? process.env.OSCAR_ALLOW_AUTH_BYPASS === '1');

      if (!bypassEnabled) {
        logger.error(
          'Auth',
          isProd
            ? 'ALLOWED_USER_UID is not configured in production'
            : 'ALLOWED_USER_UID is not configured and auth bypass is disabled',
          {
            method: req.method,
            path: req.path,
          },
        );
        res.status(500).json({
          error: 'Internal server error',
          code: 'AUTH_MISCONFIGURED',
          message: 'Authentication is not properly configured',
        });
        return;
      }

      // Explicit local dev / test bypass when ALLOWED_USER_UID is unset outside production
      req.auth = { uid: LOCAL_DEV_USER_UID };
      res.locals.userUid = LOCAL_DEV_USER_UID;
      next();
      return;
    }

    const authHeader = req.headers.authorization;
    if (typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({
        error: 'Unauthorized',
        code: 'UNAUTHORIZED',
        message: 'Missing or malformed Authorization header',
      });
      return;
    }

    const token = authHeader.slice('Bearer '.length).trim();
    if (token.length === 0) {
      res.status(401).json({
        error: 'Unauthorized',
        code: 'UNAUTHORIZED',
        message: 'Missing or malformed Authorization header',
      });
      return;
    }

    let decoded: DecodedIdTokenLike;
    try {
      decoded = await verifyIdToken(token, true);
    } catch (err: unknown) {
      const errorName = err instanceof Error ? err.name : 'UnknownError';
      logger.warn('Auth', 'Firebase ID token verification failed', {
        name: errorName,
        method: req.method,
        path: req.path,
      });
      res.status(401).json({
        error: 'Unauthorized',
        code: 'UNAUTHORIZED',
        message: 'Invalid or expired authentication token',
      });
      return;
    }

    if (decoded.uid !== allowedUid) {
      logger.warn('Auth', 'Authenticated user UID does not match ALLOWED_USER_UID', {
        method: req.method,
        path: req.path,
      });
      res.status(403).json({
        error: 'Forbidden',
        code: 'FORBIDDEN',
        message: 'Access denied for this user',
      });
      return;
    }

    req.auth = { uid: decoded.uid };
    res.locals.userUid = decoded.uid;
    next();
  };
}

export const firebaseAuth = createFirebaseAuthMiddleware();
