// content.js - agent loop running in the current page. Task state lives in background storage
// (per tab), so after a full page load this script picks the same task up from a fresh snapshot.
(() => {
  if (window.top !== window) return; // top frame only
  const S = globalThis.__agentSnap;
  const MAX_STEPS = 30;
  const SETTLE_TIMEOUT = 4000;
  const send = m => browser.runtime.sendMessage(m);

  let running = false;
  let allowSubmit = false; // only flipped by the explicit confirmation button

  // ---------- submit guard: model actions can never submit a form ----------
  document.addEventListener('submit', e => {
    // Navigation-only forms (no personal-data fields, non-commit button, e.g. "Find flights") may move on.
    const S0 = globalThis.__agentSnap;
    if (S0?.isNavForm(e.target) && !S0.isSubmitLike(e.submitter || e.target.querySelector('[type=submit],button'))) return;
    if (!allowSubmit && taskActive()) {
      e.preventDefault(); e.stopImmediatePropagation();
      log('Blocked a form submit that was not confirmed by the user.');
    }
  }, true);
  document.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !allowSubmit && taskActive() && e.target?.form && e.target.tagName !== 'TEXTAREA') {
      e.preventDefault(); e.stopImmediatePropagation();
    }
  }, true);
  let cachedTask = null;
  const taskActive = () => cachedTask && ['running', 'needs_help', 'handoff', 'confirm'].includes(cachedTask.status);

  // ---------- panel (minimal in-page UI: goal, status, step log, help, confirm) ----------
  let panel;
  let lastTouchOnHold = 0;
  function ensurePanel() {
    if (panel && panel.isConnected) return panel;
    panel = document.createElement('div');
    panel.id = '__safari_agent_panel';
    panel.attachShadow({ mode: 'open' });
    // Hopla look (Figma "B · Voice Orb"): dark capsule/card, orb, gradient primary button.
    // Keep: #__safari_agent_panel, .w .hd .st .goal .extra .log .fab .q .ans and every data-a (harness + app block use them).
    panel.shadowRoot.innerHTML = `
      <style>
        :host{all:initial}
        .w{--bg:#0b0b10;--sf:#15151c;--fill:rgba(255,255,255,.08);--t2:rgba(255,255,255,.66);--t3:rgba(255,255,255,.5);
           --coral:#ff7a45;--pink:#ff3d77;--violet:#8b5cf6;--green:#32d74b;--blue:#409cff;--red:#ff453a;--warn:#ff9f0a;
           position:fixed;left:12px;right:12px;bottom:calc(10px + env(safe-area-inset-bottom));z-index:2147483647;max-height:62vh;overflow:auto;
           font:15px/1.35 -apple-system,system-ui;color:#fff;background:rgba(11,11,16,.95);border-radius:28px;padding:14px 16px;
           -webkit-backdrop-filter:blur(24px);backdrop-filter:blur(24px);box-shadow:0 10px 30px rgba(0,0,0,.35);box-sizing:border-box}
        .hd{display:flex;align-items:center;gap:10px}
        .hd .orb{flex:none;width:34px;height:34px;border-radius:50%;
           background:radial-gradient(circle at 50% 50%,rgba(255,255,255,.5),rgba(255,255,255,0) 70%),conic-gradient(var(--coral),var(--pink),var(--violet),var(--coral))}
        .w.run .hd .orb{animation:br 1.1s ease-in-out infinite alternate}
        @keyframes br{to{transform:scale(1.08)}} @media (prefers-reduced-motion:reduce){.w.run .hd .orb{animation:none}}
        .hd .tt{flex:1;min-width:0} .hd b{display:block;font:600 16px/1.25 ui-rounded,-apple-system,system-ui}
        .st{color:var(--t2);font-size:12px} .goal{color:var(--t2);font-size:13px;margin:8px 0 2px}
        .min .body{display:none}
        button{font:600 15px -apple-system,system-ui;border:0;border-radius:999px;padding:11px 16px;margin:8px 8px 0 0;color:#fff;
           background:linear-gradient(90deg,var(--coral),var(--pink));cursor:pointer}
        button.g{background:var(--fill)} button.rd{background:var(--fill);width:36px;height:36px;padding:0;margin:0;flex:none;font-size:16px}
        button.full{display:block;width:100%;margin:12px 0 0;padding:15px} button.chip{background:var(--fill);padding:8px 14px;margin:8px 6px 0 0;font-size:14px}
        ol.log{list-style:none;margin:10px 0 0;padding:0} .log li{display:flex;gap:10px;align-items:flex-start;margin:0 0 8px}
        .w.run .log li:nth-last-child(n+4),.w.ask .log li:nth-last-child(n+3){display:none}
        .w.done .log,.w.cf .log{display:none}
        .ic{flex:none;width:18px;height:18px;border-radius:50%;margin-top:1px;font-size:11px;line-height:18px;text-align:center;font-weight:700;color:#0b0b10;background:var(--green)}
        .ic.x{background:var(--red);color:#fff} .ic.p{background:var(--fill)} .lt{flex:1;min-width:0;font-size:14px}
        .lt .st{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
        .eng{flex:none;font-size:11px;font-weight:600;padding:2px 8px;border-radius:999px} .eng-device{color:var(--green);background:rgba(50,215,75,.16)} .eng-cloud{color:var(--blue);background:rgba(64,156,255,.16)}
        .ms{flex:none;font-size:11px;color:var(--t3);margin-top:2px}
        .err{color:#ff6961} .ok{color:var(--green)} .lbl{color:var(--t2);font-size:12px;font-weight:500}
        .qt{font:600 17px/1.3 ui-rounded,-apple-system,system-ui;margin:2px 0 4px}
        input,textarea{font:16px -apple-system,system-ui;width:100%;box-sizing:border-box;padding:12px 14px;border-radius:16px;border:1px solid rgba(255,255,255,.1);
           background:var(--fill);color:#fff;margin-top:10px;outline:none} textarea{resize:vertical} input::placeholder,textarea::placeholder{color:var(--t3)}
        .flds{margin-top:10px;border-radius:18px;background:var(--sf);overflow:hidden}
        .fld{padding:10px 14px;border-top:1px solid rgba(255,255,255,.06)} .fld:first-child{border-top:0}
        .fld .k{display:block;font-size:11px;font-weight:600;letter-spacing:.4px;text-transform:uppercase;color:var(--t3)} .fld .v{font-size:16px;font-weight:500}
        .note{margin-top:10px;font-size:13px;font-weight:500;color:var(--green)} .warn{margin-top:10px;font-size:13px;color:var(--warn)}
        .res{display:flex;gap:10px;align-items:center;margin-top:10px} .res .big{flex:none;width:30px;height:30px;border-radius:50%;text-align:center;line-height:30px;font-weight:700;color:#0b0b10;background:linear-gradient(135deg,var(--green),#0fb5ae)}
        .res .big.x{background:var(--fill);color:#fff}
        .w.launch{left:auto;right:14px;bottom:calc(14px + env(safe-area-inset-bottom));width:54px;height:54px;padding:0;border-radius:27px;overflow:visible;cursor:pointer;
           background:radial-gradient(circle at 50% 50%,rgba(255,255,255,.5),rgba(255,255,255,0) 70%),conic-gradient(var(--coral),var(--pink),var(--violet),var(--coral));
           box-shadow:0 6px 24px rgba(255,61,119,.45)}
        .w.launch .hd,.w.launch .body{display:none}
        .w.launch .fab{display:flex} .fab{display:none;width:54px;height:54px;align-items:center;justify-content:center;font-size:22px;color:#fff}
        .fab .sg{box-shadow:0 0 0 2px #fff}
        .w.run .goal,.w.ask .goal,.w.cf .goal{display:none} .w.ask .log{display:none}
        .lt .m{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
        .w.cf{max-height:84vh;padding-bottom:0}
        /* Hold to submit: touch only; the gradient fills while the finger stays down. */
        .hold{position:relative;overflow:hidden;background:var(--fill);-webkit-user-select:none;user-select:none;-webkit-touch-callout:none;touch-action:manipulation}
        .hold .fill{position:absolute;inset:0;background:linear-gradient(90deg,var(--coral),var(--pink));transform:scaleX(0);transform-origin:left center;transition:transform .25s ease-out}
        .hold.on .fill{transform:scaleX(1);transition:transform var(--hold,900ms) linear}
        .hold.sent .fill{transform:scaleX(1)} .hold .lb{position:relative}
        .hold.sent{animation:pop .3s ease-out} @keyframes pop{50%{transform:scale(1.03)}}
        .holdhint{font-size:12px;color:var(--t2);text-align:center;margin-top:6px;min-height:16px}
        @media (prefers-reduced-motion:reduce){.hold.sent{animation:none}}
        .acts{position:sticky;bottom:0;background:rgba(11,11,16,.97);padding:2px 0 calc(12px + env(safe-area-inset-bottom));margin:0 -16px;padding-left:16px;padding-right:16px}
      </style>
      <div class="w"><div class="fab" data-a="open" role="button" aria-label="Hopla: run a task on this page">✦</div>
        <div class="hd"><span class="orb" aria-hidden="true"></span><div class="tt"><b>Hopla</b><span class="st"></span></div>
          <button class="g rd" data-a="min" aria-label="Collapse">–</button></div>
        <div class="body"><div class="goal"></div><div class="extra"></div><ol class="log"></ol></div></div>`;
    panel.shadowRoot.addEventListener('click', onPanelClick);
    // Hold to submit: finger (touch) and mouse/pen. A short click does nothing. Keyboard, VoiceOver and
    // programmatic clicks arrive as click events without a pointerdown on the button (detail 0 or no
    // preceding press) and keep the plain click path in onPanelClick, so assistive tech and the harness work.
    const HOLD_MS = matchMedia('(prefers-reduced-motion: reduce)').matches ? 600 : 900;
    let holdTimer = null;
    const holdBtn = () => panel.shadowRoot.querySelector('.hold');
    const holdReset = (hint) => {
      clearTimeout(holdTimer); holdTimer = null;
      const b = holdBtn(); if (!b || b.classList.contains('sent')) return;
      b.classList.remove('on');
      const h = panel.shadowRoot.querySelector('.holdhint'); if (h && hint) h.textContent = hint;
    };
    panel.shadowRoot.addEventListener('pointerdown', e => {
      const b = e.target?.closest?.('.hold'); if (!b || b.classList.contains('sent')) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      lastTouchOnHold = Date.now();
      b.style.setProperty('--hold', HOLD_MS + 'ms');
      b.classList.add('on');
      const h = panel.shadowRoot.querySelector('.holdhint'); if (h) h.textContent = 'Keep holding…';
      holdTimer = setTimeout(async () => {
        holdTimer = null;
        b.classList.remove('on'); b.classList.add('sent');
        b.querySelector('.lb').textContent = 'Sending…';
        if (h) h.textContent = '';
        navigator.vibrate?.(15);
        await confirmAndSubmit();
      }, HOLD_MS);
    });
    for (const t of ['pointerup', 'pointercancel', 'pointerleave']) {
      panel.shadowRoot.addEventListener(t, e => {
        if (!holdTimer || !e.target?.closest?.('.hold')) return;
        holdReset('Keep holding to submit');
      });
    }
    panel.shadowRoot.addEventListener('contextmenu', e => { if (e.target?.closest?.('.hold')) e.preventDefault(); });
    // Enter runs the task from the in-page input (Shift+Enter = new line).
    panel.shadowRoot.addEventListener('keydown', e => {
      if (e.key === 'Enter' && !e.shiftKey && e.target?.classList?.contains('q')) { e.preventDefault(); startFromPage(); }
    });
    document.documentElement.appendChild(panel);
    return panel;
  }

  function esc(s) { return String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

  // Calendar check on the review card (Figma B3). Busy times come from the app's cache (no titles) and are drawn
  // inside a CLOSED shadow root: the page's own scripts can read the open panel, but not this block.
  async function calendarCheck(host, text) {
    if (!host || !text) return;
    const r = await send({ type: 'calendarCheck', text, minutes: 60 }).catch(() => null);
    if (!r?.ok || !host.isConnected) return;
    const root = host.attachShadow({ mode: 'closed' });
    const t = ms => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    const d = new Date(r.start), h0 = 8, h1 = 22, span = (h1 - h0) * 3600e3;
    const base = new Date(d.getFullYear(), d.getMonth(), d.getDate(), h0).getTime();
    const pos = ms => Math.max(0, Math.min(100, (ms - base) / span * 100));
    const bar = (a, b, cls) => `<i class="${cls}" style="left:${pos(a)}%;width:${Math.max(1.5, pos(b) - pos(a))}%"></i>`;
    const clash = r.overlaps.length > 0;
    root.innerHTML = `<style>
      .c{margin-top:10px;padding:12px 14px;border-radius:18px;background:#15151c;border:1px solid ${clash ? 'rgba(255,159,10,.5)' : 'rgba(255,255,255,.08)'};font:13px -apple-system,system-ui;color:#fff}
      .h{display:flex;justify-content:space-between;font-weight:600;font-size:14px} .w{color:#ff9f0a;font-size:12px} .k{color:#32d74b;font-size:12px}
      .b{position:relative;height:24px;margin:10px 0 4px;border-radius:7px;background:rgba(255,255,255,.06);overflow:hidden}
      .b i{position:absolute;top:0;bottom:0;border-radius:6px} .busy{background:rgba(255,255,255,.22)} .x{background:rgba(255,159,10,.65)}
      .n{top:4px!important;bottom:4px!important;background:linear-gradient(90deg,#ff7a45,#ff3d77)}
      .ax{display:flex;justify-content:space-between;color:rgba(255,255,255,.5);font-size:10px} .s{color:rgba(255,255,255,.75);margin-top:6px}</style>
      <div class="c" role="group" aria-label="Calendar check">
        <div class="h"><span>📅 Your day, ${d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })}</span>
          <span class="${clash ? 'w' : 'k'}">${clash ? `${r.overlaps.length} overlap${r.overlaps.length > 1 ? 's' : ''}` : 'Fits'}</span></div>
        <div class="b">${r.day.map(i => bar(i.start, i.end, r.overlaps.some(o => o.start === i.start && o.end === i.end) ? 'x' : 'busy')).join('')}${bar(r.start, r.end, 'n')}</div>
        <div class="ax">${[8, 10, 12, 14, 16, 18, 20, 22].map(x => `<span>${x}</span>`).join('')}</div>
        <div class="s">${clash ? `${t(r.start)}–${t(r.end)} overlaps ${r.overlaps.map(o => `${t(o.start)}–${t(o.end)}`).join(', ')}. You can still submit.`
                              : `${t(r.start)}–${t(r.end)} is free in your calendar.`}</div>
      </div>`;
  }

  const STATUS = { running: 'Working', needs_help: 'Needs one answer', handoff: 'Your turn', confirm: 'Ready to send', submitted: 'Done', done: 'Done', stopped: 'Stopped', failed: 'Stopped' };
  function render(task) {
    cachedTask = task;
    if (!task) { renderLauncher(); return; }
    const r = ensurePanel().shadowRoot;
    const w = r.querySelector('.w');
    w.classList.remove('launch');
    const ok = task.status === 'done' || task.status === 'submitted';
    w.classList.toggle('run', task.status === 'running');
    w.classList.toggle('ask', task.status === 'needs_help' || task.status === 'handoff');
    w.classList.toggle('cf', task.status === 'confirm');
    w.classList.toggle('done', !['running', 'needs_help', 'handoff', 'confirm'].includes(task.status));
    const eng = [...task.steps].reverse().find(s => s.engine)?.engine;
    r.querySelector('.hd b').textContent = STATUS[task.status] || task.status;
    r.querySelector('.st').textContent = `${task.steps.length} steps${eng ? ` · ${eng === 'cloud' ? 'Cloud · Gemini' : 'On device'}` : ''}`;
    r.querySelector('.goal').textContent = `“${task.goal}”`;
    const bad = s => /fail|stuck|blocked|missing/i.test(s.outcome || '');
    r.querySelector('.log').innerHTML = task.steps.map((s, i) => {
      const last = i === task.steps.length - 1 && task.status === 'running';
      const icon = last ? '<span class="ic p"></span>' : bad(s) ? '<span class="ic x">×</span>' : '<span class="ic">✓</span>';
      return `<li>${icon}<span class="lt"><span class="m"><b>${esc(s.action)}</b> ${esc(s.label || '')}${s.value ? ` ← “${esc(s.value)}”` : ''}</span>
        <span class="st ${bad(s) ? 'err' : ''}">${esc(s.outcome || s.reason || '…')}</span></span>
        ${s.engine ? `<span class="eng eng-${s.engine}">${s.engine === 'cloud' ? '☁︎ Gemini' : 'On device'}</span>` : ''}
        <span class="ms">${s.ms == null ? '…' : s.ms >= 1000 ? (s.ms / 1000).toFixed(1) + ' s' : s.ms + ' ms'}</span></li>`;
    }).join('');
    const ex = r.querySelector('.extra');
    if (task.status !== 'confirm') delete ex.dataset.sig;
    if (task.status === 'needs_help') {
      // Same parsing as the harness: "… which option? A, B, C" → quick-answer chips.
      const opts = String(task.message || '').match(/which option\?\s*(.+)$/i)?.[1]?.split(',').map(x => x.trim()).filter(Boolean) || [];
      ex.innerHTML = `<div class="lbl">Not in your profile</div><div class="qt">${esc(task.message)}</div>
        ${opts.slice(0, 8).map(o => `<button class="chip" data-a="opt" data-v="${esc(o)}">${esc(o)}</button>`).join('')}
        <input class="ans" placeholder="Type your answer" aria-label="Your answer">
        <button data-a="answer">Send</button><button class="g" data-a="stop">Stop</button>
        <div class="note">🔒 Saved to your profile on this iPhone</div>`;
    } else if (task.status === 'handoff') {
      const c = task.confirm;
      ex.innerHTML = `<div class="lbl">Over to you</div><div class="qt">${esc(task.message)}</div>
        ${c?.fields?.length ? `<div class="flds">${c.fields.map(f => `<div class="fld"><span class="k">${esc(f.label)}</span><span class="v">${esc(f.value) || '<i class="err">empty</i>'}</span></div>`).join('')}</div>` : ''}
        <button data-a="resume">Continue</button><button class="g" data-a="stop">Stop</button>
        <div class="note">✋ The page is yours. Nothing was sent.</div>`;
    } else if (task.status === 'confirm' && task.confirm) {
      const c = task.confirm;
      // Re-rendering replaces the hold button under the finger: only rebuild when the review itself changed.
      const sig = JSON.stringify(c);
      if (ex.dataset.sig === sig) return;
      ex.dataset.sig = sig;
      ex.innerHTML = `<div class="lbl">${esc(c.site)}${c.choice ? ` · ${esc(c.choice)}` : ''}</div>
        <div class="flds">${c.fields.map(f => `<div class="fld"><span class="k">${esc(f.label)}</span>
          <span class="v">${esc(f.value) || '<i class="err">empty</i>'}</span></div>`).join('')}</div>
        ${c.changed ? '<div class="warn">Field values changed since the last review. Please check again.</div>' : ''}
        <div class="calhost"></div>
        <div class="note">🔒 Nothing sent yet. Values were filled on your iPhone.</div>
        <div class="acts"><button class="full hold" data-a="confirm" aria-label="Confirm and submit"><span class="fill"></span><span class="lb">Hold to submit</span></button>
          <div class="holdhint" aria-hidden="true">Hold until the bar fills</div>
          <button class="g full" data-a="stop">Cancel</button></div>`;
      calendarCheck(ex.querySelector('.calhost'), [c.choice, task.goal].filter(Boolean).join(' '));
    } else if (task.status === 'running') {
      ex.innerHTML = `<button class="g" data-a="stop" aria-label="Stop the agent">■ Stop</button>`;
    } else {
      ex.innerHTML = `<div class="res"><span class="big ${ok ? '' : 'x'}">${ok ? '✓' : '!'}</span>
        <span class="${ok ? '' : 'err'}">${esc(task.message)}</span></div>
        <button data-a="new">New task</button><button class="g" data-a="clear">Close</button>`;
    }
  }

  // Launcher: when the tab has no task, a small button lets the user type a goal right on the page.
  let launcherOpen = false;
  function renderLauncher() {
    const r = ensurePanel().shadowRoot;
    const w = r.querySelector('.w');
    delete r.querySelector('.extra').dataset.sig;
    w.classList.toggle('launch', !launcherOpen);
    w.classList.remove('min');
    r.querySelector('.hd b').textContent = 'Hopla';
    r.querySelector('.st').textContent = 'On this page · you press Submit';
    w.classList.remove('run', 'ask', 'cf', 'done');
    r.querySelector('.goal').textContent = '';
    r.querySelector('.log').innerHTML = '';
    r.querySelector('.extra').innerHTML = launcherOpen
      ? `<textarea class="q" rows="3" placeholder="What should I do on this page? e.g. запишись на воркшоп вечером"></textarea>
         <button data-a="run">✦ Run</button><button class="g" data-a="hide">Hide</button>`
      : '';
    if (launcherOpen) setTimeout(() => r.querySelector('.q')?.focus(), 0);
  }

  async function startFromPage() {
    const q = panel.shadowRoot.querySelector('.q');
    const goal = q?.value.trim(); if (!goal) return;
    q.disabled = true;
    panel.shadowRoot.querySelector('.st').textContent = 'Planning…';
    launcherOpen = false;
    await send({ type: 'start', goal, url: location.href });
    loop();
  }

  async function onPanelClick(e) {
    const a = e.target?.dataset?.a; if (!a) return;
    const r = panel.shadowRoot;
    if (a === 'min') { if (!cachedTask) { launcherOpen = !launcherOpen; renderLauncher(); } else r.querySelector('.w').classList.toggle('min'); }
    if (a === 'open') { launcherOpen = true; renderLauncher(); send({ type: 'prewarm' }).catch(() => {}); }
    if (a === 'hide') { launcherOpen = false; renderLauncher(); }
    if (a === 'run') await startFromPage();
    if (a === 'new') { launcherOpen = true; await send({ type: 'clear' }); renderLauncher(); }
    if (a === 'stop') await send({ type: 'stop' });
    if (a === 'resume') await send({ type: 'resume' });
    if (a === 'clear') await send({ type: 'clear' });
    if (a === 'opt' || a === 'answer') {
      if (a === 'opt') r.querySelector('.ans').value = e.target.dataset.v || '';
      const v = r.querySelector('.ans').value.trim(); if (!v) return;
      await send({ type: 'answer', question: cachedTask.message, answer: v, field: cachedTask.askField });
    }
    // A finger tap on the hold button is handled by the hold gesture above (a short tap must not submit).
    if (a === 'confirm' && e.target.closest?.('.hold')?.classList.contains('sent')) return; // already sent by the hold
    if (a === 'confirm' && Date.now() - lastTouchOnHold > 1500) await confirmAndSubmit();
  }

  function log(msg) { console.log('[agent]', msg); }

  // ---------- execution ----------
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  function fire(el, type) { el.dispatchEvent(new Event(type, { bubbles: true })); }

  function setNativeValue(el, value) {
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    setter ? setter.call(el, value) : (el.value = value); // works with React-controlled inputs
  }

  /** Wait until the page signature changes (DOM/URL/values/scroll) or timeout. */
  async function waitForChange(before) {
    const t0 = Date.now();
    await new Promise(resolve => {
      let done = false;
      const finish = () => { if (!done) { done = true; obs.disconnect(); resolve(); } };
      const obs = new MutationObserver(() => setTimeout(() => { if (S.signature() !== before) finish(); }, 150));
      obs.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
      const poll = setInterval(() => { if (S.signature() !== before || Date.now() - t0 > SETTLE_TIMEOUT) { clearInterval(poll); finish(); } }, 200);
    });
    await sleep(300); // let follow-up renders settle
    return S.signature() !== before;
  }

  // Readonly date input with a JS calendar: open it, move to the target month with next/prev, click the day.
  const MONTHS = [/^jan|^янв/i, /^feb|^фев/i, /^mar|^мар/i, /^apr|^апр/i, /^may|^ма[йя]/i, /^jun|^июн/i, /^jul|^июл/i, /^aug|^авг/i, /^sep|^сен/i, /^oct|^окт/i, /^nov|^ноя/i, /^dec|^дек/i];
  function calendarMonth(nodes) {
    for (const x of nodes) {
      const t = (x.textContent || '').trim();
      if (t.length > 30) continue;
      const m = t.match(/([A-Za-zА-Яа-яё]+)\.?\s+(\d{4})/);
      if (!m) continue;
      const mi = MONTHS.findIndex(re => re.test(m[1]));
      if (mi >= 0) return { y: +m[2], m: mi };
    }
    return null;
  }
  async function pickFromCalendar(input, value) {
    const m = String(value).match(/(\d{4})-(\d{1,2})-(\d{1,2})|(\d{1,2})[./](\d{1,2})[./](\d{4})/);
    if (!m) return null;
    const day = +(m[3] || m[4]), tm = +(m[2] || m[5]) - 1, ty = +(m[1] || m[6]);
    const before = new Set([...document.querySelectorAll('*')].filter(S.isVisible));
    input.focus(); input.click();
    await sleep(300);
    const freshEls = () => [...document.querySelectorAll('body *')].filter(x => S.isVisible(x) && !before.has(x) && !x.closest('#__safari_agent_panel'));
    const navBtn = dir => freshEls().find(x => {
      const t = `${x.getAttribute('aria-label') || ''} ${x.title || ''} ${x.children.length ? '' : x.textContent.trim()}`;
      return dir > 0 ? /next|след|вперед|вперёд|^\s*[›»>→]\s*$/i.test(t) : /prev|пред|назад|^\s*[‹«<←]\s*$/i.test(t);
    });
    for (let i = 0; i < 24; i++) {
      const cur = calendarMonth(freshEls());
      if (!cur) break; // no header: assume the open month is right
      const diff = (ty - cur.y) * 12 + (tm - cur.m);
      if (diff === 0) break;
      const b = navBtn(Math.sign(diff));
      if (!b) return null;
      b.click();
      await sleep(150);
    }
    const cells = freshEls().filter(x => x.children.length === 0 && x.textContent.trim() === String(day) && /^(SPAN|TD|BUTTON|A|DIV)$/.test(x.tagName));
    if (cells.length !== 1) return null;
    cells[0].click();
    await sleep(200);
    return input.value ? `picked ${ty}-${String(tm + 1).padStart(2, '0')}-${String(day).padStart(2, '0')} in the calendar; field now "${S.clean(input.value, 40)}"` : null;
  }

  // ---------- dates from the goal ("on 15 December", "December 15", "15.12.2026", "15 декабря") ----------
  const GOAL_MONTHS = ['jan|янв|ene', 'feb|фев', 'mar|мар', 'apr|апр|abr', 'may|мая|май', 'jun|июн', 'jul|июл', 'aug|авг|ago', 'sep|сен', 'oct|окт', 'nov|ноя', 'dec|дек|dic'];
  const EN_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  function goalDate(goal) {
    const g = String(goal || '').toLowerCase(), now = new Date();
    let d, m, y;
    let r = g.match(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/); if (r) [y, m, d] = [+r[1], +r[2] - 1, +r[3]];
    if (!r && (r = g.match(/\b(\d{1,2})[./](\d{1,2})(?:[./](\d{2,4}))?\b/))) [d, m, y] = [+r[1], +r[2] - 1, r[3] ? +(r[3].length === 2 ? '20' + r[3] : r[3]) : null];
    if (d == null) {
      const mi = GOAL_MONTHS.findIndex(p => new RegExp(`(?:^|[^\\p{L}])(${p})\\p{L}*`, 'u').test(g));
      if (mi >= 0) {
        const name = g.match(new RegExp(`(?:^|[^\\p{L}])((?:${GOAL_MONTHS[mi]})\\p{L}*)`, 'u'))[1];
        const around = g.match(new RegExp(`(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${name}|${name}\\s+(\\d{1,2})(?!\\d)`, 'u'));
        if (around) { d = +(around[1] || around[2]); m = mi; const yy = g.match(/\b(20\d{2})\b/); y = yy ? +yy[1] : null; }
      }
    }
    if (d == null || m == null || m < 0 || m > 11 || d < 1 || d > 31) return null;
    if (y == null) { y = now.getFullYear(); if (new Date(y, m, d) < new Date(now.getFullYear(), now.getMonth(), now.getDate())) y++; }
    return { d, m, y };
  }
  /** Open a date button/field and click the day in its calendar. Matches day cells by aria-label
   *  ("Tuesday, December 15th, 2026"), data attributes (date-15.12.2026, 2026-12-15) or month header + day text. */
  async function pickGoalDate(trigger, dt) {
    const ord = n => n + (n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th');
    const dd = String(dt.d).padStart(2, '0'), mm = String(dt.m + 1).padStart(2, '0');
    const keys = [`${EN_MONTHS[dt.m]} ${ord(dt.d)}, ${dt.y}`, `${EN_MONTHS[dt.m]} ${dt.d}, ${dt.y}`, `${dd}.${mm}.${dt.y}`, `${dt.y}-${mm}-${dd}`, `${dt.d} ${EN_MONTHS[dt.m]} ${dt.y}`];
    const find = () => [...document.querySelectorAll('button[aria-label],[role=gridcell][aria-label],[role=button][aria-label],td[aria-label],[data-date],[data-day],div[data-test-id]')].filter(x => {
      if (x.closest('#__safari_agent_panel') || !S.isVisible(x)) return false;
      const a = `${x.getAttribute('aria-label') || ''} ${x.getAttribute('data-test-id') || ''} ${x.getAttribute('data-date') || ''} ${x.getAttribute('data-day') || ''}`;
      return keys.some(k => a.includes(k)) && !x.disabled && x.getAttribute('aria-disabled') !== 'true';
    }).sort((a, b) => (b.tagName === 'BUTTON') - (a.tagName === 'BUTTON'))[0];
    press(trigger); await sleep(500);
    for (let i = 0; i < 14 && !find(); i++) {
      const nx = [...document.querySelectorAll('button,[role=button]')].find(b => S.isVisible(b) && !b.closest('#__safari_agent_panel') && /next month|next|следующ|siguiente/i.test(`${b.getAttribute('aria-label') || ''} ${b.title || ''}`));
      if (!nx) break; press(nx); await sleep(250);
    }
    const cell = find();
    if (!cell) { pickGoalDate.why = 'no day cell'; return null; }
    const btn = cell.tagName === 'BUTTON' ? cell : (cell.closest('button') || cell.querySelector('button') || cell);
    // Real pointer sequence with coordinates (React date pickers ignore bare click() in Safari).
    const r = btn.getBoundingClientRect(), o = { bubbles: true, cancelable: true, clientX: r.x + r.width / 2, clientY: r.y + r.height / 2, pointerType: 'mouse', isPrimary: true, button: 0 };
    for (const t of ['pointerover', 'pointerenter', 'mouseover', 'pointerdown', 'mousedown', 'pointerup', 'mouseup'])
      btn.dispatchEvent(t.startsWith('pointer') ? new PointerEvent(t, o) : new MouseEvent(t, o));
    btn.click(); await sleep(400);
    // Safari: some React pickers ignore synthetic mouse events from the extension; keyboard activation works there.
    if (![trigger, ...document.querySelectorAll('button,input')].some(b => b.isConnected && new RegExp(`${EN_MONTHS[dt.m].slice(0, 3)}\\w*\\s+${dt.d}\\b|\\b${dt.d}\\s+${EN_MONTHS[dt.m].slice(0, 3)}`, 'i').test(`${b.innerText || ''} ${b.value || ''}`) && !/\d{4}/.test(b.getAttribute('aria-label') || ''))) {
      btn.focus();
      for (const key of ['Enter', ' ']) {
        btn.dispatchEvent(new KeyboardEvent('keydown', { key, code: key === ' ' ? 'Space' : 'Enter', bubbles: true, cancelable: true }));
        btn.dispatchEvent(new KeyboardEvent('keyup', { key, code: key === ' ' ? 'Space' : 'Enter', bubbles: true, cancelable: true }));
        await sleep(250);
      }
    }
    // Verify (before and after Escape): some visible button/field now shows the day and month. React re-renders
    // the trigger, so search all buttons/inputs, not only the old node.
    const mon = EN_MONTHS[dt.m].slice(0, 3);
    const re = new RegExp(`(${mon}\\w*\\s+${dt.d}\\b|\\b${dt.d}\\s+${mon}|\\b${dd}[./]${mm}\\b)`, 'i');
    const shownNow = () => [trigger, ...document.querySelectorAll('button,input')].some(b => b.isConnected && !b.closest('#__safari_agent_panel') &&
      re.test(`${b.innerText || ''} ${b.value || ''}`) && !b.getAttribute('aria-label')?.includes(String(dt.y)));
    const ok = shownNow();
    // One-way search: close a still-open return calendar with Escape so the search button is reachable.
    document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await sleep(200);
    if (!ok && !shownNow()) { pickGoalDate.why = `clicked "${cell.getAttribute('aria-label') || cell.textContent}" but no field shows it (trigger now "${S.clean(trigger.innerText || trigger.value || '', 30)}")`; return null; }
    return `${dt.d} ${EN_MONTHS[dt.m]} ${dt.y}`;
  }

  // ---------- universal fill ladder ----------
  // One function decides HOW a value gets into a field and checks the result by reading it back:
  //  1. set the value directly (native setter + input/change), read back;
  //  2. type it like a keyboard (per-key events), read back;
  //  3. click/open the field and pick a newly appeared element whose text matches the value
  //     (native select, custom overlay, searchable combobox, autocomplete, late or virtualized lists, calendars).
  // Returns {ok, strategy, outcome}. The caller asks the user when ok is false.
  const norm = s => String(s ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
  const visibleSet = () => new Set([...document.querySelectorAll('body *')].filter(S.isVisible));
  function fieldText(el) {
    if (el.tagName === 'SELECT') return el.selectedOptions[0]?.text || '';
    if ('value' in el && /^(INPUT|TEXTAREA)$/.test(el.tagName)) return el.value;
    return el.isContentEditable ? el.textContent : (el.innerText || el.textContent || '');
  }
  function readsBack(el, value) {
    const got = norm(fieldText(el)), want = norm(value);
    if (!got) return false;
    if (el.tagName === 'SELECT' || !/^(INPUT|TEXTAREA)$/.test(el.tagName)) return got === want || got.includes(want) || norm(el.selectedOptions?.[0]?.value) === want;
    return got === want || (el.type === 'tel' && got.replace(/\D/g, '') === want.replace(/\D/g, ''));
  }
  const comboLike = el => el.getAttribute('role') === 'combobox' || !!el.getAttribute('aria-autocomplete') || el.hasAttribute('list') ||
    el.getAttribute('aria-haspopup') === 'listbox';
  /** Candidates that appeared since `before` and whose own text matches the value (best match first). */
  function freshMatches(before, value, self) {
    const want = norm(value);
    const c = [...document.querySelectorAll('body *')].filter(x => !before.has(x) && S.isVisible(x) && x !== self && !x.contains(self) &&
      !x.closest('#__safari_agent_panel') && x.childElementCount <= 2 && norm(x.innerText || x.textContent));
    const score = x => { const t = norm(x.innerText || x.textContent); const role = /option|menuitem|gridcell/.test(x.getAttribute('role') || '') || x.tagName === 'LI' ? 0 : 1;
      return (t === want ? 0 : t.startsWith(want) ? 2 : t.includes(want) ? 4 : 99) + role; };
    return c.map(x => [x, score(x)]).filter(([, s]) => s < 99).sort((a, b) => a[1] - b[1]).map(([x]) => x);
  }
  async function waitFresh(before, value, self, ms = 1500) {
    for (let t = 0; t < ms; t += 100) { const m = freshMatches(before, value, self); if (m.length) return m; await sleep(100); } // re-measure: lists appear late
    return [];
  }
  function press(el) { for (const t of ['pointerdown', 'mousedown', 'pointerup', 'mouseup']) el.dispatchEvent(new MouseEvent(t, { bubbles: true })); el.click(); }
  async function typeKeys(el, value) {
    el.focus(); setNativeValue(el, ''); fire(el, 'input');
    for (const ch of String(value)) {
      el.dispatchEvent(new KeyboardEvent('keydown', { key: ch, bubbles: true }));
      el.dispatchEvent(new KeyboardEvent('keypress', { key: ch, bubbles: true }));
      setNativeValue(el, el.value + ch);
      el.dispatchEvent(new InputEvent('input', { bubbles: true, data: ch, inputType: 'insertText' }));
      el.dispatchEvent(new KeyboardEvent('keyup', { key: ch, bubbles: true }));
    }
  }
  async function settle(el) { el.blur?.(); fire(el, 'change'); await sleep(350); } // strict widgets clear unpicked text on blur
  async function fillField(el, value) {
    value = String(value);
    // File inputs cannot be filled programmatically (setting value throws); leave them for the user.
    if (el.tagName === 'INPUT' && el.type === 'file') return { ok: false, strategy: 'skip', outcome: 'failed: file upload must be chosen by the user, skip this field' };
    const done = (strategy, extra = '') => ({ ok: true, strategy, outcome: `${strategy === 'set' ? 'typed' : strategy}${extra}; field now "${S.clean(fieldText(el), 40)}"` });
    if (el.tagName === 'SELECT') {
      const want = norm(value);
      const opt = [...el.options].find(o => norm(o.text) === want) || [...el.options].find(o => norm(o.text).includes(want) || norm(o.value) === want);
      if (!opt) return { ok: false, strategy: 'set', outcome: `failed: no option "${value}"` };
      setNativeValue(el, opt.value); fire(el, 'input'); fire(el, 'change');
      return { ok: true, strategy: 'select', outcome: `selected "${opt.text.trim()}"` };
    }
    const editable = /^(INPUT|TEXTAREA)$/.test(el.tagName) || el.isContentEditable;
    if (editable && el.readOnly && el.tagName === 'INPUT') {
      const picked = await pickFromCalendar(el, value);
      if (picked) return { ok: true, strategy: 'calendar', outcome: picked };
    }
    if (editable && el.tagName === 'INPUT' && el.list) {
      // <input list=datalist>: Safari's native suggestion popup can stall typed-key events (seen on Mac:
      // the step never returned). A datalist accepts free text, so set the value directly.
      setNativeValue(el, value); fire(el, 'input'); fire(el, 'change');
      if (readsBack(el, value)) return done('set');
    }
    if (editable && !comboLike(el)) {
      el.focus();
      if (el.isContentEditable) el.textContent = value; else setNativeValue(el, value);
      fire(el, 'input'); fire(el, 'change'); el.blur();
      if (readsBack(el, value) || el.isContentEditable) return done('set');
      await typeKeys(el, value); await settle(el);
      if (readsBack(el, value)) return done('type');
    }
    if (editable && !el.readOnly) {
      // searchable combobox / autocomplete: type, wait for suggestions, click the matching one
      const before = visibleSet();
      await typeKeys(el, value);
      const m = await waitFresh(before, value, el);
      if (m.length) { press(m[0]); await sleep(200); }
      await settle(el);
      if (readsBack(el, value)) return done(m.length ? 'pick' : 'type', m.length ? ` "${S.clean(m[0].innerText, 30)}" from the list` : '');
    }
    if (!editable || el.readOnly) {
      // custom dropdown / overlay: open it, pick a newly appeared element with the value's text
      const before = visibleSet();
      el.scrollIntoView?.({ block: 'center' }); press(el);
      let m = await waitFresh(before, value, el, 1200);
      // virtualized / long lists: scroll the new list and re-measure
      for (let i = 0; !m.length && i < 6; i++) {
        const box = [...document.querySelectorAll('[role=listbox],ul,div')].find(x => !before.has(x) && S.isVisible(x) && x.scrollHeight > x.clientHeight + 4);
        if (!box) break; box.scrollTop += box.clientHeight; await sleep(150); m = freshMatches(before, value, el);
      }
      if (m.length) { press(m[0]); await sleep(250); if (readsBack(el, value) || !editable) return done('pick', ` "${S.clean(m[0].innerText, 30)}" from the list`); }
    }
    if (editable && !el.readOnly && !comboLike(el) && String(fieldText(el)).trim()) return done('set', ' (site reformatted the value)');
    return { ok: false, strategy: 'none', outcome: `failed: value "${S.clean(value, 30)}" did not stick (tried set, type, pick)` };
  }

  /** Executes one action. Returns outcome string. May never return if the page navigates. */
  let lastFill = null; // {ok, strategy, outcome} of the last fillField call (recorded per step)
  async function execute(act) {
    const needsEl = ['click', 'type', 'select'].includes(act.action);
    let el = null;
    if (needsEl) {
      el = S.resolve(act.elementId);
      // The page can re-render during a slow model call (seen on a live site: "e3 no longer exists").
      // Re-find the same field by its label in a fresh snapshot before giving up.
      if ((!el || !el.isConnected || !S.isVisible(el)) && act.label) {
        const fresh = S.take(cachedTask?.plan);
        const again = fresh.elements.find(e => e.label === act.label && (!act.kind || e.kind === act.kind));
        if (again) { el = S.resolve(again.id); act.elementId = again.id; }
      }
      if (!el) return `failed: ${act.elementId} is not in the current snapshot`;
      if (!el.isConnected || !S.isVisible(el)) return `failed: ${act.elementId} no longer exists or is hidden`;
      if (el.disabled || el.getAttribute('aria-disabled') === 'true') return `failed: ${act.elementId} is disabled`;
    }
    switch (act.action) {
      case 'read': return 'read page';
      case 'scroll': {
        const dir = /up/i.test(act.value) ? -1 : 1;
        window.scrollBy({ top: dir * innerHeight * 0.8, behavior: 'instant' });
        return `scrolled ${dir > 0 ? 'down' : 'up'}`;
      }
      case 'click': {
        if (S.isSubmitLike(el)) return 'blocked: this control submits the form. Fill the fields, then use finish so the user can confirm.';
        el.scrollIntoView({ block: 'center' });
        if (el.type === 'checkbox' || el.type === 'radio' || el.tagName === 'A' || el.tagName === 'BUTTON' || el.tagName === 'SUMMARY') el.click();
        else {
          for (const t of ['pointerdown', 'mousedown', 'pointerup', 'mouseup']) el.dispatchEvent(new MouseEvent(t, { bubbles: true }));
          el.click();
        }
        return 'clicked';
      }
      case 'type':
      case 'select': {
        const custom = el.getAttribute('role') === 'combobox' || el.getAttribute('aria-haspopup') === 'listbox';
        if (!/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) && !el.isContentEditable && !custom) {
          // The model sometimes says "type" for a button/link; treat it as a click (still subject to the submit guard).
          return execute({ ...act, action: 'click' });
        }
        const r = await fillField(el, act.value);
        lastFill = r;
        return r.outcome;
      }
    }
    return `failed: unknown action ${act.action}`;
  }

  // ---------- confirmation ----------
  // Safety gate before personal data goes into a form. Returns a message to show the user, or null.
  // Dev hosts (local test sites) are exempt from the https rule only.
  function safetyCheck(el) {
    if (!el) return null;
    const form = el.form || el.closest('form');
    const dev = TEST_HOSTS.test(location.hostname) || (() => { try { return location.origin === new URL(browser.runtime.getURL('')).origin; } catch (_) { return false; } })();
    if (location.protocol !== 'https:' && !dev)
      return 'Stopped: this page is not secure (no https). I will not enter your data here. You can fill it yourself.';
    const action = form?.getAttribute('action');
    if (action && !/^(javascript:|#)/i.test(action)) {
      try {
        const a = new URL(action, location.href);
        if (a.protocol === 'http:' && !dev) return 'Stopped: this form sends data without encryption (http). Fill it yourself if you trust it.';
        const base = h => h.split('.').slice(-2).join('.');
        if (base(a.hostname) !== base(location.hostname))
          return `Stopped: this form sends data to another site (${a.hostname}), not ${location.hostname}. Check it and fill it yourself if you trust it.`;
      } catch (_) {}
    }
    // Payment: never fill card data. The other fields (name, address) are filled; card fields are left to the user.
    if (isCardField(el)) return 'CARD';
    return null;
  }
  const isCardField = i => /^cc-/.test(i.autocomplete || '') ||
    /card|\bcvc\b|\bcvv\b|security code|expir|номер карты|cvc2|карт/i.test(`${i.name} ${i.id} ${i.placeholder} ${S.labelOf(i)}`);
  const hasCardFields = scope => [...(scope || document).querySelectorAll('input')].some(i => S.isVisible(i) && isCardField(i));

  function activeForm() {
    const f = document.activeElement?.form;
    if (f) return f;
    // the form (or form-like container) with the most filled fields
    const forms = [...document.querySelectorAll('form')].filter(S.isVisible);
    const score = f => [...f.elements].filter(e => e.value && !['hidden', 'submit', 'button'].includes(e.type)).length;
    return forms.sort((a, b) => score(b) - score(a))[0] || null;
  }

  function collectFields() {
    const form = activeForm();
    const scope = form || document;
    const els = [...scope.querySelectorAll('input,select,textarea,[role=combobox]')].filter((e, i, a) => !(e.matches('[role=combobox]') && /^(INPUT|SELECT|TEXTAREA)$/.test(e.tagName) && a.indexOf(e) !== i) &&
      !['hidden', 'submit', 'button', 'reset', 'image'].includes(e.type) && S.isVisible(e) && !e.closest('#__safari_agent_panel'));
    const fields = els.filter(e => !((e.type === 'radio') && !e.checked)).map(e => e.type === 'radio' ? {
      label: S.clean(e.closest('fieldset')?.querySelector('legend')?.innerText || '') || e.name, value: S.labelOf(e) || e.value, required: e.required
    } : ({
      label: S.labelOf(e) || e.name || e.type,
      value: e.type === 'checkbox' ? (e.checked ? 'yes' : 'no') : e.tagName === 'SELECT' ? (e.selectedOptions[0]?.text || '') :
        /^(INPUT|TEXTAREA)$/.test(e.tagName) ? e.value : (/EMPTY/.test(S.stateOf?.(e) || '') ? '' : S.clean(e.innerText, 60)),
      required: e.required || e.getAttribute('aria-required') === 'true'
    }));
    return { form, fields, hash: S.hash(JSON.stringify(fields)) };
  }

  function findSubmitter(form) {
    const scope = form || document;
    return [...scope.querySelectorAll('button,input[type=submit],input[type=image],[role=button]')]
      .filter(S.isVisible).find(S.isSubmitLike) || null;
  }

  async function prepareConfirm(task, summary) {
    const { fields, hash } = collectFields();
    // Payment page: everything but the card is filled. The person enters the card and pays; the agent never does.
    if (task.cardLeft || hasCardFields(activeForm())) {
      return handoff('Your details are filled in. Card details and payment are yours: enter the card and press the pay button yourself.',
        { confirm: { site: location.host + location.pathname, choice: summary || '', fields: fields.filter(f => !/card|cvc|cvv|expir|карт/i.test(f.label)), hash, changed: false } });
    }
    const missing = fields.filter(f => f.required && !String(f.value).trim());
    if (missing.length) {
      send({ type: 'notify', title: 'Hopla needs one answer', body: missing.map(m => m.label).join(', ').slice(0, 140) }).catch(() => {});
      return send({ type: 'patchTask', patch: { status: 'needs_help', message: `Required field(s) still empty: ${missing.map(m => m.label).join(', ')}. Please provide the value.` } });
    }
    const clicked = task.steps.filter(s => s.match === 'MATCHES-GOAL' && /^clicked|page loaded/.test(s.outcome || '')).map(s => s.context || s.label);
    await send({ type: 'patchTask', patch: {
      status: 'confirm', message: summary,
      confirm: { site: location.host + location.pathname, choice: clicked[clicked.length - 1] || summary || '', fields, hash, changed: false }
    } });
    // The recipe is saved only after the user confirms (confirmAndSubmit): a run the user cancels or that
    // stops at review with wrong/empty mappings must not become memory. Seen on the iPhone: an unconfirmed run
    // that skipped "Username" was saved and replayed on every later visit.
  }

  // ---------- local recipes (data only, never values) ----------
  // Fingerprint = hash of the form skeleton: field kinds and label words in order. A changed form misses.
  function formFingerprint(elements) {
    const sk = elements.filter(e => /EMPTY|FILLED/.test(e.state)).map(e => `${e.kind}:${S.clean(e.label, 40).toLowerCase().replace(/[^\p{L}\s]/gu, '').trim()}`);
    return (S.hash(sk.join('|')) >>> 0).toString(36) + '-' + sk.length;
  }
  const recipeKey = fp => `recipe:${location.host}:${fp}`;
  async function loadRecipe(fp) {
    if (!browser.storage?.local) return null;
    const k = recipeKey(fp);
    const r = (await browser.storage.local.get(k))[k];
    // A recipe that maps nothing to the profile (only none/asked) carries no knowledge and can hide fields the model
    // would fill (seen: an old pre-confirm recipe made expandtesting skip Username forever). Ignore it.
    if (r && Array.isArray(r.steps) && r.steps.some(s => s.role !== 'none' && s.role !== 'asked')) return { ...r, key: k };
    // Fallback: a shared recipe (from the anonymized base, quorum N>=3) for this host + form skeleton.
    const sk = 'shared:' + location.hostname + ':' + fp; // shared records carry no port
    // Refresh shared recipes for this host from the base once per page (no-op when no server is configured).
    if (!loadRecipe.synced) {
      loadRecipe.synced = true;
      // Result is kept on the task (recipeSync: {off} | {sent, got} | null on timeout) so device runs can verify it.
      const sync = await Promise.race([send({ type: 'recipesSync', host: location.hostname }).catch(e => ({ error: e.message })), sleep(9000).then(() => ({ timeout: true }))]);
      await send({ type: 'patchTask', patch: { recipeSync: sync } }).catch(() => {});
    }
    const s = (await browser.storage.local.get(sk))[sk];
    // Why a shared recipe was or was not used, kept on the task for device runs (no console there).
    send({ type: 'patchTask', patch: { recipeLookup: { sk, found: !!s, lib: !!globalThis.RecipesShare, loaded: !!globalThis.__recipesShareLoaded, ok: !!(s && globalThis.RecipesShare?.acceptIncoming(s, location.hostname)) } } }).catch(() => {});
    if (s && globalThis.RecipesShare?.acceptIncoming(s, location.hostname)) {
      // Shared labels are normalized (lowercase, letters only): map them back onto this page's labels.
      const norm = l => String(l).trim().toLowerCase().replace(/[^\p{L}\s]/gu, '').replace(/\s+/g, ' ').trim();
      return { ...s, key: sk, shared: true, normLabels: true, norm };
    }
    return null;
  }
  async function saveRecipe(task) {
    if (!task.formFp || !browser.storage?.local) return;
    const fresh = await send({ type: 'getTask' });
    const steps = [];
    for (const s of fresh.steps) {
      if (s.mode !== 'fill' || !s.label) continue;
      const m = /^profile\.(\w+)/.exec(s.reason || '');
      const role = m ? m[1] : /user answer|user agreed/.test(s.reason || '') || s.action === 'ask_user' ? 'asked' : /optional field/.test(s.reason || '') ? 'none' : null;
      if (!role) continue;
      const prev = steps.findIndex(x => x.match.label === s.label);
      const st = { match: { label: s.label, kind: s.kind || '', name: s.nameAttr || '' }, role, strategy: s.strategy || (s.action === 'ask_user' ? '' : s.action) };
      if (prev >= 0) { if (role !== 'asked' || steps[prev].role === 'asked') steps[prev] = { ...st, role: steps[prev].role === 'asked' ? 'asked' : role, strategy: st.strategy || steps[prev].strategy }; }
      else steps.push(st);
    }
    if (!steps.length) return;
    const k = recipeKey(task.formFp);
    const old = (await browser.storage.local.get(k))[k];
    const stats = { ok: (old?.stats?.ok || 0) + 1, fail: old?.stats?.fail || 0, edited: old?.stats?.edited || 0, lastSeen: Date.now() };
    await browser.storage.local.set({ [k]: { host: location.host, formFingerprint: task.formFp, version: 1, steps, stats } });
    // Opt-in sharing (default off): queue an anonymized copy (PII gate in recipes-share.js). No network here;
    // the outbox is sent by a future uploader. Rejected records are dropped with the reasons traced.
    try {
      const R = globalThis.RecipesShare;
      const shareRecipes = await send({ type: 'shareRecipes' }).catch(() => false);
      if (R && shareRecipes === true) {
        const sh = R.toShared({ host: location.hostname, formFingerprint: task.formFp, steps }, { path: location.pathname });
        if (sh.ok) {
          const { recipeOutbox = [] } = await browser.storage.local.get('recipeOutbox');
          recipeOutbox.push({ recipe: sh.recipe, outcome: 'ok', at: Date.now() });
          await browser.storage.local.set({ recipeOutbox: recipeOutbox.slice(-50) });
          // Upload now. The result goes to storage (lastRecipeUpload), never into the task: a late patchTask from this
          // fire-and-forget call raced with the test runner's patches and rolled the task back (seen on Mac Safari).
          send({ type: 'recipesSync' }).then(r => browser.storage.local.set({ lastRecipeUpload: { ...r, at: Date.now() } })).catch(() => {});
        } else trace('recipe-share', { rejected: sh.reasons });
      }
    } catch (_) {}
  }

  async function confirmAndSubmit() {
    const task = await send({ type: 'getTask' });
    const now = collectFields();
    if (now.hash !== task.confirm.hash) {
      // values changed after review: ask again with the actual values
      await send({ type: 'patchTask', patch: { confirm: { ...task.confirm, fields: now.fields, hash: now.hash, changed: true } } });
      return;
    }
    const btn = findSubmitter(now.form);
    await saveRecipe(task).catch(e => trace('error', { message: 'recipe save: ' + e.message }));
    await send({ type: 'patchTask', patch: { status: 'submitted', message: 'Submitted after your confirmation.' } });
    allowSubmit = true;
    try {
      if (btn) btn.click();
      else if (now.form?.requestSubmit) now.form.requestSubmit();
      else await send({ type: 'patchTask', patch: { status: 'failed', message: 'Could not find a submit control.' } });
    } finally { setTimeout(() => { allowSubmit = false; }, 3000); }
  }

  // ---------- main loop ----------
  // Hand control to the person: the page stays as it is, the panel explains why and offers Continue / Stop,
  // and a local notification reaches the user if they looked away. Nothing is lost: Continue resumes the loop.
  async function handoff(message, extra = {}) {
    await send({ type: 'patchTask', patch: { status: 'handoff', message, ...extra } });
    send({ type: 'notify', title: 'Hopla needs you', body: message.slice(0, 140) }).catch(() => {});
  }
  async function loop() {
    if (running) return;
    running = true;
    trace('loop', { at: location.host });
    try {
      let task = await send({ type: 'getTask' });
      render(task);
      if (!task || task.status !== 'running') return;

      // Coming back after a navigation: close the pending step.
      const last = task.steps[task.steps.length - 1];
      if (last && !last.outcome) {
        await send({ type: 'updateStep', n: last.n, patch: { outcome: `page loaded: ${location.host}${location.pathname}`, ms: Date.now() - last.t0 } });
      }

      while (true) {
        task = await send({ type: 'getTask' });
        if (!task || task.status !== 'running') return;
        if (task.steps.length - (task.stepBase || 0) >= MAX_STEPS) {
          await handoff(`I've taken ${MAX_STEPS} steps without finishing. Please take over from here, or tap Continue to let me try more.`);
          return;
        }
        let snap = S.take(task.plan);
        // First step on a page whose fields are still rendering (seen: "No form is visible" on a page that does
        // have a form): if there are no fields yet, wait up to 3 s for them before deciding.
        if (!task.steps.length && !snap.elements.some(e => /EMPTY/.test(e.state))) {
          for (let i = 0; i < 6 && !snap.elements.some(e => /EMPTY/.test(e.state)); i++) { await sleep(500); snap = S.take(task.plan); }
        }
        trace('snapshot', { step: task.steps.length + 1, plan: task.plan, elements: snap.elements.map(e => `${e.id} ${e.kind} "${e.label}" ${e.match || ''}`) });
        const lastStep = task.steps[task.steps.length - 1];
        const skippedNow = new Set(task.skipped || []);
        // Route fields the site pre-filled (geo guess: "Zaragoza") with something other than the goal's city:
        // clear them so the normal fill step puts the goal value in.
        {
          const g = String(task.goal || '');
          const word = '([A-ZА-ЯЁ][\\p{L}.\'-]+(?:\\s+[A-ZА-ЯЁ][\\p{L}.\'-]+)?)';
          const want = { from: g.match(new RegExp(`(?:^|\\s)(?:from|из|desde|de)\\s+${word}`, 'u'))?.[1], to: g.match(new RegExp(`(?:^|\\s)(?:to|во?|a|hasta)\\s+${word}`, 'u'))?.[1] };
          for (const e of snap.elements) {
            if (!/FILLED/.test(e.state)) continue;
            const el = S.resolve(e.id); if (!el || el.tagName !== 'INPUT') continue;
            const lab = `${e.label} ${el.placeholder || ''} ${el.name || ''}`.toLowerCase();
            const side = /\b(from|origin|depart\w*)\b|откуда|origen/.test(lab) ? 'from' : /\b(to|destination|arriv\w*)\b|куда|destino/.test(lab) ? 'to' : null;
            const w = side && want[side];
            if (w && !String(el.value).toLowerCase().includes(w.toLowerCase().slice(0, 4)) && !task.steps.some(s => s.reason === `route: clear "${e.label}"`)) {
              const old = S.clean(String(el.value || ''), 30);
              setNativeValue(el, ''); fire(el, 'input'); fire(el, 'change');
              await send({ type: 'addStep', step: { n: task.steps.length + 1, t0: Date.now(), action: 'type', label: e.label, value: '', reason: `route: clear "${e.label}"`, outcome: `cleared "${old}" (goal says ${w})`, ms: 0, url: location.href, mode: 'fill' } });
              await sleep(400);
              snap = S.take(task.plan);
            }
          }
        }
        // Mobile layouts fold the search form into a summary bar ("Madrid — Barcelona, from $38"). If the goal
        // has a route and the page shows no route fields, open the element that mentions both cities once.
        {
          const g = String(task.goal || '');
          const word = '([A-ZА-ЯЁ][\\p{L}.\'-]+)';
          const from = g.match(new RegExp(`(?:^|\\s)(?:from|из|desde|de)\\s+${word}`, 'u'))?.[1];
          const to = g.match(new RegExp(`(?:^|\\s)(?:to|во?|a|hasta)\\s+${word}`, 'u'))?.[1];
          const hasRouteField = snap.elements.some(e => /\b(from|to|origin|destination)\b|откуда|куда/i.test(e.label));
          if (from && to && !hasRouteField && !task.steps.some(s => s.reason === 'open folded search form')) {
            const vis = [...document.querySelectorAll('button,[role=button],a,[tabindex],input')].filter(b => S.isVisible(b) && !b.closest('#__safari_agent_panel'));
            const txt = b => `${b.innerText || ''} ${b.getAttribute('aria-label') || ''} ${b.placeholder || ''}`.toLowerCase();
            const bar = vis.find(b => { const t = txt(b); return t.length < 160 && t.includes(from.toLowerCase()) && t.includes(to.toLowerCase()); }) ||
              vis.find(b => /^\s*(to|where to\??|destination|куда|destino|a d[oó]nde)\s*$/i.test(txt(b).trim()));
            if (bar) {
              bar.click();
              await send({ type: 'addStep', step: { n: task.steps.length + 1, t0: Date.now(), action: 'click', label: S.clean(bar.innerText || '', 40), reason: 'open folded search form', outcome: 'opened the route summary to show the search form', ms: 0, url: location.href, mode: 'browse' } });
              await sleep(900); snap = S.take(task.plan);
            }
          }
          // Route field visible but empty (aviasales mobile: "To" empty, origin geo-filled): type the goal's
          // city in code and pick the matching suggestion, before the model wanders off to promo tiles.
          if (from && to && hasRouteField && !task.steps.some(s => s.reason === 'route to from your goal')) {
            let toEl = [...document.querySelectorAll('input')].find(i => S.isVisible(i) && !i.value &&
              /^\s*(to|where to\??|destination|куда|destino)\s*$/i.test(`${S.labelOf(i) || i.placeholder || i.getAttribute('aria-label') || ''}`));
            if (toEl) {
              // Autocomplete widgets ignore a value set at once: type it key by key like a keyboard would.
              // On mobile, tapping "To" opens a full-screen search ("City, country, or airport"): type there.
              const before = new Set([...document.querySelectorAll('input')].filter(i => S.isVisible(i)));
              toEl.click(); toEl.focus(); await sleep(700);
              const overlay = [...document.querySelectorAll('input')].find(i => S.isVisible(i) && !before.has(i) && !i.value &&
                /city|airport|country|город|аэропорт|ciudad|aeropuerto/i.test(`${i.placeholder || ''} ${i.getAttribute('aria-label') || ''} ${S.labelOf(i) || ''}`));
              const tgt = overlay || (document.activeElement?.tagName === 'INPUT' && document.activeElement !== toEl && S.isVisible(document.activeElement) ? document.activeElement : toEl);
              toEl = tgt; tgt.focus(); setNativeValue(tgt, ''); fire(tgt, 'input');
              let typed = '';
              for (const ch of to) {
                typed += ch;
                toEl.dispatchEvent(new KeyboardEvent('keydown', { key: ch, bubbles: true }));
                toEl.dispatchEvent(new InputEvent('beforeinput', { data: ch, inputType: 'insertText', bubbles: true, cancelable: true }));
                setNativeValue(toEl, typed);
                toEl.dispatchEvent(new InputEvent('input', { data: ch, inputType: 'insertText', bubbles: true }));
                toEl.dispatchEvent(new KeyboardEvent('keyup', { key: ch, bubbles: true }));
                await sleep(60);
              }
              let opt = null;
              for (let i = 0; i < 10 && !opt; i++) {
                await sleep(300);
                opt = [...document.querySelectorAll('[role=option],[role=listbox] li,li[data-test-id],ul li')]
                  .find(o => S.isVisible(o) && !o.closest('#__safari_agent_panel') && (o.innerText || '').toLowerCase().includes(to.toLowerCase()));
              }
              if (opt) {
                for (const t of ['pointerdown', 'mousedown', 'pointerup', 'mouseup']) opt.dispatchEvent(new MouseEvent(t, { bubbles: true }));
                opt.click(); await sleep(600);
              } else {
                toEl.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); await sleep(600);
              }
              await send({ type: 'addStep', step: { n: task.steps.length + 1, t0: Date.now(), action: 'type', label: S.labelOf(toEl) || 'To', value: to, reason: 'route to from your goal',
                outcome: opt ? `typed ${to}, picked "${S.clean(opt.innerText, 30)}"` : `typed ${to}, no suggestion`, ms: 0, url: location.href, mode: 'fill' } });
              snap = S.take(task.plan);
            }
          }
        }
        // Date from the goal into a date button/field of the search form (custom calendars: aviasales "Departure").
        {
          const dt = goalDate(task.goal);
          if (dt && !task.steps.some(s => s.reason === 'date from your goal') &&
              !snap.elements.some(e => /EMPTY/.test(e.state) && /\b(from|to|origin|destination)\b|откуда|куда/i.test(e.label))) {
            const trig = [...document.querySelectorAll('button,input,[role=button],[role=combobox]')].find(b => S.isVisible(b) && !b.closest('#__safari_agent_panel') &&
              /^\s*(departure|depart|date|when|check.?in|outbound|туда|дата|ida|fecha)\b/i.test(`${S.labelOf(b)} ${b.placeholder || ''} ${b.getAttribute('aria-label') || ''}`.trim()) &&
              !(b.tagName === 'INPUT' && b.value));
            if (trig) {
              const got = await pickGoalDate(trig, dt);
              await send({ type: 'addStep', step: { n: task.steps.length + 1, t0: Date.now(), action: 'select', label: S.labelOf(trig) || 'Date', value: got || '', reason: 'date from your goal',
                outcome: got ? `picked ${got} in the calendar` : `failed: ${pickGoalDate.why || 'could not pick the day'}`, ms: 0, url: location.href, mode: 'fill' } });
              if (!got) { await handoff(`I could not pick ${dt.d} ${EN_MONTHS[dt.m]} in this calendar. Please choose the date yourself, then tap Continue.`); return; }
              await sleep(300); snap = S.take(task.plan);
            }
          }
        }
        if (snap.fieldText && !snap.elements.some(e => /EMPTY/.test(e.state) && !skippedNow.has(e.label)) && lastStep?.mode === 'fill') {
          // A filled search form (route, dates: no personal data) is not the end: press its search button and go on.
          const fEl = S.resolve(snap.elements.find(e => /FILLED/.test(e.state))?.id);
          const sform = fEl?.form || fEl?.closest?.('form');
          const sbtn = sform && S.isNavForm(sform) && [...sform.querySelectorAll('button,input[type=submit]')].find(b => S.isVisible(b) && !S.isSubmitLike(b) &&
            /\b(search|find|show|go|explore)\b|найти|искать|показать|buscar/i.test(`${S.labelOf(b)} ${b.value || ''} ${b.getAttribute('aria-label') || ''}`));
          if (sbtn && !task.steps.some(s => s.reason === 'search with the values from your goal' && s.url === location.href)) {
            const before = S.signature();
            sbtn.click();
            const changed = await waitForChange(before);
            await send({ type: 'addStep', step: { n: task.steps.length + 1, t0: Date.now(), action: 'click', label: S.labelOf(sbtn), reason: 'search with the values from your goal', outcome: changed ? 'clicked' : 'clicked; no visible change', ms: 0, url: location.href } });
            continue;
          }
          await send({ type: 'addStep', step: { n: task.steps.length + 1, t0: Date.now(), action: 'finish', reason: 'all form fields are filled', outcome: 'finish', ms: 0, url: location.href } });
          await prepareConfirm(task, '');
          return;
        }
        const t0 = Date.now();
        let act;
        const prev = task.steps[task.steps.length - 1];
        const chosen = [...task.steps].reverse().find(x => x.match === 'MATCHES-GOAL' && /^clicked|page loaded/.test(x.outcome || ''));
        const phase = snap.phase + (chosen ? ` Already selected earlier (on a previous page/state): "${chosen.context}". Do not search again.` : '');
        // Two decision modes, each a single model call:
        //  - fill: a form has EMPTY fields -> model maps the first EMPTY field to a profile key (or none)
        //  - browse: everything else -> full snapshot + goal + history -> one structured action
        const skipped = new Set(task.skipped || []);
        const target = snap.elements.find(e => /EMPTY/.test(e.state) && !skipped.has(e.label));
        try {
          if (target) {
            const unsafe = safetyCheck(S.resolve(target.id));
            if (unsafe === 'CARD') {
              await send({ type: 'patchTask', patch: { skipped: [...skipped, target.label], cardLeft: true } });
              await send({ type: 'addStep', step: { n: task.steps.length + 1, t0: Date.now(), action: 'read', label: target.label, reason: 'card details are never filled by the agent', outcome: 'left for you: payment field', ms: 0, url: location.href, mode: 'fill' } });
              continue;
            }
            if (unsafe) {
              await send({ type: 'patchTask', patch: { status: 'stopped', message: unsafe, safety: true } });
              trace('safety', { message: unsafe });
              return;
            }
            const profile = await send({ type: 'getProfile' });
            const extra = Object.fromEntries((task.answers || []).map(x => [x.field || x.q, x.a]));
            const all = { ...profile, ...extra };
            const answered = (task.answers || []).find(x => x.field === target.label);
            const fillReq = { type: 'decide', mode: 'fill', field: `${target.kind} "${target.label}"${/required/.test(target.state) ? ' (required)' : ''}`, keys: Object.keys(all).filter(k => String(all[k]).trim()) };
            let r = answered ? { key: target.label, modelMs: 0 } : null;
            // Batched mapping: one model call maps every EMPTY field on the form; later fields reuse it.
            const fdesc = e => `${e.kind} "${e.label}"${/required/.test(e.state) ? ' (required)' : ''}`;
            const fillMap = task.fillMap || {};
            // Local recipe: a confirmed earlier run on the same form skeleton maps fields without the fillAll call.
            if (!task.formFp) {
              task.formFp = formFingerprint(snap.elements);
              const rec = await loadRecipe(task.formFp);
              const patch = { formFp: task.formFp };
              if (rec) {
                // Shared recipes carry normalized labels: translate them to this page's exact labels.
                const pageLabel = l => rec.normLabels ? (snap.elements.find(e => rec.norm(e.label) === l)?.label ?? null) : l;
                for (const st of rec.steps) { const L = pageLabel(st.match.label); if (L == null) continue; if (st.role === 'asked' || st.role === 'none') fillMap[L] = 'none'; else if (st.role in all) fillMap[L] = st.role; }
                patch.fillMap = { ...fillMap }; patch.recipeUsed = rec.key; task.fillMap = fillMap; task.recipeUsed = rec.key;
                trace('recipe', { key: rec.key, mapped: Object.keys(fillMap).length });
              }
              await send({ type: 'patchTask', patch });
            }
            if (!r && task.recipeUsed && fillMap[target.label]) r = { key: fillMap[target.label], modelMs: 0, recipe: true };
            if (!r && !(target.label in fillMap) && !task.noFillAll) {
              // Batch at most 10 fields: long forms made one fillAll call take ~3 min on the on-device model.
              const empties = snap.elements.filter(e => /EMPTY/.test(e.state) && !skipped.has(e.label) && !(e.label in fillMap) && !(task.answers || []).some(x => x.field === e.label)).slice(0, 10);
              const keys = Object.keys(all).filter(k => String(all[k]).trim());
              // 60 s cap: a stuck batch call (seen: 3 min on a 5-field form) is worse than per-field fallback.
              const res = await Promise.race([send({ type: 'decide', mode: 'fillAll', fields: empties.map(fdesc), keys }).catch(() => null), sleep(60000).then(() => null)]);
              if (res && Array.isArray(res.keys) && res.keys.length === empties.length) {
                empties.forEach((e, i) => { fillMap[e.label] = res.keys[i]; });
                await send({ type: 'patchTask', patch: { fillMap: { ...fillMap } } });
                task.fillMap = fillMap;
                r = { key: fillMap[target.label], modelMs: res.modelMs };
              } else {
                // Don't retry the batch for every next field (each try costs up to 60 s): per-field from now on.
                trace('error', { message: 'fillAll failed, falling back to per-field' });
                task.noFillAll = true; await send({ type: 'patchTask', patch: { noFillAll: true } });
              }
            } else if (!r && target.label in fillMap) r = { key: fillMap[target.label], modelMs: 0 };
            // The non-persistent background page can be unloaded mid-call on iOS; then the reply is empty.
            for (let i = 0; !r && i < 3; i++) {
              if (i) await sleep(1500 * i);
              // 45 s per single-field call: a hung call used to block 240 s, x3 attempts.
              r = await Promise.race([send(fillReq).catch(e => ({ __error: 'send: ' + e.message })), sleep(45000).then(() => ({ __error: 'timeout 45s' }))]);
              if (r?.__error) { trace('error', { message: `fill attempt ${i + 1}: ${r.__error}` }); r = null; }
              else if (!r) trace('error', { message: `empty fill reply, attempt ${i + 1}` });
            }
            if (!r) throw new Error('no reply from the model (background page restarted)');
            const isBox = target.kind === 'checkbox';
            // Generic type check: the value must be acceptable for the input type (number, email, tel...).
            const elT = S.resolve(target.id);
            const dateLike = elT && (/^(date|datetime-local|month|time)$/.test(elT.type) || /yyyy|mm.?dd|dd.?mm|дд.?мм|гггг/i.test(target.label + ' ' + (elT.placeholder || '')));
            if (r.key !== 'none' && dateLike && !/\d{1,4}[-./]\d{1,2}([-./]\d{1,4})?|^\d{1,2}:\d{2}/.test(String(all[r.key]))) r.key = 'none';
            // A date field with no profile value: use an explicit date from the goal ("for 12.03.2027").
            if (r.key === 'none' && (dateLike || /\bdate\b|дата/i.test(target.label)) && !answered) {
              const gd = String(task.goal || '').match(/\b(\d{1,2}[./]\d{1,2}[./]\d{4}|\d{4}-\d{2}-\d{2})\b/);
              if (gd) { all.__goalDate = gd[1]; r.key = '__goalDate'; }
            }
            // Typed into this field before and it is still EMPTY: the widget rejects text input. Don't loop.
            const typedBefore = task.steps.some(s => (s.action === 'type' || s.action === 'select') && s.label === target.label);
            if (typedBefore && !answered) r.key = 'none';
            if (!r.key || (r.key !== 'none' && !(r.key in all))) r.key = 'none';
            // Unambiguous fields by input type/label override the model (it sometimes shifts batched mappings).
            if (!typedBefore) {
              const lab = target.label.toLowerCase();
              if ((elT?.type === 'email' || (r.key === 'none' && /e-?mail|почт/.test(lab))) && all.email) r.key = 'email';
              else if ((elT?.type === 'tel' || (r.key === 'none' && /phone|tel|телефон/.test(lab))) && all.phone) r.key = 'phone';
              // Username/login with no profile key: use the email (commonly accepted as a login). The model on
              // iPhone mapped "Username" to none on a real site, leaving a required field empty.
              else if (/user ?name|login|логин|имя пользователя/.test(lab) && elT?.type !== 'password' &&
                       (r.key === 'none' || /^(firstName|lastName|fullName|name)$/.test(r.key))) {
                if (all.username) r.key = 'username'; else if (all.email) r.key = 'email';
              }
              // Obvious name/city labels the model left empty (iPhone batch shifted parabank: First Name -> none).
              else if (r.key === 'none' && /^\W*(first ?name|given name|имя)\W*$/.test(lab) && all.firstName) r.key = 'firstName';
              else if (r.key === 'none' && /^\W*(last ?name|surname|family name|фамилия)\W*$/.test(lab) && all.lastName) r.key = 'lastName';
              else if (r.key === 'none' && /^\W*(city|город)\W*$/.test(lab) && all.city) r.key = 'city';
              // Address-like labels take only their own key (the batch shifted on Mac: Address<-city, City<-country,
              // State<-firstName, Zip<-company when the profile had no address). No matching key: leave it empty.
              const own = [[/^\W*(city|town|город)\W*$/, ['city']], [/^\W*(country|страна)\W*$/, ['country']],
                [/zip|postal|post ?code|индекс/, ['zip', 'postalCode', 'zipCode']], [/^\W*(state|province|region|область|регион)\W*$/, ['state', 'region']],
                [/address|street|адрес|улиц/, ['address', 'street', 'address1']]].find(([re]) => re.test(lab));
              if (own && r.key !== 'none' && !own[1].includes(r.key)) r.key = own[1].find(k => all[k]) || 'none';
            }
            // Route fields (From / To / Origin / Destination): the value comes from the goal ("from Madrid to
            // Barcelona"), never from the profile city (seen on aviasales: both got the profile's "Berlin").
            {
              const lab = target.label.toLowerCase() + ' ' + (elT?.placeholder || '').toLowerCase() + ' ' + (elT?.name || '').toLowerCase();
              const isFrom = /\b(from|origin|depart\w*|leaving)\b|откуда|origen|desde/.test(lab);
              const isTo = !isFrom && /\b(to|destination|arriv\w*|going)\b|куда|destino/.test(lab);
              if (isFrom || isTo) {
                const g = String(task.goal || '');
                const word = '([A-ZА-ЯЁ][\\p{L}.\'-]+(?:\\s+[A-ZА-ЯЁ][\\p{L}.\'-]+)?)';
                const m = isFrom ? g.match(new RegExp(`(?:^|\\s)(?:from|из|desde|de)\\s+${word}`, 'u')) : g.match(new RegExp(`(?:^|\\s)(?:to|во?|a|hasta)\\s+${word}`, 'u'));
                if (m) { all.__route = m[1]; r.key = '__route'; }
                else r.key = 'none';
              }
            }
            // Value/field sanity, independent of the model mapping (all seen on live sites):
            //  - password fields only take a value the user typed as an answer, never a profile value;
            //  - an email goes only into an email-like field, a non-email profile value never into an email field;
            //  - address/street fields don't take email or phone.
            if (r.key !== 'none' && elT) {
              const v0 = String(all[r.key] ?? ''), lab0 = target.label.toLowerCase();
              if (elT.type === 'password' && !answered) r.key = 'none';
              else if (elT.type === 'file') r.key = 'none';
              // phone-like labels take only phone-like values (seen: company typed into "Mobile Number")
              else if (/phone|mobile|tel\b|телефон|мобил/.test(lab0) && !/\d{3}/.test(v0)) r.key = all.phone ? 'phone' : 'none';
              // "First name" with a separate last-name field on the page gets the first name, not the full name
              else if (/first|given|имя(?!.*фам)/.test(lab0) && r.key === 'fullName' && all.firstName) r.key = 'firstName';
              // "Last name" never takes the first or full name (seen: model mapped Last Name -> firstName)
              else if (/last|family|surname|фамил/.test(lab0) && /^(firstName|fullName|name)$/.test(r.key)) r.key = all.lastName ? 'lastName' : 'none';
              else if (/@/.test(v0) && !(elT.type === 'email' || /e-?mail|почт|user ?name|login|логин/.test(lab0))) r.key = 'none';
              else if (/address|street|адрес|улиц/.test(lab0) && !/e-?mail|почт/.test(lab0) && /@|^\+?[\d\s()-]{7,}$/.test(v0)) r.key = 'none';
              // "Select X" custom dropdowns: a person's name, email or phone is never a dropdown value
              else if (/^select\b|выбер/.test(lab0) && /^(fullName|firstName|lastName|name|email|phone|company)$/.test(r.key)) r.key = 'none';
            }
            if (r.key !== 'none' && elT && elT.tagName === 'INPUT') {
              const v = String(all[r.key]);
              const bad = (elT.type === 'number' && isNaN(Number(v))) || (elT.type === 'email' && !v.includes('@')) ||
                          (elT.type === 'tel' && !/\d{3}/.test(v)) || (elT.type === 'url' && !/^https?:/.test(v));
              if (bad) r.key = 'none';
            }
            // Radio group (first radio stands for the whole required group): options = labels of its radios.
            const radios = /radio-group/.test(target.state) && elT?.name ? [...(elT.form || document).querySelectorAll(`input[type=radio][name="${CSS.escape(elT.name)}"]`)] : null;
            const radioOpts = radios ? radios.map(x => ({ el: x, text: S.labelOf(x) || x.value })) : null;
            const groupQ = radios ? (S.clean(elT.closest('fieldset')?.querySelector('legend')?.innerText || '') ||
              // No legend: nearby text minus the option labels ("Gender* Male FeMale" → "Gender*"), else the name.
              radioOpts.reduce((t, o) => t.replace(o.text, ''), S.clean(S.contextOf(elT), 80)).replace(/\s+/g, ' ').trim() || elT.name) : '';
            const pickRadio = v => { const w = String(v).toLowerCase().trim(); return radioOpts.find(o => o.text.toLowerCase() === w) || radioOpts.find(o => o.text.toLowerCase().includes(w) || String(o.el.value).toLowerCase() === w); };
            if (radios && r.key !== 'none' && !pickRadio(all[r.key])) r.key = 'none';
            // Select: the value must match one of the options, or it is not this field's value.
            if (r.key !== 'none' && elT?.tagName === 'SELECT') {
              const want = String(all[r.key]).toLowerCase().trim();
              if (![...elT.options].some(o => o.text.trim().toLowerCase() === want || o.text.toLowerCase().includes(want) || o.value.toLowerCase() === want)) r.key = 'none';
            }
            // Native date inputs need ISO; convert dd.mm.yyyy / dd/mm/yyyy from answers.
            if (r.key !== 'none' && elT?.type === 'date') {
              const m = String(all[r.key]).match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/);
              if (m) all[r.key] = `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
            }
            // Never ask about the same field more than twice: after that, leave it for the user to fill on the page.
            const askedN = task.steps.filter(s => s.action === 'ask_user' && s.label === target.label).length;
            if (radios && r.key !== 'none') { const o = pickRadio(all[r.key]); act = { action: 'click', elementId: snap.elements.find(e => S.resolve(e.id) === o.el)?.id || target.id, value: o.text, reason: `${answered ? 'user answer' : 'profile.' + r.key} → "${groupQ}"`, modelMs: r.modelMs }; }
            else if (radios && askedN < 2) act = { action: 'ask_user', elementId: target.id, value: `Required: "${groupQ}". Which option? ${radioOpts.map(o => o.text).join(', ')}`, reason: 'no profile value', modelMs: r.modelMs, field: target.label };
            else if (isBox && /^(y|yes|да|ok)/i.test(String(extra[target.label] || ''))) act = { action: 'click', elementId: target.id, value: '', reason: 'user agreed to tick', modelMs: r.modelMs };
            else if (r.key !== 'none' && !isBox) act = { action: target.kind === 'select' ? 'select' : 'type', elementId: target.id, value: String(all[r.key]), reason: answered ? `user answer → "${target.label}"` : r.key === '__goalDate' ? `date from goal → "${target.label}"` : `profile.${r.key} → "${target.label}"`, modelMs: r.modelMs };
            else if (/required/.test(target.state) && askedN < (isBox ? 1 : 2) && !radios && !(typedBefore && askedN > 0) &&
                     !(elT?.tagName === 'SELECT' && elT.options.length < 2)) act = { action: 'ask_user', elementId: target.id, value: isBox ? `Required: "${target.label}". Reply "yes" to tick it.` : elT?.tagName === 'SELECT' ? `Required field "${target.label}": which option? ${[...elT.options].slice(1, 9).map(o => o.text.trim()).join(', ')}` : `Required field "${target.label}" is not in your profile. What should I enter?`, reason: 'no profile value', modelMs: r.modelMs, field: target.label };
            else {
              await send({ type: 'patchTask', patch: { skipped: [...skipped, target.label] } });
              await send({ type: 'addStep', step: { n: task.steps.length + 1, t0, action: 'read', label: target.label, reason: 'optional field, no profile value', outcome: 'skipped optional field', modelMs: r.modelMs, ms: Date.now() - t0, url: location.href, mode: 'fill' } });
              continue;
            }
          } else {
            // If iOS kills the background page mid-call the promise never settles: time out and ask again.
            const ask = async () => {
              const v = await Promise.race([send({ type: 'decide', snapshot: snap.text, phase }).catch(e => ({ __error: 'send: ' + e.message })), sleep(300000).then(() => ({ __error: 'timeout 300s' }))]);
              if (v?.__error) { trace('error', { message: 'decide: ' + v.__error }); return null; }
              if (!v) trace('error', { message: 'decide: empty reply' });
              return v || null;
            };
            // Shortcut: a <select> whose options name a place/value from the goal ("from Boston to London")
            // gets that option without a model call. From/to are told apart by the select's label/name.
            const goalSel = (() => {
              const g = String(task.goal || '');
              const done = new Set(task.steps.filter(s => s.reason?.startsWith('goal value')).map(s => s.label));
              for (const e of snap.elements) {
                if (e.kind !== 'select' || done.has(e.label)) continue;
                const el = S.resolve(e.id); if (!el) continue;
                const hint = `${e.label} ${el.name || ''} ${el.id || ''}`.toLowerCase();
                const opts = [...el.options].filter(o => o.text.trim().length > 2 && new RegExp(`\\b${o.text.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(g));
                if (!opts.length) continue;
                const near = (o, re) => new RegExp(`(${re})\\s+(the\\s+)?${o.text.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i').test(g);
                let pick = opts.length === 1 ? opts[0] : null;
                if (/from|depart|origin|откуда|desde/.test(hint)) pick = opts.find(o => near(o, 'from|из|desde|de')) || null;
                else if (/\bto\b|toport|dest|arriv|куда|hasta/.test(hint)) pick = opts.find(o => near(o, 'to|в|во|a|hasta')) || null;
                if (pick && !pick.selected) return { action: 'select', elementId: e.id, value: pick.text.trim(), reason: `goal value → "${e.label}"`, modelMs: 0 };
              }
              return null;
            })();
            // After goal values went into a navigation form (search: no personal fields), press its search button.
            const navGo = !goalSel && (() => {
              const last = [...task.steps].reverse().find(s => s.reason?.startsWith('goal value'));
              if (!last || task.steps.some(s => s.reason === 'search with the values from your goal' && s.url === location.href)) return null;
              const btn = snap.elements.find(e => { const el = S.resolve(e.id); const f = el?.form; return f && S.isNavForm(f) && /^(button)$/.test(e.kind) && !/SUBMITS-FORM/.test(e.state) &&
                [...f.elements].some(x => x.tagName === 'SELECT' && x.selectedOptions[0] && last.value === x.selectedOptions[0].text.trim()); });
              return btn ? { action: 'click', elementId: btn.id, value: '', reason: 'search with the values from your goal', modelMs: 0 } : null;
            })();
            // "Cheapest" in the goal and a list of same-label choices ("Choose This Flight" per row): the price is
            // compared in code, not by the model. Prices are read from each row's text.
            const cheapest = !goalSel && !navGo && /cheap|lowest price|least expensive|дешев|барат|barat/i.test(task.goal || '') && (() => {
              const price = t => { const m = String(t).match(/[$€£]\s?(\d[\d,]*(?:\.\d+)?)|(\d[\d,]*(?:\.\d+)?)\s?(?:€|eur|usd|₽|руб)/i); return m ? parseFloat((m[1] || m[2]).replace(/,/g, '')) : NaN; };
              const byLabel = {};
              for (const e of snap.elements) if (/^(button|link)$/.test(e.kind) && !/SUBMITS-FORM/.test(e.state)) (byLabel[e.label] ||= []).push(e);
              const group = Object.values(byLabel).filter(g => g.length >= 2).map(g => g.map(e => ({ e, p: price(S.contextOf(S.resolve(e.id))) })).filter(x => !isNaN(x.p))).find(g => g.length >= 2) ||
                // Result cards with different labels ("Volotea €49 5:05 pm", "Air Europa €83"): clickable items whose own text has a price.
                (() => { const g = snap.elements.filter(e => /^(button|link|clickable)$/.test(e.kind) && !/SUBMITS-FORM/.test(e.state) && !/filter|sort|baggage|layover|select all/i.test(e.label))
                  .map(e => ({ e, p: price(e.label) })).filter(x => !isNaN(x.p) && x.p > 0); return g.length >= 3 ? g : null; })();
              if (!group || task.steps.some(s => s.reason?.startsWith('cheapest option') && s.url === location.href)) return null;
              const best = group.sort((a, b) => a.p - b.p)[0];
              return { action: 'click', elementId: best.e.id, value: '', reason: `cheapest option (${best.p}) of ${group.length}`, modelMs: 0 };
            })();
            // A visible purchase button (Buy / Purchase / Pay / Checkout, often to a third-party seller): the agent
            // never presses it and does not ask the model (the page is usually large). The person takes over here.
            const buyBtn = !goalSel && !navGo && !cheapest && [...document.querySelectorAll('button,a,[role=button],input[type=submit]')]
              .find(b => S.isVisible(b) && !b.closest('#__safari_agent_panel') && /^\s*(buy|buy now|purchase|pay|checkout|check out|book now|купить|оплатить|comprar)\b/i.test(S.labelOf(b) || b.value || ''));
            // Shortcut: exactly one not-yet-clicked element matches the goal: click it without a model call.
            const clickedLabels = new Set(task.steps.filter(s => s.action === 'click').map(s => s.context || s.label));
            const goalHits = snap.elements.filter(e => e.match === 'MATCHES-GOAL');
            const fresh = goalHits.filter(e => { const el = S.resolve(e.id); return el && !clickedLabels.has(S.clean(S.contextOf(el), 120)); });
            if (goalSel) act = goalSel;
            else if (navGo) act = navGo;
            else if (cheapest) act = cheapest;
            else if (buyBtn) {
              const ctx = S.clean(S.contextOf(buyBtn), 120);
              await send({ type: 'addStep', step: { n: task.steps.length + 1, t0, action: 'read', label: S.labelOf(buyBtn), reason: 'a purchase button is on screen', outcome: 'handed over before buying', ms: 0, url: location.href } });
              await handoff(`Found it: ${ctx}. Buying is yours: check the details and press "${S.labelOf(buyBtn)}" yourself.`);
              return;
            }
            else if (goalHits.length === 1 && fresh.length === 1 && !task.noShortcut) {
              act = { action: 'click', elementId: fresh[0].id, value: '', reason: 'only element matching the goal (no model call)', modelMs: 0 };
            } else {
            act = await ask();
            trace('decide', { act });
            if (!act) act = await ask();
            if (!act) throw new Error('no reply from the model (timed out twice)');
            }
          }
        }
        catch (e) {
          // An empty/timed-out reply usually means iOS suspended the extension process. Retry the whole
          // step after a pause (fresh snapshot, fresh call) a few times before giving up.
          const retries = (task.modelRetries || 0);
          if (/no reply/.test(e.message) && retries < 3) {
            trace('error', { message: `step retry ${retries + 1}: ${e.message}` });
            await send({ type: 'patchTask', patch: { modelRetries: retries + 1 } });
            await send({ type: 'prewarm' }).catch(() => {});
            await sleep(10000);
            continue;
          }
          await handoff('The AI model is not responding right now (' + String(e.message).slice(0, 80) + '). You can continue yourself, or tap Continue to retry.');
          return;
        }
        const fill = !!target;
        task = await send({ type: 'getTask' });
        if (!task || task.status !== 'running') return; // stopped while thinking

        // Deterministic override (browse mode only): if the model wants to stop or ask while the page has an
        // element that code verified against the goal (MATCHES-GOAL), open that element instead.
        // Rationale: the on-device model on iPhone sometimes "finishes" with an invented success message.
        if (!target && (act.action === 'finish' || act.action === 'ask_user')) {
          const m = snap.elements.find(e => e.match === 'MATCHES-GOAL');
          if (m) act = { ...act, action: 'click', elementId: m.id, value: '', reason: `override: model chose ${act.action}, but ${m.id} matches the goal`, overridden: act.action };
          else if (act.action === 'ask_user' && !snap.fieldText) {
            // Asking the user is for missing personal data only; while browsing, fall back to exploring:
            // open a tab that was not visited yet, otherwise reject and let the model try again.
            const opened = new Set(task.steps.filter(x => x.action === 'click').map(x => x.label));
            const tab = [...document.querySelectorAll('[role=tab]')].find(t => t.getAttribute('aria-selected') !== 'true' && !opened.has(S.labelOf(t)));
            const tabId = tab && snap.elements.find(e => S.resolve(e.id) === tab)?.id;
            if (tabId) act = { ...act, action: 'click', elementId: tabId, value: '', reason: `override: model asked a question while browsing; opening unvisited tab "${S.labelOf(tab)}"`, overridden: 'ask_user' };
            const rej = task.steps.slice(-3).filter(x => /^rejected/.test(x.outcome || '')).length;
            if (!tabId && rej < 2) {
              await send({ type: 'addStep', step: { n: task.steps.length + 1, t0, action: 'ask_user', value: act.value, reason: act.reason, modelMs: act.modelMs, ms: Date.now() - t0, noChange: true, url: location.href,
                outcome: 'rejected: questions are only for missing profile data; explore tabs/sections/links instead' } });
              continue;
            }
          }
        }

        let el = S.resolve(act.elementId);
        const n = task.steps.length + 1;
        // Remember which field this is (label + kind), so execute() can re-find it if the page re-renders.
        const snapEl = snap.elements.find(e => e.id === act.elementId);
        if (snapEl) { act.label = snapEl.label; act.kind = snapEl.kind; }
        const step = {
          n, t0, action: act.action, elementId: act.elementId, value: act.value, reason: act.reason, observation: act.observation, mode: fill ? 'fill' : 'browse', modelMs: act.modelMs,
          label: el ? S.labelOf(el) : '', kind: snap.elements.find(e => e.id === act.elementId)?.kind || '', nameAttr: el?.getAttribute?.('name') || '', match: snap.elements.find(e => e.id === act.elementId)?.match || '', context: el ? S.clean(S.contextOf(el), 120) : '', url: location.href
        };
        if (act.action === 'type' && el && /^(INPUT|TEXTAREA)$/.test(el.tagName) && el.type === 'password') step.value = '••••';

        // Generic tab override: clicking an already selected tab, or repeating a no-effect read/scroll/click,
        // cannot make progress. If the page has a tab that was not opened yet, open it instead
        // (item lists often hide behind tabs).
        const repeatNoEffect = prev && prev.noChange && !/^rejected|^skipped/.test(prev.outcome || '') && !fill &&
          (/^(scroll|read)$/.test(act.action) || (prev.action === act.action && prev.label === step.label));
        if (!fill && ((act.action === 'click' && el && el.getAttribute('aria-selected') === 'true') || repeatNoEffect)) {
          const opened = new Set(task.steps.filter(x => x.action === 'click').map(x => x.label));
          const alt = [...document.querySelectorAll('[role=tab]')].find(t => t.getAttribute('aria-selected') !== 'true' && !opened.has(S.labelOf(t)));
          const altId = alt && snap.elements.find(e => S.resolve(e.id) === alt)?.id;
          if (altId) {
            const was = `${act.action} "${step.label}"`;
            el = alt;
            Object.assign(step, { action: 'click', elementId: altId, label: S.labelOf(alt), match: '', value: '', context: S.clean(S.contextOf(alt), 120),
              reason: `override: ${was} would not change the page; opening unvisited tab "${S.labelOf(alt)}"` });
            act = { ...act, action: 'click', elementId: altId, value: '' };
          }
        }

        // Repetition guard: same action as the previous step, previous step changed nothing.
        if (prev && prev.noChange && !/^rejected|^skipped/.test(prev.outcome || '') && prev.action === step.action && prev.label === step.label && prev.value === act.value) {
          step.outcome = 'stuck: model repeated an action that had no effect';
          step.ms = Date.now() - t0;
          await send({ type: 'addStep', step });
          await handoff(`I'm stuck: "${step.action} ${step.label || ''}" did not change the page. Please do this step yourself, then tap Continue.`);
          return;
        }

        if (act.action === 'ask_user') {
          if (!snap.fieldText && task.steps.slice(-3).filter(x => /^rejected/.test(x.outcome || '')).length >= 2) {
            step.outcome = 'stuck: model keeps asking instead of acting'; step.ms = Date.now() - t0;
            await send({ type: 'addStep', step });
            await handoff(`I'm not sure how to go on here ("${S.clean(act.value || '', 80)}"). Please do the next step yourself, then tap Continue.`);
            return;
          }
          step.outcome = 'asked user'; step.ms = Date.now() - t0;
          await send({ type: 'addStep', step });
          await send({ type: 'patchTask', patch: { status: 'needs_help', message: act.value || 'The agent needs more information.', askField: act.field || '' } });
          send({ type: 'notify', title: 'Hopla needs one answer', body: String(act.value || '').slice(0, 140) }).catch(() => {});
          return;
        }
        // Generic consistency check: "finish" while the open form still has empty fields is rejected once
        // per step and fed back to the model through history (no site knowledge involved).
        const emptyLeft = snap.elements.filter(e => /EMPTY/.test(e.state)).length;
        const rejections = task.steps.slice(-3).filter(x => /^rejected/.test(x.outcome || '')).length;
        // Generic guard: "finish" before any candidate item was even seen (no element on the page was
        // checked against the goal) usually means the list is in another tab/section or below the fold.
        const evaluated = snap.elements.some(e => e.match);
        const everSeen = task.steps.some(x => x.sawCandidates);
        if (act.action === 'finish' && !fill && !snap.fieldText && !evaluated && !everSeen && rejections < 2) {
          step.outcome = 'rejected: no listed item on this page was checked yet; open the tab/section/link that lists items or scroll';
          step.noChange = true; step.ms = Date.now() - t0;
          await send({ type: 'addStep', step });
          continue;
        }
        step.sawCandidates = evaluated;
        // Generic guard: "finish" while code-verified matching items are still on the page is premature.
        const matchLeft = !fill && !snap.fieldText && snap.elements.some(e => e.match === 'MATCHES-GOAL');
        if (act.action === 'finish' && matchLeft && rejections < 2) {
          step.outcome = 'rejected: the page has an element marked MATCHES-GOAL; click it to open the item first';
          step.noChange = true; step.ms = Date.now() - t0;
          await send({ type: 'addStep', step });
          continue;
        }
        if (act.action === 'finish' && emptyLeft && rejections < 2) {
          step.outcome = `rejected: ${emptyLeft} form field(s) are still EMPTY; fill them from the profile or ask_user`;
          step.noChange = true; step.ms = Date.now() - t0;
          await send({ type: 'addStep', step });
          continue;
        }
        if (act.action === 'finish') {
          step.outcome = 'finish'; step.ms = Date.now() - t0;
          await send({ type: 'addStep', step });
          const filled = collectFields().fields.some(f => String(f.value).trim() && f.value !== 'no');
          if (filled) await prepareConfirm(task, act.value);
          else await send({ type: 'patchTask', patch: { status: 'done', message: act.value || 'Finished.' } });
          return;
        }

        // Generic guard: typing the same value into an already-filled field is a no-op.
        if (act.action === 'type' && el && 'value' in el && el.value === act.value && el.value) {
          step.outcome = 'skipped: field already contains this value'; step.noChange = true; step.ms = Date.now() - t0;
          await send({ type: 'addStep', step });
          continue;
        }
        await send({ type: 'addStep', step }); // persisted BEFORE acting, so a navigation can close it
        const before = snap.signature;
        lastFill = null;
        const outcome = await execute(act);
        const changed = /^(failed|blocked)/.test(outcome) ? false : await waitForChange(before);
        await send({ type: 'updateStep', n, patch: {
          outcome: outcome + (changed ? '' : (/^(failed|blocked)/.test(outcome) ? '' : '; no visible change')),
          noChange: !changed, ms: Date.now() - t0, ...(lastFill ? { strategy: lastFill.strategy, fillOk: lastFill.ok } : {})
        } });
      }
    } catch (e) {
      // Any unexpected error must end the task visibly instead of leaving it "running" forever.
      trace('error', { message: String(e?.stack || e) });
      await send({ type: 'patchTask', patch: { status: 'failed', message: 'Agent error: ' + (e?.message || e) } }).catch(() => {});
    } finally { running = false; }
  }

  browser.runtime.onMessage.addListener(msg => {
    if (msg.type === 'taskUpdated') render(msg.task);
    if (msg.type === 'kick') loop();
  });

  // Resume the tab's task after a full page load.
  loop();
  // The app-integration block below starts tasks too; it runs in a separate scope.
  globalThis.__agentLoop = loop;
  // Watchdog: a running task whose loop is not active (lost kick, bg page restart) is resumed every 5 s.
  // Reads the task itself: cachedTask depends on taskUpdated messages, which can be lost on iOS.
  setInterval(async () => {
    if (running) return;
    const t = cachedTask?.status === 'running' ? cachedTask : await send({ type: 'getTask' }).catch(() => null);
    if (t?.status === 'running') loop();
  }, 5000);

  // ---------- remote test mode (development only) ----------
  function trace(kind, data) {
    if (globalThis.__AGENT_NLOG !== false) { try { browser.runtime.sendMessage({ type: 'nlog', line: kind + ' ' + JSON.stringify(data).slice(0, 200) }).catch(() => {}); } catch (_) {} }
    if (globalThis.__AGENT_DEBUG) console.log('[agent-trace]', kind, JSON.stringify(data).slice(0, 400));
    let id = cachedTask?.test?.id;
    try { id = id || testCfg?.id; } catch (_) {}
    if (!id) return;
    fetch('/__agent_trace', { method: 'POST', body: JSON.stringify({ id, kind, t: Date.now(), ...data }) }).catch(() => {});
  }
  // Lets the Mac drive device runs without touching the phone: open a test-site URL with
  // #agent-test=<urlencoded JSON {goal, answer}>. The agent starts the goal, answers questions with
  // `answer`, confirms the review and POSTs the task log to /__agent_report on the same origin.
  // Restricted to dev hosts so a real site cannot trigger it.
  const TEST_HOSTS = /(^localhost$|\.test$|^127\.0\.0\.1$|^192\.168\.|^10\.|\.trycloudflare\.com$)/;
  const testCfg = (() => {
    const m = (location.hash + '&' + location.search).match(/agent-test=([^&]+)/);
    if (!m || !TEST_HOSTS.test(location.hostname)) return null;
    try { return JSON.parse(decodeURIComponent(m[1])); } catch (_) { return null; }
  })();
  async function testTick() {
    if (testCfg && !testTick.hello) { testTick.hello = true; fetch('/__agent_hello', { method: 'POST', body: JSON.stringify({ id: testCfg.id }) }).catch(() => {}); }
    const t = await send({ type: 'getTask' });
    const cfg = testCfg || t?.test;
    if (!cfg) return;
    // If the background page was unloaded during 'start' (plan call), no task with our id ever appears and the run
    // hung with 0 steps. Retry the start after 90 s, at most twice.
    const startedAt = +(sessionStorage.__agentTestStartedAt || 0), tries = +(sessionStorage.__agentTestTries || 0);
    const stuck = testCfg && t?.test?.id !== testCfg.id && sessionStorage.__agentTestStarted === String(testCfg.id) && Date.now() - startedAt > 90000 && tries < 3;
    if (testCfg && t?.test?.id !== testCfg.id && (sessionStorage.__agentTestStarted !== String(testCfg.id) || stuck)) {
      sessionStorage.__agentTestStarted = String(testCfg.id);
      sessionStorage.__agentTestStartedAt = String(Date.now());
      sessionStorage.__agentTestTries = String(tries + 1);
      if (stuck) trace('error', { message: `start produced no task in 90 s, retry ${tries}` });
      if (t) await send({ type: 'clear' });
      await send({ type: 'prewarm' }).catch(() => {});
      await send({ type: 'start', goal: cfg.goal, url: location.href, test: testCfg });
      return;
    }
    if (!t || !t.test) { if (t?.status === 'needs_help') trace('test-skip', { hasTest: !!t?.test }); return; }
    if (t.status === 'needs_help' && !testTick.seen?.[t.steps.length]) { (testTick.seen ||= {})[t.steps.length] = 1; trace('test-tick', { steps: t.steps.length, answered: t.test?.answered, isObj: typeof t.test }); }
    if (t.status === 'needs_help' && !t.test?.answered?.includes(t.steps.length)) {
      trace('test-answer', { steps: t.steps.length, answered: t.test?.answered, ask: t.askField });
      await send({ type: 'patchTask', patch: { test: { ...t.test, answered: [...(t.test?.answered || []), t.steps.length] } } });
      const byField = Object.entries(cfg.answers || {}).find(([k]) => new RegExp(k, 'i').test(t.askField || t.message || ''));
      // A question with listed options ("which option? A, B"): a free-text default would not match, pick the first option.
      const opts = String(t.message || '').match(/which option\?\s*(.+)$/i)?.[1]?.split(',').map(s => s.trim()).filter(Boolean);
      await send({ type: 'answer', question: t.message, answer: byField ? byField[1] : opts?.length ? opts[0] : (cfg.answer || '5'), field: t.askField });
    } else if (t.status === 'confirm' && cfg.confirm !== false && !t.test?.confirmed) {
      await send({ type: 'patchTask', patch: { test: { ...t.test, confirmed: true } } });
      await report(t);
      await confirmAndSubmit();
    } else if (['done', 'failed', 'stopped', 'submitted', 'handoff'].includes(t.status) && !t.test?.reported) {
      await send({ type: 'patchTask', patch: { test: { ...t.test, reported: true } } });
      await report(t);
      pollNext();
    } else if (t.test?.reported) {
      pollNext(); // the page navigated after the report (e.g. a thank-you page): keep the runner going
    }
  }
  // Device runner: after the final report, keep asking the Mac for the next scenario and navigate this
  // same tab there, so a run of N scenarios uses one Safari tab instead of N.
  async function pollNext() {
    if (pollNext.on) return; pollNext.on = true;
    for (let i = 0; i < 600; i++) { // up to ~20 min between scenarios
      try {
        const r = await (await fetch('/__agent_next', { cache: 'no-store' })).json();
        if (r?.url) { await send({ type: 'clear' }).catch(() => {}); location.href = r.url; return; }
      } catch (_) {}
      await sleep(2000);
    }
  }
  async function report(t) {
    try {
      await fetch('/__agent_report', { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...t, ua: navigator.userAgent, at: location.href }) });
    } catch (_) {}
  }
  // Test mode runs only if the host is a dev host AND the native side is a Debug build.
  if (TEST_HOSTS.test(location.hostname)) {
    // Early ping (before the native check) so the device runner can tell "page/content script never loaded"
    // from "loaded, but test mode was not enabled".
    if (/agent-test=/.test(location.search + location.hash)) fetch('/__agent_loaded', { method: 'POST' }).catch(() => {});
    // null = native side did not answer yet (cold start after install): retry for up to ~1 min.
    (async () => {
      for (let i = 0; i < 12; i++) {
        const on = await send({ type: 'testMode' }).catch(() => null);
        if (on === true) { setInterval(() => testTick().catch(() => {}), 1000); return; }
        if (on === false) return;
        await sleep(5000);
      }
    })();
  }

  // Re-render when the user edits fields during review (forces re-confirmation hash check on click).
  document.addEventListener('input', () => {
    if (cachedTask?.status === 'confirm') {
      const now = collectFields();
      if (now.hash !== cachedTask.confirm.hash)
        send({ type: 'patchTask', patch: { confirm: { ...cachedTask.confirm, fields: now.fields, hash: now.hash, changed: true } } });
    }
  }, true);
})();

// ---------- app integration (owned by the app lane; does not touch the agent loop) ----------
// Pending task pickup (app / Siri / share sheet), suggestion badge, dictation hint, "Add to Calendar".
(() => {
  if (window.top !== window) return;
  const send = m => browser.runtime.sendMessage(m);
  const host = location.hostname;
  const root = () => document.getElementById('__safari_agent_panel')?.shadowRoot || null;
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  if (/agent-test=/.test(location.search + location.hash)) return; // device/Mac test runs stay unchanged

  // Small separate overlay, so the agent panel markup is untouched.
  let box;
  function overlay(html) {
    if (!box) {
      box = document.createElement('div'); box.id = '__safari_agent_app';
      box.attachShadow({ mode: 'open' });
      document.documentElement.appendChild(box);
    }
    box.shadowRoot.innerHTML = html ? `<style>
      .c{position:fixed;right:12px;left:12px;bottom:calc(80px + env(safe-area-inset-bottom));z-index:2147483647;max-width:420px;margin-left:auto;
         font:15px/1.35 -apple-system,system-ui;background:rgba(11,11,16,.95);color:#fff;border-radius:24px;padding:14px 16px;
         -webkit-backdrop-filter:blur(24px);backdrop-filter:blur(24px);box-shadow:0 10px 30px rgba(0,0,0,.35);box-sizing:border-box}
      button,a{font:600 14px -apple-system,system-ui;border:0;border-radius:999px;padding:9px 14px;margin:10px 6px 0 0;color:#fff;
         background:linear-gradient(90deg,#ff7a45,#ff3d77);text-decoration:none;display:inline-block}
      .g{background:rgba(255,255,255,.08)} .st{color:rgba(255,255,255,.66);font-size:12px}</style><div class="c" role="dialog">${html}</div>` : '';
    return box.shadowRoot;
  }

  // 1. Pending task: written by the app for this host, runs once, expires after 2 min (checked natively).
  async function pickupPending() {
    const t = await send({ type: 'getTask' }).catch(() => null);
    // An active task in this tab blocks pickup only while it is actually working. A task waiting for the user
    // (confirm/needs_help) is replaced by an explicit new task from the app/Siri/share sheet: seen on the iPhone,
    // an old review on a reused tab silently swallowed the new task.
    if (t && t.status === 'running') return false;
    const p = await send({ type: 'pendingTake', host }).catch(() => null);
    if (!p?.ok || typeof p.goal !== 'string' || !p.goal.trim()) return false;
    if (t) await send({ type: 'clear' }).catch(() => {});
    await send({ type: 'prewarm' }).catch(() => {});
    await send({ type: 'start', goal: p.goal, url: location.href });
    // loop() lives in the agent block above (separate scope): calling it bare threw ReferenceError here,
    // so start relied on the background 'kick' alone, which is lost on iOS (tasks stuck at running, 0 steps).
    globalThis.__agentLoop?.();
    return true;
  }

  // 2. Suggestion badge on the 🤖 launcher. Never auto-runs, never pops up by itself.
  let suggestion = null;
  async function loadSuggestion() {
    const t = await send({ type: 'getTask' }).catch(() => null);
    if (t) return;
    const s = await send({ type: 'suggestGet', host }).catch(() => null);
    if (!s?.ok || !s.goal) return;
    suggestion = s;
    decorateFab();
  }
  function decorateFab() {
    const r = root(); const fab = r?.querySelector('.fab');
    if (!fab || !suggestion || fab.querySelector('.sg')) return;
    const dot = document.createElement('span');
    dot.className = 'sg'; dot.setAttribute('aria-label', 'Suggestion available');
    dot.style.cssText = 'position:absolute;top:2px;right:2px;width:12px;height:12px;border-radius:6px;background:#ff453a';
    fab.style.position = 'relative'; fab.appendChild(dot);
    // Capture the tap before the panel handler so a long-press-free single tap shows the suggestion first.
    fab.addEventListener('click', e => {
      if (!suggestion) return;
      e.stopPropagation(); showSuggestion();
    }, { capture: true, once: true });
  }
  function showSuggestion() {
    const s = suggestion;
    const r = overlay(`<div class="st">You often do this here (${s.count}×):</div><div>Repeat: «${esc(s.goal)}»?</div>
      <button data-s="run">Run</button><button class="g" data-s="edit">Edit</button><button class="g" data-s="notNow">Not now</button><button class="g" data-s="never">Never</button>`);
    r.addEventListener('click', async e => {
      const a = e.target?.dataset?.s; if (!a) return;
      overlay(''); suggestion = null;
      root()?.querySelector('.sg')?.remove();
      send({ type: 'suggestFeedback', key: s.key, action: a === 'edit' ? 'run' : a }).catch(() => {});
      if (a === 'run') { await send({ type: 'prewarm' }).catch(() => {}); await send({ type: 'start', goal: s.goal, url: location.href }); }
      if (a === 'edit') {
        root()?.querySelector('.fab')?.click();
        setTimeout(() => { const q = root()?.querySelector('.q'); if (q) { q.value = s.goal; q.focus(); } }, 50);
      }
    });
  }

  // 3. Dictation hint under the in-page goal box. Web Speech in Safari needs a server round trip on some
  // versions, so the default is the keyboard mic, which is on-device when Siri dictation is set to on-device.
  function decorateLauncher() {
    const r = root(); const q = r?.querySelector('.q');
    if (!q || q.dataset.hint) return;
    q.dataset.hint = '1';
    const SR = globalThis.webkitSpeechRecognition || globalThis.SpeechRecognition;
    const hint = document.createElement('div');
    hint.className = 'st'; hint.style.marginTop = '4px';
    hint.textContent = 'Tip: tap 🎤 on the keyboard to dictate (Russian or English).';
    q.insertAdjacentElement('afterend', hint);
    if (SR) {
      const b = document.createElement('button'); b.className = 'g'; b.textContent = '🎤 Speak'; b.setAttribute('aria-label', 'Dictate the task');
      b.onclick = e => {
        e.stopPropagation();
        const rec = new SR(); rec.lang = /^ru/i.test(navigator.language) ? 'ru-RU' : 'en-US'; rec.interimResults = true;
        rec.onresult = ev => { q.value = [...ev.results].map(x => x[0].transcript).join(' '); };
        rec.onend = () => { b.textContent = '🎤 Speak'; };
        rec.onerror = () => { hint.textContent = 'Voice is not available here: tap 🎤 on the keyboard instead.'; };
        b.textContent = '… listening'; rec.start();
      };
      hint.insertAdjacentElement('afterend', b);
    }
  }

  // 4. "Add to Calendar" after a confirmed submit: opens the app, which asks for write-only access and
  // creates the event only after the user taps Add.
  let offered = '';
  async function maybeOfferCalendar(task) {
    if (!task || task.status !== 'submitted' || offered === task.id) return;
    offered = task.id;
    const text = [task.confirm?.choice, task.message].filter(Boolean).join(' ');
    const r = await send({ type: 'calendarParse', text }).catch(() => null);
    if (!r?.link) return;
    const when = r.start ? new Date(r.start).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : 'time not found';
    const o = overlay(`<div>Add to Calendar?</div><div class="st">${esc(r.title)} · ${esc(when)}</div>
      <a href="${esc(r.link)}" data-c="add">Add to Calendar</a><button class="g" data-c="no">No thanks</button>`);
    o.addEventListener('click', e => { if (e.target?.dataset?.c) setTimeout(() => overlay(''), 0); });
  }

  browser.runtime.onMessage.addListener(m => { if (m.type === 'taskUpdated') maybeOfferCalendar(m.task); });
  const obs = () => { const r = root(); if (!r || r.__appObs) return; r.__appObs = true;
    new MutationObserver(() => { decorateLauncher(); decorateFab(); }).observe(r, { childList: true, subtree: true }); };
  const tick = setInterval(obs, 500); setTimeout(() => clearInterval(tick), 10000);
  setTimeout(async () => { if (!(await pickupPending().catch(() => false))) loadSuggestion().catch(() => {}); }, 300);
})();
