// Shared anonymized recipe base: local side only (export format, PII gate, quorum merge).
// No network here. Works as a classic script (globalThis.RecipesShare) and under node (module.exports).
globalThis.__recipesShareLoaded = 'start';
(function (root) {
  'use strict';
  const FORMAT_VERSION = 1;
  const QUORUM = 3;
  // Profile keys from Shared/Profiles.swift + background.js DEFAULT_PROFILE, plus common aliases. Role names are
  // field types, never values. (Found by seeding from live runs: jobTitle was missing and rejected whole recipes.)
  const ROLES = new Set(['asked', 'none', 'firstName', 'lastName', 'fullName', 'name', 'email', 'phone', 'address', 'street', 'city', 'zip', 'postcode', 'postalCode', 'country', 'state', 'region', 'company', 'jobTitle', 'birthday', 'birthDate', 'dob', 'gender', 'title', 'website', 'username', 'passport']);
  // Includes the names content.js fillField actually records (set, pick, calendar); found by feeding a real recipe.
  const STRATEGIES = new Set(['', 'fill', 'type', 'select', 'check', 'uncheck', 'click', 'choose', 'skip', 'fill_field', 'select_option', 'set_checkbox', 'set', 'pick', 'calendar', 'none', 'read']);
  const KINDS = /^[a-z_-]{0,20}$/;
  // Words that legitimately appear in field labels. Used to tell "First Name" from "John Smith".
  const FIELD_WORDS = new Set(('name first last full middle given family surname email e mail address phone mobile tel telephone number street city town zip postal post code country state region province company organization organisation birthday birth date day month year gender title website url username user login password confirm message comment subject your the of and or optional required house apartment apt suite floor line vorname nachname strasse straße stadt land telefon nom prénom prenom adresse ville pays téléphone nombre apellido correo dirección ciudad teléfono имя фамилия почта телефон адрес город страна').split(/\s+/));

  const PII = [
    ['email', /[^\s@]+@[^\s@]+\.[^\s@]+/],
    ['card', /(?:\d[ -]?){13,19}/],
    ['phone', /\+?\d[\d\s().-]{6,}\d/],
    ['digits', /\d{4,}/],
    ['iban', /\b[A-Z]{2}\d{2}[A-Z0-9]{10,30}\b/],
    ['url', /https?:\/\/|www\./i],
  ];

  function piiReason(s) {
    for (const [k, re] of PII) if (re.test(s)) return k;
    return null;
  }

  // Label gate: short, letters only, no PII, not a free-text sentence, not a personal name.
  function checkLabel(label) {
    if (typeof label !== 'string') return 'label-type';
    const l = label.trim();
    if (!l) return 'label-empty';
    if (l.length > 40) return 'label-long';
    const pii = piiReason(l); if (pii) return 'label-' + pii;
    // Letters, spaces and label punctuation ("Phone #:", "Fax No.:", "State, City"). Digits stay forbidden.
    if (/[^\p{L}\s*:?()/'#.,&-]/u.test(l)) return 'label-chars';
    const words = l.toLowerCase().replace(/[^\p{L}\s]/gu, ' ').split(/\s+/).filter(Boolean);
    if (words.length > 5) return 'label-freetext';
    const titled = l.split(/\s+/).filter(w => /^\p{Lu}\p{Ll}+$/u.test(w));
    if (titled.length >= 2 && !words.some(w => FIELD_WORDS.has(w))) return 'label-name';
    return null;
  }

  function checkNameAttr(n) {
    if (n === undefined || n === '') return null;
    if (typeof n !== 'string' || n.length > 40) return 'name-long';
    if (!/^[A-Za-z_\-\[\].]*$/.test(n)) return 'name-chars';
    return null;
  }

  function sanitizePath(path) {
    const p = String(path || '/').split(/[?#]/)[0];
    return '/' + p.split('/').filter(Boolean)
      .filter(seg => !/\d/.test(seg) && !/^[0-9a-f-]{8,}$/i.test(seg) && seg.length <= 30 && !piiReason(decodeURIComponentSafe(seg)))
      .join('/');
  }
  function decodeURIComponentSafe(s) { try { return decodeURIComponent(s); } catch { return s; } }

  function normLabel(l) { return l.trim().toLowerCase().replace(/[^\p{L}\s]/gu, '').replace(/\s+/g, ' ').trim(); }

  // Turn a local recipe (content.js shape) into a shareable record, or reject it.
  // Unknown keys are dropped (values, stats details, timestamps never leave the device).
  function toShared(local, opts = {}) {
    const reasons = [];
    if (!local || !Array.isArray(local.steps) || !local.steps.length) return { ok: false, reasons: ['no-steps'] };
    const host = String(local.host || '').toLowerCase();
    if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(host) || /^\d+\.\d+\.\d+\.\d+$/.test(host)) reasons.push('host');
    const fp = String(local.formFingerprint || '');
    if (!/^[0-9a-z]{1,13}-\d{1,3}$/.test(fp)) reasons.push('fingerprint');
    const steps = [];
    local.steps.forEach((s, i) => {
      const m = s && s.match || {};
      const r = checkLabel(m.label) || checkNameAttr(m.name);
      if (r) { reasons.push(`step${i}:${r}`); return; }
      const kind = String(m.kind || '');
      if (!KINDS.test(kind)) { reasons.push(`step${i}:kind`); return; }
      if (!ROLES.has(s.role)) { reasons.push(`step${i}:role`); return; }
      const strategy = String(s.strategy || '');
      if (/submit/i.test(strategy)) { reasons.push(`step${i}:submit`); return; }
      if (!STRATEGIES.has(strategy)) { reasons.push(`step${i}:strategy`); return; }
      if (s.value !== undefined || s.values !== undefined) { reasons.push(`step${i}:value`); return; }
      const out = { match: { label: normLabel(m.label), kind }, role: s.role, strategy };
      if (m.name) out.match.name = m.name;
      steps.push(out);
    });
    if (reasons.length) return { ok: false, reasons };
    return { ok: true, recipe: { v: FORMAT_VERSION, host, path: sanitizePath(opts.path), formFingerprint: fp, steps } };
  }

  // Stable identity of a recipe skeleton for quorum counting.
  function canonicalKey(r) {
    return JSON.stringify([r.host, r.path, r.formFingerprint, r.steps.map(s => [s.match.label, s.match.kind, s.match.name || '', s.role, s.strategy])]);
  }

  // submissions: [{ install, recipe, outcome: 'ok'|'fail'|'edited', at }]
  // Returns recipes confirmed by >= quorum distinct installs, scored with decay.
  function mergeQuorum(submissions, opts = {}) {
    const quorum = Math.max(QUORUM, opts.quorum || QUORUM);
    const now = opts.now || Date.now();
    const halfLife = opts.halfLifeMs || 90 * 864e5;
    const groups = new Map();
    for (const sub of submissions || []) {
      if (!sub || !sub.install || !sub.recipe) continue;
      const g = toShared(sub.recipe, { path: sub.recipe.path });
      if (!g.ok) continue;
      const key = canonicalKey(g.recipe);
      let e = groups.get(key);
      if (!e) groups.set(key, e = { recipe: g.recipe, okInstalls: new Set(), score: 0, lastSeen: 0 });
      const w = Math.pow(0.5, Math.max(0, now - (sub.at || now)) / halfLife);
      if (sub.outcome === 'ok' || !sub.outcome) { e.okInstalls.add(sub.install); e.score += w; }
      else e.score -= (sub.outcome === 'edited' ? 1 : 2) * w;
      e.lastSeen = Math.max(e.lastSeen, sub.at || now);
    }
    const out = [];
    for (const e of groups.values()) {
      if (e.okInstalls.size < quorum || e.score <= 0) continue;
      out.push({ ...e.recipe, support: e.okInstalls.size, score: Math.round(e.score * 1000) / 1000, lastSeen: e.lastSeen });
    }
    return out.sort((a, b) => b.score - a.score);
  }

  // Validate a shared recipe received from the base before using it as a hint.
  function acceptIncoming(r, currentHost) {
    if (!r || r.v !== FORMAT_VERSION || r.host !== String(currentHost).toLowerCase()) return false;
    if ((r.support || 0) < QUORUM) return false;
    return toShared(r, { path: r.path }).ok;
  }

  // ---- Firestore REST mapping (free-plan base: clients write documents directly, rules re-check the shape) ----
  // Document: {v, host, path, fp, install, outcome, at, s}. s = steps as "label|kind|name|role|strategy;..." so the
  // Firestore rules can validate every step with one regex (labels: lowercase letters and spaces only).
  function fromRecipe(item, install) {
    const r = item.recipe;
    return { v: r.v || FORMAT_VERSION, host: r.host, path: r.path || '/', fp: r.formFingerprint, install, outcome: item.outcome || 'ok',
      at: Math.round(item.at || Date.now()),
      s: r.steps.map(x => [x.match.label, x.match.kind || '', x.match.name || '', x.role, x.strategy || ''].join('|')).join(';') };
  }
  function toSubmission(d) {
    const steps = String(d.s || '').split(';').filter(Boolean).map(p => { const [label, kind, name, role, strategy] = p.split('|');
      return { match: Object.assign({ label, kind }, name ? { name } : {}), role, strategy: strategy || '' }; });
    return { install: d.install, outcome: d.outcome, at: d.at, recipe: { v: d.v, host: d.host, path: d.path, formFingerprint: d.fp, steps } };
  }
  function enc(v) {
    if (typeof v === 'string') return { stringValue: v };
    if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
    if (typeof v === 'boolean') return { booleanValue: v };
    if (Array.isArray(v)) return { arrayValue: { values: v.map(enc) } };
    if (v && typeof v === 'object') return { mapValue: { fields: toFields(v) } };
    return { nullValue: null };
  }
  function toFields(o) { const f = {}; for (const [k, v] of Object.entries(o)) f[k] = enc(v); return f; }
  function dec(v) {
    if ('stringValue' in v) return v.stringValue;
    if ('integerValue' in v) return Number(v.integerValue);
    if ('doubleValue' in v) return v.doubleValue;
    if ('booleanValue' in v) return v.booleanValue;
    if ('arrayValue' in v) return (v.arrayValue.values || []).map(dec);
    if ('mapValue' in v) return fromFields(v.mapValue.fields || {});
    return null;
  }
  function fromFields(f) { const o = {}; for (const [k, v] of Object.entries(f || {})) o[k] = dec(v); return o; }
  const firestore = { fromRecipe, toSubmission, toFields, fromFields };

  const api = { FORMAT_VERSION, QUORUM, checkLabel, sanitizePath, toShared, canonicalKey, mergeQuorum, acceptIncoming, firestore };
  // Always publish on globalThis: in Safari content scripts the CommonJS branch alone left RecipesShare undefined
  // (seen on iPhone: shared recipes downloaded but never applied, lib=false).
  if (typeof globalThis !== 'undefined') { globalThis.RecipesShare = api; globalThis.FSV = firestore; globalThis.__recipesShareLoaded = 'done'; }
  if (typeof module !== 'undefined' && module && module.exports) module.exports = api;
  else if (root) { root.RecipesShare = api; root.FSV = firestore; }
})(typeof globalThis !== 'undefined' ? globalThis : this);
