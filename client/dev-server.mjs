import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const ts = require('typescript');

const CLIENT_SRC = path.join(__dirname, 'src');
const PORT = Number(process.env.CLIENT_PORT || process.env.PORT || 5173);
const targetUrl = process.env.VITE_API_TARGET ? new URL(process.env.VITE_API_TARGET) : null;
const API_HOST = targetUrl?.hostname || '127.0.0.1';
const API_PORT = Number(targetUrl?.port || 4000);

/**
 * Collects CommonJS dependencies from client/node_modules using TypeScript AST
 * so React 18, ReactDOM, jsx-runtime, and TanStack Query run in the browser
 * with zero native .node binaries (bypassing Rollup/LightningCSS App Control blocks).
 */
function buildVendorRegistry() {
  const entrySpecs = [
    'react',
    'react/jsx-runtime',
    'react-dom',
    'react-dom/client',
    '@tanstack/react-query',
  ];

  const fileToId = new Map();
  const modules = [];

  function visit(resolvedFile) {
    if (fileToId.has(resolvedFile)) return fileToId.get(resolvedFile);
    const id = modules.length;
    modules.push('');
    fileToId.set(resolvedFile, id);

    const rawCode = fs.readFileSync(resolvedFile, 'utf8');
    const localRequire = createRequire(resolvedFile);
    const sf = ts.createSourceFile(resolvedFile, rawCode, ts.ScriptTarget.ES2022, true);
    const replacements = [];

    function walk(node) {
      if (
        ts.isCallExpression(node) &&
        ts.isIdentifier(node.expression) &&
        node.expression.text === 'require' &&
        node.arguments.length === 1 &&
        ts.isStringLiteral(node.arguments[0])
      ) {
        const spec = node.arguments[0].text;
        try {
          const targetPath = localRequire.resolve(spec);
          const depId = visit(targetPath);
          replacements.push({
            start: node.arguments[0].getStart(sf),
            end: node.arguments[0].getEnd(),
            text: String(depId),
          });
        } catch {
          // ignore optional dynamic/node requires
        }
      }
      ts.forEachChild(node, walk);
    }
    walk(sf);

    let patched = rawCode;
    replacements.sort((a, b) => b.start - a.start);
    for (const r of replacements) {
      patched = patched.slice(0, r.start) + r.text + patched.slice(r.end);
    }
    patched = patched.replace(/process\.env\.NODE_ENV/g, '"development"');

    modules[id] = patched;
    return id;
  }

  const entryIds = {};
  for (const spec of entrySpecs) {
    const resolved = require.resolve(spec);
    entryIds[spec] = visit(resolved);
  }

  const bundleScript = [
    'const __mods = {};',
    ...modules.map((code, id) => `__mods[${id}] = function(require, module, exports) {\n${code}\n};`),
    'const __cache = {};',
    'function __req(id) {',
    '  if (__cache[id]) return __cache[id].exports;',
    '  const m = { exports: {} };',
    '  __cache[id] = m;',
    '  __mods[id](__req, m, m.exports);',
    '  return m.exports;',
    '}',
    `export const ReactMod = __req(${entryIds['react']});`,
    `export const JsxRuntimeMod = __req(${entryIds['react/jsx-runtime']});`,
    `export const ReactDomMod = __req(${entryIds['react-dom']});`,
    `export const ReactDomClientMod = __req(${entryIds['react-dom/client']});`,
    `export const ReactQueryMod = __req(${entryIds['@tanstack/react-query']});`,
  ].join('\n');

  const reactExports = Object.keys(require('react')).filter((k) => k !== 'default' && /^[a-zA-Z_$][\w$]*$/.test(k));
  const reactQueryExports = Object.keys(require('@tanstack/react-query')).filter((k) => k !== 'default' && /^[a-zA-Z_$][\w$]*$/.test(k));

  return {
    '/vendor/bundle.js': bundleScript,
    '/vendor/react.js': `import { ReactMod } from '/vendor/bundle.js';\nexport default ReactMod;\nexport const { ${reactExports.join(', ')} } = ReactMod;\n`,
    '/vendor/react-jsx-runtime.js': `import { JsxRuntimeMod } from '/vendor/bundle.js';\nexport const { jsx, jsxs, Fragment } = JsxRuntimeMod;\nexport default JsxRuntimeMod;\n`,
    '/vendor/react-dom-client.js': `import { ReactDomClientMod } from '/vendor/bundle.js';\nexport default ReactDomClientMod;\nexport const { createRoot, hydrateRoot } = ReactDomClientMod;\n`,
    '/vendor/tanstack-react-query.js': `import { ReactQueryMod } from '/vendor/bundle.js';\nexport const { ${reactQueryExports.join(', ')} } = ReactQueryMod;\n`,
  };
}

function resolveSrcImport(fromFile, spec) {
  if (spec === 'react') return '/vendor/react.js';
  if (spec === 'react/jsx-runtime') return '/vendor/react-jsx-runtime.js';
  if (spec === 'react-dom/client') return '/vendor/react-dom-client.js';
  if (spec === '@tanstack/react-query') return '/vendor/tanstack-react-query.js';
  if (spec.startsWith('.')) {
    const base = path.resolve(path.dirname(fromFile), spec);
    for (const candidate of [base, `${base}.tsx`, `${base}.ts`, `${base}.jsx`, `${base}.js`]) {
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        const rel = path.relative(CLIENT_SRC, candidate).replace(/\\/g, '/');
        return `/src/${rel}`;
      }
    }
  }
  return spec;
}

function transpileTsModule(filePath) {
  const source = fs.readFileSync(filePath, 'utf8');
  const withoutCss = source.replace(/^\s*import\s+['"][^'"]+\.css['"];?\s*$/gm, '');
  const result = ts.transpileModule(withoutCss, {
    fileName: filePath,
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
      jsxImportSource: 'react',
      esModuleInterop: true,
    },
  });

  // Rewrite import/export specifiers for browser ESM
  return result.outputText.replace(
    /(from\s+['"]|import\s+['"])([^'"]+)(['"])/g,
    (_m, pre, spec, post) => `${pre}${resolveSrcImport(filePath, spec)}${post}`
  );
}

function buildHtmlShell() {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>BUDDY V2.4-PROD — Real-Time Biometric & Recruitment Command Center</title>
    <link rel="preconnect" href="https://fonts.googleapis.com" />
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
    <link href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700&display=swap" rel="stylesheet" />
    <link href="https://fonts.googleapis.com/css2?family=Material+Symbols+Outlined:opsz,wght,FILL,GRAD@20..48,100..700,0..1,-50..200" rel="stylesheet" />
    <script src="https://cdn.tailwindcss.com"></script>
    <script>
      tailwind.config = {
        darkMode: 'class',
        theme: {
          extend: {
            colors: {
              'on-primary': '#ffffff',
              'surface-container-high': '#e2e7ff',
              secondary: '#006c49',
              'on-error': '#ffffff',
              background: '#faf8ff',
              'on-primary-container': '#eeefff',
              'on-surface-variant': '#434655',
              'surface-tint': '#0053db',
              'surface-dim': '#d2d9f4',
              'tertiary-fixed': '#ffddb8',
              'on-surface': '#131b2e',
              'on-tertiary-fixed': '#2a1700',
              'tertiary-fixed-dim': '#ffb95f',
              'secondary-fixed-dim': '#4edea3',
              'on-secondary-container': '#00714d',
              'primary-fixed': '#dbe1ff',
              'primary-container': '#2563eb',
              'on-secondary-fixed': '#002113',
              'inverse-on-surface': '#eef0ff',
              'surface-container-lowest': '#ffffff',
              'surface-container': '#eaedff',
              outline: '#737686',
              'surface-container-low': '#f2f3ff',
              'on-secondary-fixed-variant': '#005236',
              'secondary-fixed': '#6ffbbe',
              'outline-variant': '#c3c6d7',
              'surface-variant': '#dae2fd',
              'on-error-container': '#93000a',
              'secondary-container': '#6cf8bb',
              surface: '#faf8ff',
              'on-tertiary-fixed-variant': '#653e00',
              'surface-container-highest': '#dae2fd',
              'on-secondary': '#ffffff',
              'on-tertiary-container': '#ffeedd',
              error: '#ba1a1a',
              'surface-bright': '#faf8ff',
              tertiary: '#784b00',
              'error-container': '#ffdad6',
              'on-background': '#131b2e',
              'primary-fixed-dim': '#b4c5ff',
              'inverse-surface': '#283044',
              'on-primary-fixed': '#00174b',
              'tertiary-container': '#996100',
              'on-primary-fixed-variant': '#003ea8',
              'on-tertiary': '#ffffff',
              'inverse-primary': '#b4c5ff',
              primary: '#004ac6',
            },
            spacing: {
              'space-sm': '0.5rem',
              'space-md': '1rem',
              'space-xs': '0.25rem',
              gutter: '1rem',
              'space-lg': '1.5rem',
              'space-xl': '2rem',
              margin: '1.5rem',
            },
          },
        },
      };
    </script>
    <style>
      body { font-family: 'Plus Jakarta Sans', system-ui, sans-serif; font-variant-numeric: tabular-nums; margin: 0; }
      .dark { background: #0b1120; color: #f1f5f9; }
      .text-display-lg { font-size: 40px; line-height: 48px; letter-spacing: -0.02em; font-weight: 700; }
      .text-headline-lg { font-size: 28px; line-height: 36px; letter-spacing: -0.015em; font-weight: 600; }
      .text-headline-md { font-size: 22px; line-height: 28px; letter-spacing: -0.01em; font-weight: 600; }
      .text-headline-sm { font-size: 18px; line-height: 24px; font-weight: 600; }
      .text-title-md { font-size: 16px; line-height: 22px; font-weight: 600; }
      .text-body-md { font-size: 14px; line-height: 20px; font-weight: 400; }
      .text-body-sm { font-size: 12px; line-height: 16px; font-weight: 400; }
      .text-label-lg { font-size: 14px; line-height: 20px; font-weight: 600; }
      .text-label-md { font-size: 12px; line-height: 16px; letter-spacing: 0.02em; font-weight: 600; }
      .text-label-sm { font-size: 11px; line-height: 14px; letter-spacing: 0.03em; font-weight: 600; }
    </style>
  </head>
  <body class="bg-background font-body-md text-on-surface antialiased">
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>`;
}

function isApiHealthy(port, host = '127.0.0.1') {
  return new Promise((resolve) => {
    const req = http.get(
      { hostname: host, port, path: '/health', timeout: 500 },
      (res) => {
        if (res.statusCode !== 200) {
          res.resume();
          resolve(false);
          return;
        }
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          try {
            const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
            const features = Array.isArray(parsed.features) ? parsed.features : [];
            resolve(features.includes('confirmations') && features.includes('resume-storage'));
          } catch {
            resolve(false);
          }
        });
      }
    );
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
    req.on('error', () => resolve(false));
  });
}

function canBindPort(port) {
  return new Promise((resolve) => {
    const probe = net.createServer();
    probe.once('error', () => resolve(false));
    probe.once('listening', () => {
      probe.close(() => resolve(true));
    });
    probe.listen(port, '0.0.0.0');
  });
}

async function findAvailablePort(startPort, maxAttempts = 20) {
  for (let p = startPort; p < startPort + maxAttempts; p += 1) {
    if (await canBindPort(p)) return p;
  }
  throw new Error(`No free TCP port found between ${startPort} and ${startPort + maxAttempts - 1}`);
}

if (process.argv.includes('--check')) {
  const vendors = buildVendorRegistry();

  // Execute the bundled CJS runtime in a browser-like VM (no Node globals)
  const vmScript =
    vendors['/vendor/bundle.js'].replace(/^export const /gm, 'var ') +
    '\n({ ReactMod, JsxRuntimeMod, ReactDomMod, ReactDomClientMod, ReactQueryMod });';
  const win = {
    addEventListener() {},
    removeEventListener() {},
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    location: { hostname: 'localhost', protocol: 'http:' },
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    MessageChannel,
    performance,
    console,
    navigator: { userAgent: 'Mozilla/5.0' },
    document: {
      documentElement: { style: {} },
      createElement: () => ({
        style: {},
        setAttribute() {},
        getAttribute: () => null,
        addEventListener() {},
        removeEventListener() {},
      }),
      addEventListener() {},
      removeEventListener() {},
    },
  };
  win.window = win;
  win.self = win;
  win.globalThis = win;
  const vmResult = vm.runInNewContext(vmScript, win);
  if (
    typeof vmResult.ReactMod?.createElement !== 'function' ||
    typeof vmResult.JsxRuntimeMod?.jsx !== 'function' ||
    typeof vmResult.ReactDomClientMod?.createRoot !== 'function' ||
    typeof vmResult.ReactQueryMod?.QueryClient !== 'function'
  ) {
    throw new Error('Vendor bundle browser-VM check failed: missing core React/Query exports');
  }

  // Transpile every TS/TSX file under src/ and verify all ESM imports resolve
  const srcFiles = [];
  function walkSrc(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walkSrc(full);
      else if (/\.(ts|tsx)$/.test(entry.name)) srcFiles.push(full);
    }
  }
  walkSrc(CLIENT_SRC);

  const unresolved = [];
  let totalBytes = 0;
  for (const file of srcFiles) {
    const js = transpileTsModule(file);
    totalBytes += js.length;
    for (const m of js.matchAll(/(?:from\s+['"]|import\s+['"])([^'"]+)['"]/g)) {
      const spec = m[1];
      if (!spec.startsWith('/vendor/') && !spec.startsWith('/src/')) {
        unresolved.push({ file: path.relative(__dirname, file), spec });
      }
    }
  }
  if (unresolved.length > 0) {
    throw new Error(`Unresolved browser imports: ${JSON.stringify(unresolved)}`);
  }

  console.log('Pure-JS client self-check OK:', {
    vendorModules: Object.keys(vendors).length,
    bundleBytes: vendors['/vendor/bundle.js'].length,
    srcFilesChecked: srcFiles.length,
    transpiledBytes: totalBytes,
    hasReactCreateElement: typeof vmResult.ReactMod.createElement === 'function',
    hasCreateRoot: typeof vmResult.ReactDomClientMod.createRoot === 'function',
    hasQueryClient: typeof vmResult.ReactQueryMod.QueryClient === 'function',
  });
  process.exit(0);
}

const vendorFiles = buildVendorRegistry();

async function start() {
  const listenPort = await findAvailablePort(PORT);
  if (listenPort !== PORT) {
    console.log(`Port ${PORT} is already in use; starting frontend on http://localhost:${listenPort}`);
  }

  let serviceProc = null;
  let apiPort = API_PORT;
  const healthyOnDefault = await isApiHealthy(API_PORT, API_HOST);
  if (!targetUrl && !healthyOnDefault) {
    apiPort = await findAvailablePort(API_PORT);
    if (apiPort !== API_PORT) {
      console.log(`Port ${API_PORT} is busy; starting backend service on 127.0.0.1:${apiPort}`);
    }
    const entry = path.resolve(__dirname, '..', 'service', 'src', 'index.ts');
    serviceProc = spawn(process.execPath, [entry], {
      cwd: path.resolve(__dirname, '..', 'service'),
      env: {
        ...process.env,
        PORT: String(apiPort),
        CORS_ORIGINS: `http://localhost:${listenPort},http://127.0.0.1:${listenPort},http://localhost:5173,http://127.0.0.1:5173`,
      },
      stdio: 'inherit',
    });
    for (let i = 0; i < 25; i += 1) {
      if ((await isApiHealthy(apiPort, API_HOST)) || !(await canBindPort(apiPort))) break;
      await new Promise((r) => setTimeout(r, 100));
    }
  }

  const server = http.createServer((req, res) => {
    const reqUrl = req.url || '/';
    const pathname = reqUrl.split('?')[0];

    if (
      pathname.startsWith('/api/') ||
      pathname.startsWith('/uploads/') ||
      pathname === '/health' ||
      pathname === '/metrics'
    ) {
      const proxyReq = http.request(
        {
          hostname: API_HOST,
          port: apiPort,
          path: reqUrl,
          method: req.method,
          headers: req.headers,
        },
        (proxyRes) => {
          res.writeHead(proxyRes.statusCode || 502, proxyRes.headers);
          proxyRes.pipe(res);
        }
      );
      proxyReq.on('error', (err) => {
        res.writeHead(502, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: `Backend unreachable: ${err.message}` }));
      });
      req.pipe(proxyReq);
      return;
    }

    if (vendorFiles[pathname]) {
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
      res.end(vendorFiles[pathname]);
      return;
    }

    if (pathname.startsWith('/src/')) {
      const rel = pathname.slice(5);
      const target = path.resolve(CLIENT_SRC, rel);
      if (target.startsWith(CLIENT_SRC) && fs.existsSync(target) && fs.statSync(target).isFile()) {
        if (target.endsWith('.ts') || target.endsWith('.tsx')) {
          res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
          res.end(transpileTsModule(target));
          return;
        }
      }
    }

    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(buildHtmlShell());
  });

  // WebSocket proxy tunnel (/ws -> 127.0.0.1:apiPort)
  server.on('upgrade', (req, clientSocket, head) => {
    const upstream = net.connect(apiPort, API_HOST, () => {
      const reqLines = [
        `${req.method} ${req.url} HTTP/${req.httpVersion}`,
        ...Object.entries(req.headers).map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : v}`),
        '\r\n',
      ];
      upstream.write(reqLines.join('\r\n'));
      if (head && head.length) upstream.write(head);
      upstream.pipe(clientSocket);
      clientSocket.pipe(upstream);
    });
    upstream.on('error', () => clientSocket.destroy());
    clientSocket.on('error', () => upstream.destroy());
  });

  server.on('error', (err) => {
    console.error(`Dev server error on port ${listenPort}:`, err.message);
    process.exit(1);
  });

  server.listen(listenPort, '0.0.0.0', () => {
    console.log(
      `BUDDY React Dev Server (pure-JS TypeScript, zero native addons) running at http://localhost:${listenPort} (API -> 127.0.0.1:${apiPort})`
    );
  });

  const cleanup = (exitNow = true) => {
    if (serviceProc && !serviceProc.killed) {
      try {
        serviceProc.kill();
      } catch {
        // ignore
      }
    }
    if (exitNow) {
      server.close();
      process.exit(0);
    }
  };
  process.on('SIGINT', () => cleanup(true));
  process.on('SIGTERM', () => cleanup(true));
  process.on('exit', () => cleanup(false));
}

start();
