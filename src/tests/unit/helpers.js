'use strict';
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const tempDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'freefall-test-'));

/** Local HTTP server standing in for an OpenAI-compatible endpoint. */
async function mockServer(respond) {
  const requests = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const request = { url: req.url, headers: req.headers, body: body ? JSON.parse(body) : null };
      requests.push(request);
      respond(request, res, requests.length);
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    requests,
    url: `http://127.0.0.1:${server.address().port}/v1`,
    close: () => { server.closeAllConnections(); return new Promise((resolve) => server.close(resolve)); }
  };
}

const json = (res, status, value) => {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(value));
};
const reply = (res, content, toolCalls) => json(res, 200, { choices: [{ message: { content, tool_calls: toolCalls }, finish_reason: 'stop' }] });
const toolCall = (name, args, id = `call_${name}`) => ({ id, type: 'function', function: { name, arguments: JSON.stringify(args) } });

module.exports = { tempDir, mockServer, json, reply, toolCall };
