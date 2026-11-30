// node harness/test-recipes-share.mjs
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
const require = createRequire(import.meta.url);
const RS = require('../Extension/Resources/recipes-share.js');

let n = 0;
const t = (name, fn) => { fn(); n++; console.log('ok', name); };
const step = (label, role = 'email', extra = {}) => ({ match: { label, kind: 'email', name: 'email' }, role, strategy: 'fill', ...extra });
const local = (steps, over = {}) => ({ host: 'Shop.Example.com', formFingerprint: 'abc12-3', version: 1, steps, stats: { ok: 4, lastSeen: 1 }, ...over });

t('clean recipe exports with only skeleton fields', () => {
  const r = RS.toShared(local([step('E-mail address *'), step('First Name', 'firstName')]), { path: '/checkout/12345/address?x=john@a.com' });
  assert.equal(r.ok, true);
  assert.deepEqual(r.recipe, { v: 1, host: 'shop.example.com', path: '/checkout/address', formFingerprint: 'abc12-3',
    steps: [{ match: { label: 'email address', kind: 'email', name: 'email' }, role: 'email', strategy: 'fill' },
            { match: { label: 'first name', kind: 'email', name: 'email' }, role: 'firstName', strategy: 'fill' }] });
  assert.ok(!('stats' in r.recipe));
});

for (const [label, why] of [['john@doe.com', 'label-email'], ['+49 170 1234567', 'label-phone'], ['4111 1111 1111 1111', 'label-card'],
  ['John Smith', 'label-name'], ['Please tell us why you want to cancel your order', 'label-long'], ['I would like a blue one please', 'label-freetext'],
  ['Order 12345', 'label-digits'], ['DE89370400440532013000', 'label-card']])
  t(`rejects label "${label}"`, () => {
    const r = RS.toShared(local([step(label)]));
    assert.equal(r.ok, false); assert.ok(r.reasons.some(x => x.endsWith(why)), r.reasons.join());
  });

t('rejects values, submit, unknown role, bad host, bad name attr', () => {
  assert.ok(RS.toShared(local([step('Email', 'email', { value: 'a' })])).reasons[0].endsWith('value'));
  assert.ok(RS.toShared(local([step('Email', 'email', { strategy: 'submit' })])).reasons[0].endsWith('submit'));
  assert.ok(RS.toShared(local([step('Email', 'secret')])).reasons[0].endsWith('role'));
  assert.ok(RS.toShared(local([step('Email')], { host: '192.168.0.1' })).reasons.includes('host'));
  assert.ok(RS.toShared(local([{ match: { label: 'Email', kind: 'email', name: 'user_8812' }, role: 'email', strategy: 'fill' }])).reasons[0].endsWith('name-chars'));
});

t('legit labels pass', () => {
  for (const l of ['Vorname', 'Postal code', 'Phone number', 'Nom de famille', 'Город', 'Last Name *']) assert.equal(RS.checkLabel(l), null, l);
});

const now = 1e12;
const sub = (install, outcome = 'ok', recipe = local([step('Email')], { path: '/signup' }), at = now) => ({ install, recipe, outcome, at });

t('quorum needs 3 distinct installs', () => {
  assert.equal(RS.mergeQuorum([sub('a'), sub('b'), sub('b')], { now }).length, 0);
  const out = RS.mergeQuorum([sub('a'), sub('b'), sub('c')], { now });
  assert.equal(out.length, 1); assert.equal(out[0].support, 3); assert.equal(out[0].path, '/signup');
});

t('quorum cannot be lowered below 3', () => {
  assert.equal(RS.mergeQuorum([sub('a'), sub('b')], { now, quorum: 1 }).length, 0);
});

t('different skeletons do not merge', () => {
  const other = local([step('Email'), step('Phone', 'phone')], { path: '/signup' });
  assert.equal(RS.mergeQuorum([sub('a'), sub('b'), sub('c', 'ok', other)], { now }).length, 0);
});

t('failures lower score below zero and drop recipe', () => {
  assert.equal(RS.mergeQuorum([sub('a'), sub('b'), sub('c'), sub('d', 'fail'), sub('e', 'fail')], { now }).length, 0);
});

t('old successes decay', () => {
  const old = now - 365 * 864e5;
  const out = RS.mergeQuorum([sub('a', 'ok', undefined, old), sub('b', 'ok', undefined, old), sub('c', 'ok', undefined, old), sub('d', 'edited')], { now });
  assert.equal(out.length, 0);
});

t('PII submissions are dropped from merge', () => {
  const bad = local([step('john@doe.com')], { path: '/signup' });
  assert.equal(RS.mergeQuorum([sub('a', 'ok', bad), sub('b', 'ok', bad), sub('c', 'ok', bad)], { now }).length, 0);
});

t('acceptIncoming checks host, version, support', () => {
  const [r] = RS.mergeQuorum([sub('a'), sub('b'), sub('c')], { now });
  assert.equal(RS.acceptIncoming(r, 'shop.example.com'), true);
  assert.equal(RS.acceptIncoming(r, 'evil.com'), false);
  assert.equal(RS.acceptIncoming({ ...r, support: 2 }, 'shop.example.com'), false);
  assert.equal(RS.acceptIncoming({ ...r, v: 2 }, 'shop.example.com'), false);
});

console.log(`\n${n} tests passed`);
