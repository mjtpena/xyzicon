import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import LZString from 'lz-string';
import { parseXyzDsl, serializeXyzDsl } from '../dsl/parser.ts';
import { importIacToDiagram } from '../dsl/iac-importer.ts';
import { computeElkLayout } from '../layout/elk.ts';
import {
  encodeDiagramToHash,
  decodeDiagramFromHash,
  hasComputedPositions,
  sanitizeHexColor,
} from '../url-state/codec.ts';
import { verifyProLicenseKey } from '../license/crypto.ts';
import { mintLicenseKey, verifyLicenseKeyNode } from '../../../../../scripts/generate-license-key.ts';
import { DEFAULT_DIAGRAM, type DiagramGraph } from '../studio/types.ts';
import { projectIso, unprojectIso, samplePolyline } from '../isometric/math.ts';
import { renderDiagramToSvg } from '../exporters/svg.ts';
import { generateDrawioXml } from '../exporters/drawio.ts';
import { generateExcalidrawJson } from '../exporters/excalidraw.ts';
import { svgToReactJsx } from '../catalog/jsx.ts';

test('XYZ DSL parse and serialize round-trip preserves groups, nodes, and pulses', () => {
  const dsl = serializeXyzDsl(DEFAULT_DIAGRAM);
  const { graph, errors } = parseXyzDsl(dsl);
  assert.equal(errors.length, 0, `Unexpected DSL errors: ${errors.join('; ')}`);
  assert.equal(graph.groups.length, 1);
  assert.equal(graph.nodes.length, DEFAULT_DIAGRAM.nodes.length);
  assert.equal(graph.edges.length, DEFAULT_DIAGRAM.edges.length);
  assert.equal(graph.edges[2].pulse, 'emerald');
});

test('XYZ DSL preserves nested groups, animate: false, pulse: none, and dashed bidirectional edges', () => {
  const nested: DiagramGraph = {
    title: 'Nested "Quoted" Stack',
    theme: 'executive-light',
    view: '2d',
    direction: 'TB',
    animate: false,
    groups: [
      { id: 'region', label: 'US East', color: '#38BDF8' },
      { id: 'subnet', label: 'Private Subnet', parentId: 'region', color: '#34D399' },
    ],
    nodes: [
      { id: 'api', icon: 'aws/api-gateway', label: 'API "Edge"', groupId: 'region' },
      { id: 'db', icon: 'aws/dynamodb', label: 'DynamoDB', groupId: 'subnet' },
    ],
    edges: [
      { id: 'e_1', source: 'api', target: 'db', label: 'Sync', pulse: 'none', dashed: true, bidirectional: true, speed: 1.5 },
    ],
  };

  const dsl = serializeXyzDsl(nested);
  const { graph, errors } = parseXyzDsl(dsl);
  assert.equal(errors.length, 0, `Unexpected DSL errors: ${errors.join('; ')}`);
  assert.equal(graph.animate, false);
  assert.equal(graph.title, 'Nested "Quoted" Stack');
  assert.equal(graph.groups.find((g) => g.id === 'subnet')?.parentId, 'region');
  assert.equal(graph.edges[0].pulse, 'none');
  assert.equal(graph.edges[0].dashed, true);
  assert.equal(graph.edges[0].bidirectional, true);
  assert.equal(graph.edges[0].speed, 1.5);
});

test('XYZ DSL reports unclosed braces and duplicate IDs', () => {
  const bad = `
group vpc "Prod" {
  n1: aws/lambda "Fn 1"
  n1: aws/lambda "Fn Dup"
`;
  const { errors } = parseXyzDsl(bad);
  assert.ok(errors.some((e) => e.includes('Duplicate node id')));
  assert.ok(errors.some((e) => e.includes('Unclosed group block')));
});

test('Terraform IaC importer extracts hyphenated & indented resources and infers references', () => {
  const tf = `
  resource "aws_api_gateway_rest_api" "public-api" {
    name = "public-api"
  }

  resource "aws_lambda_function" "order-worker" {
    function_name = "order-worker"
    source_arn    = aws_api_gateway_rest_api.public-api.execution_arn
  }

  resource "aws_dynamodb_table" "orders" {
    name = "orders"
  }
`;
  const { format, graph } = importIacToDiagram(tf);
  assert.equal(format, 'terraform');
  assert.equal(graph.nodes.length, 3);
  assert.ok(graph.edges.some((e) => e.source.includes('order_worker') && e.target.includes('public_api')));
});

test('Bicep, Docker Compose (4-space + mapping depends_on), and Mermaid importers work accurately', () => {
  const bicep = `
resource kv 'Microsoft.KeyVault/vaults@2023-07-01' existing = {
  name: 'prod-kv'
}
resource fn 'Microsoft.Web/sites@2023-01-01' = {
  name: 'prod-fn'
  dependsOn: [
    kv
  ]
}
`;
  const bicepRes = importIacToDiagram(bicep);
  assert.equal(bicepRes.format, 'bicep');
  assert.equal(bicepRes.graph.nodes.length, 2);
  assert.equal(bicepRes.graph.edges.length, 1);

  const compose = `
services:
    api:
        image: "nginx:alpine"
        depends_on:
            db:
                condition: service_healthy
    db:
        image: postgres:16
`;
  const composeRes = importIacToDiagram(compose);
  assert.equal(composeRes.format, 'docker-compose');
  assert.equal(composeRes.graph.nodes.length, 2);
  assert.equal(composeRes.graph.edges.length, 1);

  const mermaid = `
flowchart TD
  Client[Web Client] -->|HTTPS| Gateway(API Gateway) -.-> Worker{Async Worker}
  Gateway <--> DB[Postgres]
`;
  const mermaidRes = importIacToDiagram(mermaid);
  assert.equal(mermaidRes.format, 'mermaid');
  assert.equal(mermaidRes.graph.direction, 'TB');
  assert.equal(mermaidRes.graph.nodes.length, 4);
  assert.equal(mermaidRes.graph.edges.length, 3);
  assert.equal(mermaidRes.graph.edges[1].dashed, true);
  assert.equal(mermaidRes.graph.edges[2].bidirectional, true);
});

test('ELK compound auto-layout computes non-overlapping coordinates with root margin and handles cycles', async () => {
  const laidOut = await computeElkLayout(DEFAULT_DIAGRAM);
  assert.ok(laidOut.groups[0].width && laidOut.groups[0].width > 100);
  assert.equal(hasComputedPositions(laidOut), true);
  // Verify (48, 48) root margin is preserved
  const minX = Math.min(...laidOut.nodes.map((n) => n.x ?? 0));
  const minY = Math.min(...laidOut.nodes.map((n) => n.y ?? 0));
  assert.ok(minX >= 48 && minY >= 48, `Expected root margin >= 48, got (${minX}, ${minY})`);

  for (let i = 0; i < laidOut.nodes.length; i++) {
    const a = laidOut.nodes[i];
    for (let j = i + 1; j < laidOut.nodes.length; j++) {
      const b = laidOut.nodes[j];
      const overlapX = (a.x ?? 0) < (b.x ?? 0) + (b.width ?? 0) && (a.x ?? 0) + (a.width ?? 0) > (b.x ?? 0);
      const overlapY = (a.y ?? 0) < (b.y ?? 0) + (b.height ?? 0) && (a.y ?? 0) + (a.height ?? 0) > (b.y ?? 0);
      assert.equal(overlapX && overlapY, false, `Nodes ${a.id} and ${b.id} overlap`);
    }
  }

  // Cyclic parentId must not hang or throw
  const cyclic: DiagramGraph = {
    ...DEFAULT_DIAGRAM,
    groups: [
      { id: 'a', label: 'A', parentId: 'b' },
      { id: 'b', label: 'B', parentId: 'a' },
    ],
  };
  const safeLaidOut = await computeElkLayout(cyclic);
  assert.equal(safeLaidOut.nodes.length, DEFAULT_DIAGRAM.nodes.length);
});

test('URL hash codec sanitizes malicious payloads and preserves valid positions', () => {
  const hash = encodeDiagramToHash(DEFAULT_DIAGRAM);
  assert.ok(hash.startsWith('#d='));
  const decoded = decodeDiagramFromHash(hash);
  assert.ok(decoded);
  assert.equal(decoded!.title, DEFAULT_DIAGRAM.title);

  // Malicious payload with XSS color, unknown pulse, and cyclic groups
  const evil = {
    title: 'Evil',
    groups: [
      { id: 'g1', label: 'G1', color: '" onload="alert(1)', parentId: 'g2' },
      { id: 'g2', label: 'G2', color: '#abc', parentId: 'g1' },
    ],
    nodes: [{ id: 'n1', icon: 'aws/lambda', label: 'Fn', x: 100, y: 200 }],
    edges: [{ id: 'e1', source: 'n1', target: 'n1', pulse: 'hacked', speed: 999 }],
  };
  const evilHash = `#d=${LZString.compressToEncodedURIComponent(JSON.stringify(evil))}`;
  const safe = decodeDiagramFromHash(evilHash);
  assert.ok(safe);
  assert.equal(safe!.groups[0].color, '#38BDF8');
  assert.equal(safe!.groups[1].color, '#aabbcc');
  assert.equal(safe!.edges[0].pulse, 'cyan');
  assert.equal(safe!.edges[0].speed, 3);
  assert.equal(hasComputedPositions(safe!), true);
  assert.equal(sanitizeHexColor('javascript:alert(1)'), '#38BDF8');
});

test('Isometric math projection round-trip and samplePolyline boundary values', () => {
  const iso = projectIso(120, 75, 0);
  const back = unprojectIso(iso.x, iso.y);
  assert.ok(Math.abs(back.x - 120) < 1e-6);
  assert.ok(Math.abs(back.y - 75) < 1e-6);

  const pts = [
    { x: 0, y: 0 },
    { x: 100, y: 0 },
    { x: 100, y: 100 },
  ];
  assert.deepEqual(samplePolyline(pts, 0), { x: 0, y: 0 });
  assert.deepEqual(samplePolyline(pts, 0.5), { x: 100, y: 0 });
  assert.deepEqual(samplePolyline(pts, 1), { x: 100, y: 100 });
});

test('SVG, Draw.io, and Excalidraw exporters escape XML, nest groups, and bind arrows', async () => {
  const laidOut = await computeElkLayout({
    ...DEFAULT_DIAGRAM,
    groups: [{ ...DEFAULT_DIAGRAM.groups[0], color: '" onload="alert(1)' }],
  });

  const svg = await renderDiagramToSvg(laidOut);
  assert.ok(!svg.includes('onload='), 'SVG must sanitize malicious group.color');
  assert.ok(svg.includes('marker-end="url(#xyzArrow-'));

  const drawio = await generateDrawioXml(laidOut);
  assert.ok(!drawio.includes('onload='), 'Draw.io must sanitize malicious group.color');
  assert.ok(drawio.includes('parent="2"'), 'Child nodes must nest inside group cell parent="2"');
  assert.ok(drawio.includes('&#xa;'), 'Draw.io multiline labels must use &#xa;');

  const excalidraw = JSON.parse(await generateExcalidrawJson(laidOut));
  const nodeRect = excalidraw.elements.find((e: any) => e.id === 'node_api');
  assert.ok(nodeRect.groupIds.length === 1, 'Node card should belong to a node groupId');
  assert.ok(nodeRect.boundElements.length >= 1, 'Node card should register bound arrows');
});

test('svgToReactJsx camelCases SVG attributes into valid TSX', () => {
  const raw = '<svg viewBox="0 0 24 24" class="icon"><path stroke-width="2" fill-rule="evenodd" clip-path="url(#a)"/></svg>';
  const jsx = svgToReactJsx('SampleIcon', raw);
  assert.ok(jsx.includes('strokeWidth="2"'));
  assert.ok(jsx.includes('fillRule="evenodd"'));
  assert.ok(jsx.includes('clipPath="url(#a)"'));
  assert.ok(jsx.includes('className="icon"'));
});

test('Ed25519 license key minting, verification, key rotation, and fail-closed production check', async () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const pubSpki = publicKey.export({ type: 'spki', format: 'der' });
  const rawPub = pubSpki.subarray(pubSpki.length - 32).toString('base64url');
  const privPkcs8 = privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64url');

  const key = mintLicenseKey('lead-architect@contoso.com', privPkcs8, 'v2');

  // Node CLI verifier
  const nodeRes = verifyLicenseKeyNode(key, rawPub);
  assert.equal(nodeRes.valid, true, nodeRes.error);
  assert.equal(nodeRes.payload?.kid, 'v2');

  // Web Crypto verifier with explicit pubkey
  const res = await verifyProLicenseKey(key, rawPub);
  assert.equal(res.valid, true, res.error);
  assert.equal(res.license?.email, 'lead-architect@contoso.com');
  assert.equal(res.license?.tier, 'pro');
  assert.equal(res.license?.kid, 'v2');

  // Tampered signature must fail
  const tampered = key.slice(0, -4) + 'AAAA';
  const bad = await verifyProLicenseKey(tampered, rawPub);
  assert.equal(bad.valid, false);

  // Production fail-closed when no PUBLIC_LICENSE_PUBKEY is configured
  const failClosed = await verifyProLicenseKey(key);
  assert.equal(failClosed.valid, false);
});

test('Studio history reducer: commits, coalesced live edits, undo/redo and the 100-step cap', async () => {
  const { createHistory, historyReducer, HISTORY_LIMIT } = await import('../studio/history.ts');
  const base: DiagramGraph = { ...DEFAULT_DIAGRAM, title: 'v0' };
  let s = createHistory(base);

  s = historyReducer(s, { type: 'commit', next: (g) => ({ ...g, title: 'v1' }) });
  assert.equal(s.graph.title, 'v1');
  assert.equal(s.past.length, 1);

  // A drag / typing burst is one undo step once flushed
  for (const t of ['v2a', 'v2b', 'v2c']) {
    s = historyReducer(s, { type: 'live', key: 'title', next: (g) => ({ ...g, title: t }) });
  }
  assert.equal(s.past.length, 1);
  s = historyReducer(s, { type: 'flush' });
  assert.equal(s.past.length, 2);

  s = historyReducer(s, { type: 'undo' });
  assert.equal(s.graph.title, 'v1');
  s = historyReducer(s, { type: 'undo' });
  assert.equal(s.graph.title, 'v0');
  s = historyReducer(s, { type: 'redo' });
  assert.equal(s.graph.title, 'v1');
  assert.equal(s.future.length, 1);

  // Undo while a live edit is pending reverts that edit first
  s = historyReducer(s, { type: 'live', key: 'x', next: (g) => ({ ...g, title: 'typing' }) });
  s = historyReducer(s, { type: 'undo' });
  assert.equal(s.graph.title, 'v1');
  assert.equal(s.future[0].title, 'typing');

  for (let i = 0; i < HISTORY_LIMIT + 20; i++) {
    s = historyReducer(s, { type: 'commit', next: (g) => ({ ...g, title: `c${i}` }) });
  }
  assert.equal(s.past.length, HISTORY_LIMIT);
  assert.equal(s.future.length, 0);
});

test('Studio graph ops: groups refit, removal, pasting, DSL merge keeps manual positions', async () => {
  const ops = await import('../studio/graph-ops.ts');
  const laid = await computeElkLayout(DEFAULT_DIAGRAM);

  // ELK output already wraps members, so refit is a no-op
  assert.equal(ops.refitGroups(laid), laid);

  const moved = ops.refitGroups({
    ...laid,
    nodes: laid.nodes.map((n) => (n.id === 'db' ? { ...n, x: (n.x ?? 0) + 400 } : n)),
  });
  assert.ok((moved.groups[0].width ?? 0) > (laid.groups[0].width ?? 0));

  const withoutGroup = ops.removeGroup(laid, 'prod_vnet');
  assert.equal(withoutGroup.groups.length, 0);
  assert.ok(withoutGroup.nodes.every((n) => n.groupId === undefined));

  const withoutNode = ops.removeNode(laid, 'orchestrator');
  assert.ok(withoutNode.edges.every((e) => e.source !== 'orchestrator' && e.target !== 'orchestrator'));

  const pasted = ops.pasteNode(laid, laid.nodes[1]);
  assert.equal(pasted.graph.nodes.length, laid.nodes.length + 1);
  assert.notEqual(pasted.id, laid.nodes[1].id);

  assert.equal(ops.addEdge(laid, 'user', 'api').id, null, 'duplicate edges are rejected');
  assert.ok(ops.addEdge(laid, 'user', 'llm').id);

  const manual = { ...laid, nodes: laid.nodes.map((n) => (n.id === 'user' ? { ...n, x: -500, y: -300 } : n)) };
  const parsed = parseXyzDsl(serializeXyzDsl(manual) + '\nextra_node [icon: ai/llm-model, label: "Extra"]').graph;
  const merged = ops.mergeDslEdit(manual, parsed);
  assert.equal(merged.needsLayout, false);
  const user = merged.graph.nodes.find((n) => n.id === 'user')!;
  assert.equal(user.x, -500);
  assert.equal(user.y, -300);
  assert.equal(hasComputedPositions(merged.graph), true);
});

test('sanitizeDiagramGraph validates opened files and autosaves', async () => {
  const { sanitizeDiagramGraph } = await import('../url-state/codec.ts');
  assert.equal(sanitizeDiagramGraph(null), null);
  assert.equal(sanitizeDiagramGraph({ hello: 'world' }), null);
  const safe = sanitizeDiagramGraph({
    nodes: [{ id: 'a', label: 'A', groupId: 'missing' }],
    edges: [{ source: 'a', target: 'a', pulse: 'nope' }],
    theme: 'weird',
  });
  assert.ok(safe);
  assert.equal(safe!.theme, 'executive-dark');
  assert.equal(safe!.nodes[0].groupId, undefined);
  assert.equal(safe!.nodes[0].icon, 'generic/compute');
  assert.equal(safe!.edges[0].pulse, 'cyan');
});
