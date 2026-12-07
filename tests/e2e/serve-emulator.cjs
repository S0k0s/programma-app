const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');

const root = path.resolve(__dirname, '../..');
const port = Number(process.env.AICOACH_E2E_PORT || 4177);
const projectId = 'demo-aicoach-upgrade';
const firebaseConfig = `const FIREBASE_CONFIG = { apiKey: 'demo-only', authDomain: '${projectId}.firebaseapp.com', projectId: '${projectId}', appId: '1:000000000000:web:000000000000000000000000' };\nconst TELEMETRY_CONFIG = {};\n`;
const mime = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.cjs': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.woff2': 'font/woff2'
};

function allowed(relative) {
  return relative === 'index.html' || relative === 'firebase-config.js' ||
    relative === 'manifest.json' || relative === 'sw.js' || relative === 'favicon.svg' || relative === 'build-info.json' ||
    relative.startsWith('lib/') || relative.startsWith('program_templates/') || relative.startsWith('assets/');
}

const server = http.createServer(async (req, res) => {
  if (!['GET', 'HEAD'].includes(req.method)) { res.writeHead(405).end(); return; }
  let pathname;
  try { pathname = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname); }
  catch { res.writeHead(400).end(); return; }
  const relative = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  if (!allowed(relative) || relative.split('/').includes('..')) { res.writeHead(404).end(); return; }
  try {
    let body;
    if (relative === 'firebase-config.js') body = firebaseConfig;
    else {
      const filename = path.resolve(root, relative);
      if (!filename.startsWith(root + path.sep)) { res.writeHead(404).end(); return; }
      body = await fs.readFile(filename);
      if (relative === 'index.html') {
        const html = body.toString('utf8');
        const needle = 'firebase.initializeApp(FIREBASE_CONFIG);';
        if (html.split(needle).length !== 2) throw new Error('expected exactly one Firebase initialization point');
        body = html.replace(needle, `${needle}\nfirebase.auth().useEmulator('http://127.0.0.1:9099');\nfirebase.firestore().useEmulator('127.0.0.1', 8080);`);
      }
    }
    res.writeHead(200, {
      'Content-Type': mime[path.extname(relative)] || 'application/octet-stream',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff'
    });
    if (req.method === 'HEAD') res.end(); else res.end(body);
  } catch (error) {
    res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Local acceptance server error');
    process.stderr.write(`E2E static server error: ${error.message}\n`);
  }
});

server.listen(port, '127.0.0.1', () => process.stdout.write(`E2E server ready on 127.0.0.1:${port}\n`));
process.on('SIGTERM', () => server.close(() => process.exit(0)));
process.on('SIGINT', () => server.close(() => process.exit(0)));
