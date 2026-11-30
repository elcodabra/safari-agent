// background.js - owns per-tab task state (outside page JS context) and talks to the native model.
// State lives in browser.storage.local under "task:<tabId>", so it survives navigations
// and the non-persistent background page being unloaded.

const DEFAULT_PROFILE = {
  fullName: 'Test User',
  firstName: 'Test',
  lastName: 'User',
  email: 'test.user@example.com',
  phone: '+1 555 0100',
  company: 'Example Labs',
  jobTitle: 'Software Engineer',
  city: 'Berlin',
  country: 'Germany'
};

const key = tabId => 'task:' + tabId;
async function getTask(tabId) { return (await browser.storage.local.get(key(tabId)))[key(tabId)] || null; }
async function putTask(tabId, task) {
  const prev = await getTask(tabId);
  await browser.storage.local.set({ [key(tabId)]: task });
  // Mirror the session to the app (App Group) on every status change, plus after each step,
  // because the extension process can be suspended before the task ends.
  if (task && (!prev || prev.status !== task.status || prev.steps?.length !== task.steps?.length)) saveSession(task);
  return task;
}
function saveSession(task) {
  if (!task.id) return;
  const s = { ...task, test: !!task.test, fingerprint: formFingerprint(task) };
  Promise.race([browser.runtime.sendNativeMessage('application.id', { type: 'session.save', session: s }).catch(() => null),
    new Promise(r => setTimeout(r, 5000))]).catch(() => {});
}
// Form fingerprint for pattern mining: the sorted field labels of the reviewed form (no values).
function formFingerprint(task) {
  const labels = (task.confirm?.fields || []).map(f => String(f.label || '').toLowerCase().trim()).filter(Boolean).sort();
  if (!labels.length) return '';
  let h = 0; for (const c of labels.join('|')) h = (h * 31 + c.charCodeAt(0)) | 0;
  return (h >>> 0).toString(36);
}
const nativeOpt = (req, ms = 5000) => Promise.race([browser.runtime.sendNativeMessage('application.id', req).catch(() => null),
  new Promise(r => setTimeout(() => r(null), ms))]);
// The app owns profiles (Settings, Keychain). Fall back to the local copy edited in the popup.
async function getProfile() {
  const local = (await browser.storage.local.get('profile')).profile;
  if (globalThis.__appProfile === undefined) {
    const r = await nativeOpt({ type: 'profile.get' });
    globalThis.__appProfile = r?.ok && r.profile && Object.keys(r.profile).length ? r.profile : null;
  }
  return globalThis.__appProfile || local || DEFAULT_PROFILE;
}

function profileText(p) {
  return Object.entries(p).filter(([, v]) => String(v).trim()).map(([k, v]) => `${k}: ${v}`).join('\n');
}

function historyText(task) {
  // Short, model-friendly history. Last 10 steps only, to fit the on-device context window.
  return task.steps.slice(-10).map(s =>
    `${s.n}. ${s.action}${s.label ? ` "${s.label}"` : ''}${s.value ? ` value="${s.value}"` : ''} -> ${s.outcome || 'pending'}`
  ).join('\n');
}

async function decide(task, snapshotText, phase, mode) {
  const profile = await getProfile();
  const req = {
    type: 'decide',
    goal: task.goal,
    profile: profileText(profile) + (task.answers.length ? '\n' + task.answers.map(a => `${a.q} => ${a.a}`).join('\n') : ''),
    history: historyText(task),
    snapshot: snapshotText,
    phase,
    mode
  };
  // A native call can hang on iOS (extension process suspended); time out and retry.
  // Foundation Models also rate-limits requests from background processes (the extension counts as one):
  // on "rate limited" wait with exponential back-off (8 s, 16 s, 32 s) instead of failing.
  const call = () => Promise.race([browser.runtime.sendNativeMessage('application.id', req).catch(e => ({ ok: false, error: String(e?.message || e) })),
    new Promise(r => setTimeout(() => r(null), 45000))]);
  let res = await call();
  for (let i = 0; i < 3 && (!res || /rate.?limit/i.test(res.error || '')); i++) {
    if (res) await new Promise(r => setTimeout(r, 8000 * 2 ** i));
    res = await call();
  }
  if (!res || !res.ok) throw new Error(res?.error || 'native handler returned nothing');
  // Hybrid inference: remember which engine (device | cloud) answered, so the next step can show it.
  if (res.result?.engine) lastEngine[task.tabId ?? 'x'] = { engine: res.result.engine, fallback: res.result.fallback || '' };
  return res.result;
}
const lastEngine = {};

async function broadcast(tabId) {
  const task = await getTask(tabId);
  // Fire-and-forget with a cap: on iOS an awaited tabs.sendMessage could hang forever, which blocked 'start'
  // (serialized per tab) and left tasks at running/0 steps.
  const capped = p => Promise.race([p.catch(() => {}), new Promise(r => setTimeout(r, 1500))]);
  await capped(browser.runtime.sendMessage({ type: 'taskUpdated', tabId, task }));
  await capped(browser.tabs.sendMessage(tabId, { type: 'taskUpdated', task }));
}

const RECIPES_BASE = 'https://europe-west1-safari-agent-recipes.cloudfunctions.net/recipes';
// Messages that read-modify-write the task run one at a time per tab. Without this, two concurrent patchTask/answer/
// addStep calls each read the old task and the later write drops the earlier change (seen: a late recipe-sync patch
// rolled back a test answer and the run hung on needs_help).
const TASK_WRITES = new Set(['patchTask', 'answer', 'addStep', 'updateStep', 'start', 'clear', 'stop', 'resume']);
const taskQueue = new Map();
function serialized(tabId, fn) {
  const prev = taskQueue.get(tabId) || Promise.resolve();
  const next = prev.catch(() => {}).then(fn);
  taskQueue.set(tabId, next.catch(() => {}));
  return next;
}
browser.runtime.onMessage.addListener((msg, sender) => {
  const tabId = msg.tabId ?? sender.tab?.id;
  if (TASK_WRITES.has(msg.type)) return serialized(tabId, () => handle(msg, sender, tabId));
  return handle(msg, sender, tabId);
});
function handle(msg, sender, tabId) {
  return (async () => {
    switch (msg.type) {
      case 'getProfile': return getProfile();
      case 'setProfile': await browser.storage.local.set({ profile: msg.profile }); return true;
      case 'availability': return browser.runtime.sendNativeMessage('application.id', { type: 'availability' });
      case 'testMode': {
        // Cached per background lifetime only when the native side answered. Right after install the first
        // native call can fail or hang (cold extension process); caching that as false disabled test mode
        // until Safari restarted the background page.
        if (globalThis.__testMode === undefined) {
          const r = await Promise.race([browser.runtime.sendNativeMessage('application.id', { type: 'config' }).catch(() => null),
            new Promise(res => setTimeout(() => res(null), 10000))]);
          if (r && typeof r.testMode === 'boolean') globalThis.__testMode = r.testMode;
          else return null; // unknown: the caller retries
        }
        return globalThis.__testMode;
      }

      case 'shareRecipes': {
        // The app's Settings toggle (not cached: the user may flip it any time). storage.local overrides (harness).
        const { shareRecipes } = await browser.storage.local.get('shareRecipes');
        if (typeof shareRecipes === 'boolean') return shareRecipes;
        const r = await Promise.race([browser.runtime.sendNativeMessage('application.id', { type: 'config' }).catch(() => null),
          new Promise(res => setTimeout(() => res(null), 5000))]);
        return r?.shareRecipes === true;
      }
      case 'recipesSync': {
        // Shared recipe base client: the `recipes` Cloud Function on Firebase project safari-agent-recipes (it re-runs
        // the PII gate, rate-limits, and counts quorum by network). storage.local recipesServer overrides (harness).
        // Read and write both run only when the user turned on Share anonymous recipes (a read sends the hostname).
        const { recipesServer = RECIPES_BASE, recipeOutbox = [], installId } = await browser.storage.local.get(['recipesServer', 'recipeOutbox', 'installId']);
        const sharing = await (async () => { const { shareRecipes } = await browser.storage.local.get('shareRecipes'); if (typeof shareRecipes === 'boolean') return shareRecipes;
          const r = await browser.runtime.sendNativeMessage('application.id', { type: 'config' }).catch(() => null); return r?.shareRecipes === true; })();
        if (!sharing || !recipesServer) return { off: true, sharing };
        const t0 = Date.now();
        let id = installId;
        if (!id) { id = crypto.randomUUID(); await browser.storage.local.set({ installId: id }); } // random, not tied to the user
        const out = { sent: 0, got: 0 };
        if (recipeOutbox.length) {
          // Signed-in app user (Sign in with Apple -> Firebase Auth): the function verifies the ID token and stores the uid.
          const cfg = await browser.runtime.sendNativeMessage('application.id', { type: 'config' }).catch(() => null);
          const headers = { 'content-type': 'application/json', ...(cfg?.idToken ? { authorization: 'Bearer ' + cfg.idToken } : {}) };
          const r = await fetch(recipesServer, { method: 'POST', headers,
            body: JSON.stringify({ install: id, items: recipeOutbox.slice(0, 20) }) }).catch(() => null);
          // 2xx: sent (rejected records are dropped, retrying cannot help). 429/5xx/offline: keep for the next sync.
          if (r?.ok) { out.sent = recipeOutbox.length; await browser.storage.local.set({ recipeOutbox: recipeOutbox.slice(20) }); }
          else if (r && r.status >= 400 && r.status < 429) await browser.storage.local.set({ recipeOutbox: [] });
        }
        if (msg.host) {
          const r = await fetch(recipesServer + '?host=' + encodeURIComponent(msg.host)).catch(e => { out.error = String(e?.message || e); return null; });
          out.status = r?.status ?? 0;
          const list = r?.ok ? await r.json().catch(() => []) : [];
          const set = {};
          for (const x of Array.isArray(list) ? list : []) if (x?.host === msg.host && x.formFingerprint) set[`shared:${x.host}:${x.formFingerprint}`] = x;
          if (Object.keys(set).length) await browser.storage.local.set(set);
          out.got = Object.keys(set).length;
        }
        out.ms = Date.now() - t0;
        return out;
      }
      case 'prewarm': return browser.runtime.sendNativeMessage('application.id', { type: 'prewarm' }).catch(() => null);
      case 'nlog': browser.runtime.sendNativeMessage('application.id', { type: 'log', line: String(msg.line).slice(0, 300) }).catch(() => {}); return true;
      case 'start': {
        globalThis.__appProfile = undefined; // re-read the active app profile for each task
        const task = {
          id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
          goal: msg.goal, status: 'running', startedAt: Date.now(), steps: [], answers: [],
          origin: msg.url || '', message: '', confirm: null, test: msg.test || null
        };
        // One model call to turn the goal into generic constraints (topic keywords + time condition).
        try {
          const p = await Promise.race([browser.runtime.sendNativeMessage('application.id', { type: 'plan', goal: msg.goal }),
            new Promise(r => setTimeout(() => r(null), 40000))]);
          if (p?.ok) {
            // Fresh, string-only arrays: on iOS the native reply's empty arrays can come back from
            // storage.local as the same object as other empty arrays (e.g. task.steps).
            const strs = a => (Array.isArray(a) ? a : []).filter(x => typeof x === 'string').map(String);
            const r = p.result || {};
            task.plan = { itemKind: String(r.itemKind || ''), kindKeywords: strs(r.kindKeywords), topicKeywords: strs(r.topicKeywords),
              timeCondition: String(r.timeCondition || 'none'), time: String(r.time || ''), engine: String(r.engine || '') };
          } else task.planError = String(p?.error || 'timeout').slice(0, 300);
        } catch (_) { /* plan is optional */ }
        await putTask(tabId, task);
        await broadcast(tabId);
        browser.tabs.sendMessage(tabId, { type: 'kick' }).catch(() => {});
        return task;
      }
      case 'resume': {
        // The person took over (handoff) and gives control back: continue from the page as it is now.
        // The step budget restarts so a long flow can go on; history stays for the model.
        const t = await getTask(tabId); if (!t) return null;
        t.status = 'running'; t.message = ''; t.cardLeft = false; t.skipped = []; t.stepBase = t.steps.length;
        t.steps.push({ n: t.steps.length + 1, t0: Date.now(), action: 'read', label: '', reason: 'you gave control back', outcome: 'resumed', ms: 0 });
        await putTask(tabId, t); await broadcast(tabId);
        browser.tabs.sendMessage(tabId, { type: 'kick' }).catch(() => {});
        return t;
      }
      case 'notify':
        // Local notification (posted by the native handler) when the agent waits for the person.
        return nativeOpt({ type: 'notify', title: msg.title || 'Hopla', body: msg.body || '' });
      case 'stop': {
        const t = await getTask(tabId); if (!t) return null;
        t.status = 'stopped'; t.message = 'Stopped by user.';
        await putTask(tabId, t); await broadcast(tabId); return t;
      }
      case 'clear': await browser.storage.local.remove(key(tabId)); await broadcast(tabId); return null;
      case 'getTask': return getTask(tabId);

      // ---- app integration (App Group via the native handler); all optional ----
      case 'pendingTake': return nativeOpt({ type: 'pending.take', host: msg.host || '' });
      case 'suggestGet': return nativeOpt({ type: 'suggest.get', host: msg.host || '' });
      case 'suggestFeedback': return nativeOpt({ type: 'suggest.feedback', key: msg.key || '', action: msg.action || '' });
      case 'calendarParse': return nativeOpt({ type: 'calendar.parse', text: msg.text || '' });
      case 'calendarCheck': return nativeOpt({ type: 'calendar.check', text: msg.text || '', minutes: msg.minutes || 60 });

      case 'patchTask': {
        const t = await getTask(tabId); if (!t) return null;
        Object.assign(t, msg.patch);
        await putTask(tabId, t); await broadcast(tabId); return t;
      }
      case 'addStep': {
        const t = await getTask(tabId); if (!t) return null;
        // Tag model-made steps with the engine that produced them (device or Gemini cloud).
        const le = lastEngine[tabId] || lastEngine.x;
        if (le && msg.step.modelMs > 0) { msg.step.engine = le.engine; if (le.fallback) msg.step.fallback = le.fallback.slice(0, 160); }
        delete lastEngine[tabId]; delete lastEngine.x;
        t.steps.push(msg.step);
        await putTask(tabId, t); await broadcast(tabId); return t;
      }
      case 'updateStep': {
        const t = await getTask(tabId); if (!t) return null;
        const s = t.steps.find(x => x.n === msg.n); if (s) Object.assign(s, msg.patch);
        await putTask(tabId, t); await broadcast(tabId); return t;
      }
      case 'answer': {
        const t = await getTask(tabId); if (!t) return null;
        t.answers.push({ q: msg.question, a: msg.answer, field: msg.field || '' });
        t.status = 'running'; t.message = '';
        await putTask(tabId, t); await broadcast(tabId);
        browser.tabs.sendMessage(tabId, { type: 'kick' }).catch(() => {});
        return t;
      }
      case 'decide': {
        const t = await getTask(tabId);
        if (msg.mode === 'fill' || msg.mode === 'fillAll') {
          const req = { type: 'decide', mode: msg.mode, field: msg.field, fields: msg.fields, keys: msg.keys,
            profile: profileText({ ...(await getProfile()), ...Object.fromEntries(t.answers.filter(a => a.field).map(a => [a.field, a.a])) }) };
          // iOS sometimes returns an empty reply when the extension process was suspended; retry.
          // On "rate limited" from Foundation Models, back off (8 s, 16 s, 32 s).
          const call = () => Promise.race([browser.runtime.sendNativeMessage('application.id', req).catch(e => ({ ok: false, error: String(e?.message || e) })),
            new Promise(r => setTimeout(() => r(null), 30000))]);
          let res = await call();
          for (let i = 0; i < 3 && (!res || /rate.?limit/i.test(res.error || '')); i++) {
            if (res) await new Promise(r => setTimeout(r, 8000 * 2 ** i));
            res = await call();
          }
          if (!res?.ok || !res.result) throw new Error(res?.error || 'empty native reply');
          if (res.result.engine) lastEngine[tabId] = { engine: res.result.engine, fallback: res.result.fallback || '' };
          return res.result;
        }
        return decide({ ...t, tabId }, msg.snapshot, msg.phase, msg.mode);
      }
    }
  })().catch(e => {
    // Safari delivers a rejected listener promise to the sender as an empty reply, hiding the cause.
    // Return the error as data so the content script can report it.
    if (msg.type === 'decide') return { __error: String(e?.message || e) };
    throw e;
  });
}

browser.tabs.onRemoved.addListener(tabId => browser.storage.local.remove(key(tabId)));
