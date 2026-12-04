import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import LZString from 'lz-string';
import { parseXyzDsl, serializeXyzDsl } from '../dsl/parser.ts';
import { importIacToDiagram, RESOURCE_TO_ICON } from '../dsl/iac-importer.ts';
import { resolveIconMatch, searchIcons } from '../catalog/index.ts';
import { BLUEPRINTS } from '../../data/blueprints/index.ts';
import { pushRecent, readAutosave, readRecent, writeAutosave, MAX_RECENT } from '../studio/recent.ts';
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
  assert.equal(safe!.nodes[0].icon, 'generic/client-web');
  assert.equal(safe!.edges[0].pulse, 'cyan');
});

test('Terraform importer groups by VPC/subnet, imports modules, and never invents edges', () => {
  const tf = `
resource "aws_vpc" "main" { cidr_block = "10.0.0.0/16" }
resource "aws_subnet" "private" { vpc_id = aws_vpc.main.id }
resource "aws_lambda_function" "api" {
  vpc_config { subnet_ids = [aws_subnet.private.id] }
  environment { variables = { TABLE = aws_dynamodb_table.orders.name } }
}
resource "aws_dynamodb_table" "orders" { name = "orders" }
resource "aws_s3_bucket" "assets" { bucket = "x" }
module "cdn" {
  source = "terraform-aws-modules/cloudfront/aws"
  origin = aws_s3_bucket.assets.bucket_regional_domain_name
}
`;
  const { format, graph } = importIacToDiagram(tf);
  assert.equal(format, 'terraform');
  const subnet = graph.groups.find((g) => g.id === 'aws_subnet_private');
  assert.equal(subnet?.parentId, 'aws_vpc_main');
  assert.equal(graph.nodes.find((n) => n.id === 'aws_lambda_function_api')?.groupId, 'aws_subnet_private');
  assert.ok(!graph.nodes.some((n) => n.id === 'aws_vpc_main'), 'containers become groups, not nodes');
  assert.ok(graph.nodes.some((n) => n.id === 'module_cdn' && n.subtitle?.includes('cloudfront')));
  const pairs = graph.edges.map((e) => `${e.source}>${e.target}`).sort();
  assert.deepEqual(pairs, [
    'aws_lambda_function_api>aws_dynamodb_table_orders',
    'module_cdn>aws_s3_bucket_assets',
  ]);

  const unrelated = importIacToDiagram(`resource "aws_s3_bucket" "a" {}\nresource "aws_sqs_queue" "b" {}`);
  assert.equal(unrelated.graph.edges.length, 0, 'no fabricated chain between unrelated resources');
});

test('Bicep importer handles modules, conditions, loops, and parent:', () => {
  const bicep = `
resource sa 'Microsoft.Storage/storageAccounts@2023-01-01' = if (deployStorage) {
  name: 'st'
}
resource blobSvc 'Microsoft.Storage/storageAccounts/blobServices@2023-01-01' = {
  parent: sa
  name: 'default'
}
resource apps 'Microsoft.Web/sites@2022-03-01' = [for i in range(0, 3): {
  name: 'app\${i}'
  properties: { storage: sa.id }
}]
module net './modules/network.bicep' = {
  name: 'net'
}
`;
  const { format, graph } = importIacToDiagram(bicep);
  assert.equal(format, 'bicep');
  assert.deepEqual(graph.nodes.map((n) => n.id).sort(), ['apps', 'blobSvc', 'net', 'sa']);
  assert.match(graph.nodes.find((n) => n.id === 'apps')!.label, /×n/);
  assert.ok(graph.edges.some((e) => e.source === 'blobSvc' && e.target === 'sa' && e.label === 'parent'));
  assert.ok(graph.edges.some((e) => e.source === 'apps' && e.target === 'sa'));
});

test('Compose importer groups services by network and reads inline lists', () => {
  const compose = `
services:
  web:
    image: nginx:1.27
    networks: [frontend]
    depends_on: [api]
  api:
    image: node:22
    networks:
      - frontend
      - backend
    depends_on:
      - db
  db:
    image: postgres:16
    networks:
      - backend
networks:
  frontend:
  backend:
`;
  const { graph } = importIacToDiagram(compose);
  assert.deepEqual(graph.groups.map((g) => g.label).sort(), ['Backend', 'Frontend']);
  assert.equal(graph.nodes.find((n) => n.id === 'db')?.groupId, 'net_backend');
  assert.equal(graph.nodes.find((n) => n.id === 'web')?.groupId, 'net_frontend');
  assert.deepEqual(graph.edges.map((e) => `${e.source}>${e.target}`).sort(), ['api>db', 'web>api']);
  assert.ok(graph.edges.every((e) => !e.label), 'no invented TCP labels');
});

test('Mermaid importer: subgraphs, shapes, standalone nodes, & lists and arrow variants', () => {
  const mmd = `flowchart TB
  subgraph edge["Edge Tier"]
    cdn((CDN))
    waf{{WAF}}
  end
  subgraph core [Core Services]
    api[/API Gateway/]
    subgraph data [Data]
      db[(Postgres)]
    end
  end
  user>User]
  user --> cdn & waf
  cdn -- HTTPS --> api
  api -.-> db
  api ==> db
  waf --- api
  db -. replication .-> db2
`;
  const { graph } = importIacToDiagram(mmd);
  assert.equal(graph.direction, 'TB');
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  assert.equal(byId.get('cdn')?.label, 'CDN');
  assert.equal(byId.get('db')?.label, 'Postgres');
  assert.equal(byId.get('api')?.label, 'API Gateway');
  assert.equal(byId.get('user')?.label, 'User');
  assert.equal(byId.get('db')?.groupId, 'sg_data');
  assert.equal(graph.groups.find((g) => g.id === 'sg_data')?.parentId, 'sg_core');
  assert.equal(graph.groups.find((g) => g.id === 'sg_edge')?.label, 'Edge Tier');
  const edge = (s: string, t: string) => graph.edges.find((e) => e.source === s && e.target === t);
  assert.ok(edge('user', 'cdn') && edge('user', 'waf'), '& expands to both targets');
  assert.equal(edge('cdn', 'api')?.label, 'HTTPS');
  assert.equal(edge('api', 'db')?.dashed, true);
  assert.ok(edge('waf', 'api'));
  assert.equal(edge('db', 'db2')?.label, 'replication');
});

test('Mermaid export round-trips through the Mermaid importer', async () => {
  const { serializeMermaid } = await import('../dsl/mermaid-export.ts');
  const mmd = serializeMermaid(DEFAULT_DIAGRAM);
  assert.match(mmd, /^---\ntitle: /);
  const { format, graph } = importIacToDiagram(mmd);
  assert.equal(format, 'mermaid');
  assert.equal(graph.nodes.length, DEFAULT_DIAGRAM.nodes.length);
  assert.equal(graph.edges.length, DEFAULT_DIAGRAM.edges.length);
  assert.equal(graph.groups.length, DEFAULT_DIAGRAM.groups.length);
  assert.equal(graph.title, DEFAULT_DIAGRAM.title);
  for (const n of DEFAULT_DIAGRAM.nodes) {
    assert.equal(graph.nodes.find((x) => x.id === n.id)?.label, `${n.label}${n.subtitle ? ` ${n.subtitle}` : ''}`);
  }
});

test('DSL parser warns on unknown icons and undeclared endpoints, with stable edge ids', () => {
  const dsl = `
api: aws/api-gateway "API"
fn: aws/lamdba-typo-zzz "Fn"
api -> fn
api -> ghost
api -> fn
`;
  const { graph, errors, warnings } = parseXyzDsl(dsl);
  assert.equal(errors.length, 0);
  assert.ok(warnings.some((w) => w.includes('lamdba-typo-zzz')), warnings.join('; '));
  assert.ok(warnings.some((w) => w.includes('"ghost"')));
  assert.ok(!warnings.some((w) => w.includes('aws/api-gateway')), 'exact ids do not warn');
  assert.deepEqual(
    graph.edges.map((e) => e.id),
    ['e_api__fn', 'e_api__ghost', 'e_api__fn_2']
  );
  // Inserting a line above does not renumber existing edges
  const again = parseXyzDsl(`db: aws/dynamodb\ndb -> api\n${dsl}`);
  assert.ok(again.graph.edges.some((e) => e.id === 'e_api__ghost'));
});

test('PNG export size follows the diagram aspect ratio; Excalidraw labels bind to arrows', async () => {
  const { pngExportSize } = await import('../exporters/svg.ts');
  const laidOut = await computeElkLayout(DEFAULT_DIAGRAM);
  const wide = pngExportSize({ ...laidOut, direction: 'LR' }, 3);
  assert.equal(wide.width, 3840);
  const bounds = (await import('../exporters/svg.ts')).computeDiagramBounds(laidOut);
  const expected = Math.round(3840 * Math.min(1.6, Math.max(0.35, (bounds.height + 80) / (bounds.width + 80))));
  assert.equal(wide.height, expected);
  assert.deepEqual(pngExportSize(laidOut, 1, '16:9'), { width: 1280, height: 720 });

  const ex = JSON.parse(await generateExcalidrawJson(laidOut));
  const labelled = laidOut.edges.find((e) => e.label)!;
  const label = ex.elements.find((e: any) => e.id === `edgelbl_${labelled.id}`);
  const arrow = ex.elements.find((e: any) => e.id === `edge_${labelled.id}`);
  assert.equal(label.containerId, arrow.id);
  assert.ok(arrow.boundElements.some((b: any) => b.id === label.id && b.type === 'text'));
});

test('every importer and blueprint icon is an exact catalog id (no silent lookalike fallback)', () => {
  const bad: string[] = [];
  for (const [resource, icon] of Object.entries(RESOURCE_TO_ICON)) {
    if (resolveIconMatch(icon).match !== 'exact') bad.push(`importer ${resource} -> ${icon}`);
  }
  for (const bp of BLUEPRINTS) {
    for (const node of bp.graph.nodes) {
      if (resolveIconMatch(node.icon).match !== 'exact') bad.push(`blueprint ${bp.slug}: ${node.icon}`);
    }
  }
  assert.deepEqual(bad, []);
});

test('common shorthand ids and searches find the main service icon', () => {
  const expect: Record<string, string> = {
    'aws/sqs': 'aws/simple-queue-service',
    'aws/sns': 'aws/simple-notification-service',
    'aws/dynamodb': 'aws/dynamo-db',
    'aws/cloudfront': 'aws/cloud-front',
    'aws/eventbridge': 'aws/event-bridge',
    'aws/ecs': 'aws/elastic-container-service',
    'aws/eks': 'aws/elastic-kubernetes-service',
    'aws/vpc': 'aws/virtual-private-cloud',
    'azure/azure-openai': 'azure/azure-open-ai',
    'azure/service-bus': 'azure/azure-service-bus',
  };
  for (const [raw, id] of Object.entries(expect)) {
    const hit = resolveIconMatch(raw);
    assert.equal(hit.entry.id, id, raw);
    assert.equal(hit.match, 'alias', raw);
  }
  const top: Record<string, string> = {
    sqs: 'aws/simple-queue-service',
    sns: 'aws/simple-notification-service',
    cloudfront: 'aws/cloud-front',
    cloudwatch: 'aws/cloud-watch',
    dynamodb: 'aws/dynamo-db',
    eks: 'aws/elastic-kubernetes-service',
    s3: 'aws/simple-storage-service',
  };
  for (const [q, id] of Object.entries(top)) {
    assert.equal(searchIcons(q, { limit: 1 })[0]?.id, id, `search "${q}"`);
  }
});

test('Terraform import survives apostrophes in comments, heredocs and commented-out blocks', () => {
  const tf = [
    "# Lambda's role: don't forget the policy",
    'module "vpc" {',
    '  source = "terraform-aws-modules/vpc/aws"',
    '}',
    'resource "aws_iam_role" "api" {',
    '  assume_role_policy = <<POLICY',
    '{ "Statement": [ { "Effect": "Allow" } ] }',
    'POLICY',
    '}',
    '// resource "aws_s3_bucket" "commented_out" { }',
    'resource "aws_lambda_function" "api" {',
    '  role = aws_iam_role.api.arn',
    '  vpc_config { subnet_ids = module.vpc.private_subnets }',
    '}',
    'resource "aws_sqs_queue" "jobs" {',
    '  name = "jobs" # it\'s a queue',
    '}',
  ].join('\n');
  const { graph } = importIacToDiagram(tf, 'terraform');
  const ids = graph.nodes.map((n) => n.id).sort();
  assert.deepEqual(ids, ['aws_iam_role_api', 'aws_lambda_function_api', 'aws_sqs_queue_jobs']);
  const labels = graph.nodes.map((n) => n.label);
  assert.equal(new Set(labels).size, labels.length, `labels must be distinct: ${labels.join(', ')}`);
  assert.ok(graph.groups.some((g) => g.id === 'module_vpc'), 'network module becomes a group');
  assert.equal(graph.nodes.find((n) => n.id === 'aws_lambda_function_api')?.groupId, 'module_vpc');
  assert.equal(graph.nodes.find((n) => n.id === 'aws_sqs_queue_jobs')?.icon, 'aws/simple-queue-service');
  assert.ok(graph.edges.every((e) => e.source !== e.target));
});

test('DSL keeps an explicitly empty node label through serialize and parse', () => {
  const graph: DiagramGraph = {
    ...DEFAULT_DIAGRAM,
    nodes: DEFAULT_DIAGRAM.nodes.map((n, i) => (i === 0 ? { ...n, label: '' } : n)),
  };
  const { graph: parsed, errors } = parseXyzDsl(serializeXyzDsl(graph));
  assert.deepEqual(errors, []);
  assert.equal(parsed.nodes.length, graph.nodes.length);
  const cleared = parsed.nodes.find((n) => n.id === graph.nodes[0].id);
  assert.equal(cleared?.label, '');
  assert.equal(cleared?.icon, graph.nodes[0].icon);
});

test('autosave keeps a diagram another tab saved, and recent history dedupes and caps', () => {
  const mem = new Map<string, string>();
  const store = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) };
  const a: DiagramGraph = { ...DEFAULT_DIAGRAM, title: 'Tab A work' };
  const b: DiagramGraph = { ...DEFAULT_DIAGRAM, title: 'Tab B work' };

  let lastA = writeAutosave(store, a, 0, 1000);
  const lastB = writeAutosave(store, b, 0, 2000); // tab B never wrote before: A's save is newer → kept
  assert.equal(readAutosave(store)?.graph.title, 'Tab B work');
  assert.deepEqual(readRecent(store).map((r) => r.graph.title), ['Tab A work']);

  // Tab A (stale) saves again: B's newer save goes to recent instead of vanishing.
  lastA = writeAutosave(store, a, lastA, 3000);
  assert.deepEqual(readRecent(store).map((r) => r.graph.title), ['Tab B work', 'Tab A work']);
  assert.ok(lastB < lastA);

  // Same diagram again is not duplicated; the list is capped.
  pushRecent(store, { savedAt: 4000, graph: b });
  assert.equal(readRecent(store).filter((r) => r.graph.title === 'Tab B work').length, 1);
  for (let i = 0; i < MAX_RECENT + 3; i++) pushRecent(store, { savedAt: 5000 + i, graph: { ...a, title: `D${i}` } });
  assert.equal(readRecent(store).length, MAX_RECENT);
  // Empty diagrams are not kept.
  pushRecent(store, { savedAt: 9999, graph: { ...a, title: 'empty', nodes: [], edges: [], groups: [] } });
  assert.ok(!readRecent(store).some((r) => r.graph.title === 'empty'));
});
