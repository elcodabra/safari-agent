// Keeps a tunnel to test-sites up for manual testing on the phone, opens one page once.
import { execFileSync, spawn } from 'node:child_process';
import http from 'node:http';
import path from 'node:path';
import { readFileSync, existsSync, statSync } from 'node:fs';
const SITES = path.resolve(import.meta.dirname, '..', 'test-sites');
const PORT = +(process.env.PORT || 8799);
const page = process.argv[2] || '/site1-spa/';
http.createServer((req, res) => {
  let f = path.join(SITES, decodeURIComponent(req.url.split('?')[0]));
  if (existsSync(f) && statSync(f).isDirectory()) f = path.join(f, 'index.html');
  if (!existsSync(f)) { res.writeHead(404); return res.end(); }
  if (req.method === 'POST') { res.writeHead(200, { 'content-type': 'text/html' }); return res.end('<h1>Submitted</h1>'); }
  const ct = f.endsWith('.js') ? 'text/javascript' : f.endsWith('.css') ? 'text/css' : 'text/html; charset=utf-8';
  res.writeHead(200, { 'content-type': ct, 'cache-control': 'no-store' }); res.end(readFileSync(f));
}).listen(PORT, '127.0.0.1');
const cf = spawn('cloudflared', ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${PORT}`], { stdio: ['ignore', 'pipe', 'pipe'] });
process.on('SIGTERM', () => { cf.kill(); process.exit(0); });
const base = await new Promise(r => { const on = d => { const m = String(d).match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/); if (m) r(m[0]); }; cf.stdout.on('data', on); cf.stderr.on('data', on); });
console.log('BASE', base);
await new Promise(r => setTimeout(r, +(process.env.DNS_WAIT || 60) * 1000));
execFileSync('xcrun', ['devicectl', 'device', 'process', 'launch', '--device', process.env.DEVICE || '00008150-001458862183401C', '--payload-url', base + page, 'com.apple.mobilesafari'], { stdio: 'ignore' });
console.log('OPENED', base + page);
