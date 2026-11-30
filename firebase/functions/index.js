// Shared anonymized recipe base: the only way in (Firestore rules deny all client access).
//   POST /recipes  {install, items:[{recipe, outcome, at}]} -> {accepted, rejected}
//   GET  /recipes?host=example.com                         -> recipes confirmed by >= 3 distinct installs AND networks
// Anti-abuse (App Check cannot attest a Safari extension):
//  - every record re-runs the PII gate (RecipesShare.toShared), whatever the client sends;
//  - rate limits per network (salted hash of the client IP, never the raw IP) and per install;
//  - quorum counts distinct networks, not install ids: 3 random ids from one IP never reach quorum.
const { onRequest } = require('firebase-functions/v2/https');
const { defineSecret } = require('firebase-functions/params');
const admin = require('firebase-admin');
const crypto = require('node:crypto');
const getAuth = () => admin.auth();
const RS = require('./recipes-share.js'); // copied from Extension/Resources by `npm run sync` (predeploy)
admin.initializeApp();
const db = admin.firestore();
const SALT = defineSecret('IP_SALT');
const MAX_BODY = 64 * 1024, MAX_ITEMS = 20, MAX_PER_HOST = 2000;
const LIMITS = { net: { perHour: 60 }, install: { perHour: 30 } };

const netOf = (req, salt) => {
  const ip = String(req.headers['x-forwarded-for'] || req.ip || '').split(',')[0].trim();
  // /24 for IPv4 and /48 for IPv6: one household or one cloud box counts as one network.
  const net = ip.includes(':') ? ip.split(':').slice(0, 3).join(':') : ip.split('.').slice(0, 3).join('.');
  return crypto.createHmac('sha256', salt).update(net).digest('hex').slice(0, 16);
};

// Fixed one-hour window counter in Firestore (transaction). Returns false when over the limit.
async function allow(kind, key, n) {
  const hour = Math.floor(Date.now() / 3600e3);
  const ref = db.collection('ratelimits').doc(`${kind}_${key}_${hour}`);
  return db.runTransaction(async t => {
    const s = await t.get(ref);
    const used = s.exists ? s.data().n : 0;
    if (used + n > LIMITS[kind].perHour) return false;
    t.set(ref, { n: used + n, expireAt: new Date((hour + 2) * 3600e3) }, { merge: true });
    return true;
  });
}

exports.recipes = onRequest({ region: 'europe-west1', cors: true, maxInstances: 3, concurrency: 40, memory: '256MiB', timeoutSeconds: 20, secrets: [SALT] }, async (req, res) => {
  try {
    const net = netOf(req, SALT.value());
    if (req.method === 'GET') {
      const host = String(req.query.host || '').toLowerCase();
      if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(host)) return res.status(400).json({ error: 'host' });
      if (!(await allow('net', net, 1))) return res.status(429).json({ error: 'rate' });
      const snap = await db.collection('submissions').where('host', '==', host).orderBy('at', 'desc').limit(MAX_PER_HOST).get();
      // Quorum by network: the install field fed to mergeQuorum is the network hash.
      const subs = snap.docs.map(d => d.data()).map(s => ({ install: s.net, recipe: s.recipe, outcome: s.outcome, at: s.at }));
      // Seed recipes (ours, from verified runs on live sites; written only with admin credentials by
      // firebase/seed.mjs) are served without a quorum. Crowd recipes for the same form win once they reach quorum.
      const crowd = RS.mergeQuorum(subs);
      const seeds = (await db.collection('seeds').where('host', '==', host).limit(50).get()).docs.map(d => d.data().recipe)
        .filter(r => !crowd.some(c => c.formFingerprint === r.formFingerprint))
        .map(r => ({ ...r, support: RS.QUORUM, score: 1, seed: true }));
      res.set('Cache-Control', 'public, max-age=300');
      return res.json([...crowd, ...seeds]);
    }
    if (req.method !== 'POST') return res.status(405).json({ error: 'method' });
    if (JSON.stringify(req.body || {}).length > MAX_BODY) return res.status(413).json({ error: 'size' });
    const install = String(req.body?.install || '');
    if (!/^[a-z0-9-]{8,64}$/i.test(install)) return res.status(400).json({ error: 'install' });
    const items = (Array.isArray(req.body.items) ? req.body.items : []).slice(0, MAX_ITEMS);
    if (!items.length) return res.json({ accepted: 0, rejected: 0 });
    // Optional Firebase Auth (Sign in with Apple in the app). An invalid token is ignored, not rejected:
    // sharing works without an account. Verified uploads carry the uid and get their own rate bucket.
    let uid = '';
    const authz = String(req.headers.authorization || '');
    if (authz.startsWith('Bearer ')) { try { uid = (await getAuth().verifyIdToken(authz.slice(7))).uid; } catch (_) {} }
    if (!(await allow('net', net, items.length)) || !(await allow('install', install, items.length))) return res.status(429).json({ error: 'rate' });
    const batch = db.batch();
    let accepted = 0, rejected = 0;
    for (const it of items) {
      const g = RS.toShared(it?.recipe, { path: it?.recipe?.path });
      if (!g.ok) { rejected++; continue; }
      const outcome = ['ok', 'fail', 'edited'].includes(it?.outcome) ? it.outcome : 'ok';
      batch.set(db.collection('submissions').doc(), { host: g.recipe.host, install, net, uid, recipe: g.recipe, outcome, at: Math.min(Date.now(), +it.at || Date.now()) });
      accepted++;
    }
    if (accepted) await batch.commit();
    return res.json({ accepted, rejected, verified: !!uid });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: 'internal' });
  }
});
exports.waitlist = require('./waitlist.js').waitlist;
