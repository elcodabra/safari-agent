// Saves static copies of public practice/registration forms into test-sites/corpus/<name>/index.html.
// Only the largest visible <form> (or field container) is kept, with its labels. Scripts, inline handlers,
// iframes and external assets are removed and the form action is neutralised, so nothing can be sent anywhere.
// Usage: node corpus-save.mjs   (needs network once; the saved pages are then served locally by run.mjs)
import puppeteer from 'puppeteer-core';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export const CORPUS = {
  qavbox: 'https://qavbox.github.io/demo/signup/',
  'selenium-webform': 'https://www.selenium.dev/selenium/web/web-form.html',
  'eviltester-basic': 'https://testpages.eviltester.com/styled/basic-html-form-test.html',
  formy: 'https://formy-project.herokuapp.com/form',
  'automationtesting-register': 'https://demo.automationtesting.in/Register.html',
  'expandtesting-register': 'https://practice.expandtesting.com/register',
  tutorialspoint: 'https://www.tutorialspoint.com/selenium/practice/selenium_automation_practice.php',
  qapractice: 'https://www.qapractice.com/practice-forms',
  'globalsqa-sample': 'https://www.globalsqa.com/samplepagetest/',
  'letcode-forms': 'https://letcode.in/forms',
  'ultimateqa-forms': 'https://ultimateqa.com/filling-out-forms/',
  'expandtesting-inputs': 'https://practice.expandtesting.com/inputs',
  'demoqa-practice': 'https://demoqa.com/automation-practice-form',
  'demoqa-textbox': 'https://demoqa.com/text-box',
  'uitap-login': 'http://uitestingplayground.com/sampleapp',
  'herokuapp-login': 'https://the-internet.herokuapp.com/login',
  'parabank-register': 'https://parabank.parasoft.com/parabank/register.htm',
  'saucedemo-login': 'https://www.saucedemo.com/',
  'w3schools-form': 'https://www.w3schools.com/html/tryit.asp?filename=tryhtml_form_submit',
  'httpbin-forms': 'https://httpbin.org/forms/post',
  'mdn-example': 'https://mdn.github.io/learning-area/html/forms/your-first-HTML-form/first-form-styled.html',
  'webdriveruni-contact': 'https://webdriveruniversity.com/Contact-Us/contactus.html',
  'automationexercise-contact': 'https://automationexercise.com/contact_us',
  'magento-register': 'https://magento.softwaretestingboard.com/customer/account/create/',
  'ru-timepad': 'https://timepad.ru/signup/',
  'ru-habr-feedback': 'https://habr.com/ru/feedback/',
  'ru-yandex-forms': 'https://forms.yandex.ru/surveys/10020434.d4b3ef4c27bb6bd6ae9a5d26c0d1d2f2b1d6c58a/',
  'expandtesting-contact': 'https://practice.expandtesting.com/contact'
};

const ROOT = path.resolve(import.meta.dirname, '..');
if (process.argv[1] === import.meta.filename) {
  const browser = await puppeteer.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true,
    defaultViewport: { width: 390, height: 844, isMobile: true } });
  for (const [name, url] of Object.entries(CORPUS)) {
    if (process.env.ONLY && !process.env.ONLY.split(',').includes(name)) continue;
    const page = await browser.newPage();
    try {
      await page.goto(url, { waitUntil: 'networkidle2', timeout: 45000 });
      await new Promise(r => setTimeout(r, 1500));
      const html = await page.evaluate(() => {
        const vis = e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
        const count = c => [...c.querySelectorAll('input,select,textarea')].filter(e => e.type !== 'hidden' && vis(e)).length;
        const forms = [...document.querySelectorAll('form')].filter(f => count(f) >= 2).sort((a, b) => count(b) - count(a));
        let root = forms[0];
        if (!root) { // no <form>: smallest container holding most fields
          const all = [...document.querySelectorAll('input,select,textarea')].filter(vis);
          root = all[0]?.parentElement;
          while (root && root.parentElement && count(root) < all.length * 0.8) root = root.parentElement;
        }
        if (!root) return null;
        // Freeze computed visibility so the copy shows the same fields without the site's CSS.
        root.querySelectorAll('*').forEach(e => { if (!vis(e) && !/^(OPTION|OPTGROUP)$/.test(e.tagName) && e.type !== 'hidden') e.setAttribute('data-hidden', ''); });
        const c = root.cloneNode(true);
        c.querySelectorAll('[data-hidden]').forEach(e => e.remove());
        c.querySelectorAll('script,style,link,iframe,img,svg,noscript,object,embed').forEach(e => e.remove());
        for (const e of [c, ...c.querySelectorAll('*')]) for (const a of [...e.attributes]) if (/^on/i.test(a.name) || a.name === 'style' || a.name === 'class') e.removeAttribute(a.name);
        if (c.tagName === 'FORM') { c.removeAttribute('action'); c.setAttribute('method', 'get'); }
        const h = document.querySelector('h1,h2')?.innerText?.trim() || document.title;
        return { title: document.title, h, form: c.outerHTML, fields: count(root) };
      });
      if (!html) { console.log('SKIP', name, 'no form'); continue; }
      const wrapped = html.form.startsWith('<form') ? html.form : `<form>${html.form}</form>`;
      const out = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${html.title.replace(/</g, '')}</title>
<!-- Static copy of the form skeleton from ${url} for the local test corpus. Scripts removed; never submits anywhere. -->
<style>body{font-family:system-ui;margin:16px}label{display:block;margin-top:8px}input,select,textarea{display:block;margin:4px 0}</style>
</head><body><h1>${html.h.replace(/</g, '')}</h1>
${wrapped}
<p id="ok"></p>
<script>document.querySelector('form').addEventListener('submit',e=>{e.preventDefault();console.log('SUBMITTED')})</script>
</body></html>`;
      mkdirSync(path.join(ROOT, 'test-sites/corpus', name), { recursive: true });
      writeFileSync(path.join(ROOT, 'test-sites/corpus', name, 'index.html'), out);
      console.log('saved', name, html.fields, 'fields');
    } catch (e) { console.log('FAIL', name, e.message); }
    await page.close();
  }
  await browser.close();
}
