'use strict';
// Serves only the renderer directory over app://, with a strict content policy.
const fs = require('node:fs');
const path = require('node:path');

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };
const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; media-src 'self'; font-src 'self'; connect-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'none'";

function resolveAsset(rootDir, url) {
  const parsed = new URL(url);
  if (parsed.host !== 'freefall') return null;
  const relative = decodeURIComponent(parsed.pathname).replace(/^\/+/, '');
  const file = path.resolve(rootDir, relative);
  const allowed = path.join(rootDir, 'renderer') + path.sep;
  return file.startsWith(allowed) && TYPES[path.extname(file)] ? file : null;
}

function registerScheme(protocol) {
  protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
}

function handleProtocol(protocol, rootDir) {
  protocol.handle('app', async (request) => {
    const file = resolveAsset(rootDir, request.url);
    if (!file) return new Response('Not found', { status: 404 });
    try {
      const body = await fs.promises.readFile(file);
      return new Response(body, {
        headers: { 'content-type': TYPES[path.extname(file)], 'content-security-policy': CSP, 'x-content-type-options': 'nosniff' }
      });
    } catch {
      return new Response('Not found', { status: 404 });
    }
  });
}

module.exports = { registerScheme, handleProtocol, resolveAsset };
