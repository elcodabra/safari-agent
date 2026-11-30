// snapshot.js - generic page reader. No site-specific selectors, domains or texts.
(() => {
  const INTERACTIVE = 'a[href],button,input,select,textarea,summary,[role=button],[role=link],[role=checkbox],[role=radio],[role=tab],[role=menuitem],[role=option],[contenteditable=true],[onclick],[tabindex]:not([tabindex="-1"])';
  const MAX_TEXT = 2500;
  const MAX_ELEMENTS = 80;

  let currentMap = new Map(); // id -> Element, valid only for the latest snapshot
  let snapshotSeq = 0;

  // Cookie/consent banners (Google FC, OneTrust, Didomi...) cover the whole page. Fields under them are still
  // fillable via JS, and accepting cookies is the user's choice, so such a layer does not count as occlusion.
  const CONSENT_SEL = '.fc-consent-root,.fc-dialog-overlay,#onetrust-consent-sdk,#didomi-host,#CybotCookiebotDialog,#usercentrics-root,.qc-cmp2-container,[id*=cookie i],[class*=cookie i],[id*=consent i],[class*=consent i]';
  function isConsentLayer(n) { try { return !!n.closest(CONSENT_SEL); } catch { return false; } }
  function isVisible(el) {
    if (!el.isConnected) return false;
    const style = getComputedStyle(el);
    if (style.visibility === 'hidden' || style.display === 'none' || Number(style.opacity) === 0) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) {
      // checkbox/radio styled away but having a visible label still counts
      if (el.labels && el.labels.length && [...el.labels].some(l => l.getBoundingClientRect().width > 0)) return true;
      return false;
    }
    // Occlusion: element inside the viewport but covered by an overlay (e.g. a modal) is not reachable.
    if (r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth) {
      const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      if (top && top !== el && !el.contains(top) && !top.contains(el) && !top.closest('#__safari_agent_panel') &&
          !(el.labels && [...el.labels].some(l => l.contains(top))) && !isConsentLayer(top)) return false;
    }
    return true;
  }

  function clean(s, n = 80) {
    return (s || '').replace(/\s+/g, ' ').trim().slice(0, n);
  }

  // Visible caption right before an unlabeled field (e.g. "Full Name" in a div above the input).
  function nearbyText(el) {
    let node = el;
    for (let depth = 0; depth < 3 && node; depth++, node = node.parentElement) {
      for (let p = node.previousElementSibling; p; p = p.previousElementSibling) {
        if (p.matches('input,select,textarea') || p.querySelector('input,select,textarea')) return '';
        const t = clean(p.innerText || '');
        if (t && t.length <= 60) return t;
        if (t) return '';
      }
      const own = [...(node.parentElement?.childNodes || [])].filter(n => n.nodeType === 3).map(n => n.textContent).join(' ');
      if (clean(own) && clean(own).length <= 60) return clean(own);
    }
    return '';
  }

  function labelOf(el) {
    const aria = el.getAttribute('aria-label');
    if (aria) return clean(aria);
    const by = el.getAttribute('aria-labelledby');
    if (by) {
      const t = by.split(/\s+/).map(i => document.getElementById(i)?.innerText || '').join(' ');
      if (clean(t)) return clean(t);
    }
    if (el.labels && el.labels.length) return clean([...el.labels].map(l => {
      if (!l.contains(el) || el.tagName !== 'SELECT') return l.innerText;
      const c = l.cloneNode(true); c.querySelectorAll('select').forEach(s => s.remove()); return c.textContent;
    }).join(' '));
    if (el.tagName === 'INPUT' && ['submit', 'button', 'reset'].includes(el.type)) return clean(el.value);
    // A placeholder that is sample data ("name@example.com", "+1 555...") is worse than a nearby caption.
    if (el.placeholder && /@|example|^[\d\s()+\-./]+$/i.test(el.placeholder) && /^(INPUT|TEXTAREA)$/.test(el.tagName)) {
      const near = nearbyText(el); if (near) return near;
    }
    if (el.placeholder) return clean(el.placeholder);
    // <select placeholder="Month"> is not a DOM property, read the attribute (else the label becomes the option list).
    if (el.tagName === 'SELECT' && el.getAttribute('placeholder')) return clean(el.getAttribute('placeholder'));
    if (/^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName)) {
      const near = nearbyText(el);
      if (near) return near;
    }
    const txt = clean(el.innerText || el.textContent);
    if (txt) return txt;
    if (el.title) return clean(el.title);
    if (el.name) return clean(el.name);
    const img = el.querySelector?.('img[alt]');
    if (img) return clean(img.alt);
    return '';
  }

  function kindOf(el) {
    const tag = el.tagName.toLowerCase();
    const role = el.getAttribute('role');
    if (tag === 'a') return 'link';
    if (tag === 'select') return 'select';
    if (tag === 'textarea') return 'textarea';
    if (tag === 'input') {
      const t = (el.type || 'text').toLowerCase();
      if (['submit', 'button', 'reset', 'image'].includes(t)) return 'button';
      return t === 'text' ? 'textbox' : t; // email, tel, checkbox, radio, date...
    }
    if (el.isContentEditable) return 'textbox';
    if (role) return role;
    return tag === 'button' || tag === 'summary' ? 'button' : 'clickable';
  }

  /** True if activating this element would submit a form (structural check, plus generic wording). */
  // Navigation forms (flight search, "Choose this flight" rows): no visible text-like field, so they carry no
  // personal data, and the control is not a commit verb. Submitting them only moves to the next page.
  const COMMIT = /\b(buy|purchase|pay|order|checkout|check out|book|reserve|confirm|place|submit|send|subscribe|register|sign ?up|join|apply|delete|remove|donate)\b|оплат|купит|заказ|отправ|подтверд|зарегистр|записат|удалит/i;
  const isSearchVerb = s => /\b(search|find|show|go|explore)\b|найти|искать|показать|buscar/i.test(s);
  // Search-type fields (route, dates, passengers, query) are not personal data.
  const SEARCHY = /\b(from|to|origin|destination|depart\w*|return|arriv\w*|where|when|date|check.?in|check.?out|guests?|passengers?|travellers?|search|query|keyword)\b|откуда|куда|дата|поиск|origen|destino/i;
  function isNavForm(form) {
    if (!form) return false;
    // form.elements (not descendants): table-row forms like <tr><form>... own their inputs only through the parser.
    return ![...(form.elements || [])].some(i => /^(INPUT|TEXTAREA)$/.test(i.tagName) &&
      !['hidden', 'submit', 'button', 'image', 'reset', 'checkbox', 'radio', 'date', 'number', 'range', 'search'].includes(i.type) && isVisible(i) &&
      !(i.tagName === 'INPUT' && SEARCHY.test(`${labelOf(i)} ${i.placeholder || ''} ${i.name || ''} ${i.getAttribute('aria-label') || ''}`)));
  }
  function isNavSubmit(el) {
    const form = el?.form || el?.closest?.('form');
    const label = (labelOf(el) + ' ' + (el.value || '')).trim();
    return !!form && isNavForm(form) && !!label && (!COMMIT.test(label) || isSearchVerb(label));
  }

  function isSubmitLike(el) {
    if (!el) return false;
    if (isNavSubmit(el)) return false;
    const tag = el.tagName;
    if (tag === 'INPUT' && ['submit', 'image'].includes(el.type)) return true;
    if (tag === 'BUTTON') {
      const t = (el.getAttribute('type') || 'submit').toLowerCase();
      if (t === 'submit' && el.form) return true;
    }
    // Script-driven "send" buttons outside a <form>: generic verbs only, only when near filled fields.
    const label = labelOf(el).toLowerCase();
    const verb = /\b(submit|send|register|sign ?up|confirm|book|reserve|complete|apply)\b|отправ|зарегистр|подтверд|записат/;
    if ((tag === 'BUTTON' || el.getAttribute('role') === 'button' || tag === 'INPUT') && verb.test(label)) {
      // nearest ancestor that contains editable fields = the form-like container of this control
      let scope = el.parentElement, hasFields = null;
      for (let i = 0; i < 6 && scope && !hasFields; i++, scope = scope.parentElement)
        hasFields = [...scope.querySelectorAll('input:not([type=hidden]):not([type=submit]):not([type=button]),textarea,select')].find(isVisible);
      if (hasFields) return true;
    }
    return false;
  }

  function isCustomField(el) {
    return el.getAttribute('role') === 'combobox' || (el.getAttribute('aria-haspopup') === 'listbox' && el.tagName !== 'BUTTON');
  }

  function stateOf(el) {
    const s = [];
    if (el.disabled || el.getAttribute('aria-disabled') === 'true') s.push('disabled');
    // Many sites mark required fields only visually with an asterisk in the caption.
    if (el.required || el.getAttribute('aria-required') === 'true' || (/^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName) && /^\s*\*|\*\s*:?\s*$/.test(labelOf(el)))) s.push('required');
    if ('checked' in el && el.type === 'radio') {
      const group = el.name ? [...(el.form || document).querySelectorAll(`input[type=radio][name="${CSS.escape(el.name)}"]`)] : [el];
      const req = group.some(r => r.required);
      if (el.checked) s.push('checked');
      else if (req && !group.some(r => r.checked) && group[0] === el) s.push('EMPTY unchecked radio-group');
      else s.push('unchecked');
    } else if ('checked' in el && el.type === 'checkbox') s.push(el.checked ? 'checked' : (el.required ? 'EMPTY unchecked' : 'unchecked'));
    if (el.getAttribute('aria-expanded')) s.push('expanded=' + el.getAttribute('aria-expanded'));
    if (el.getAttribute('aria-selected') === 'true') s.push('selected');
    if (el.tagName === 'SELECT') {
      const o0 = el.selectedOptions[0];
      const placeholder = !o0 || (el.selectedIndex === 0 && (o0.value === '' || /^\W*$|select|choose|pick|please|выбер|выбрат|^-+/i.test(o0.text.trim())));
      if (placeholder) s.push('EMPTY');
      s.push('value="' + clean(o0?.text || '', 40) + '"');
      s.push('options=[' + [...el.options].slice(0, 12).map(o => clean(o.text, 30)).join('|') + ']');
    } else if (['INPUT', 'TEXTAREA'].includes(el.tagName) && !['checkbox', 'radio', 'submit', 'button'].includes(el.type)) {
      s.push(el.value ? 'FILLED value="' + clean(el.value, 40) + '"' : 'EMPTY');
    }
    if (isSubmitLike(el)) s.push('SUBMITS-FORM');
    // Custom (non-input) dropdowns: a role=combobox / listbox-popup element shows its current choice as text.
    if (!/^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName) && isCustomField(el)) {
      const v = clean(el.innerText || el.textContent, 40);
      s.push(!v || /^(select|choose|pick|please|выбер|выбрат|-+)/i.test(v) ? 'EMPTY' : 'FILLED value="' + v + '"');
    }
    return s.join(' ');
  }

  function visibleText() {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
      acceptNode(n) {
        const p = n.parentElement;
        if (!p || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/.test(p.tagName)) return NodeFilter.FILTER_REJECT;
        if (p.closest('#__safari_agent_panel')) return NodeFilter.FILTER_REJECT;
        if (!clean(n.textContent)) return NodeFilter.FILTER_REJECT;
        return isVisible(p) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
      }
    });
    const parts = [];
    let len = 0, lastBlock = null;
    while (walker.nextNode()) {
      const n = walker.currentNode;
      const block = n.parentElement.closest('p,li,tr,h1,h2,h3,h4,h5,h6,div,section,article,td,label,dt,dd');
      const t = clean(n.textContent, 200);
      parts.push((block !== lastBlock ? '\n' : ' ') + t);
      lastBlock = block;
      len += t.length;
      if (len > MAX_TEXT) { parts.push(' …'); break; }
    }
    return parts.join('').replace(/\n+/g, '\n').trim();
  }

  /** Short surrounding context for a clickable: e.g. the card a "Register" link sits in. */
  function contextOf(el) {
    let c = el.parentElement;
    for (let i = 0; i < 4 && c && c !== document.body; i++, c = c.parentElement) {
      const t = clean(c.innerText, 160);
      if (t.length > labelOf(el).length + 10) return t;
    }
    return '';
  }

  /** Generic goal check for an item's surrounding text using constraints extracted from the goal. */
  function goalMatch(ctx, plan) {
    if (!plan || !ctx) return '';
    const kws = (plan.topicKeywords || []).filter(k => typeof k === 'string' && k.trim());
    const esc = k => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const topicOk = !kws.length || kws.some(k => new RegExp('(^|[^\\p{L}])' + esc(k) + '([^\\p{L}]|$)', 'iu').test(ctx));
    const tm = ctx.match(/\b([01]?\d|2[0-3])[:.]([0-5]\d)\b/);
    let timeOk = true;
    const lim = (plan.time || '').match(/(\d{1,2})[:.](\d{2})/);
    if (plan.timeCondition !== 'none' && lim) {
      if (!tm) return topicOk ? '' : 'NO-MATCH(topic)';
      const v = +tm[1] * 60 + +tm[2], L = +lim[1] * 60 + +lim[2];
      timeOk = plan.timeCondition === 'after' ? v > L : v < L;
    } else if (!tm && !topicOk) return '';
    // Kind check: if the item's own context names a kind, it must be one of the wanted kinds.
    // Contexts that name no kind at all (e.g. a row inside a "workshops" tab) are not penalised.
    const kinds = (plan.kindKeywords || []).filter(k => typeof k === 'string' && k.trim()).map(k => k.toLowerCase());
    const KNOWN = /\b(talk|panel|keynote|session|lecture|workshop|masterclass|meetup|webinar)\b|доклад|панел|лекци|мастер-класс|воркшоп|вебинар/i;
    const lc = ctx.toLowerCase();
    const kindOk = !kinds.length || !KNOWN.test(lc) || kinds.some(k => lc.includes(k.replace(/s$/, '')));
    if (topicOk && timeOk && kindOk) return 'MATCHES-GOAL';
    if (topicOk && timeOk) return 'NO-MATCH(kind)';
    return 'NO-MATCH(' + [!topicOk && 'topic', !timeOk && 'time'].filter(Boolean).join(',') + ')';
  }

  function take(plan) {
    snapshotSeq++;
    currentMap = new Map();
    const els = [...document.querySelectorAll(INTERACTIVE)]
      .filter(el => !el.closest('#__safari_agent_panel'))
      .filter(el => !(el.tagName === 'INPUT' && el.type === 'hidden'))
      .filter(isVisible);
    // prefer elements in/near viewport, keep document order
    const vh = innerHeight;
    const scored = els.map((el, i) => {
      const r = el.getBoundingClientRect();
      const dist = r.bottom < 0 ? -r.bottom : r.top > vh ? r.top - vh : 0;
      return { el, i, dist };
    });
    const chosen = scored.sort((a, b) => a.dist - b.dist).slice(0, MAX_ELEMENTS).sort((a, b) => a.i - b.i);
    const lines = [];
    const elements = [];
    let n = 0;
    for (const { el } of chosen) {
      const id = 'e' + (++n);
      currentMap.set(id, el);
      const kind = kindOf(el), label = labelOf(el), state = stateOf(el);
      const ctx = (kind === 'link' || kind === 'button') ? contextOf(el) : '';
      const m = (kind === 'link' || kind === 'button' || kind === 'clickable') && !/SUBMITS-FORM/.test(state) ? goalMatch(ctx, plan) : '';
      elements.push({ id, kind, label, state, match: m });
      lines.push(`[${id}] ${kind} "${label}"${state ? ' ' + state : ''}${ctx && ctx !== label ? ' (in: ' + clean(ctx, 100) + ')' : ''}${m ? ' ' + m : ''}`);
    }
    const sy = Math.round(scrollY), max = Math.max(0, document.documentElement.scrollHeight - innerHeight);
    const text = visibleText();
    const header = `URL: ${location.href}\nTITLE: ${clean(document.title, 100)}\nSCROLL: ${max ? Math.round(sy / max * 100) : 100}% of page`;
    const fields = elements.filter(e => /EMPTY|FILLED/.test(e.state));
    const empty = fields.filter(e => /EMPTY/.test(e.state));
    const formStatus = fields.length ? `\nFORM STATUS: ${fields.length - empty.length} of ${fields.length} fields filled. Empty: ${empty.map(e => e.id + ' "' + e.label + '"' + (/required/.test(e.state) ? ' (required)' : '')).join(', ') || 'none'}` : '';
    const fieldText = fields.length ? fields.map(e => `[${e.id}] ${e.kind} "${e.label}" ${e.state}`).join('\n') +
      `\nEMPTY fields: ${empty.map(e => e.id).join(', ') || 'none'}` : '';
    return {
      seq: snapshotSeq,
      url: location.href,
      text: `${header}\nTEXT:\n${text}\nELEMENTS:\n${lines.join('\n')}${formStatus}`,
      elements,
      fieldText,
      emptyCount: empty.length,
      phase: empty.length ? `A form is open. Fill the EMPTY fields from the USER PROFILE (${empty.length} left). Do not click items or buttons now.`
           : fields.length ? 'All form fields are filled. Use finish now.'
           : elements.some(e => e.match === 'MATCHES-GOAL') ? 'Find the matching item: click the element marked MATCHES-GOAL.'
           : elements.some(e => /NO-MATCH/.test(e.match)) ? 'No element on this page satisfies the goal; look for other tabs/sections or scroll, otherwise finish saying nothing matches.'
           : 'Find the item described in the goal.',
      signature: signature()
    };
  }

  /** Cheap state fingerprint used to detect "nothing changed". */
  function signature() {
    const vals = [...document.querySelectorAll('input,select,textarea')].map(e => e.type === 'checkbox' || e.type === 'radio' ? e.checked : e.value).join('|');
    return location.href + '#' + (document.body?.innerText.length || 0) + '#' + hash(vals) + '#' + Math.round(scrollY);
  }
  function hash(s) { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return h; }

  function resolve(id) { return currentMap.get(id) || null; }

  globalThis.__agentSnap = { take, goalMatch, resolve, isSubmitLike, isNavForm, isCustomField, stateOf, labelOf, contextOf, isVisible, signature, clean, hash };
})();
