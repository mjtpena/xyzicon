import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setIconFetcher } from '../dist/server.js';
import { call, connect, decodeStudioUrl, fetchLog, stubFetch } from './helpers.mjs';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

let client;
let close;
before(async () => {
  ({ client, close } = await connect());
});
after(async () => {
  await close();
});

const TERRAFORM = `
resource "aws_api_gateway_rest_api" "api" {
  name = "orders"
}

resource "aws_lambda_function" "handler" {
  function_name = "orders-handler"
  environment {
    variables = {
      TABLE = aws_dynamodb_table.orders.name
    }
  }
}

resource "aws_dynamodb_table" "orders" {
  name = "orders"
}

resource "aws_api_gateway_integration" "proxy" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  uri         = aws_lambda_function.handler.invoke_arn
}
`;

const VALID_DSL = `title: Orders
view: 2d

group vpc "Production VPC" [color: #38BDF8] {
  api: aws/api-gateway "Orders API"
  fn: aws/lambda "Handler" | "Node 20"
}
db: aws/dynamodb "Orders Table"

api -> fn: "invoke"
fn -> db: "PutItem" [pulse: amber]
`;

describe('server', () => {
  test('reports the version from package.json and registers every tool', async () => {
    assert.equal(client.getServerVersion().version, pkg.version);
    const { tools } = await client.listTools();
    assert.deepEqual(
      tools.map((t) => t.name).sort(),
      [
        'generate_architecture_diagram',
        'get_blueprint',
        'get_icon_svg',
        'import_iac',
        'list_reference_blueprints',
        'list_vendors',
        'render_svg',
        'search_cloud_icons',
        'validate_dsl',
      ]
    );
  });
});

describe('search_cloud_icons', () => {
  test('finds icons by alias and honours the vendor filter and limit', async () => {
    const { json } = await call(client, 'search_cloud_icons', { query: 'lambda' });
    assert.equal(json.icons[0].id, 'aws/lambda');
    assert.match(json.icons[0].url, /\/icons\/aws\/lambda$/);

    const gcp = await call(client, 'search_cloud_icons', { query: 'kubernetes', vendor: 'gcp', limit: 3 });
    assert.ok(gcp.json.count > 0 && gcp.json.count <= 3);
    assert.ok(gcp.json.icons.every((i) => i.vendor === 'gcp'));
  });
});

describe('get_icon_svg', () => {
  test('returns bundled SVG markup for a core icon without fetching', async () => {
    const before = fetchLog.length;
    const { isError, json, texts } = await call(client, 'get_icon_svg', { id: 'aws/lambda' });
    assert.equal(isError, false);
    assert.equal(json.id, 'aws/lambda');
    assert.equal(json.source, 'bundled');
    assert.equal(json.match, 'exact');
    assert.match(texts[1], /^<svg[\s>]/);
    assert.equal(fetchLog.length, before);
  });

  test('fetches non-core icons from the absolute xyzicon URL', async () => {
    const { json, texts } = await call(client, 'get_icon_svg', { id: 'aws/activate' });
    assert.equal(json.source, 'remote');
    assert.equal(json.svgUrl, 'https://xyzicon.com/icons/aws/activate.svg');
    assert.ok(fetchLog.includes('https://xyzicon.com/icons/aws/activate.svg'));
    assert.match(texts[1], /data-stub="activate.svg"/);
  });

  test('resolves aliases and warns on fuzzy matches', async () => {
    const alias = await call(client, 'get_icon_svg', { id: 'cosmosdb' });
    assert.equal(alias.json.match, 'alias');
    assert.deepEqual(alias.json.warnings, []);

    const compact = await call(client, 'get_icon_svg', { id: 'aws/dynamodb' });
    assert.equal(compact.json.id, 'aws/dynamo-db');
    assert.equal(compact.json.match, 'alias');

    const fuzzy = await call(client, 'get_icon_svg', { id: 'azure/cosmos-thing' });
    assert.equal(fuzzy.json.id, 'azure/azure-cosmos-db');
    assert.equal(fuzzy.json.match, 'fuzzy');
    assert.match(fuzzy.json.warnings[0], /fuzzy-matched/);
  });

  test('returns an error with suggestions for unknown ids instead of a fallback icon', async () => {
    for (const id of ['aws/qwxyz-teleporter', 'aws/not-a-real-service-zzz', 'zzz-unknown-icon']) {
      const { isError, json } = await call(client, 'get_icon_svg', { id });
      assert.equal(isError, true, `${id} should be unknown`);
      assert.equal(json.error, `Unknown icon id "${id}".`);
      assert.ok(Array.isArray(json.suggestions));
    }
  });
});

describe('list_vendors', () => {
  test('lists every vendor with counts that add up to the catalog size', async () => {
    const { json } = await call(client, 'list_vendors');
    assert.deepEqual(
      json.vendors.map((v) => v.id),
      ['aws', 'azure', 'gcp', 'k8s', 'ai', 'entra', 'fabric', 'dynamics365', 'powerplatform', 'generic']
    );
    assert.ok(json.vendors.find((v) => v.id === 'fabric').iconCount > 0);
    assert.equal(
      json.vendors.reduce((sum, v) => sum + v.iconCount, 0),
      json.totalIcons
    );
    const aws = json.vendors.find((v) => v.id === 'aws');
    assert.equal(aws.short, 'AWS');
    assert.ok(aws.categories.length > 0);
  });
});

describe('generate_architecture_diagram', () => {
  test('encodes a decodable Studio link and DSL', async () => {
    const { texts } = await call(client, 'generate_architecture_diagram', {
      title: 'Orders',
      nodes: [
        { id: 'api', icon: 'aws/api-gateway', label: 'API' },
        { id: 'fn', icon: 'lambda', label: 'Handler' },
      ],
      edges: [{ source: 'api', target: 'fn', label: 'invoke' }],
    });
    const url = texts[0].match(/https:\/\/xyzicon\.com\/studio#d=\S+/)[0];
    const graph = decodeStudioUrl(url);
    assert.equal(graph.title, 'Orders');
    assert.deepEqual(
      graph.nodes.map((n) => n.icon),
      ['aws/api-gateway', 'aws/lambda']
    );
    assert.match(texts[0], /api -> fn: "invoke"/);
    assert.doesNotMatch(texts[0], /### Warnings/);
  });

  test('warns about unknown icons, duplicate ids, unknown groups and dangling edges', async () => {
    const { texts } = await call(client, 'generate_architecture_diagram', {
      title: 'Broken',
      groups: [
        { id: 'g', label: 'G' },
        { id: 'g', label: 'G again' },
      ],
      nodes: [
        { id: 'a', icon: 'definitely-not-an-icon-xyz', label: 'A' },
        { id: 'a', icon: 'aws/lambda', label: 'A twin' },
        { id: 'b', icon: 'aws/lambda', label: 'B', groupId: 'missing' },
      ],
      edges: [
        { source: 'a', target: 'b' },
        { source: 'a', target: 'ghost' },
      ],
    });
    const text = texts[0];
    assert.match(text, /Unknown icon "definitely-not-an-icon-xyz"/);
    assert.match(text, /Duplicate node id "a"/);
    assert.match(text, /Duplicate group id "g"/);
    assert.match(text, /Node "b" references unknown group "missing"/);
    assert.match(text, /Dropped edge a -> ghost: unknown node id "ghost"/);
    const graph = decodeStudioUrl(text.match(/https:\/\/xyzicon\.com\/studio#d=\S+/)[0]);
    assert.equal(graph.nodes.length, 2);
    assert.equal(graph.edges.length, 1);
  });

  test('warns when the Studio URL exceeds 8 KB', async () => {
    const nodes = Array.from({ length: 120 }, (_, i) => ({
      id: `n${i}`,
      icon: 'aws/lambda',
      label: `Service ${i} ${Math.random().toString(36).slice(2)}`,
      subtitle: Array.from({ length: 4 }, () => Math.random().toString(36).slice(2)).join(' '),
    }));
    const { texts } = await call(client, 'generate_architecture_diagram', { title: 'Huge', nodes });
    assert.match(texts[0], /Studio URL is \d+\.\d KB \(over 8 KB\)/);
  });
});

describe('validate_dsl', () => {
  test('accepts valid DSL and returns a Studio link', async () => {
    const { json } = await call(client, 'validate_dsl', { dsl: VALID_DSL });
    assert.equal(json.valid, true);
    assert.deepEqual(json.errors, []);
    assert.deepEqual(json.warnings, []);
    assert.deepEqual(json.stats, { groups: 1, nodes: 3, edges: 2 });
    assert.equal(json.settings.view, '2d');
    assert.equal(decodeStudioUrl(json.studioUrl).nodes[2].icon, 'aws/dynamo-db');
  });

  test('reports duplicate ids and syntax errors as errors', async () => {
    const { json } = await call(client, 'validate_dsl', {
      dsl: 'a: aws/lambda "A"\na: aws/s3 "Again"\nthis is not dsl\ngroup g "G" {\n',
    });
    assert.equal(json.valid, false);
    assert.ok(json.errors.some((e) => /Duplicate node id "a"/.test(e)));
    assert.ok(json.errors.some((e) => /Could not parse "this is not dsl"/.test(e)));
    assert.ok(json.errors.some((e) => /Unclosed group/.test(e)));
    assert.equal(json.studioUrl, undefined);
  });

  test('warns about unknown icons and edges to undeclared nodes', async () => {
    const { json } = await call(client, 'validate_dsl', {
      dsl: 'a: aws/lambda "A"\nb: aws/qwxyz-teleporter "B"\na -> b\na -> mystery',
    });
    assert.equal(json.valid, true);
    assert.ok(json.warnings.some((w) => /Unknown icon "aws\/qwxyz-teleporter"/.test(w)));
    assert.ok(json.warnings.some((w) => /undeclared node "mystery"/.test(w)));
    assert.ok(!json.warnings.some((w) => /icon "mystery"/i.test(w)), 'undeclared node is reported once');
  });
});

describe('import_iac', () => {
  test('imports Terraform with reference edges', async () => {
    const { isError, json } = await call(client, 'import_iac', { source: TERRAFORM, title: 'Orders TF' });
    assert.equal(isError, false);
    assert.equal(json.format, 'terraform');
    assert.equal(json.detected, true);
    const icons = Object.fromEntries(json.nodes.map((n) => [n.id, n.icon]));
    assert.equal(icons.aws_lambda_function_handler, 'aws/lambda');
    assert.equal(icons.aws_dynamodb_table_orders, 'aws/dynamo-db');
    assert.ok(
      json.edges.some((e) => e.source === 'aws_lambda_function_handler' && e.target === 'aws_dynamodb_table_orders')
    );
    assert.equal(decodeStudioUrl(json.studioUrl).title, 'Orders TF');
    assert.match(json.dsl, /^title: Orders TF/);
  });

  test('warns about unmapped resource types and never invents edges', async () => {
    const { json } = await call(client, 'import_iac', {
      source: 'resource "foo_quantum_flux" "x" {}\nresource "aws_lambda_function" "y" {}',
    });
    assert.ok(json.warnings.some((w) => /Unknown icon "foo quantum flux"/.test(w)), json.warnings.join('\n'));
    assert.equal(json.edges.length, 0);
    assert.ok(json.warnings.some((w) => /diagram has no edges/.test(w)));
  });

  test('imports Bicep, Docker Compose and Mermaid', async () => {
    const bicep = await call(client, 'import_iac', {
      source: `resource kv 'Microsoft.KeyVault/vaults@2023-07-01' = {\n  name: 'kv'\n}\nresource app 'Microsoft.Web/sites@2023-01-01' = {\n  properties: {\n    vault: kv.id\n  }\n}`,
    });
    assert.equal(bicep.json.format, 'bicep');
    assert.deepEqual(bicep.json.edges, [{ source: 'app', target: 'kv' }]);

    const compose = await call(client, 'import_iac', {
      source: 'services:\n  web:\n    image: nginx:1.27\n    depends_on:\n      - db\n  db:\n    image: postgres:16\n',
    });
    assert.equal(compose.json.format, 'docker-compose');
    assert.deepEqual(compose.json.edges, [{ source: 'web', target: 'db' }]);

    const mermaid = await call(client, 'import_iac', { source: 'flowchart TD\n  user[User] --> api[API Gateway]\n  api --> db[(Postgres)]' });
    assert.equal(mermaid.json.format, 'mermaid');
    assert.equal(mermaid.json.stats.edges, 2);
    assert.equal(decodeStudioUrl(mermaid.json.studioUrl).direction, 'TB');
  });

  test('errors when nothing is recognised', async () => {
    const { isError, json } = await call(client, 'import_iac', { source: 'just some prose', format: 'bicep' });
    assert.equal(isError, true);
    assert.match(json.error, /No bicep resources were recognised/);
  });
});

describe('list_reference_blueprints / get_blueprint', () => {
  test('lists all 24 blueprints generated from the web data', async () => {
    const { json } = await call(client, 'list_reference_blueprints');
    assert.equal(json.count, 24);
    assert.equal(new Set(json.blueprints.map((b) => b.slug)).size, 24);
    assert.ok(json.blueprints.every((b) => b.nodes > 0 && b.pageUrl.endsWith(b.slug)));

    const free = await call(client, 'list_reference_blueprints', { tier: 'free' });
    assert.ok(free.json.count > 0 && free.json.blueprints.every((b) => b.tier === 'free'));
    const ai = await call(client, 'list_reference_blueprints', { category: 'ai' });
    assert.ok(ai.json.blueprints.every((b) => b.category === 'AI & Agentic'));
  });

  test('returns the full graph, DSL and a #d= link for free blueprints', async () => {
    const { json } = await call(client, 'get_blueprint', { slug: 'aws-serverless-event-driven-microservices' });
    assert.equal(json.tier, 'free');
    assert.ok(json.graph.nodes.length > 0);
    assert.match(json.dsl, /^title: AWS Serverless/);
    assert.deepEqual(decodeStudioUrl(json.studioUrl).nodes.length, json.graph.nodes.length);
  });

  test('keeps the license-gated Studio link for pro blueprints', async () => {
    const { json } = await call(client, 'get_blueprint', { slug: 'kubernetes-production-gitops-platform' });
    assert.equal(json.tier, 'pro');
    assert.equal(json.requiresProLicense, true);
    assert.equal(json.studioUrl, 'https://xyzicon.com/studio?blueprint=kubernetes-production-gitops-platform');
    assert.ok(json.graph.edges.length > 0);
  });

  test('errors with suggestions for unknown slugs', async () => {
    const { isError, json } = await call(client, 'get_blueprint', { slug: 'kubernetes-gitops' });
    assert.equal(isError, true);
    assert.ok(json.suggestions.includes('kubernetes-production-gitops-platform'));
  });
});

describe('render_svg', () => {
  test('renders laid-out SVG from DSL with embedded icons', async () => {
    const { isError, json, texts } = await call(client, 'render_svg', { dsl: VALID_DSL });
    assert.equal(isError, false);
    const svg = texts[1];
    assert.match(svg, /^<svg xmlns="http:\/\/www.w3.org\/2000\/svg"/);
    assert.match(svg, /Orders API/);
    assert.match(svg, /data:image\/svg\+xml;base64,/);
    assert.equal(json.bytes, Buffer.byteLength(svg));
    assert.deepEqual(json.warnings, []);
    // ELK layout ran: nodes are not stacked on the default position.
    const xs = [...svg.matchAll(/<image href="[^"]+" x="([\d.-]+)"/g)].map((m) => m[1]);
    assert.equal(new Set(xs).size, 3);
  });

  test('renders blueprints and Studio URLs, with overrides', async () => {
    const bp = await call(client, 'render_svg', { blueprint: 'gcp-realtime-streaming-lakehouse', theme: 'executive-light' });
    assert.equal(bp.json.theme, 'executive-light');
    assert.match(bp.texts[1], /#F8FAFC/);

    const gen = await call(client, 'validate_dsl', { dsl: VALID_DSL });
    const fromUrl = await call(client, 'render_svg', { studioUrl: gen.json.studioUrl, view: 'isometric' });
    assert.equal(fromUrl.json.view, 'isometric');
    assert.match(fromUrl.texts[1], /3D ISOMETRIC XYZ/);
  });

  test('warns when an icon SVG cannot be fetched', async () => {
    const { client: offline, close: closeOffline } = await connect({ fetchIcon: null });
    try {
      const { json } = await call(offline, 'render_svg', { dsl: 'a: aws/amplify "A"\nb: aws/lambda "B"\na -> b' });
      assert.ok(json.warnings.some((w) => /Could not load the SVG for "aws\/amplify"/.test(w)), json.warnings.join('\n'));
    } finally {
      await closeOffline();
      setIconFetcher(stubFetch);
    }
  });

  test('rejects missing, ambiguous and invalid sources', async () => {
    assert.equal((await call(client, 'render_svg', {})).isError, true);
    assert.equal((await call(client, 'render_svg', { dsl: 'a: aws/lambda', blueprint: 'x' })).isError, true);
    const bad = await call(client, 'render_svg', { dsl: 'nonsense line' });
    assert.equal(bad.isError, true);
    assert.ok(bad.json.errors.length > 0);
    assert.equal((await call(client, 'render_svg', { studioUrl: 'https://xyzicon.com/studio' })).isError, true);
  });
});
