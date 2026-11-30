// Device check of the app -> Safari handoff ("Repeat" / New task / Siri / share sheet all use a pending task).
// 1) launch the app with -pendingURL/-pendingGoal (Debug only) so it writes the pending task,
// 2) open the plain page in Safari (no agent-test), 3) the content script picks the task up and runs it.
// The page has no test mode, so nothing is confirmed or submitted: we wait for the review screen and screenshot it.
import { execFileSync, spawn } from 'node:child_process';
import http from 'node:http';
import path from 'node:path';
import { readFileSync, existsSync, statSync } from 'node:fs';

const ROOT = path.resolve(import.meta.dirname, '..');
const SITES = path.join(ROOT, 'test-sites');
const DEVICE = process.env.DEVICE || '00008150-001458862183401C';
const PORT = +(process.env.PORT || 8798);
const sitePath = process.argv[2] || '/site5-datepicker/';
const goal = process.argv[3] || 'Book me a seat for 12.03.2027. Show me before sending.';
const OUT = process.env.OUT || '/tmp/pending.png';

http.createServer((req, res) => {
  let f = path.join(SITES, decodeURIComponent(req.url.split('?')[0]));
  if (existsSync(f) && statSync(f).isDirectory()) f = path.join(f, 'index.html');
  if (!existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }); res.end(readFileSync(f));
}).listen(PORT, '127.0.0.1');

const cf = spawn('cloudflared', ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${PORT}`], { stdio: ['ignore', 'pipe', 'pipe'] });
process.on('exit', () => cf.kill());
const base = await new Promise(r => { const on = d => { const m = String(d).match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/); if (m) r(m[0]); }; cf.stdout.on('data', on); cf.stderr.on('data', on); });
for (let i = 0; i < 30; i++) { try { if ((await fetch(base + sitePath)).ok) break; } catch (_) {} await new Promise(r => setTimeout(r, 1000)); }
await new Promise(r => setTimeout(r, +(process.env.DNS_WAIT || 60) * 1000)); // let the phone resolve the new host
const url = base + sitePath;
const dc = (...a) => execFileSync('xcrun', ['devicectl', 'device', ...a], { stdio: 'ignore' });
dc('process', 'launch', '--device', DEVICE, '--terminate-existing', 'dev.elcodabra.safariagent', '--', '-skipOnboarding', '-pendingURL', url, '-pendingGoal', goal);
await new Promise(r => setTimeout(r, 3000));
dc('process', 'launch', '--device', DEVICE, '--payload-url', url, 'com.apple.mobilesafari');
console.log('opened', url);
await new Promise(r => setTimeout(r, +(process.env.WAIT || 120) * 1000));
dc('capture', 'screenshot', '--device', DEVICE, '--destination', OUT);
console.log('screenshot', OUT);
process.exit(0);
