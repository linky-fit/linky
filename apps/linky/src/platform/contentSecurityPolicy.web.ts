/**
 * The web app's Content-Security-Policy, which both web builds deliver in a
 * meta tag leading the document: the Vite build through
 * apps/linky-app/server/contentSecurityPolicy.ts, the Expo export through
 * scripts/buildBootShell.ts. `scriptHashes` are the `'sha256-…'` sources of
 * the page's inline scripts; `allowLocalhost` admits local http and ws
 * services, which only the E2E image asks for.
 */
export const contentSecurityPolicy = ({
  scriptHashes,
  allowLocalhost,
}: {
  readonly scriptHashes: ReadonlyArray<string>;
  readonly allowLocalhost: boolean;
}): string => {
  const localConnections = allowLocalhost
    ? " http://localhost:* ws://localhost:* http://127.0.0.1:* ws://127.0.0.1:*"
    : "";
  return [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "frame-src 'none'",
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    `script-src 'self' 'wasm-unsafe-eval' ${scriptHashes.join(" ")}`,
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self'",
    "img-src 'self' data: blob: https:",
    "media-src 'self' blob: data:",
    `connect-src 'self' https: wss: blob: data:${localConnections}`,
    "form-action 'self'",
  ].join("; ");
};
