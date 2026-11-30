import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const srcDir = path.join(rootDir, 'service', 'src');
const outDirs = [
  path.join(rootDir, 'api', '_service'),
  path.join(rootDir, 'client', 'api', '_service'),
  path.join(rootDir, 'face-service', 'api', '_service'),
];

const require = createRequire(path.join(rootDir, 'client', 'package.json'));
const ts = require('typescript');

for (const outDir of outDirs) {
  if (fs.existsSync(outDir)) {
    fs.rmSync(outDir, { recursive: true, force: true });
  }
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'package.json'), JSON.stringify({ type: 'module' }, null, 2));
}

let count = 0;
function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full);
    } else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.d.ts')) {
      const rel = path.relative(srcDir, full);
      const source = fs.readFileSync(full, 'utf8');
      const result = ts.transpileModule(source, {
        fileName: full,
        compilerOptions: {
          target: ts.ScriptTarget.ES2023,
          module: ts.ModuleKind.ESNext,
          rewriteRelativeImportExtensions: true,
          esModuleInterop: true,
        },
      });
      const fixedImports = result.outputText.replace(
        /((?:from|import)\s+['"][^'"]+)\.ts(['"])/g,
        '$1.js$2'
      );
      for (const outDir of outDirs) {
        const outPath = path.join(outDir, rel.replace(/\.ts$/, '.js'));
        fs.mkdirSync(path.dirname(outPath), { recursive: true });
        fs.writeFileSync(outPath, fixedImports, 'utf8');
      }
      count += 1;
    }
  }
}

walk(srcDir);
console.log(`Compiled ${count} backend TypeScript modules to api/_service/ and client/api/_service/`);
