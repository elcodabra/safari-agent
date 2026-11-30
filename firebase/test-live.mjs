// node firebase/test-live.mjs : hits the LIVE `recipes` function (project safari-agent-recipes) like the extension.
// Checks: direct Firestore access is closed; the PII gate runs server-side; 3 install ids from ONE network do not
// reach quorum (sybil); the per-install rate limit returns 429. Uses a fresh fake host per run.
import { createRequire } from 'node:module';
const RS = createRequire(import.meta.url)('../Extension/Resources/recipes-share.js');
const FN = 'https://europe-west1-safari-agent-recipes.cloudfunctions.net/recipes';
const FS = 'https://firestore.googleapis.com/v1/projects/safari-agent-recipes/databases/(default)/documents';
const host = 'selftest-' + Date.now() + '.example.com';
const recipe = RS.toShared({ host, formFingerprint: 'abc123-4', steps: [{ match: { label: 'Email', kind: 'email' }, role: 'email', strategy: 'set' }, { match: { label: 'Текст сообщения', kind: 'textarea' }, role: 'asked', strategy: '' }] }, { path: '/c' }).recipe;
const post = async body => { const r = await fetch(FN, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); return [r.status, await r.json().catch(() => null)]; };
const res = {};
res.fsDirectWrite = (await fetch(FS + '/submissions', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"fields":{}}' })).status;
res.fsDirectRead = (await fetch(FS + ':runQuery', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ structuredQuery: { from: [{ collectionId: 'submissions' }], limit: 1 } }) })).status;
res.badInstall = (await post({ install: 'x', items: [] }))[0];
res.piiValue = (await post({ install: 'selftest-aaaa', items: [{ recipe: { ...recipe, steps: [{ ...recipe.steps[0], value: 'me@x.com' }] } }] }))[1];
res.piiLabel = (await post({ install: 'selftest-aaaa', items: [{ recipe: { ...recipe, steps: [{ match: { label: 'me@x.com', kind: 'email' }, role: 'email', strategy: 'set' }] } }] }))[1];
for (const i of ['aaaa', 'bbbb', 'cccc']) res['ok_' + i] = (await post({ install: 'selftest-' + i, items: [{ recipe }] }))[1];
const g = await fetch(FN + '?host=' + host); res.get = g.status; res.quorumSameNetwork = (await g.json()).length;
res.badHost = (await fetch(FN + '?host=x')).status;
let st = 200, n = 0; while (st === 200 && n < 40) { st = (await post({ install: 'selftest-flood', items: [{ recipe: { ...recipe, host: 'flood.example.com' } }] }))[0]; n++; }
res.rateLimitedAfter = st === 429 ? n : 'never';
console.log(JSON.stringify(res));
const ok = res.fsDirectWrite === 403 && res.fsDirectRead === 403 && res.badInstall === 400 && res.piiValue?.rejected === 1 && res.piiLabel?.rejected === 1
  && ['aaaa', 'bbbb', 'cccc'].every(i => res['ok_' + i]?.accepted === 1) && res.get === 200 && res.quorumSameNetwork === 0 && res.badHost === 400 && res.rateLimitedAfter === 31;
console.log(ok ? 'all live checks passed' : 'MISMATCH'); process.exit(ok ? 0 : 1);

// Optional: ID_TOKEN=<Firebase ID token> checks that the function verifies Firebase Auth (Sign in with Apple in the app).
if (process.env.ID_TOKEN) {
  const r = await fetch(FN, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + process.env.ID_TOKEN },
    body: JSON.stringify({ install: 'selftest-auth1', items: [{ recipe: { ...recipe, host: 'auth-' + host } }] }) });
  const j = await r.json();
  const bad = await (await fetch(FN, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer junk' },
    body: JSON.stringify({ install: 'selftest-auth2', items: [{ recipe: { ...recipe, host: 'auth2-' + host } }] }) })).json();
  console.log(JSON.stringify({ verified: j.verified, junkVerified: bad.verified }));
  if (j.verified !== true || bad.verified !== false) { console.error('auth check failed'); process.exit(1); }
  console.log('auth check passed');
}
