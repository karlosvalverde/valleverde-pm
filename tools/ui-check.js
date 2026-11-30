// Interface checks in a real browser engine, under the app's own content-security policy.
// GitHub runs them in WebKit, the engine of the Mac app: npm run test:ui
// Elsewhere: BROWSER=chromium node tools/ui-check.js (PW_EXECUTABLE=… for a browser installed by hand).
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { webkit, chromium } from 'playwright';

const root = new URL('../src/', import.meta.url).pathname;
const conf = JSON.parse(await readFile(new URL('../src-tauri/tauri.conf.json', import.meta.url), 'utf8'));
const CSP = conf.app.security.csp;
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2' };

const server = createServer(async (req, res) => {
  // Browsers ask for a favicon by themselves; the Mac app doesn't.
  if (req.url === '/favicon.ico') { res.writeHead(204).end(); return; }
  const path = normalize(join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname)));
  if (!path.startsWith(root)) { res.writeHead(403).end(); return; }
  try {
    const body = await readFile(path.endsWith('/') ? join(path, 'index.html') : path);
    res.writeHead(200, { 'Content-Type': TYPES[extname(path)] || 'application/octet-stream', 'Content-Security-Policy': CSP });
    res.end(body);
  } catch { res.writeHead(404).end(); }
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${server.address().port}/index.html`;

// The sample is a 0.7 data file (schema 6), so the checks also cover moving it to 0.8: a Lime project becomes Plum,
// stages are added, and a draft kept per template and project moves to the project's emails.
// A day in the current week, as YYYY-MM-DD in local time.
const ymd = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const now = new Date();
const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7));
const day = n => ymd(new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + n));
const inDays = n => ymd(new Date(now.getFullYear(), now.getMonth(), now.getDate() + n));
const line = (id, text, level, done, ref) => ({ id, text, level, done, ...(ref ? { ref } : {}) });
const sample = {
  app: 'valleverde-pm', schema: 6,
  settings: { begin: '10:30', end: '18:30', meetingsInBudget: true, timeFormat: '24' },
  weeks: { [day(0)]: { goals: [{ id: 'g1', text: 'Partena - Icons', level: 0, done: false, color: 'violet' }] } },
  days: {
    [day(0)]: { begin: '10:30', end: '18:30', lines: [
      line('a', 'Partena', 0, false, { p: 'a' }), line('b', 'Icons - 2h', 1, false), line('c', '15m FU', 1, true),
      line('d', 'Reboot4You', 0, false, { p: 'b' }), line('e', '1h30 Training prep', 1, false), line('f', '[MAIL] Recap mail 15m', 1, true)
    ] }
  },
  meetings: { [day(0)]: [{ id: 'm1', start: '13:00', end: '14:00', title: 'Call' }] },
  projects: [
    { id: 'a', num: 1, name: 'Partena', color: 'lime', fields: { deadline: inDays(60), competitors: 'Rival https://rival.example\nAnother one' }, todos: [],
      schedule: [{ id: 'ph1', text: 'Design', date: '', done: false }, { id: 'ph2', text: 'Content', date: '', done: false }, { id: 'ph3', text: 'Go live', date: '', done: false }] },
    { id: 'b', num: 2, name: 'Reboot4You', fields: {}, todos: [] }
  ],
  templates: [{ id: 't1', name: 'Follow-up', cat: '', en: { subject: '{{project}}: follow-up', body: 'Hi {{first_name}},\n\n{{points}}\n\nBest' } }],
  templateCats: [], calendars: [],
  drafts: { 't1|a': { at: Date.now(), to: 'luis@partena.be', toTouched: true, fields: { points: 'All on track.' }, text: {} } }
};

// The desktop side, simulated: the data file, saving, and what's copied.
const fake = `(() => {
  window.__csp = [];
  window.__step = 'loading';
  // Where each block comes from: the check running, the file, the line and what was blocked.
  document.addEventListener('securitypolicyviolation', e => window.__csp.push(
    \`\${e.violatedDirective} during "\${window.__step}" at \${e.sourceFile || '(no file)'}:\${e.lineNumber}:\${e.columnNumber}\` +
    (e.sample ? \` sample "\${e.sample}"\` : '') + \` on <\${e.target && e.target.nodeName ? e.target.nodeName.toLowerCase() : '?'}\` +
    (e.target && e.target.className && typeof e.target.className === 'string' ? \` class="\${e.target.className}"\` : '') + '>'));
  const st = window.__fake = { content: ${JSON.stringify(JSON.stringify(sample))}, mtime: 1, copied: '', csv: null };
  window.__TAURI__ = { core: { invoke: async (cmd, args) => {
    if (cmd === 'load_workspace') return { path: '/x/valleverde.json', dir: '/x', content: st.content, mtime: st.mtime };
    if (cmd === 'save_workspace') { st.content = args.content; st.mtime++; return st.mtime; }
    if (cmd === 'workspace_mtime') return st.mtime;
    if (cmd === 'clock_format') return { forced: '24', locale: 'en_ES' };
    if (cmd === 'save_csv_file') { st.csv = args; return '/x/' + args.name; }
    return null;
  } } };
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
    writeText: async t => { st.copied = t; }, write: async () => {}, readText: async () => st.copied } });
})();`;

const name = process.env.BROWSER === 'chromium' ? 'chromium' : 'webkit';
const browser = await (name === 'chromium' ? chromium : webkit).launch(process.env.PW_EXECUTABLE ? { executablePath: process.env.PW_EXECUTABLE } : {});
const page = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
const errors = [];
page.on('pageerror', e => errors.push(String(e)));
page.on('response', r => { if (r.status() >= 400) errors.push(`${r.status()} ${r.url()}`); });
page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
await page.addInitScript(fake);
await page.goto(url);
await page.waitForSelector('#app:not([hidden])');

let failed = 0;
async function check(title, fn) {
  await page.evaluate(t => { window.__step = t; }, title).catch(() => {});
  try { await fn(); console.log(`  ok  ${title}`); }
  catch (e) { failed++; console.log(`  FAIL ${title}\n       ${String(e.message || e)}`); }
}
const eq = (a, b, what) => { if (a !== b) throw new Error(`${what}: got ${JSON.stringify(a)}, expected ${JSON.stringify(b)}`); };
const ok = (v, what) => { if (!v) throw new Error(what); };
const saved = async () => JSON.parse(await page.evaluate('window.__fake.content'));
const drag = async (from, to) => {
  const a = await page.locator(from).boundingBox(), b = await page.locator(to).boundingBox();
  await page.mouse.move(a.x + 12, a.y + 8);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 12 });
  await page.mouse.up();
  await page.waitForTimeout(150);
};

console.log(`Interface, in ${name}`);
// Start on Monday of this week, in the day view.
for (let i = 0; i < (now.getDay() + 6) % 7; i++) await page.click('#prevBtn');

await check('the day is planned without the clock', async () => {
  eq(await page.innerText('#left'), '3h30 left', 'left');
  eq(await page.innerText('#slack'), '3h free', 'free: 8h minus 3h30 to do, 30m done and 1h of meetings');
  eq(await page.locator('#ribbon .gone, #ribbon .nowmark').count(), 0, 'clock marks');
});
await check('each project has its colour (set by classes, not inline styles)', async () => {
  const chip = await page.$eval('#tasks .pchip.gc', e => getComputedStyle(e).backgroundColor);
  ok(chip !== 'rgba(0, 0, 0, 0)' && chip !== 'transparent', `the project chip has no colour (${chip})`);
  const segs = await page.$$eval('#ribbon .seg.plan.gc', els => els.map(e => getComputedStyle(e).backgroundColor));
  eq(segs.length, 2, 'both projects coloured on the bar');
  ok(segs[0] !== segs[1], 'in different colours');
  const dot = await page.$eval('#agenda .ev-dot.cal-mine', e => getComputedStyle(e).backgroundColor);
  ok(dot !== 'rgba(0, 0, 0, 0)', 'the meeting’s dot');
  eq(await page.locator('#tasks .goal.gc, .gdot').count(), 0, 'goals have no colour any more');
});
await check('icons and sticky headers', async () => {
  ok(await page.locator('#tab-plan svg.i').count() === 1, 'an icon in the Plan tab');
  eq(await page.$eval('.tabs', e => getComputedStyle(e).position), 'sticky', 'the tabs');
  eq(await page.$eval('#view-plan .top', e => getComputedStyle(e).position), 'sticky', 'the date row');
});
await check('the day bar says what each part is', async () => {
  const labels = await page.$$eval('#ribbonLabels .rlabel:not(.nofit)', els => els.map(e => e.textContent));
  // 30 minutes of an 8-hour day is too narrow for “Done 30m”, so it shows just the time.
  eq(JSON.stringify(labels), JSON.stringify(['30m', 'To do 3h30', 'Meetings 1h', 'Free 3h']), 'labels');
  const seg = await page.locator('#ribbon .seg.plan.gc >> nth=0').boundingBox();
  await page.mouse.move(seg.x + seg.width / 2, seg.y + seg.height / 2);
  ok(await page.isVisible('#ribbonTip'), 'the label under the pointer');
  eq(await page.innerText('#ribbonTip'), 'Partena · 2h', 'what it says');
  await page.mouse.move(1, 1);
  const done = await page.$eval('#ribbon .seg.done', e => getComputedStyle(e).backgroundImage);
  ok(done.includes('gradient'), 'done is striped');
});
await check('the timesheet window, copied line by line', async () => {
  await page.click('[data-act="menu"]');
  await page.click('[data-act="timesheet-open"]');
  ok(await page.isVisible('#tsDlg'), 'open');
  const heads = await page.$$eval('#tsBody .ts-line.head .ts-text', els => els.map(e => e.textContent));
  eq(JSON.stringify(heads), JSON.stringify(['Partena', 'Reboot4You']), 'projects');
  await page.hover('#tsBody .ts-line:not(.head) >> nth=0');
  await page.click('#tsBody .ts-line:not(.head) >> nth=0 >> .ts-desc');
  eq(await page.evaluate('window.__fake.copied'), 'FU', 'the description');
  await page.click('#tsBody .ts-line:not(.head) >> nth=0 >> button.ts-time');
  eq(await page.evaluate('window.__fake.copied'), '0:15', 'the time');
  ok(await page.$eval('#tsBody .ts-line:not(.head) >> nth=0', e => e.classList.contains('copied')), 'marked as copied');
  await page.click('[data-act="ts-copy-all"]');
  ok((await page.evaluate('window.__fake.copied')).includes('Partena: 0:15'), 'copy all');
  await page.click('[data-act="ts-mode"][data-mode="week"]');
  ok(await page.isVisible('#tsBody .ts-day'), 'the week shows the day of each line');
  await page.click('#tsDlg footer .btn');
});
await check('the plan opens a project, and ‹ comes back to the same day', async () => {
  const date = await page.innerText('#date');
  await page.click('#tasks .pchip >> nth=0');
  ok(await page.isVisible('#projSheet'), 'the sheet');
  eq(await page.inputValue('#pName'), 'Partena', 'the project');
  eq(await page.innerText('#projBackLabel'), 'Plan', 'the way back');
  await page.click('[data-act="projects-back"] >> nth=0');
  ok(await page.isVisible('#view-plan'), 'back in the plan');
  eq(await page.innerText('#date'), date, 'the same day');
});
await check('the week view, and moving a task to another day', async () => {
  await page.keyboard.press('w');
  eq(await page.locator('.wrow').count() >= 5, true, 'rows');
  await drag('.wrow >> nth=0 >> .wchip:has-text("Reboot4You")', '.wrow >> nth=2');
  ok((await page.innerText('.wrow >> nth=2')).includes('Reboot4You'), 'moved to Wednesday');
});
await check('undo and redo', async () => {
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(100);
  ok((await page.innerText('.wrow >> nth=0')).includes('Reboot4You'), 'back on Monday');
  await page.keyboard.press('Control+Shift+z');
  await page.waitForTimeout(100);
  ok((await page.innerText('.wrow >> nth=2')).includes('Reboot4You'), 'on Wednesday again');
});
await check('the project board, and dragging a card to set its deadline', async () => {
  await page.click('#tab-projects');
  await page.click('[data-act="project-view"][data-view="board"]');
  await page.click('[data-act="board-group"][data-group="deadline"]');
  ok(await page.isVisible('.col[data-col="none"] [data-card="b"]'), 'Reboot4You has no deadline');
  const dot = await page.$eval('[data-card="b"] .cdot', e => getComputedStyle(e).backgroundColor);
  ok(dot !== 'rgba(0, 0, 0, 0)', 'the card’s dot shows its project’s colour');
  const plain = await page.$eval('[data-card="b"]', e => getComputedStyle(e).backgroundColor);
  await page.hover('[data-card="b"]');
  ok(await page.$eval('[data-card="b"]', e => getComputedStyle(e).backgroundColor) !== plain, 'tinted under the pointer');
  await drag('[data-card="b"]', '.col[data-col="next"]');
  ok(await page.isVisible('.col[data-col="next"] [data-card="b"]'), 'in next week');
  await page.waitForTimeout(400);
  const p = (await saved()).projects.find(x => x.id === 'b');
  ok(/^\d{4}-\d\d-\d\d$/.test(p.fields.deadline || ''), 'the deadline is saved');
});
await check('the data moves to 0.8: schema 7, Plum for Lime, stages', async () => {
  const d = await saved();
  eq(d.schema, 7, 'schema');
  eq(d.projects.find(x => x.id === 'a').color, 'plum', 'Lime became Plum');
  eq(JSON.stringify(d.settings.stages.map(x => x.name)), JSON.stringify(['To start', 'In progress', 'Waiting on client', 'Review']), 'stages');
  ok(d.projects.every(x => x.stage === d.settings.stages[0].id), 'every project in the first stage');
});
await check('the board by stage: drag a card, add and delete a stage', async () => {
  await page.click('[data-act="board-group"][data-group="stage"]');
  eq(await page.locator('.col.stage').count(), 4, 'four columns');
  await drag('[data-card="b"]', '.col.stage >> nth=1');
  ok(await page.isVisible('.col.stage >> nth=1 >> [data-card="b"]'), 'in In progress');
  await page.waitForTimeout(400);
  let d = await saved();
  eq(d.projects.find(x => x.id === 'b').stage, d.settings.stages[1].id, 'saved');
  await page.click('[data-act="stage-add"]');
  await page.keyboard.type('Live');
  await page.keyboard.press('Enter');
  eq(await page.innerText('.col.stage >> nth=4 >> h2'), 'Live', 'a new stage');
  await page.click('.col.stage >> nth=1 >> [data-act="stage-menu"]');
  await page.click('[data-act="stage-delete"]');
  ok(await page.isVisible('#stageDlg'), 'asks where its projects go');
  await page.selectOption('#sdTo', { label: 'Review' });
  await page.click('[data-act="stage-apply"]');
  await page.waitForTimeout(400);
  d = await saved();
  eq(JSON.stringify(d.settings.stages.map(x => x.name)), JSON.stringify(['To start', 'Waiting on client', 'Review', 'Live']), 'stages left');
  eq(d.projects.find(x => x.id === 'b').stage, d.settings.stages[2].id, 'its project moved to Review');
  ok((await page.innerText('[data-act="project-view"][data-view="list"]')).length > 0, 'list button');
  await page.click('[data-act="project-view"][data-view="list"]');
  ok((await page.innerText('.prow[data-pid="b"] .stage-tag')) === 'Review', 'the list shows the stage');
});
await check('phases move with Option and the arrows, and fields for 0.8', async () => {
  await page.click('.prow[data-pid="a"]');
  await page.click('.phase >> nth=0 >> input.txt');
  await page.keyboard.press('Alt+ArrowDown');
  const names = await page.$$eval('.phase input.txt', els => els.map(e => e.value));
  eq(JSON.stringify(names), JSON.stringify(['Content', 'Design', 'Go live']), 'order');
  eq(await page.innerText('.phase >> nth=1 >> .pstep'), '2', 'numbers follow');
  ok(await page.isVisible('#pf-seo_consultant') && await page.isVisible('#pf-drive_folder'), 'new fields');
  eq(await page.innerText('#pLinks-competitors'), 'rival.example', 'the competitor’s website opens with a click');
  ok(await page.isVisible('#pf-stage'), 'the stage on the sheet');
});
await check('the project’s emails: the old draft, mark as sent, back', async () => {
  await page.click('#st-emails');
  eq(await page.innerText('#st-emails'), 'Emails (1)', 'one to send, from the old draft');
  ok((await page.innerText('#sheetEmails')).includes('Partena: follow-up'), 'its subject');
  await page.click('#sheetEmails .email-row');
  ok(await page.isVisible('#mailCompose'), 'opens');
  eq(await page.inputValue('[data-mail="to"]'), 'luis@partena.be', 'keeps what was filled in');
  eq(await page.innerText('#mailBackLabel'), 'Partena', 'the way back');
  await page.click('[data-act="mail-copy"][data-what="body"]');
  ok((await page.innerText('#toast')).includes('Mark as sent'), 'offered after copying');
  await page.click('#toast [data-toast="0"]');
  ok(await page.isVisible('.sent-meta'), 'shown as sent');
  await page.click('[data-act="mail-back"] >> nth=0');
  ok(await page.isVisible('#sheetEmails'), 'back on the Emails tab');
  eq(await page.innerText('#st-emails'), 'Emails', 'nothing left to send');
  const e = (await saved()).projects.find(x => x.id === 'a').emails[0];
  ok(e.sent && e.sent.subject === 'Partena: follow-up' && e.sent.body.includes('All on track.'), 'kept as it went');
  eq(JSON.stringify((await saved()).drafts), '{}', 'the old draft is gone from the drafts');
});
await check('a new template from the suggestions', async () => {
  await page.click('#tab-mail');
  if (await page.isVisible('#mailCompose')) await page.click('[data-act="mail-back"] >> nth=0');
  if (!(await page.isVisible('#mailList'))) await page.click('#tab-mail');
  await page.click('.view-head [data-act="tpl-new"]');
  await page.click('[data-tp="Kick-off"]');
  await page.click('#tpUse');
  eq(await page.innerText('.ctitle'), 'Kick-off', 'opened');
  const sw = await page.$eval('#tplItems, #composeBody', () => true);
  ok(sw, 'compose');
});
await check('selected text is highlighted only inside its box', async () => {
  // WebKit paints the gaps between selected lines up to the selection's root. Photograph the strips on both
  // sides of the email's box, select its text, and photograph them again: they must not change.
  const box = await page.locator('.preview').boundingBox();
  const strips = [
    { x: Math.max(0, box.x - 44), y: box.y, width: 40, height: box.height },
    { x: box.x + box.width + 4, y: box.y, width: 40, height: box.height }
  ];
  await page.mouse.move(1, 1);
  const before = await Promise.all(strips.map(clip => page.screenshot({ clip })));
  await page.evaluate(() => {
    const r = document.createRange();
    r.selectNodeContents(document.querySelector('#pvBody'));
    getSelection().removeAllRanges();
    getSelection().addRange(r);
  });
  await page.waitForTimeout(100);
  const after = await Promise.all(strips.map(clip => page.screenshot({ clip })));
  await page.evaluate(() => getSelection().removeAllRanges());
  ok(before[0].equals(after[0]), 'the highlight runs out of the box on the left');
  ok(before[1].equals(after[1]), 'the highlight runs out of the box on the right');
});
await check('nothing is blocked by the content-security policy, and no errors', async () => {
  const blocked = await page.evaluate('window.__csp');
  if (blocked.length) throw new Error(`blocked:\n         ${blocked.join('\n         ')}`);
  eq(JSON.stringify(errors), '[]', 'errors');
});

await browser.close();
server.close();
console.log(failed ? `\n${failed} check(s) failed.` : '\nAll interface checks passed.');
process.exit(failed ? 1 : 0);
