// Loads Three.js once and shares it with every module.
// Order: local copy (lib/three.module.js, downloaded by server.py or placed by hand), then the
// jsDelivr CDN, then the unpkg CDN. Pinned to r160, a single-file build.
// If every source fails, a detailed, human-readable diagnosis is attached to the thrown error
// (error.userMessage) and shown on the start screen by main.js.

const LOCAL_URL = new URL('../lib/three.module.js', import.meta.url).href;
const CDN_URL = 'https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js';
const UNPKG_URL = 'https://unpkg.com/three@0.160.0/build/three.module.js';

const SOURCES = [
  ['local', LOCAL_URL],
  ['cdn-jsdelivr', CDN_URL],
  ['cdn-unpkg', UNPKG_URL],
];

/** Ask the server what it would send for `url`, to explain why a dynamic import failed. */
async function probe(url) {
  try {
    const response = await fetch(url, { method: 'HEAD', cache: 'no-store' });
    const contentType = response.headers.get('content-type') || 'unknown content-type';
    return { reachable: true, status: response.status, contentType };
  } catch (error) {
    return { reachable: false, error: error.message };
  }
}

function describeFailure(name, url, importError, probeResult) {
  const isLocal = name === 'local';
  let reason;
  if (!probeResult.reachable) {
    reason = isLocal
      ? `the page could not request the file at all (${probeResult.error})`
      : `network request failed - offline, blocked by a firewall/proxy, or the host is unreachable (${probeResult.error})`;
  } else if (probeResult.status === 404) {
    reason = isLocal
      ? 'HTTP 404: the file does not exist yet. The server provides it from node_modules (npm install) or downloads it at startup - check the console log for "[apex]" lines, or add lib/three.module.js manually'
      : 'HTTP 404: the CDN does not have this file/version';
  } else if (probeResult.status >= 400) {
    reason = `HTTP ${probeResult.status} from the server`;
  } else if (!/javascript|ecmascript/i.test(probeResult.contentType)) {
    reason = `served with content-type "${probeResult.contentType}" instead of JavaScript - ES modules need a JavaScript MIME type (use server.py, not a generic file server)`;
  } else {
    reason = `the file was served (HTTP ${probeResult.status}, ${probeResult.contentType}) but failed to load as a module - it is probably truncated, corrupt or not Three.js r160`;
  }
  return `  - ${name}: ${url}\n      ${reason}\n      browser error: ${importError.message}`;
}

let THREE = null;
let source = '';
const failures = [];

for (const [name, url] of SOURCES) {
  try {
    THREE = await import(url);
    source = name;
    break;
  } catch (importError) {
    failures.push({ name, url, importError });
  }
}

if (!THREE) {
  const details = [];
  for (const { name, url, importError } of failures) {
    details.push(describeFailure(name, url, importError, await probe(url)));
  }

  const hints = [];
  if (location.protocol === 'file:') {
    hints.push('The page was opened from file://. ES modules do not work that way: start server.py and open it over http.');
  }
  hints.push(
    'What to do:',
    '  1. Restart the server (StackBlitz/Node: stop and run `npm start`; Replit: Stop then Run) and read the console',
    '     for "[apex]" lines. The server uses node_modules/three (from `npm install`) or retries the download.',
    '  2. Or save ' + CDN_URL,
    '     as lib/three.module.js (exact file name, r160) and reload.',
    '  3. Offline machines need option 2; the CDNs cannot be reached without internet access.',
  );

  const userMessage =
    'Three.js could not be loaded from any source, so the game cannot start.\n\n' +
    'Sources tried:\n' + details.join('\n') + '\n\n' + hints.join('\n');

  const error = new Error('Three.js could not be loaded.\n' + failures.map((f) => `${f.name} (${f.url}): ${f.importError.message}`).join('\n'));
  error.userMessage = userMessage;
  console.error(userMessage);
  throw error;
}

export { THREE, source as threeSource };

