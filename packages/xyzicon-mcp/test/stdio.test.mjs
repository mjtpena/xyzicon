import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

test('the built bin speaks MCP over stdio', async () => {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [fileURLToPath(new URL('../dist/index.js', import.meta.url))],
    stderr: 'pipe',
  });
  const client = new Client({ name: 'xyzicon-mcp-stdio-test', version: '0.0.0' });
  await client.connect(transport);
  try {
    assert.equal(client.getServerVersion().name, 'xyzicon-mcp');
    const { tools } = await client.listTools();
    assert.equal(tools.length, 9);
    const res = await client.callTool({ name: 'validate_dsl', arguments: { dsl: 'a: aws/lambda "A"\na -> b' } });
    const json = JSON.parse(res.content[0].text);
    assert.equal(json.valid, true);
    assert.ok(json.warnings.some((w) => /undeclared node "b"/.test(w)));
  } finally {
    await client.close();
  }
});
