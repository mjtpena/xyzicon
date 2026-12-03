import test from 'node:test';
import assert from 'node:assert/strict';
import { parseXyzDsl, serializeXyzDsl } from '../dsl/parser.ts';
import { importIacToDiagram } from '../dsl/iac-importer.ts';
import { computeElkLayout } from '../layout/elk.ts';
import { encodeDiagramToHash, decodeDiagramFromHash } from '../url-state/codec.ts';
import { verifyProLicenseKey } from '../license/crypto.ts';
import { mintLicenseKey } from '../../../../../scripts/generate-license-key.ts';
import { DEFAULT_DIAGRAM } from '../studio/types.ts';

test('XYZ DSL parse and serialize round-trip preserves groups, nodes, and pulses', () => {
  const dsl = serializeXyzDsl(DEFAULT_DIAGRAM);
  const { graph, errors } = parseXyzDsl(dsl);
  assert.equal(errors.length, 0, `Unexpected DSL errors: ${errors.join('; ')}`);
  assert.equal(graph.groups.length, 1);
  assert.equal(graph.nodes.length, DEFAULT_DIAGRAM.nodes.length);
  assert.equal(graph.edges.length, DEFAULT_DIAGRAM.edges.length);
  assert.equal(graph.edges[2].pulse, 'emerald');
});

test('Terraform IaC importer extracts resources and infers references', () => {
  const tf = `
resource "aws_api_gateway_rest_api" "public_api" {
  name = "public-api"
}

resource "aws_lambda_function" "order_worker" {
  function_name = "order-worker"
  source_arn    = aws_api_gateway_rest_api.public_api.execution_arn
}

resource "aws_dynamodb_table" "orders" {
  name = "orders"
}
`;
  const { format, graph } = importIacToDiagram(tf);
  assert.equal(format, 'terraform');
  assert.equal(graph.nodes.length, 3);
  assert.ok(graph.edges.length >= 1);
});

test('ELK compound auto-layout computes non-overlapping coordinates', async () => {
  const laidOut = await computeElkLayout(DEFAULT_DIAGRAM);
  assert.ok(laidOut.groups[0].width && laidOut.groups[0].width > 100);
  for (let i = 0; i < laidOut.nodes.length; i++) {
    const a = laidOut.nodes[i];
    assert.ok(typeof a.x === 'number' && typeof a.y === 'number');
    for (let j = i + 1; j < laidOut.nodes.length; j++) {
      const b = laidOut.nodes[j];
      const overlapX: boolean = (a.x ?? 0) < (b.x ?? 0) + (b.width ?? 0) && (a.x ?? 0) + (a.width ?? 0) > (b.x ?? 0);
      const overlapY: boolean = (a.y ?? 0) < (b.y ?? 0) + (b.height ?? 0) && (a.y ?? 0) + (a.height ?? 0) > (b.y ?? 0);
      assert.equal(overlapX && overlapY, false, `Nodes ${a.id} and ${b.id} overlap`);
    }
  }
});

test('lz-string URL hash codec round-trips DiagramGraph identically', () => {
  const hash = encodeDiagramToHash(DEFAULT_DIAGRAM);
  assert.ok(hash.startsWith('#d='));
  const decoded = decodeDiagramFromHash(hash);
  assert.ok(decoded);
  assert.equal(decoded!.title, DEFAULT_DIAGRAM.title);
  assert.equal(decoded!.nodes.length, DEFAULT_DIAGRAM.nodes.length);
});

test('Ed25519 license key minted by CLI verifies cleanly via Web Crypto API', async () => {
  const key = mintLicenseKey('lead-architect@contoso.com');
  const res = await verifyProLicenseKey(key);
  assert.equal(res.valid, true, res.error);
  assert.equal(res.license?.email, 'lead-architect@contoso.com');
  assert.equal(res.license?.tier, 'pro');

  const tampered = key.slice(0, -4) + 'AAAA';
  const bad = await verifyProLicenseKey(tampered);
  assert.equal(bad.valid, false);
});
