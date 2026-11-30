// Uploads firebase/seed-recipes.json into Firestore `seeds` (admin access via the Firebase CLI login token;
// clients cannot write there, the rules deny all). Each seed is re-checked with the PII gate first.
//   node firebase/build-seed.mjs && node firebase/seed.mjs
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import path from 'node:path';
const ROOT = path.join(import.meta.dirname, '..');
const RS = createRequire(import.meta.url)(path.join(ROOT, 'Extension/Resources/recipes-share.js'));
const tok = JSON.parse(readFileSync(path.join(homedir(), '.config/configstore/firebase-tools.json'), 'utf8')).tokens.access_token;
const base = 'https://firestore.googleapis.com/v1/projects/safari-agent-recipes/databases/(default)/documents';
const seeds = JSON.parse(readFileSync(path.join(ROOT, 'firebase/seed-recipes.json'), 'utf8'));
let ok = 0, bad = 0;
for (const s of seeds) {
  const g = RS.toShared(s, { path: s.path });
  if (!g.ok) { bad++; console.log('rejected', s.host, g.reasons.join(',')); continue; }
  const id = (g.recipe.host + '_' + g.recipe.formFingerprint).replace(/[^a-z0-9_.-]/gi, '_');
  const r = await fetch(`${base}/seeds/${id}`, { method: 'PATCH', headers: { authorization: 'Bearer ' + tok, 'content-type': 'application/json' },
    body: JSON.stringify({ fields: RS.firestore.toFields({ host: g.recipe.host, recipe: g.recipe, at: Date.now() }) }) });
  if (r.ok) ok++; else { bad++; console.log(s.host, r.status, (await r.text()).slice(0, 200)); }
}
console.log(`seeded ${ok}, failed ${bad}`);
