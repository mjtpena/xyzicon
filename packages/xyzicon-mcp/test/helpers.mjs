import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import LZString from 'lz-string';
import { createServer } from '../dist/server.js';

/** Stub for remote icon fetches so tests never touch the network. */
export const fetchLog = [];
export async function stubFetch(url) {
  fetchLog.push(url);
  if (url.includes('/does-not-exist')) return { ok: false, status: 404, text: async () => 'Not found' };
  if (url.includes('/not-svg')) return { ok: true, status: 200, text: async () => '<html>nope</html>' };
  const slug = url.split('/').pop();
  return { ok: true, status: 200, text: async () => `<svg xmlns="http://www.w3.org/2000/svg" data-stub="${slug}"/>` };
}

export async function connect(options = { fetchIcon: stubFetch }) {
  const server = createServer(options);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'xyzicon-mcp-test', version: '0.0.0' });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  return { client, server, close: () => client.close() };
}

/** Calls a tool and returns { isError, json, texts }. */
export async function call(client, name, args = {}) {
  const res = await client.callTool({ name, arguments: args });
  const texts = res.content.map((c) => c.text);
  let json;
  try {
    json = JSON.parse(texts[0]);
  } catch {
    json = undefined;
  }
  return { isError: Boolean(res.isError), json, texts };
}

export function decodeStudioUrl(url) {
  const payload = url.split('#d=')[1];
  return JSON.parse(LZString.decompressFromEncodedURIComponent(payload));
}
