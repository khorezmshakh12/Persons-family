import 'server-only';
import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * The person an API (AI) request acts for. Set ONLY by the API routes, after
 * the key has been verified (lib/api/keys.ts); getAuthState() then loads this
 * person instead of reading the session cookie, so every existing permission
 * check — sections, capabilities, per-person overrides — applies to the AI
 * exactly as it does to the person in the browser. Nothing more is opened.
 */
export type ApiPrincipal = {
  uid: string;
  keyId: string;
  level: 'read' | 'edit';
  /** When the request began (seconds), stands in for the cookie's `iat`. */
  issuedAt: number;
  /** In-site assistant (Agenix) only: the role the person has switched to in
   * the browser; it must be one they hold, else their main role applies. */
  activeRole?: string;
};

const store = new AsyncLocalStorage<ApiPrincipal>();

export function currentApiPrincipal(): ApiPrincipal | undefined {
  return store.getStore();
}

export function runAsApiPrincipal<T>(p: ApiPrincipal, fn: () => Promise<T>): Promise<T> {
  return store.run(p, fn);
}
