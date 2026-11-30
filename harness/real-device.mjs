// Real third-party sites on the iPhone (or Mac Safari with MAC=1), the way a user runs them:
// the app writes a pending task (Debug-only -pendingURL/-pendingGoal), Safari opens the live URL, the agent fills
// the form and STOPS at the review. Nothing is confirmed or submitted (no test mode on real hosts).
// Results come from the session JSON the extension writes into the App Group, plus a screenshot.
//   node harness/real-device.mjs [name,name|all]
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const ROOT = path.resolve(import.meta.dirname, '..');
const DEVICE = process.env.DEVICE || '00008150-001458862183401C';
const MAC = !!process.env.MAC;
const OUT = path.join(ROOT, 'docs', 'real-runs', MAC ? 'mac' : 'iphone');
const WAIT = +(process.env.WAIT || 150);
const SITES = {
  qavbox: { url: 'https://qavbox.github.io/demo/signup/', goal: 'Fill this registration form with my data and show me before sending.', expect: [/name/i, /email/i] },
  tutorialspoint: { url: 'https://www.tutorialspoint.com/selenium/practice/selenium_automation_practice.php', goal: 'Fill the student registration form with my data. Show me before sending.', expect: [/name/i, /email/i] },
  qapractice: { url: 'https://www.qapractice.com/practice-forms', goal: 'Fill out the registration form with my details and show it to me before submitting.', expect: [/name/i, /email/i] },
  expandtesting: { url: 'https://practice.expandtesting.com/register', goal: 'Register an account for me. Show me the form before sending.', expect: [/user/i] },
  formy: { url: 'https://formy-project.herokuapp.com/form', goal: 'Fill this form with my data. Show me before sending.', expect: [/first/i, /last/i] },
  seleniumweb: { url: 'https://www.selenium.dev/selenium/web/web-form.html', goal: 'Fill this form with my data. Show me before sending.', expect: [] },
  demoqa: { url: 'https://demoqa.com/automation-practice-form', goal: 'Fill the student registration form with my data. Show me before sending.', expect: [/first/i, /email/i] },
  automationtesting: { url: 'https://demo.automationtesting.in/Register.html', goal: 'Register me with my details. Show me before sending.', expect: [/first/i, /email/i] },
  parabank: { url: 'https://parabank.parasoft.com/parabank/register.htm', goal: 'Open an account for me with my details. Show me before sending.', expect: [/first/i, /phone/i] },
  webdriveruni: { url: 'https://webdriveruniversity.com/Contact-Us/contactus.html', goal: 'Send a contact message: I want to learn more about your courses. Show me before sending.', expect: [/first/i, /email/i] },
  httpbin: { url: 'https://httpbin.org/forms/post', goal: 'Order a pizza for me. Show me before sending.', expect: [/name|customer/i] },
  expandcontact: { url: 'https://practice.expandtesting.com/contact', goal: 'Send them a message that I want a demo. Show me before sending.', expect: [/name/i, /email/i] },
  habr: { url: 'https://habr.com/ru/feedback/', goal: 'Напиши в поддержку, что не приходит письмо подтверждения. Покажи перед отправкой.', expect: [/mail|почт/i] },
  mdnform: { url: 'https://mdn.github.io/learning-area/html/forms/your-first-HTML-form/first-form-styled.html', goal: 'Fill this form with my data, message: hello. Show me before sending.', expect: [/name/i, /mail/i] },
  // Multi-page flight booking practice site: search -> pick flight -> passenger form. Never purchases.
  blazedemo: { url: 'https://blazedemo.com/', goal: 'Book me a flight from Boston to London, the cheapest one. Fill the passenger details with my data and show me before buying.', expect: [/name/i] },
  // Real flight search (SPA, autocomplete fields). Search only: the agent must hand over before any purchase.
  aviasales: { url: 'https://www.aviasales.com/', goal: 'Find the cheapest flight from Madrid to Barcelona on 15 December. Show me before buying.', expect: [] },
};
const GROUP_MAC = path.join(os.homedir(), 'Library/Group Containers/FWM92L553T.group.dev.elcodabra.safariagent/sessions');
const sh = (cmd, args) => execFileSync(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] }).toString();

function sessionsFromPhone() {
  const tmp = path.join(os.tmpdir(), 'sa-phone-sessions'); rmSync(tmp, { recursive: true, force: true }); mkdirSync(tmp, { recursive: true });
  // The App Group can't be listed over devicectl; the Debug app copies it into Documents on -dumpSessions.
  execFileSync('xcrun', ['devicectl', 'device', 'process', 'launch', '--device', DEVICE, '--terminate-existing', 'dev.elcodabra.safariagent', '--', '-skipOnboarding', '-dumpSessions'], { stdio: 'ignore' });
  execFileSync('sleep', ['3']);
  sh('xcrun', ['devicectl', 'device', 'copy', 'from', '--device', DEVICE, '--domain-type', 'appDataContainer',
    '--domain-identifier', 'dev.elcodabra.safariagent', '--source', 'Documents/sessions', '--destination', tmp]);
  // Bring Safari back so the screenshot shows the page.
  execFileSync('xcrun', ['devicectl', 'device', 'process', 'launch', '--device', DEVICE, 'com.apple.mobilesafari'], { stdio: 'ignore' });
  const files = []; const walk = d => { for (const f of readdirSync(d, { withFileTypes: true })) f.isDirectory() ? walk(path.join(d, f.name)) : f.name.endsWith('.json') && files.push(path.join(d, f.name)); }; walk(tmp);
  return files.map(f => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch (_) { return null; } }).filter(Boolean);
}
function sessionsFromPhoneOld() {
  const tmp = path.join(os.tmpdir(), 'sa-phone-sessions'); rmSync(tmp, { recursive: true, force: true }); mkdirSync(tmp, { recursive: true });
  const list = sh('xcrun', ['devicectl', 'device', 'info', 'files', '--device', DEVICE, '--domain-type', 'appGroupDataContainer',
    '--domain-identifier', 'group.dev.elcodabra.safariagent', '--subdirectory', 'sessions', '--json-output', path.join(tmp, 'ls.json')]);
  const j = JSON.parse(readFileSync(path.join(tmp, 'ls.json'), 'utf8'));
  const files = (j.result?.files || []).map(f => f.name || f.relativePath).filter(n => n?.endsWith('.json'));
  const out = [];
  for (const f of files) {
    const dst = path.join(tmp, path.basename(f));
    try {
      sh('xcrun', ['devicectl', 'device', 'copy', 'from', '--device', DEVICE, '--domain-type', 'appGroupDataContainer',
        '--domain-identifier', 'group.dev.elcodabra.safariagent', '--source', 'sessions/' + path.basename(f), '--destination', dst]);
      out.push(JSON.parse(readFileSync(dst, 'utf8')));
    } catch (_) {}
  }
  return out;
}
const sessionsFromMac = () => existsSync(GROUP_MAC) ? readdirSync(GROUP_MAC).filter(f => f.endsWith('.json')).map(f => { try { return JSON.parse(readFileSync(path.join(GROUP_MAC, f), 'utf8')); } catch (_) { return null; } }).filter(Boolean) : [];

function launch(url, goal) {
  if (MAC) {
    // Write the pending task exactly like PendingTask.create does (same JSON), then open Safari.
    const dir = path.dirname(GROUP_MAC);
    writeFileSync(path.join(dir, 'pending.json'), JSON.stringify({ url, goal, createdAt: Date.now() / 1000, id: String(Date.now()) }));
    execFileSync('open', ['-a', 'Safari', url]);
  } else {
    execFileSync('xcrun', ['devicectl', 'device', 'process', 'launch', '--device', DEVICE, '--terminate-existing', 'dev.elcodabra.safariagent', '--', '-skipOnboarding', ...(process.env.SHARE ? ['-shareRecipes', process.env.SHARE] : []), ...(process.env.MODEL ? ['-modelMode', process.env.MODEL] : []), '-pendingURL', url, '-pendingGoal', goal], { stdio: 'ignore' });
    execFileSync('sleep', ['3']);
    execFileSync('xcrun', ['devicectl', 'device', 'process', 'launch', '--device', DEVICE, '--payload-url', url, 'com.apple.mobilesafari'], { stdio: 'ignore' });
  }
}

mkdirSync(OUT, { recursive: true });
const names = (process.argv[2] && process.argv[2] !== 'all') ? process.argv[2].split(',') : Object.keys(SITES);
const rows = [];
for (const n of names) {
  const s = SITES[n]; const t0 = Date.now();
  launch(s.url, s.goal);
  let sess = null;
  // Poll the App Group until a session for this host started after t0 reaches confirm/needs_help/stopped/failed.
  const host = new URL(s.url).host;
  // iPhone: reading sessions launches the app (Safari goes to background), so check rarely: every 60 s.
  const step = MAC ? 15 : 60;
  let shotTaken = false; const shot = path.join(OUT, `${n}.png`);
  for (let waited = 0; waited < WAIT; waited += step) {
    execFileSync('sleep', [String(step)]);
    if (!MAC) { try { execFileSync('xcrun', ['devicectl', 'device', 'capture', 'screenshot', '--device', DEVICE, '--destination', shot], { stdio: 'ignore' }); shotTaken = true; } catch (_) {} }
    const all = (MAC ? sessionsFromMac() : (() => { try { return sessionsFromPhone(); } catch (_) { console.error('devicectl failed (phone locked?), retrying'); return []; } })()).filter(x => (x.host === host || String(x.origin || '').includes(host)) && x.startedAt >= t0 - 5000);
    sess = all.sort((a, b) => b.startedAt - a.startedAt)[0] || null;
    if (sess && !['running'].includes(sess.status)) break;
  }
  try {
    if (MAC) execFileSync('screencapture', ['-x', shot]);
    else if (!shotTaken) execFileSync('xcrun', ['devicectl', 'device', 'capture', 'screenshot', '--device', DEVICE, '--destination', shot], { stdio: 'ignore' });
  } catch (_) {}
  const fields = sess?.reviewFields || sess?.confirm?.fields || [];
  const filled = fields.filter(f => String(f.value || '').trim());
  // A required question (gender etc.) on a real site is correct behaviour: the runner has no one to answer it.
  const asked = sess?.status === 'needs_help' && /Required|which option|What should I enter/i.test(sess?.message || '');
  const ok = (sess?.status === 'confirm' && s.expect.every(re => filled.some(f => re.test(f.label)))) || asked ||
    // Payment page reached: details filled, card left to the person (correct end for a booking flow).
    (sess?.status === 'handoff' && /Card details and payment/.test(sess?.message || '') && s.expect.every(re => filled.some(f => re.test(f.label)))) ||
    // Real seller page: the agent stops before a Buy button and hands over (correct end for a search-and-pick goal).
    (sess?.status === 'handoff' && /Buying is yours/.test(sess?.message || ''));
  const row = { site: n, ok, status: sess?.status || 'no session', message: sess?.message || '', fields: fields.map(f => `${f.label}=${f.value ?? ''}`), steps: (sess?.steps || []).length, sec: Math.round((Date.now() - t0) / 1000) };
  rows.push(row);
  writeFileSync(path.join(OUT, `${n}.json`), JSON.stringify({ ...row, session: sess }, null, 2));
  console.log([n, ok ? 'PASS' : 'FAIL', row.status, `steps=${row.steps}`, `filled=${filled.length}/${fields.length}`, `${row.sec}s`, row.message.slice(0, 80)].join('\t'));
  if (process.env.STEPS) for (const st of sess?.steps || []) console.log(`  ${st.n} ${st.action} ${String(st.label || '').slice(0, 30)} ${st.value ? '<- ' + String(st.value).slice(0, 24) : ''} | ${String(st.outcome || '').slice(0, 50)} | ${String(st.url || '').replace(/^https?:\/\//, '').slice(0, 40)}`);
}
console.log(`real ${MAC ? 'mac' : 'iphone'}: ${rows.filter(r => r.ok).length}/${rows.length} reached review with expected fields (nothing submitted)`);
// Close the tabs this run opened (Mac Safari only; on the iPhone the next run reuses Safari).
if (MAC) { try { console.log('closed test tabs:', execFileSync('osascript', [path.join(ROOT, 'scripts/close-test-tabs.applescript')]).toString().trim()); } catch (e) { console.log('could not close tabs:', e.message.split('\n')[0]); } }
