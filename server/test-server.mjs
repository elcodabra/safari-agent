// node server/test-server.mjs : the server must re-apply the PII gate and quorum, whatever a client sends.
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import path from 'node:path';
process.env.DATA = path.join(tmpdir(), `recipes-test-${process.pid}.json`);
const { ingest, query } = await import('./recipes-server.mjs');
const good = { host: 'shop.example.com', formFingerprint: 'abc123-4', path: '/checkout',
  steps: [{ match: { label: 'Email', kind: 'email' }, role: 'email', strategy: 'set' }, { match: { label: 'City', kind: 'textbox' }, role: 'city', strategy: 'pick' }] };
const t = (n, f) => { f(); console.log('ok', n); };
t('bad install id', () => assert.equal(ingest({ install: 'x', items: [] }).error, 'install'));
t('value rejected', () => assert.deepEqual(ingest({ install: 'install-aaaa', items: [{ recipe: { ...good, steps: [{ ...good.steps[0], value: 'me@x.com' }] } }] }), { accepted: 0, rejected: 1 }));
t('email in label rejected', () => assert.equal(ingest({ install: 'install-aaaa', items: [{ recipe: { ...good, steps: [{ match: { label: 'john@x.com', kind: 'email' }, role: 'email', strategy: 'set' }] } }] }).rejected, 1));
t('personal name label rejected', () => assert.equal(ingest({ install: 'install-aaaa', items: [{ recipe: { ...good, steps: [{ match: { label: 'John Smith', kind: 'textbox' }, role: 'fullName', strategy: 'set' }] } }] }).rejected, 1));
t('2 installs: below quorum', () => { for (const i of ['install-aaaa', 'install-bbbb']) assert.equal(ingest({ install: i, items: [{ recipe: good, outcome: 'ok' }] }).accepted, 1); assert.equal(query('shop.example.com').length, 0); });
t('same install twice does not count', () => { ingest({ install: 'install-bbbb', items: [{ recipe: good }] }); assert.equal(query('shop.example.com').length, 0); });
t('3rd install: quorum', () => { ingest({ install: 'install-cccc', items: [{ recipe: good }] }); const q = query('shop.example.com'); assert.equal(q.length, 1); assert.equal(q[0].support, 3); assert.equal(q[0].steps[0].match.label, 'email'); assert.ok(!JSON.stringify(q).includes('install-')); });
t('other host gets nothing', () => assert.equal(query('evil.example.com').length, 0));
t('failures outweigh', () => { for (const i of ['install-dddd', 'install-eeee']) ingest({ install: i, items: [{ recipe: good, outcome: 'fail' }] }); assert.equal(query('shop.example.com').length, 0); });
console.log('all server tests passed');
