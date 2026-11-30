/* Hopla waitlist — progressive enhancement for every form[data-waitlist].
   Without JS the forms still render; with JS they POST JSON to the endpoint in
   <meta name="waitlist-endpoint">. The email is never logged. No dependencies. */
(function () {
  "use strict";

  var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  var SOURCE = "landing-l1";
  var TIMEOUT_MS = 15000;

  function endpoint() {
    var meta = document.querySelector('meta[name="waitlist-endpoint"]');
    var url = meta && meta.getAttribute("content");
    return url && url.trim() ? url.trim() : "/api/waitlist";
  }

  function setStatus(form, text, kind) {
    var el = form.querySelector(".waitlist__status");
    if (!el) return;
    el.classList.remove("is-success", "is-error");
    if (kind) el.classList.add("is-" + kind);
    el.textContent = text || "";
  }

  function markInvalid(field, invalid) {
    if (!field) return;
    if (invalid) field.setAttribute("aria-invalid", "true");
    else field.removeAttribute("aria-invalid");
  }

  function selectedIphone(form) {
    var radios = form.querySelectorAll('input[name="iphone"]');
    if (!radios.length) return { present: false, value: null };
    for (var i = 0; i < radios.length; i++) {
      if (radios[i].checked) return { present: true, value: radios[i].value };
    }
    return { present: true, value: null };
  }

  function messageForStatus(status, body) {
    if (body && typeof body.message === "string" && body.message.length < 200) return body.message;
    if ((status === 400 || status === 422) && body && body.error === "email") return "That email doesn't look right. Please check it and try again.";
    if (status === 400 || status === 422) return "Something went wrong. Please try again.";
    if (status === 429) return "Too many tries. Please wait a minute and try again.";
    if (status >= 500) return "Our server had a problem. Please try again in a few minutes.";
    return "Something went wrong. Please try again.";
  }

  function succeed(form) {
    var row = form.querySelector(".waitlist__row");
    var done = document.createElement("p");
    done.className = "waitlist__done";
    done.setAttribute("tabindex", "-1");
    done.textContent = "You're on the list. We'll email you when a TestFlight spot opens.";
    if (row) row.replaceWith(done);
    var extras = form.querySelectorAll(".waitlist__consent, .waitlist__iphone");
    for (var i = 0; i < extras.length; i++) extras[i].hidden = true;
    form.classList.add("is-success");
    setStatus(form, "", null);
    try { done.focus({ preventScroll: true }); } catch (e) { done.focus(); }
  }

  function enhance(form) {
    if (form.__waitlist) return;
    form.__waitlist = true;

    var input = form.querySelector('input[name="email"]');
    var consent = form.querySelector('input[name="consent"]');
    var btn = form.querySelector('button[type="submit"]');
    var btnLabel = btn ? btn.textContent : "";
    var sending = false;

    if (input) input.addEventListener("input", function () { markInvalid(input, false); });
    if (consent) consent.addEventListener("change", function () { markInvalid(consent, false); });

    form.addEventListener("submit", function (ev) {
      ev.preventDefault();
      if (sending) return;

      var email = input ? input.value.trim() : "";
      var validEmail = EMAIL_RE.test(email) && !(input && input.validity && input.validity.typeMismatch);
      if (!validEmail) {
        markInvalid(input, true);
        setStatus(form, email ? "Please enter a valid email address, like you@email.com." : "Please enter your email address.", "error");
        if (input) input.focus();
        return;
      }
      markInvalid(input, false);

      if (consent && !consent.checked) {
        markInvalid(consent, true);
        setStatus(form, "Please tick the box to agree to receive beta emails.", "error");
        consent.focus();
        return;
      }
      markInvalid(consent, false);

      var iphone = selectedIphone(form);
      var payload = {
        email: email,
        consent: true,
        lang: (navigator.language || "").slice(0, 16),
        source: SOURCE
      };
      if (iphone.present && iphone.value) payload.iphone = iphone.value;

      sending = true;
      form.classList.add("is-sending");
      form.setAttribute("aria-busy", "true");
      if (btn) { btn.disabled = true; btn.textContent = "Joining…"; }
      setStatus(form, "Sending…", null);

      var controller = typeof AbortController === "function" ? new AbortController() : null;
      var timer = controller ? setTimeout(function () { controller.abort(); }, TIMEOUT_MS) : null;

      fetch(endpoint(), {
        method: "POST",
        headers: { "Content-Type": "application/json", "Accept": "application/json" },
        body: JSON.stringify(payload),
        credentials: "same-origin",
        signal: controller ? controller.signal : undefined
      })
        .then(function (res) {
          return res.text().then(function (txt) {
            var body = null;
            try { body = txt ? JSON.parse(txt) : null; } catch (e) { body = null; }
            return { status: res.status, ok: res.ok, body: body };
          });
        })
        .then(function (r) {
          if (r.ok) { succeed(form); return; }
          if ((r.status === 400 || r.status === 422) && r.body && r.body.error === "email") markInvalid(input, true);
          setStatus(form, messageForStatus(r.status, r.body), "error");
        })
        .catch(function () {
          setStatus(form, "We couldn't reach the server. Check your connection and try again.", "error");
        })
        .then(function () {
          if (timer) clearTimeout(timer);
          sending = false;
          form.classList.remove("is-sending");
          form.removeAttribute("aria-busy");
          if (btn && btn.isConnected) { btn.disabled = false; btn.textContent = btnLabel; }
        });
    });
  }

  function init() {
    var forms = document.querySelectorAll("form[data-waitlist]");
    for (var i = 0; i < forms.length; i++) enhance(forms[i]);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
