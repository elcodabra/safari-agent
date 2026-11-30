// Builds seed recipes for the shared base from our own runs on live sites (docs/real-runs/{iphone,mac}/*.json).
// Same step mapping as content.js saveRecipe (profile.<key> -> role, user answer -> asked, optional -> none),
// then the same PII gate (RecipesShare.toShared). Output: firebase/seed-recipes.json. Nothing is uploaded here.
//   node firebase/build-seed.mjs
import { readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
const ROOT = path.join(import.meta.dirname, '..');
const RS = createRequire(import.meta.url)(path.join(ROOT, 'Extension/Resources/recipes-share.js'));

function recipeFromSession(s) {
  if (!s?.formFp || !Array.isArray(s.steps)) return null;
  const steps = [];
  for (const x of s.steps) {
    if (x.mode !== 'fill' || !x.label) continue;
    const m = /^profile\.(\w+)/.exec(x.reason || '');
    const role = m ? m[1] : /user answer|user agreed/.test(x.reason || '') || x.action === 'ask_user' ? 'asked' : /optional field/.test(x.reason || '') ? 'none' : null;
    if (!role || role.startsWith('__')) continue;
    const prev = steps.findIndex(y => y.match.label === x.label);
    const st = { match: { label: x.label, kind: x.kind || '', name: x.nameAttr || '' }, role, strategy: x.strategy || (x.action === 'ask_user' ? '' : x.action) };
    if (prev >= 0) { if (role !== 'asked' || steps[prev].role === 'asked') steps[prev] = { ...st, role: steps[prev].role === 'asked' ? 'asked' : role, strategy: st.strategy || steps[prev].strategy }; }
    else steps.push(st);
  }
  if (!steps.some(x => x.role !== 'none' && x.role !== 'asked')) return null;
  const u = new URL(s.origin || s.url || 'https://x/');
  return RS.toShared({ host: u.hostname, formFingerprint: s.formFp, steps }, { path: u.pathname });
}

const out = new Map(), report = [];
for (const dev of ['iphone', 'mac']) {
  const dir = path.join(ROOT, 'docs/real-runs', dev);
  if (!existsSync(dir)) continue;
  for (const f of readdirSync(dir).filter(f => f.endsWith('.json'))) {
    const r = JSON.parse(readFileSync(path.join(dir, f), 'utf8'));
    if (!r.ok || !r.session) { report.push(`${dev}/${f}: skipped (not ok)`); continue; }
    const g = recipeFromSession(r.session);
    if (!g) { report.push(`${dev}/${f}: no profile mappings`); continue; }
    if (!g.ok) { report.push(`${dev}/${f}: gate rejected ${g.reasons.join(',')}`); continue; }
    const key = RS.canonicalKey(g.recipe);
    const e = out.get(key) || { recipe: g.recipe, from: [] };
    e.from.push(`${dev}/${f}`); out.set(key, e);
  }
}
const seed = [...out.values()].map(e => ({ ...e.recipe, seededFrom: e.from }));
writeFileSync(path.join(ROOT, 'firebase/seed-recipes.json'), JSON.stringify(seed, null, 2));
console.log(report.join('\n'));
console.log(`seed: ${seed.length} recipes for ${new Set(seed.map(r => r.host)).size} hosts`);
