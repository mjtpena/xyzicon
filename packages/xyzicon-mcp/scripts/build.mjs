// Bundles the MCP server with esbuild.
//
// The server reuses the web app's DSL parser, IaC importer, SVG exporter, ELK layout, URL codec and
// blueprint data straight from `apps/web/src` (see src/web.ts). Those modules import `../catalog`,
// which in the web app is a browser-oriented module (MiniSearch index, relative `/icons/*.svg`
// fetches, silent fallback to `generic/client-web`). This build redirects that one import to
// `src/catalog.ts`, a Node-safe catalog with the same API that also records how each icon was
// resolved so the tools can return warnings. Nothing in `apps/web` is modified.
import { build } from 'esbuild';
import { rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const pkgDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const webLibDir = path.resolve(pkgDir, '../../apps/web/src/lib');
const webCatalogIndex = path.join(webLibDir, 'catalog', 'index.ts');
const mcpCatalog = path.join(pkgDir, 'src', 'catalog.ts');

const redirectWebCatalog = {
  name: 'redirect-web-catalog',
  setup(b) {
    b.onResolve({ filter: /^\.\.\/catalog(?:\/index(?:\.ts)?)?$/ }, (args) => {
      const importer = path.resolve(args.importer);
      if (importer.startsWith(webLibDir + path.sep)) {
        return { path: mcpCatalog };
      }
      return undefined;
    });
  },
};

rmSync(path.join(pkgDir, 'dist'), { recursive: true, force: true });

const result = await build({
  absWorkingDir: pkgDir,
  entryPoints: { index: 'src/index.ts', server: 'src/server.ts' },
  outdir: 'dist',
  bundle: true,
  splitting: true,
  format: 'esm',
  platform: 'node',
  target: 'node20',
  // Runtime dependencies (MCP SDK, zod, lz-string, elkjs) stay external and are installed from npm.
  packages: 'external',
  sourcemap: false,
  legalComments: 'none',
  metafile: true,
  logLevel: 'warning',
  plugins: [redirectWebCatalog],
});

const inputs = Object.keys(result.metafile.inputs).map((p) => path.resolve(pkgDir, p));
if (inputs.includes(webCatalogIndex)) {
  throw new Error('apps/web/src/lib/catalog/index.ts leaked into the MCP bundle; the catalog redirect is broken.');
}

const webInputs = inputs.filter((p) => p.includes(`${path.sep}apps${path.sep}web${path.sep}`));
console.log(`xyzicon-mcp: bundled ${inputs.length} modules (${webInputs.length} from apps/web) into dist/`);
