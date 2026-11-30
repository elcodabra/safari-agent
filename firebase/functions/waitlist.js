// Hopla beta waitlist: POST /api/waitlist (Hosting rewrite) -> Firestore "waitlist" (admin SDK only; rules deny clients).
//   POST {email, consent:true, iphone?:'new'|'older'|'unsure', lang?, source?} -> 200 {ok:true} | 4xx/5xx {ok:false,error}
// Privacy:
//  - doc id = sha256(email): re-signups are idempotent and the response never reveals whether an email already exists;
//  - rate limit per salted hash of the client IP (never the raw IP), 5 per hour, in "waitlist_ratelimits",
//    plus a global daily cap on new sign-ups (CORS does not stop scripted callers);
//  - every doc carries expireAt/deleteAt, deleted by Firestore TTL (see firestore.indexes.json):
//    rate-limit docs after ~2 hours, waitlist entries 12 months after sign-up;
//  - consent is explicit (checkbox unchecked by default) and its time is stored as consentAt.
// TODO(double opt-in): send a confirmation email with a signed token and flip status 'pending' -> 'confirmed'
//  on click; purge 'pending' entries older than N days. No email is sent yet.
const { onRequest } = require('firebase-functions/v2/https');
const { defineSecret } = require('firebase-functions/params');
const admin = require('firebase-admin');
const crypto = require('node:crypto');

if (!admin.apps.length) admin.initializeApp();
const db = admin.firestore();
const { FieldValue } = require('firebase-admin/firestore'); // admin v13: not on admin.firestore
const SALT = defineSecret('IP_SALT'); // same secret as `recipes`

const MAX_BODY = 2 * 1024;
const PER_HOUR = 5;
const PER_DAY_GLOBAL = 1000; // accepted sign-up requests per UTC day across everyone
const RETAIN_MS = 365 * 24 * 3600e3; // privacy notice: never longer than 12 months
// Client IP = the Nth entry from the RIGHT of X-Forwarded-For. Left entries are set by the caller and
// can be forged; Google's front end appends the real peer address. Direct Cloud Run calls: 1 (last hop).
// Behind the Hosting rewrite the CDN adds its own hop: verify against one real logged request and set
// WAITLIST_XFF_HOPS to the position the client cannot set (likely 2) before relying on it.
const XFF_HOPS = Math.max(1, parseInt(process.env.WAITLIST_XFF_HOPS || '1', 10) || 1);
const IPHONE = ['new', 'older', 'unsure'];
// RFC-ish: local@domain.tld, no spaces, one @, a dot in the domain, TLD of 2+ letters.
const EMAIL_RE = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*\.[a-z]{2,}$/;
// Same-origin Hosting needs no CORS; these cover direct calls from the hosted site and local dev.
const CORS = [
  'https://safari-agent-recipes.web.app',
  'https://safari-agent-recipes.firebaseapp.com',
  /^http:\/\/localhost(:\d+)?$/,
  /^http:\/\/127\.0\.0\.1(:\d+)?$/,
];

const sha256 = s => crypto.createHash('sha256').update(s).digest('hex');
const ipKey = (req, salt) => {
  const parts = String(req.headers['x-forwarded-for'] || '').split(',').map(s => s.trim()).filter(Boolean);
  const ip = parts.length ? parts[Math.max(0, parts.length - XFF_HOPS)] : (req.ip || '');
  return crypto.createHmac('sha256', salt).update('waitlist:' + ip).digest('hex').slice(0, 24);
};
const fail = (res, code, error) => res.status(code).json({ ok: false, error });

// Fixed one-hour window per hashed IP. Returns false when over the limit.
async function allow(key) {
  const hour = Math.floor(Date.now() / 3600e3);
  const ref = db.collection('waitlist_ratelimits').doc(`${key}_${hour}`);
  return db.runTransaction(async t => {
    const s = await t.get(ref);
    const used = s.exists ? s.data().n : 0;
    if (used >= PER_HOUR) return false;
    t.set(ref, { n: used + 1, expireAt: new Date((hour + 2) * 3600e3) }, { merge: true });
    return true;
  });
}

function parse(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: 'body' };
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  if (!email || email.length > 254 || !EMAIL_RE.test(email)) return { error: 'email' };
  if (body.consent !== true) return { error: 'consent' };
  const iphone = body.iphone == null || body.iphone === '' ? null : body.iphone;
  if (iphone !== null && !IPHONE.includes(iphone)) return { error: 'iphone' };
  const str = (v, max, name, truncate) => {
    if (v == null || v === '') return { v: null };
    if (typeof v !== 'string' || (!truncate && v.length > max)) return { error: name };
    return { v: v.trim().slice(0, max) || null };
  };
  const lang = str(body.lang, 16, 'lang', true); // valid BCP-47 tags can be longer; keep the prefix
  if (lang.error) return lang;
  const source = str(body.source, 32, 'source');
  if (source.error) return source;
  return { email, iphone, lang: lang.v, source: source.v };
}

exports.waitlist = onRequest(
  { region: 'europe-west1', cors: CORS, maxInstances: 3, memory: '256MiB', timeoutSeconds: 10, secrets: [SALT] },
  async (req, res) => {
    try {
      if (req.method !== 'POST') { res.set('Allow', 'POST'); return fail(res, 405, 'method'); }
      const raw = req.rawBody ? req.rawBody.length : Buffer.byteLength(JSON.stringify(req.body || {}));
      if (raw > MAX_BODY) return fail(res, 413, 'size');
      if (!req.is('application/json')) return fail(res, 415, 'content-type');
      const p = parse(req.body);
      if (p.error) return fail(res, 400, p.error);
      if (!(await allow(ipKey(req, SALT.value())))) return fail(res, 429, 'rate');

      const ref = db.collection('waitlist').doc(sha256(p.email));
      const day = Math.floor(Date.now() / 86400e3);
      const capRef = db.collection('waitlist_ratelimits').doc(`global_${day}`);
      const ok = await db.runTransaction(async t => {
        const [s, c] = await Promise.all([t.get(ref), t.get(capRef)]);
        // Only fields the request actually sent: a re-signup without "iphone" must not wipe the earlier answer.
        const fields = { email: p.email, consentAt: FieldValue.serverTimestamp() };
        for (const k of ['iphone', 'lang', 'source']) if (p[k] != null && p[k] !== '') fields[k] = p[k];
        // Counted for new and existing emails alike, so hitting the cap never reveals whether an email exists.
        const used = c.exists ? c.data().n : 0;
        if (used >= PER_DAY_GLOBAL) return false;
        t.set(capRef, { n: used + 1, expireAt: new Date((day + 2) * 86400e3) }, { merge: true });
        if (s.exists) t.set(ref, { ...fields, updatedAt: FieldValue.serverTimestamp() }, { merge: true }); // keep status/createdAt/deleteAt
        else t.set(ref, { ...fields, status: 'pending', createdAt: FieldValue.serverTimestamp(), deleteAt: new Date(Date.now() + RETAIN_MS) });
        return true;
      });
      if (!ok) return fail(res, 429, 'rate');
      // Same answer for new and existing emails.
      return res.status(200).json({ ok: true });
    } catch (e) {
      console.error('waitlist', e && e.message);
      return fail(res, 500, 'internal');
    }
  }
);
