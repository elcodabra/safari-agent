// Shared anonymized recipe base: a tiny dependency-free server.
//   POST /v1/recipes  {install, items:[{recipe, outcome, at}]}  -> {accepted, rejected}
//   GET  /v1/recipes?host=example.com                         -> [recipe with support>=quorum]
// Every record is re-checked with the same PII gate as on device (RecipesShare.toShared), so a modified
// client cannot store values. Storage: one JSON file (DATA env), fine for a prototype.
// Run: PORT=8792 DATA=server/data.json node server/recipes-server.mjs
import http from 'node:http';
import { readFileSync, writeFileSync, existsSync, renameSync } from 'node:fs';
import { createRequire } from 'node:module';
const RS = createRequire(import.meta.url)('../Extension/Resources/recipes-share.js');

const PORT = +(process.env.PORT || 8792);
const DATA = process.env.DATA || new URL('./data.json', import.meta.url).pathname;
const MAX_BODY = 64 * 1024, MAX_ITEMS = 50, MAX_SUBS = 200000;
let subs = existsSync(DATA) ? JSON.parse(readFileSync(DATA, 'utf8')) : [];
const save = () => { writeFileSync(DATA + '.tmp', JSON.stringify(subs)); renameSync(DATA + '.tmp', DATA); };

export function ingest(body) {
  const install = String(body?.install || '');
  if (!/^[a-z0-9-]{8,64}$/i.test(install)) return { error: 'install' };
  let accepted = 0, rejected = 0;
  for (const it of (Array.isArray(body.items) ? body.items : []).slice(0, MAX_ITEMS)) {
    const g = RS.toShared(it?.recipe, { path: it?.recipe?.path });
    const outcome = ['ok', 'fail', 'edited'].includes(it?.outcome) ? it.outcome : 'ok';
    if (!g.ok) { rejected++; continue; }
    subs.push({ install, recipe: g.recipe, outcome, at: Math.min(Date.now(), +it.at || Date.now()) });
    accepted++;
  }
  if (subs.length > MAX_SUBS) subs = subs.slice(-MAX_SUBS);
  if (accepted) save();
  return { accepted, rejected };
}
export function query(host) {
  host = String(host || '').toLowerCase();
  return RS.mergeQuorum(subs.filter(s => s.recipe.host === host));
}

const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  const send = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json', 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type' }); res.end(JSON.stringify(obj)); };
  if (req.method === 'OPTIONS') return send(204, {});
  if (u.pathname !== '/v1/recipes' && u.pathname !== '/') return send(404, { error: 'not found' });
  if (req.method === 'GET') return send(200, query(u.searchParams.get('host')));
  if (req.method !== 'POST') return send(405, { error: 'method' });
  let b = '';
  req.on('data', d => { b += d; if (b.length > MAX_BODY) req.destroy(); });
  req.on('end', () => { try { const r = ingest(JSON.parse(b)); send(r.error ? 400 : 200, r); } catch { send(400, { error: 'json' }); } });
});
if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) server.listen(PORT, () => console.log('recipes server on', PORT));
export { server };
