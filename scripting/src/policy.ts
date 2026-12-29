/**
 * The security headers of the runtime origin, as text.
 *
 * One definition for every place that sends them: the development servers (`tools/src/site.ts`), the headless
 * runner's server and the service worker of the runtime origin, which answers for the game the editor is
 * playing and must send the same policy as a server would (ADR 0013). A static host's own configuration has to
 * say the same; `docs/security-model.md` lists the headers.
 *
 * The script Worker's Content Security Policy comes from the response that delivered its script, so the Worker
 * file and every file a script could be imported from get the strict one: no network, no `eval`, no nested
 * Workers, and scripts only from `/game/`, and Jolt Physics and Effekseer (`/jolt.js`, `/effekseer.js`), which the Worker loads by itself.
 */

/** Features the pages and the Worker never need; denied in every response. */
const DENIED_FEATURES = [
  'accelerometer',
  'camera',
  'clipboard-read',
  'clipboard-write',
  'display-capture',
  'geolocation',
  'gyroscope',
  'hid',
  'magnetometer',
  'microphone',
  'midi',
  'payment',
  'publickey-credentials-get',
  'screen-wake-lock',
  'serial',
  'usb',
  'xr-spatial-tracking',
];

/** What a running game needs: the gamepad, and sound without another press in its frame after Play was pressed in the page around it. */
const GAME_FEATURES = ['autoplay', 'gamepad'];

/** `game` names the origins that may use what a running game needs. */
export function permissionsPolicy(game: string): string {
  return [...DENIED_FEATURES.map((f) => `${f}=()`), ...GAME_FEATURES.map((f) => `${f}=(${game})`)].join(', ');
}

/** The policy of the runtime page (and its files). `shellOrigin` is the only page allowed to frame it. */
export function runtimePageCsp(shellOrigin: string): string {
  return [
    "default-src 'none'",
    "script-src 'self'",
    "connect-src 'self'",
    "worker-src 'self'",
    "img-src 'self' data: blob:",
    "style-src 'self'",
    `frame-ancestors ${shellOrigin}`,
    "base-uri 'none'",
    "form-action 'none'",
    "object-src 'none'",
  ].join('; ');
}

/** The policy of the script Worker: scripts may only be imported from `/game/`, the Worker itself takes `/jolt.js` and `/effekseer.js`, and nothing may leave. */
export function workerCsp(runtimeOrigin: string): string {
  return [
    "default-src 'none'",
    "connect-src 'none'",
    `script-src ${runtimeOrigin}/game/ 'wasm-unsafe-eval' ${runtimeOrigin}/jolt.js ${runtimeOrigin}/effekseer.js`,
    "worker-src 'none'",
    "img-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "object-src 'none'",
  ].join('; ');
}

/**
 * Whether a (clean, decoded) path gets the Worker's policy: the Worker file, the parts of it that are Jolt and Effekseer, the service worker that serves the
 * game being edited (it needs no network and imports nothing) and everything under `/game/`. Lower-cased, so on
 * a case-insensitive file system `/Worker.js` or `/GAME/x.js` (the same files) cannot get the page's looser
 * policy instead.
 */
export function isWorkerPath(pathname: string): boolean {
  const p = pathname.toLowerCase();
  return p === '/worker.js' || p === '/sw.js' || p === '/jolt.js' || p === '/effekseer.js' || p.startsWith('/game/');
}

/** The policy of the shell page. */
export function shellCsp(runtimeOrigin: string): string {
  return [
    "default-src 'self'",
    "script-src 'self' 'wasm-unsafe-eval'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "connect-src 'self'",
    `frame-src ${runtimeOrigin}`,
    "frame-ancestors 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "object-src 'none'",
  ].join('; ');
}

/** The headers every response of the runtime origin carries, whatever it is (the page's own policy is added per path). */
export function runtimeCommonHeaders(): Record<string, string> {
  return {
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    'permissions-policy': permissionsPolicy('self'),
    'cross-origin-resource-policy': 'same-origin',
  };
}
