/* Valleverde PM: the interface. Logic that doesn't touch the page lives in core.js. */
(() => {
  'use strict';
  const APP_VERSION = '0.8.0';
  const SCHEMA = 7;
  const C = globalThis.Core;

  const $ = (s, r = document) => r.querySelector(s);
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const today = () => C.ymd(new Date());
  const isMac = /Mac/.test(navigator.platform || navigator.userAgent);
  const MOD = isMac ? '⌘' : 'Ctrl';
  const INPUT_ATTRS = 'autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false"';
  // Writing fields (emails, website copy) keep macOS spelling and grammar checks on.
  const PROSE_ATTRS = 'autocomplete="off" autocapitalize="sentences" spellcheck="true"';
  const okLang = l => (C.LANGS.includes(l) ? l : 'en');

  /* ---------- storage: a file through Tauri, or the browser for previews ---------- */
  const Backend = (() => {
    const T = globalThis.__TAURI__;
    if (T && T.core && typeof T.core.invoke === 'function') {
      const invoke = T.core.invoke;
      return {
        kind: 'file',
        load: () => invoke('load_workspace'),
        save: content => invoke('save_workspace', { content, today: today() }),
        mtime: () => invoke('workspace_mtime'),
        chooseFolder: () => invoke('choose_folder'),
        useFolder: (mode, content) => invoke('use_folder', { mode, content, today: today() }),
        reveal: () => invoke('reveal_data_file'),
        open: url => invoke('open_external', { url }),
        saveText: (name, content) => invoke('save_text_file', { name, content }),
        saveTexts: files => invoke('save_text_files', { files }),
        fetchCalendar: url => invoke('fetch_calendar', { url }),
        clockFormat: () => invoke('clock_format'),
        saveCsv: (name, content) => invoke('save_csv_file', { name, content })
      };
    }
    const KEY = 'valleverde-pm-v2';
    return {
      kind: 'browser',
      load: async () => { let c = null; try { c = localStorage.getItem(KEY); } catch {} return { path: null, dir: null, content: c, mtime: 0 }; },
      save: async content => { localStorage.setItem(KEY, content); return 0; },
      mtime: async () => 0,
      open: async url => { window.open(url, '_blank', 'noopener'); },
      saveText: async (name, content) => { download(name, content); return 'your downloads'; },
      saveTexts: async files => { for (const f of files) download(f.name, f.content); return 'your downloads'; },
      fetchCalendar: async () => { throw new Error('Calendar addresses refresh in the desktop app. Here, import an .ics file instead.'); },
      clockFormat: async () => null,
      saveCsv: async (name, content) => { download(name, content); return 'your downloads'; }
    };
    function download(name, content) {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([content], { type: 'text/markdown' }));
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    }
  })();

  /* ---------- data ---------- */
  let D = blank();
  let info = { path: null, dir: null };
  let readOnly = '';
  let lastMtime = 0, dirty = false, saveTimer = 0, saving = Promise.resolve();
  // What this window last wrote, when, and a count of edits, so a reload never drops typing in progress.
  let lastWritten = '', lastSavedAt = 0, edits = 0;
  const ui = {
    view: 'plan', date: today(), today: today(),
    project: null, selecting: false, sel: new Set(), dateEdit: null,
    sheetTab: 'project', copyLang: null, openPages: new Set(), briefOpen: false,
    mail: { tpl: null, project: '', lang: null, editing: false, editText: false, email: null },
    openCats: new Set(), renameCat: null
  };

  function blank() {
    return {
      app: 'valleverde-pm', schema: SCHEMA,
      settings: {
        begin: '09:30', end: '18:30', me: { name: '', signature: '', lang: 'en' },
        defaultSchedule: C.DEFAULT_SCHEDULE.slice(), assistant: 'claude-desktop',
        meetingsInBudget: true, calendarHint: true, timeFormat: 'system',
        stages: C.DEFAULT_STAGES.map(name => ({ id: uid(), name }))
      },
      weeks: {}, days: {}, projects: [], templates: [], templateCats: [], calendars: [], drafts: {}, meetings: {}, forgottenActions: []
    };
  }
  /* ---------- time format ----------
     WebKit formats time fields by the page's language, not by the Mac's 24-hour setting, so the app shows
     times itself. "Like my Mac" reads that setting through the app (see clock_format in lib.rs). */
  let sysClock = null;
  function systemUses12() {
    if (sysClock && sysClock.forced) return sysClock.forced === '12';
    const loc = ((sysClock && sysClock.locale) || navigator.language || 'en-GB').replace(/_/g, '-').replace(/@.*$/, '');
    try {
      const hc = new Intl.DateTimeFormat(loc, { hour: 'numeric' }).resolvedOptions().hourCycle;
      return hc === 'h12' || hc === 'h11';
    } catch { return false; }
  }
  const use12 = () => (D.settings.timeFormat === '12' ? true : D.settings.timeFormat === '24' ? false : systemUses12());
  const showTime = t => C.fmtTime(t, use12());

  // A colour per project, to tell them apart: in the list, on the board, in the plan, the week and the day ribbon.
  // No greens: green is the app's own colour, for what's free. Olive and Lime (until 0.7) became Navy and Plum.
  const COLORS = {
    teal: 'Teal', blue: 'Blue', violet: 'Violet', pink: 'Pink', orange: 'Orange', amber: 'Amber',
    navy: 'Navy', slate: 'Slate', rose: 'Rose', cyan: 'Cyan', brown: 'Brown', plum: 'Plum'
  };
  const OLD_COLORS = { olive: 'navy', lime: 'plum' };
  // The first colour no project has yet; when all are taken, the least used one.
  function freeColor(projects, except) {
    const count = Object.fromEntries(Object.keys(COLORS).map(k => [k, 0]));
    for (const p of projects) if (p !== except && count[p.color] !== undefined) count[p.color]++;
    return Object.keys(COLORS).reduce((best, k) => (count[k] < count[best] ? k : best), Object.keys(COLORS)[0]);
  }
  const icon = name => (window.Icons && window.Icons[name]) || '';
  // As classes, not style="": the app's content-security policy (style-src 'self') ignores inline styles.
  const colorClass = c => (c && COLORS[c] ? ` gc gc-${c}` : '');
  const projColor = id => { const p = id && proj(id); return p ? colorClass(p.color) : ''; };

  function normalizeData(o) {
    const b = blank();
    if (!o || typeof o !== 'object') return b;
    const arr = x => (Array.isArray(x) ? x.filter(v => v && typeof v === 'object') : []);
    const time = (t, d) => (C.isTime(t) ? t : d);
    const line = x => {
      const l = { id: String(x.id || uid()), text: String(x.text ?? ''), level: x.level === 1 ? 1 : 0, done: !!x.done };
      if (C.isDate(x.moved)) l.moved = x.moved;
      if (x.ref && typeof x.ref === 'object' && x.ref.p) l.ref = x.ref.t ? { p: String(x.ref.p), t: String(x.ref.t) } : { p: String(x.ref.p) };
      if (C.isDate(x.planned)) l.planned = x.planned;
      return l;
    };
    const str = v => (typeof v === 'string' ? v : '');
    const part = x => ({ subject: str(x && x.subject), body: str(x && x.body) });
    b.settings.begin = time(o.settings && o.settings.begin, b.settings.begin);
    b.settings.end = time(o.settings && o.settings.end, b.settings.end);
    const me = (o.settings && o.settings.me) || {};
    b.settings.me = { name: str(me.name), signature: str(me.signature), lang: okLang(me.lang) };
    b.settings.assistant = C.ASSISTANTS[o.settings && o.settings.assistant] ? o.settings.assistant : 'claude-desktop';
    if (o.settings && o.settings.meetingsInBudget === false) b.settings.meetingsInBudget = false;
    if (o.settings && ['24', '12', 'system'].includes(o.settings.timeFormat)) b.settings.timeFormat = o.settings.timeFormat;
    if (o.settings && o.settings.planView === 'week') b.settings.planView = 'week';
    if (o.settings && o.settings.projectView === 'board') b.settings.projectView = 'board';
    if (o.settings && o.settings.boardGroup === 'stage') b.settings.boardGroup = 'stage';
    // Your own stages for the board. Before 0.8 there were none: the starting ones, with every project in the first.
    if (o.settings && Array.isArray(o.settings.stages)) {
      const seen = new Set();
      const st = arr(o.settings.stages).map(x => ({ id: String(x.id || uid()), name: str(x.name) })).filter(x => !seen.has(x.id) && seen.add(x.id));
      if (st.length) b.settings.stages = st;
    }
    if (Array.isArray(o.forgottenActions)) b.forgottenActions = o.forgottenActions.filter(k => typeof k === 'string').slice(-500);
    if (o.settings && o.settings.calendarHint === false) b.settings.calendarHint = false;
    if (o.settings && Array.isArray(o.settings.defaultSchedule)) b.settings.defaultSchedule = o.settings.defaultSchedule.map(str).filter(x => x.trim());
    b.projects = arr(o.projects).map(p => {
      const pf = p.fields || {};
      const fields = {};
      for (const { key } of C.PROJECT_FIELDS) if (str(pf[key])) fields[key] = pf[key];
      // 0.3 kept the schedule as free text: keep that text in the notes, and start the new phase list.
      if (str(pf.schedule).trim() && !Array.isArray(p.schedule)) fields.notes = [fields.notes, `Project schedule:\n${pf.schedule}`].filter(Boolean).join('\n\n');
      const schedule = Array.isArray(p.schedule)
        ? arr(p.schedule).map(x => ({ id: String(x.id || uid()), text: str(x.text), date: C.isDate(x.date) ? x.date : '', done: !!x.done }))
        : C.scheduleFrom(b.settings.defaultSchedule, uid);
      const color = COLORS[p.color] ? p.color : COLORS[OLD_COLORS[p.color]] ? OLD_COLORS[p.color] : '';
      return {
        id: String(p.id || uid()), num: Number.isInteger(p.num) && p.num > 0 ? p.num : 0,
        name: str(p.name), archived: !!p.archived, lang: okLang(p.lang), color,
        stage: C.stageOf({ stage: str(p.stage) }, b.settings.stages),
        fields, schedule, todos: C.normalize(arr(p.todos).map(line), 1), copy: normalizeCopy(p.copy),
        emails: arr(p.emails).map(normalizeEmail).filter(Boolean)
      };
    });
    // Until 0.5 the number was set by hand; from 0.6 it is the position in the list, in the same order as before.
    if (!(o.schema >= 6)) b.projects.sort((x, y) => (x.num || 1e9) - (y.num || 1e9));
    C.renumberProjects(b.projects);
    for (const p of b.projects) if (!p.color) p.color = freeColor(b.projects, p);
    b.templateCats = arr(o.templateCats).map(c => ({ id: String(c.id || uid()), name: str(c.name), ...(c.collapsed ? { collapsed: true } : {}) }));
    const cats = new Set(b.templateCats.map(c => c.id));
    b.templates = arr(o.templates).map(t => ({
      id: String(t.id || uid()), name: str(t.name), cat: cats.has(t.cat) ? t.cat : '',
      ...Object.fromEntries(C.LANGS.map(l => [l, part(t[l])]))
    }));
    // Until 0.5 the list was sorted by name: keep that order as the starting point.
    if (!(o.schema >= 6)) b.templates.sort((x, y) => x.name.localeCompare(y.name));
    b.calendars = arr(o.calendars).map(normalizeCalendar).filter(Boolean);
    for (const [k, list] of Object.entries(o.meetings && typeof o.meetings === 'object' ? o.meetings : {})) {
      if (!C.isDate(k)) continue;
      const ms = arr(list).filter(m => C.isTime(m.start) && (C.isTime(m.end) || m.end === '24:00')).map(m => ({
        id: String(m.id || uid()), start: m.start, end: m.end, title: str(m.title),
        ...(m.ref && m.ref.p ? { ref: { p: String(m.ref.p) } } : {})
      }));
      if (ms.length) b.meetings[k] = ms;
    }
    const month = Date.now() - 31 * 864e5;
    for (const [k, d] of Object.entries(o.drafts && typeof o.drafts === 'object' ? o.drafts : {})) {
      const t = b.templates.find(x => k.startsWith(x.id + '|'));
      if (!d || typeof d !== 'object' || !t) continue;
      const fields = {};
      for (const [n, v] of Object.entries(d.fields || {})) if (typeof v === 'string' && v) fields[n] = v;
      const text = {};
      for (const l of C.LANGS) if (d.text && d.text[l] && typeof d.text[l].body === 'string') text[l] = part(d.text[l]);
      // Until 0.8, an email for a project was a draft per template and project: it moves to the project's emails.
      const pr = b.projects.find(x => k === `${t.id}|${x.id}`);
      if (pr) {
        if (!(d.toTouched || Object.keys(fields).length || Object.keys(text).length)) continue;
        const lang = Object.keys(text)[0] || pr.lang;
        pr.emails.unshift(normalizeEmail({ id: uid(), tpl: t.id, name: t.name, lang, to: d.to, toTouched: d.toTouched, fields, text, created: d.at, at: d.at }));
        continue;
      }
      if (!(d.at > month)) continue;
      b.drafts[k] = { at: d.at, to: str(d.to), toTouched: !!d.toTouched, fields, text };
    }
    if (Number.isFinite(o.savedAt)) b.savedAt = o.savedAt;
    for (const [k, w] of Object.entries(o.weeks || {})) {
      if (!C.isDate(k) || !w) continue;
      b.weeks[k] = { goals: arr(w.goals).map(g => ({ ...line(g), level: 0 })) };
      if (w.dismissed) b.weeks[k].dismissed = true;
    }
    for (const [k, d] of Object.entries(o.days || {})) {
      if (!C.isDate(k) || !d) continue;
      const day = {
        begin: time(d.begin, b.settings.begin), end: time(d.end, b.settings.end),
        lines: C.normalize(arr(d.lines).map(line), 1)
      };
      if (C.isDate(d.dismissed)) day.dismissed = d.dismissed;
      b.days[k] = day;
    }
    return b;
  }

  // An email kept with its project: a draft to send, from a template or blank, or one marked as sent, kept as it went.
  function normalizeEmail(e) {
    if (!e || typeof e !== 'object') return null;
    const str = v => (typeof v === 'string' ? v : '');
    const fields = {};
    for (const [n, v] of Object.entries(e.fields || {})) if (typeof v === 'string' && v) fields[n] = v;
    const text = {};
    for (const l of C.LANGS) if (e.text && e.text[l] && typeof e.text[l].body === 'string') text[l] = { subject: str(e.text[l].subject), body: e.text[l].body };
    const out = {
      id: String(e.id || uid()), tpl: str(e.tpl), name: str(e.name), lang: okLang(e.lang),
      to: str(e.to), toTouched: !!e.toTouched, fields, text,
      created: Number(e.created) || Date.now(), at: Number(e.at) || Number(e.created) || Date.now()
    };
    if (e.sent && typeof e.sent === 'object' && Number(e.sent.at)) {
      out.sent = { at: Number(e.sent.at), to: str(e.sent.to), subject: str(e.sent.subject), body: str(e.sent.body), raw: str(e.sent.raw) || str(e.sent.body) };
    }
    return out;
  }

  const CAL_COLORS = ['#3d7a50', '#3a6ea5', '#b0573b', '#8a5bb0', '#b08a2e', '#3a8f8f'];
  const calClass = hex => `cal-c${Math.max(0, CAL_COLORS.indexOf(hex))}`;
  function normalizeCalendar(c) {
    const str = v => (typeof v === 'string' ? v : '');
    if (!c.id) return null;
    const cal = {
      id: String(c.id), name: str(c.name), url: str(c.url), color: /^#[0-9a-f]{6}$/i.test(c.color) ? c.color : CAL_COLORS[0], hidden: !!c.hidden
    };
    // Imported files keep their events in the data file; addresses keep only the address and refresh on each Mac.
    if (!cal.url) {
      cal.file = str(c.file);
      cal.imported = Number(c.imported) || 0;
      cal.tz = c.tz && typeof c.tz === 'object' ? c.tz : {};
      cal.events = Array.isArray(c.events) ? c.events.filter(e => e && typeof e === 'object' && typeof e.s === 'string') : [];
    }
    return cal;
  }

  function normalizeCopy(c) {
    const arr = x => (Array.isArray(x) ? x.filter(v => v && typeof v === 'object') : []);
    const str = v => (typeof v === 'string' ? v : '');
    const brief = {};
    for (const { key } of C.BRIEF_FIELDS) if (str(c && c.brief && c.brief[key])) brief[key] = c.brief[key];
    return {
      brief,
      pages: arr(c && c.pages).map(pg => ({
        id: String(pg.id || uid()), name: str(pg.name),
        blocks: arr(pg.blocks).map(b => {
          const text = {};
          for (const [k, v] of Object.entries(b.text || {})) if (/^[a-z]{2}$/.test(k) && typeof v === 'string') text[k] = v;
          return { id: String(b.id || uid()), kind: C.kindOf(b.kind).key, label: str(b.label) || C.kindOf(b.kind).label, text };
        })
      }))
    };
  }

  function applyLoaded(r) {
    info = { path: r.path, dir: r.dir };
    lastMtime = r.mtime || 0;
    readOnly = '';
    let parsed = null;
    if (r.content) {
      try { parsed = JSON.parse(r.content); }
      catch { readOnly = 'Your data file couldn’t be read, so nothing will be saved over it. Open Settings, choose Show data file, and restore a copy from the backups folder next to it.'; }
    }
    if (parsed && parsed.schema > SCHEMA) readOnly = 'This data file was saved by a newer version of Valleverde PM. Update the app to edit it; nothing will be saved until then.';
    D = normalizeData(parsed);
    lastWritten = r.content || '';
    lastSavedAt = D.savedAt || 0;
    calCache.clear();
    undoReset();
  }

  function changed(opts) {
    if (readOnly) return;
    undoNote(opts && opts.view);
    edits++;
    dirty = true;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(flush, 300);
  }
  function flush() {
    clearTimeout(saveTimer);
    if (!dirty || readOnly) return saving;
    dirty = false;
    D.savedAt = Math.max(Date.now(), lastSavedAt + 1);
    lastSavedAt = D.savedAt;
    const content = JSON.stringify(D, null, 1);
    saving = saving
      .then(() => Backend.save(content))
      .then(m => { lastMtime = m || lastMtime; lastWritten = content; setSaveError(''); })
      .catch(e => { dirty = true; setSaveError(String(e && e.message || e)); });
    return saving;
  }
  function setSaveError(msg) {
    const el = $('#saveState');
    el.hidden = !msg;
    el.title = msg ? `${msg}\nClick to try again.` : '';
  }

  // When the window comes back, pick up changes saved by another Mac. Anything typed in the meantime wins,
  // and so does this window's data when the file on disk is an older copy (as iCloud sometimes puts back).
  let checking = false;
  async function checkExternalChange() {
    if (Backend.kind !== 'file' || dirty || checking) return;
    checking = true;
    try {
      await saving;
      const seq = edits;
      let m = 0;
      try { m = await Backend.mtime(); } catch { return; }
      if (!m || !lastMtime || m === lastMtime || dirty || edits !== seq) return;
      let r;
      try { r = await Backend.load(); } catch { return; }
      if (dirty || edits !== seq) return;
      lastMtime = r.mtime || m;
      if (!r.content || r.content === lastWritten) return;
      let theirs = null;
      try { theirs = JSON.parse(r.content); } catch { return; }
      if (theirs && Number.isFinite(theirs.savedAt) && theirs.savedAt < lastSavedAt) {
        // An older copy came back: keep what this window has and write it again.
        dirty = true;
        flush();
        return;
      }
      applyLoaded(r);
      render();
      toast('Updated with changes from the data file');
    } finally { checking = false; }
  }

  /* ---------- days and weeks ---------- */
  const week = () => C.mondayOf(ui.date);
  function ensureDay(date) {
    if (!D.days[date]) D.days[date] = { begin: D.settings.begin, end: D.settings.end, lines: [] };
    return D.days[date];
  }
  const viewDay = date => D.days[date] || { begin: D.settings.begin, end: D.settings.end, lines: [] };
  const ensureWeek = mon => (D.weeks[mon] ||= { goals: [] });
  const weekGoals = () => ((D.weeks[week()] || {}).goals || []).filter(g => g.text.trim());
  // A goal matches a project line by its text, or by the name of the project it's linked to.
  const lineNames = l => { const p = l.ref && proj(l.ref.p); return p ? [l.text, p.name] : [l.text]; };
  function goalNumber(l) {
    const i = weekGoals().findIndex(g => lineNames(l).some(t => C.goalMatch(g.text, t)));
    return i + 1;
  }
  function plannedForGoal(goalText) {
    const L = viewDay(ui.date).lines;
    let m = 0;
    for (const [s] of C.groups(L)) if (lineNames(L[s]).some(t => C.goalMatch(goalText, t))) m += C.groupMinutes(L, s).open;
    return m;
  }

  /* ---------- the week view ---------- */
  // A row per day: what's planned against what fits, and the day's tasks, which drag to another day.
  const planMode = () => (D.settings.planView === 'week' ? 'week' : 'day');
  function renderWeek() {
    const t = today();
    const dates = Array.from({ length: 7 }, (_, i) => C.addDays(week(), i))
      .filter((d, i) => i < 5 || (D.days[d] && D.days[d].lines.length) || myMeetings(d).length || d === ui.date);
    const tot = { planned: 0, cap: 0, done: 0 };
    $('#weekRows').innerHTML = dates.map(d => {
      const day = viewDay(d), plan = dayPlan(day, d);
      tot.planned += plan.left + plan.done; tot.done += plan.done; tot.cap += plan.cap || 0;
      const L = day.lines;
      const chips = C.groups(L).filter(([s]) => !L[s].done && !L[s].moved).map(([s]) => {
        const m = C.groupMinutes(L, s).open || C.duration(L[s].text);
        const name = L[s].text.trim() || 'Untitled';
        const p = L[s].ref && proj(L[s].ref.p);
        return `<span class="wchip${projColor(L[s].ref && L[s].ref.p)}${p ? ' linked' : ''}" data-chip="${esc(L[s].id)}" data-date="${d}"${p ? ` data-pid="${esc(p.id)}"` : ''} title="${p ? `Click to open ${esc(projectTitle(p))}; drag` : 'Drag'} to move it to another day">${esc(name)}${m ? ` <b>${C.fmtDur(m)}</b>` : ''}</span>`;
      }).join('');
      const fig = plan.cap === null ? '' : `<span class="wplan">${C.fmtDur(plan.left + plan.done)} of ${C.fmtDur(plan.cap)}</span>` +
        `<span class="slack ${plan.free >= 0 ? 'free' : 'over'}">${plan.free >= 0 ? `${C.fmtDur(plan.free)} free` : `${C.fmtDur(-plan.free)} over`}</span>`;
      const date = C.parseYmd(d);
      return `<div class="wrow${d === t ? ' today' : ''}" data-wdate="${d}">` +
        `<button type="button" class="wday" data-act="open-day" data-date="${d}" title="Plan ${esc(C.fmtLong(d))}"><span>${esc(date.toLocaleDateString('en-GB', { weekday: 'short' }))}</span><b>${date.getDate()}</b></button>` +
        `<div class="wmain"><div class="ribbon mini" data-wribbon="${d}"></div><div class="wchips">${chips || '<span class="note">Nothing planned</span>'}</div></div>` +
        `<div class="wfig">${fig}</div></div>`;
    }).join('');
    for (const el of $('#weekRows').querySelectorAll('[data-wribbon]')) {
      const d = el.dataset.wribbon;
      drawRibbon(el, viewDay(d), dayPlan(viewDay(d), d));
    }
    $('#weekTotals').textContent = tot.planned ? `${C.fmtDur(tot.planned)} planned of ${C.fmtDur(tot.cap)}${tot.done ? `, ${C.fmtDur(tot.done)} done` : ''}` : '';
  }
  function moveChip(id, from, to) {
    if (readOnly || from === to) return;
    const src = ensureDay(from).lines;
    const s = src.findIndex(l => l.id === id);
    if (s < 0) return;
    const name = src[s].text.trim() || 'the task';
    const n = C.moveGroup(src, s, ensureDay(to).lines, to, uid);
    if (!n) return;
    changed();
    renderWeek();
    toast(`Moved ${name} to ${C.fmtShort(to)}`);
  }
  // Dragging a task between days, with a mouse, a trackpad or touch.
  (() => {
    let drag = null;
    const box = $('#weekRows');
    const clear = () => { for (const el of box.querySelectorAll('.drop-into')) el.classList.remove('drop-into'); };
    box.addEventListener('pointerdown', e => {
      const chip = e.target.closest('[data-chip]');
      if (!chip || readOnly || e.button !== 0) return;
      e.preventDefault();
      drag = { chip, x0: e.clientX, y0: e.clientY, moved: false, to: null };
      try { chip.setPointerCapture(e.pointerId); } catch {}
    });
    box.addEventListener('pointermove', e => {
      if (!drag) return;
      if (!drag.moved && Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) < 5) return;
      if (!drag.moved) { drag.moved = true; drag.chip.classList.add('dragging'); document.body.classList.add('sorting'); }
      clear();
      const row = document.elementFromPoint(e.clientX, e.clientY);
      const r = row && row.closest('[data-wdate]');
      drag.to = r && r.dataset.wdate !== drag.chip.dataset.date ? r.dataset.wdate : null;
      if (drag.to) r.classList.add('drop-into');
    });
    const end = apply => {
      if (!drag) return;
      const { chip, to, moved } = drag;
      drag = null;
      clear();
      chip.classList.remove('dragging');
      document.body.classList.remove('sorting');
      if (apply && moved && to) moveChip(chip.dataset.chip, chip.dataset.date, to);
      else if (apply && !moved && chip.dataset.pid) openProject(chip.dataset.pid);
    };
    box.addEventListener('pointerup', () => end(true));
    box.addEventListener('pointercancel', () => end(false));
  })();

  /* ---------- timesheets ---------- */
  const projName = id => { const p = proj(id); return p ? p.name.trim() || `Project ${p.num}` : ''; };
  const weekEntries = () => C.timesheetEntries(D.days, Array.from({ length: 7 }, (_, i) => C.addDays(week(), i)), projName);
  /* The timesheet window: the day or the week, a project at a time, to copy into Odoo line by line. A line's copy
     button copies its description; its time copies the time, as Odoo has them in separate fields. What you've
     copied is marked until the window closes, so you don't lose your place. */
  const ts = { mode: 'day', copied: new Set(), list: [] };
  function openTimesheet(mode) {
    ts.mode = mode === 'week' ? 'week' : 'day';
    ts.copied.clear();
    renderTimesheet();
    $('#tsDlg').showModal();
  }
  const tsEntries = () => (ts.mode === 'week' ? weekEntries() : C.timesheetEntries(D.days, [ui.date], projName));
  function renderTimesheet() {
    const entries = tsEntries();
    const groups = C.timesheetGroups(entries);
    const total = entries.reduce((a, x) => a + x.min, 0);
    for (const b of document.querySelectorAll('[data-act="ts-mode"]')) b.setAttribute('aria-pressed', String(b.dataset.mode === ts.mode));
    $('#tsWhen').textContent = ts.mode === 'week' ? C.fmtRange(week()) : C.fmtLong(ui.date, ui.date.slice(0, 4) !== today().slice(0, 4));
    $('#tsTotal').textContent = total ? `${C.hhmm(total)} in all` : '';
    $('[data-act="ts-copy-all"]').disabled = $('[data-act="ts-csv"]').disabled = !entries.length;
    ts.list = [];
    const key = (...k) => k.join('|');
    const cell = (k, text, what, cls, label) => {
      ts.list.push(text);
      const i = ts.list.length - 1;
      return `<button type="button" class="${cls}${ts.copied.has(k) ? ' copied' : ''}" data-act="ts-copy" data-i="${i}" data-k="${esc(k)}" data-what="${what}" title="Copy ${esc(label)}">`;
    };
    const wd = d => C.parseYmd(d).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric' });
    $('#tsBody').innerHTML = !groups.length
      ? `<p class="empty">Nothing checked as done ${ts.mode === 'week' ? 'this week' : 'that day'} with a duration. Only checked lines with a time, like “15m FU”, count.</p>`
      : groups.map((g, gi) =>
        `<section class="ts-proj"><div class="ts-line head">` +
        `${cell(key('p', gi), g.project, 'project', 'ts-desc', `the project name, ${g.project}`)}<span class="ts-text">${esc(g.project)}</span>${icon('copy')}</button>` +
        `<span class="ts-time total">${C.hhmm(g.min)}</span></div>` +
        g.items.map((x, ii) => {
          const k = key('l', gi, ii, x.date, x.desc);
          const done = ts.copied.has(k + '|d') || ts.copied.has(k + '|t');
          return `<div class="ts-line${done ? ' copied' : ''}">${ts.mode === 'week' ? `<span class="ts-day">${esc(wd(x.date))}</span>` : ''}` +
            `${cell(k + '|d', x.desc, 'description', 'ts-desc', `“${x.desc}”`)}<span class="ts-text">${esc(x.desc)}</span>${icon('copy')}</button>` +
            `${cell(k + '|t', C.hhmm(x.min), 'time', 'ts-time', `the time, ${C.hhmm(x.min)}`)}${C.hhmm(x.min)}</button></div>`;
        }).join('') + '</section>').join('');
  }
  async function tsCopy(el) {
    const text = ts.list[Number(el.dataset.i)];
    if (text === undefined) return;
    await copy(text, el.dataset.what === 'time' ? `Copied ${text}` : `Copied “${text}”`);
    ts.copied.add(el.dataset.k);
    el.classList.add('copied');
    el.closest('.ts-line').classList.add('copied');
  }
  function tsCopyAll() {
    const entries = tsEntries();
    const text = ts.mode === 'week' ? C.timesheetWeek(entries, week()) : C.timesheetDay(entries, ui.date);
    if (text) copy(text, ts.mode === 'week' ? 'Timesheet for the week copied' : 'Timesheet for the day copied');
  }
  async function tsCsv() {
    const entries = tsEntries();
    if (!entries.length) return;
    try {
      const where = await Backend.saveCsv(`Timesheet ${ts.mode === 'week' ? week() : ui.date}.csv`, C.timesheetCsv(entries));
      if (where) toast(`Saved to ${where}`);
    } catch (e) { toast(String((e && e.message) || e)); }
  }

  /* ---------- undo and redo ----------
     Every change is a step, except that typing in one field is one step until you leave it or pause.
     A step is the whole data as it was. Views (day or week, list or board) aren't steps. */
  const undo = { back: [], fwd: [], base: '', field: null, at: 0, busy: false };
  const VIEW_SETTINGS = ['planView', 'projectView', 'calendarHint', 'boardGroup'];
  function undoReset() { undo.back = []; undo.fwd = []; undo.base = JSON.stringify(D); undo.field = null; }
  function typingField() {
    const el = document.activeElement;
    if (!el) return null;
    if (el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && !['checkbox', 'radio', 'button', 'date'].includes(el.type))) return el;
    return null;
  }
  function undoNote(view) {
    if (undo.busy) return;
    if (!view) {
      const f = typingField();
      const same = f && f === undo.field && Date.now() - undo.at < 2000;
      if (!same) {
        undo.back.push(undo.base);
        if (undo.back.length > 60) undo.back.shift();
      }
      undo.fwd = [];
      undo.field = f;
      undo.at = Date.now();
    }
    undo.base = JSON.stringify(D);
  }
  function undoStep(redo) {
    if (readOnly) return;
    const now = JSON.stringify(D);
    const from = redo ? undo.fwd : undo.back, to = redo ? undo.back : undo.fwd;
    let state = from.pop();
    while (state !== undefined && state === now) state = from.pop();
    if (state === undefined) { toast(redo ? 'Nothing to redo' : 'Nothing to undo'); return; }
    to.push(now);
    const keep = Object.fromEntries(VIEW_SETTINGS.map(k => [k, D.settings[k]]));
    D = normalizeData(JSON.parse(state));
    for (const k of VIEW_SETTINGS) if (keep[k] !== undefined) D.settings[k] = keep[k]; else delete D.settings[k];
    undo.base = JSON.stringify(D);
    undo.field = null;
    calCache.clear();
    undo.busy = true;
    changed();
    undo.busy = false;
    if (ui.project && !proj(ui.project)) ui.project = null;
    closePicker(); sugHide(); closeColorPop(false);
    render();
    if (ui.view === 'projects') renderProjects();
    if ($('#settings').open) renderSettings();
    toast(redo ? 'Redone' : 'Undone');
  }

  /* ---------- the outliner ---------- */
  class Outline {
    constructor(el, o) {
      this.el = el;
      this.o = Object.assign({ maxLevel: 1, sink: false, check: true, ghost: '', label: 'Item', decorate: null }, o);
      this.focus = null;
      this.drag = null;
      el.addEventListener('click', e => this.onClick(e));
      el.addEventListener('input', e => this.onInput(e));
      el.addEventListener('keydown', e => this.onKey(e));
      el.addEventListener('dragstart', e => this.onDragStart(e));
      el.addEventListener('dragover', e => this.onDragOver(e));
      el.addEventListener('drop', e => this.onDrop(e));
      el.addEventListener('dragend', () => this.endDrag());
    }
    read() { return this.o.read(); }
    write() { return this.o.write(); }
    ghostIndex(L) { return this.o.sink ? C.firstDoneGroup(L) : L.length; }
    render() {
      const L = this.read();
      const gi = this.ghostIndex(L);
      let h = '';
      L.forEach((l, i) => { if (i === gi) h += this.ghostRow(); h += this.row(l); });
      if (gi >= L.length) h += this.ghostRow();
      this.el.innerHTML = h;
      this.refresh();
      this.restoreFocus();
    }
    row(l) {
      const chk = this.o.check
        ? `<button type="button" class="chk" aria-pressed="${l.done}" aria-label="${l.done ? 'Mark not done' : 'Mark done'}"></button>`
        : '<span class="bullet" aria-hidden="true"></span>';
      return `<div class="row l${l.level}${l.done ? ' done' : ''}${l.moved ? ' moved' : ''}" data-id="${esc(l.id)}">` +
        `<span class="grip" draggable="${readOnly ? 'false' : 'true'}" title="Drag to reorder"></span>${chk}` +
        `<input class="txt" value="${esc(l.text)}" aria-label="${esc(this.o.label)}" ${INPUT_ATTRS}${readOnly ? ' readonly' : ''}>` +
        '<span class="aside"></span></div>';
    }
    ghostRow() {
      if (readOnly) return '';
      return `<div class="row l0 ghost"><span class="grip"></span>${this.o.check ? '<span class="chk" aria-hidden="true"></span>' : '<span class="bullet" aria-hidden="true"></span>'}` +
        `<input class="txt" data-ghost placeholder="${esc(this.o.ghost)}" aria-label="${esc(this.o.ghost)}" ${INPUT_ATTRS}><span class="aside"></span></div>`;
    }
    // Updates the right-hand notes (sums, goal links) without rebuilding the inputs.
    refresh() {
      if (!this.o.decorate) return;
      const L = this.read();
      for (const row of this.el.querySelectorAll('.row[data-id]')) {
        const i = L.findIndex(l => l.id === row.dataset.id);
        if (i < 0) continue;
        row.querySelector('.aside').innerHTML = this.o.decorate(L[i], i, L) || '';
      }
    }
    restoreFocus() {
      const f = this.focus;
      this.focus = null;
      if (!f) return;
      const input = f.ghost ? this.el.querySelector('input[data-ghost]') : this.el.querySelector(`.row[data-id="${CSS.escape(f.id)}"] input`);
      if (!input) return;
      input.focus();
      const p = f.pos == null ? input.value.length : Math.min(f.pos, input.value.length);
      try { input.setSelectionRange(p, p); } catch {}
    }
    commit(focus, kind = 'struct') {
      C.normalize(this.write(), this.o.maxLevel);
      this.focus = focus;
      this.render();
      this.o.onChange(kind);
    }
    lineOf(target) {
      const row = target.closest('.row[data-id]');
      if (!row) return null;
      const L = this.write();
      const i = L.findIndex(l => l.id === row.dataset.id);
      return i < 0 ? null : { L, i, line: L[i] };
    }
    toggle(id, keepFocus) {
      if (readOnly) return;
      const L = this.write();
      const i = L.findIndex(l => l.id === id);
      if (i < 0) return;
      const before = new Map(L.map(l => [l.id, l.done]));
      C.toggle(L, i, this.o.sink);
      if (this.o.onToggled) this.o.onToggled(L.filter(l => before.get(l.id) !== l.done));
      this.commit(keepFocus ? { id, pos: keepFocus.pos } : null);
    }
    onClick(e) {
      const chk = e.target.closest('button.chk');
      if (chk) { this.toggle(chk.closest('.row').dataset.id); return; }
      const row = e.target.closest('.row');
      if (row && !e.target.closest('input, [data-act]')) row.querySelector('input').focus();
    }
    onInput(e) {
      const input = e.target;
      if (!input.matches('input.txt') || readOnly) return;
      if (input.hasAttribute('data-ghost')) {
        const L = this.write();
        const line = { id: uid(), text: input.value, level: 0, done: false };
        L.splice(this.ghostIndex(L), 0, line);
        this.commit({ id: line.id, pos: input.value.length }, 'text');
        return;
      }
      const hit = this.lineOf(input);
      if (!hit) return;
      hit.line.text = input.value;
      this.refresh();
      this.o.onChange('text');
    }
    onKey(e) {
      const input = e.target;
      if (!input.matches('input.txt') || e.isComposing) return;
      const mod = e.metaKey || e.ctrlKey;
      const inputs = [...this.el.querySelectorAll('input.txt')];
      const idx = inputs.indexOf(input);
      const pos = input.selectionStart, end = input.selectionEnd;
      const go = (j, p) => { const t = inputs[j]; if (!t) return false; t.focus(); const q = p == null ? t.value.length : Math.min(p, t.value.length); t.setSelectionRange(q, q); return true; };

      if (e.key === 'Escape') { input.blur(); return; }
      if (e.key === 'ArrowUp' && !e.altKey && !mod && !e.shiftKey) { if (go(idx - 1, pos)) e.preventDefault(); return; }
      if (e.key === 'ArrowDown' && !e.altKey && !mod && !e.shiftKey) { if (go(idx + 1, pos)) e.preventDefault(); return; }
      if (input.hasAttribute('data-ghost')) {
        if (e.key === 'Enter') e.preventDefault();
        if (e.key === 'Backspace' && !input.value && idx > 0) { e.preventDefault(); go(idx - 1); }
        return;
      }
      if (readOnly) return;
      const hit = this.lineOf(input);
      if (!hit) return;
      const { L, i, line } = hit;
      const max = this.o.maxLevel;

      if (e.key === 'Enter' && mod) { e.preventDefault(); this.toggle(line.id, { pos }); return; }
      if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'l' && this.o.onLink) { e.preventDefault(); this.o.onLink(line.id); return; }
      if (e.key === 'Enter' && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        if (!line.text && line.level > 0) { line.level = 0; this.commit({ id: line.id, pos: 0 }); return; }
        if (pos === 0 && end === 0 && line.text) {
          L.splice(i, 0, { id: uid(), text: '', level: line.level, done: false });
          this.commit({ id: line.id, pos: 0 });
          return;
        }
        const after = line.text.slice(end);
        line.text = line.text.slice(0, pos);
        const level = line.level === 0 && L[i + 1] && L[i + 1].level > 0 ? 1 : line.level;
        const nl = { id: uid(), text: after, level: Math.min(level, max), done: false };
        L.splice(i + 1, 0, nl);
        this.commit({ id: nl.id, pos: 0 });
        return;
      }
      if (e.key === 'Tab') {
        e.preventDefault();
        if (e.shiftKey) { if (line.level > 0) { line.level = 0; this.commit({ id: line.id, pos }); } }
        else if (i > 0 && line.level < max) { line.level = 1; this.commit({ id: line.id, pos }); }
        return;
      }
      if (e.key === 'Backspace' && pos === 0 && end === 0) {
        if (line.level > 0) { e.preventDefault(); line.level = 0; this.commit({ id: line.id, pos: 0 }); return; }
        if (i > 0) {
          e.preventDefault();
          const prev = L[i - 1];
          const p = prev.text.length;
          prev.text += line.text;
          L.splice(i, 1);
          this.commit({ id: prev.id, pos: p });
          return;
        }
        if (!line.text) {
          e.preventDefault();
          L.splice(i, 1);
          this.commit(L.length ? { id: L[0].id, pos: 0 } : { ghost: true });
        }
        return;
      }
      if (e.key === 'Delete' && pos === line.text.length && end === pos && L[i + 1]) {
        e.preventDefault();
        line.text += L[i + 1].text;
        L.splice(i + 1, 1);
        this.commit({ id: line.id, pos });
        return;
      }
      if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
        e.preventDefault();
        if (C.moveBlock(L, i, e.key === 'ArrowUp' ? -1 : 1) >= 0) this.commit({ id: line.id, pos });
      }
    }
    onDragStart(e) {
      const grip = e.target.closest && e.target.closest('.grip');
      const row = grip && grip.closest('.row[data-id]');
      if (!row || readOnly) return;
      this.drag = row.dataset.id;
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', row.querySelector('input').value);
      try { e.dataTransfer.setDragImage(row, 12, 14); } catch {}
      row.classList.add('dragging');
    }
    clearDrop() { for (const r of this.el.querySelectorAll('.drop-before, .drop-after')) r.classList.remove('drop-before', 'drop-after'); }
    dropTarget(e) {
      const row = e.target.closest && e.target.closest('.row[data-id]');
      if (!row || row.dataset.id === this.drag) return null;
      const r = row.getBoundingClientRect();
      return { row, after: e.clientY > r.top + r.height / 2 };
    }
    onDragOver(e) {
      if (!this.drag) return;
      const t = this.dropTarget(e);
      this.clearDrop();
      if (!t) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      t.row.classList.add(t.after ? 'drop-after' : 'drop-before');
    }
    onDrop(e) {
      if (!this.drag) return;
      e.preventDefault();
      const t = this.dropTarget(e);
      const id = this.drag;
      this.endDrag();
      if (!t) return;
      const L = this.write();
      const from = L.findIndex(l => l.id === id), to = L.findIndex(l => l.id === t.row.dataset.id);
      if (C.dropBlock(L, from, to, t.after)) this.commit(null);
    }
    endDrag() {
      this.drag = null;
      this.clearDrop();
      for (const r of this.el.querySelectorAll('.dragging')) r.classList.remove('dragging');
    }
    focusGhost() { const g = this.el.querySelector('input[data-ghost]'); if (g) g.focus(); }
  }

  /* ---------- reordering lists by their grip ----------
     Works with a mouse, a trackpad or touch: press the dots and move. The arrow keys move a focused grip.
     opts.accept(dragEl, targetEl) says where an item may land; opts.drop(dragEl, targetEl, where) applies it,
     where is 'before', 'after' or 'into' (for opts.into targets, such as a category).
     opts.axis 'x' compares left and right instead of above and below, for columns side by side. */
  function sortable(container, opts) {
    let drag = null;
    const item = opts.item || '[data-sort-id]';
    const clear = () => { for (const el of container.querySelectorAll('.drop-before, .drop-after, .drop-into')) el.classList.remove('drop-before', 'drop-after', 'drop-into'); };
    const stop = () => {
      if (!drag) return;
      clear();
      drag.el.classList.remove('dragging');
      document.body.classList.remove('sorting');
      cancelAnimationFrame(drag.raf);
      drag = null;
    };
    container.addEventListener('pointerdown', e => {
      const g = e.target.closest('[data-grip]');
      if (!g || !container.contains(g) || e.button !== 0 || readOnly) return;
      const el = g.closest(item);
      if (!el) return;
      e.preventDefault();
      g.focus({ preventScroll: true });
      drag = { el, grip: g, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, moved: false, target: null, raf: 0 };
      try { g.setPointerCapture(e.pointerId); } catch {}
    });
    const track = () => {
      if (!drag || !drag.moved) return;
      const edge = 56, y = drag.y;
      if (y < edge) window.scrollBy(0, -Math.ceil((edge - y) / 4));
      else if (y > window.innerHeight - edge) window.scrollBy(0, Math.ceil((y - window.innerHeight + edge) / 4));
      clear();
      drag.target = null;
      const under = document.elementFromPoint(drag.x, drag.y);
      const t = under && under.closest(item);
      if (t && t !== drag.el && container.contains(t) && !drag.el.contains(t) && opts.accept(drag.el, t)) {
        const r = t.getBoundingClientRect();
        const past = opts.axis === 'x' ? drag.x > r.left + r.width / 2 : drag.y > r.top + r.height / 2;
        const where = opts.into && opts.into(drag.el, t) ? 'into' : past ? 'after' : 'before';
        t.classList.add(`drop-${where}`);
        drag.target = { el: t, where };
      }
      drag.raf = requestAnimationFrame(track);
    };
    container.addEventListener('pointermove', e => {
      if (!drag) return;
      drag.x = e.clientX; drag.y = e.clientY;
      if (!drag.moved) {
        if (Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) < 4) return;
        drag.moved = true;
        drag.el.classList.add('dragging');
        document.body.classList.add('sorting');
        track();
      }
    });
    container.addEventListener('pointerup', () => {
      if (!drag) return;
      const { el, target, moved } = drag;
      stop();
      if (moved && target) opts.drop(el, target.el, target.where);
    });
    container.addEventListener('pointercancel', stop);
    container.addEventListener('keydown', e => {
      const g = e.target.closest && e.target.closest('[data-grip]');
      const keys = opts.axis === 'x' ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown'];
      if (!g || readOnly || e.metaKey || e.ctrlKey || !keys.includes(e.key)) return;
      const el = g.closest(item);
      if (!el || !container.contains(el)) return;
      e.preventDefault();
      e.stopPropagation();
      if (opts.step) opts.step(el, e.key === keys[0] ? -1 : 1);
    });
  }
  // After a list is drawn again, put the focus back on the grip that was moved.
  function refocusGrip(container, id) {
    const g = container.querySelector(`[data-sort-id="${CSS.escape(id)}"] [data-grip]`);
    if (g) g.focus({ preventScroll: true });
  }

  /* ---------- outlines on the page ---------- */
  let goalsOL, tasksOL, projTodosOL;
  // ⌘-click on a line of the plan that belongs to a project opens the project.
  $('#tasks').addEventListener('click', e => {
    if (!(e.metaKey || e.ctrlKey) || !e.target.matches('input.txt')) return;
    const row = e.target.closest('.row[data-id]');
    const L = viewDay(ui.date).lines;
    const i = row ? L.findIndex(l => l.id === row.dataset.id) : -1;
    const p = i >= 0 ? lineProject(L, i) : null;
    if (!p) return;
    e.preventDefault();
    flush();
    openProject(p.id);
  }, true);
  function onListChange(kind) {
    changed();
    renderBudget();
    goalsOL.refresh();
    tasksOL.refresh();
    if (kind !== 'text') renderBanners();
  }
  function setupOutlines() {
    goalsOL = new Outline($('#goals'), {
      maxLevel: 0, label: 'Week goal', ghost: 'Add a goal for this week',
      read: () => (D.weeks[week()] || {}).goals || [],
      write: () => ensureWeek(week()).goals,
      decorate: g => {
        if (g.done || !g.text.trim()) return '';
        const m = plannedForGoal(g.text);
        return m ? `<span class="note">${C.fmtDur(m)} planned</span>` : '';
      },
      onChange: onListChange
    });
    tasksOL = new Outline($('#tasks'), {
      maxLevel: 1, sink: true, label: 'Task', ghost: 'Add a project or task, like “Partena” or “15m FU”',
      read: () => viewDay(ui.date).lines,
      write: () => ensureDay(ui.date).lines,
      decorate: (l, i, L) => {
        if (l.moved) return `<span class="note">Moved to ${esc(C.fmtShort(l.moved))}</span>`;
        let h = linkChip(l, i, L);
        if (l.level) return h;
        const g = goalNumber(l);
        if (g) {
          const goal = weekGoals()[g - 1];
          h += `<span class="goal" title="Serves week goal ${g}: ${esc(goal.text.trim())}">Goal ${g}</span>`;
        }
        const m = C.groupMinutes(L, i);
        if (m.kids) {
          if (m.open) h += `<span class="sum">${C.fmtDur(m.open)}</span>`;
          else if (m.done) h += `<span class="sum quiet">${C.fmtDur(m.done)}</span>`;
        }
        return h;
      },
      onToggled: syncFromDay,
      onLink: id => openPicker(id),
      onChange: onListChange
    });
    projTodosOL = new Outline($('#pTodos'), {
      maxLevel: 1, sink: true, label: 'Project to-do', ghost: 'Add a to-do for this project',
      read: () => (proj(ui.project) || { todos: [] }).todos,
      write: () => proj(ui.project).todos,
      decorate: l => {
        if (l.done) return '';
        if (l.planned && l.planned >= today()) return `<span class="note">Planned ${esc((relative(l.planned) || C.fmtShort(l.planned)).toLowerCase())}</span>`;
        return '<button type="button" class="link plan-btn" data-act="plan-todo">Plan today</button>';
      },
      onToggled: syncFromTodos,
      onChange: () => { changed(); renderSheetSub(); }
    });
  }

  /* ---------- rendering ---------- */
  const VIEWS = ['plan', 'projects', 'mail'];
  function render() {
    renderNotice();
    document.documentElement.classList.toggle('h12', use12());
    for (const v of VIEWS) {
      $('#view-' + v).hidden = ui.view !== v;
      $('#tab-' + v).setAttribute('aria-selected', String(ui.view === v));
    }
    $('#menuWrap').hidden = ui.view !== 'plan';
    if (ui.view !== 'plan') toggleMenu(false);
    if (ui.view === 'projects') renderProjects();
    else if (ui.view === 'mail') renderMail();
    else renderPlan();
  }
  function setView(v, opts = {}) {
    flush();
    closePicker();
    sugHide();
    closeColorPop(false);
    if (v !== 'projects') { ui.selecting = false; ui.sel.clear(); }
    ui.view = v;
    if (v !== 'projects') document.body.classList.remove('wide');
    if ('project' in opts) ui.project = opts.project;
    render();
    window.scrollTo(0, 0);
  }
  function renderPlan() {
    const wk = planMode() === 'week';
    for (const el of document.querySelectorAll('#view-plan .day-only')) el.hidden = wk;
    $('#weekView').hidden = !wk;
    for (const b of document.querySelectorAll('[data-act="plan-mode"]')) b.setAttribute('aria-pressed', String(b.dataset.mode === planMode()));
    renderNav();
    if (wk) { renderWeek(); $('#weekRange').textContent = C.fmtRange(week()); goalsOL.render(); renderWeekDeadlines(); return; }
    renderAgenda();
    renderBudget();
    $('#weekRange').textContent = C.fmtRange(week());
    goalsOL.render();
    tasksOL.render();
    renderBanners();
    renderWeekDeadlines();
  }

  function relative(date) {
    const t = today();
    if (date === t) return 'Today';
    if (date === C.addDays(t, 1)) return 'Tomorrow';
    if (date === C.addDays(t, -1)) return 'Yesterday';
    return '';
  }
  function renderNav() {
    const t = today();
    const wk = planMode() === 'week';
    const withYear = ui.date.slice(0, 4) !== t.slice(0, 4);
    $('#date').textContent = wk ? C.fmtRange(week()) : C.fmtLong(ui.date, withYear);
    const w = C.daysBetween(C.mondayOf(t), week()) / 7;
    $('#rel').textContent = wk ? (w === 0 ? 'This week' : w === 1 ? 'Next week' : w === -1 ? 'Last week' : '') : relative(ui.date);
    $('#todayBtn').hidden = wk ? week() === C.mondayOf(t) : ui.date === t;
    $('#prevBtn').setAttribute('aria-label', wk ? 'Previous week' : 'Previous day');
    $('#nextBtn').setAttribute('aria-label', wk ? 'Next week' : 'Next day');
    $('#prevBtn').title = wk ? 'Previous week (←)' : 'Previous day (←)';
    $('#nextBtn').title = wk ? 'Next week (→)' : 'Next day (→)';
  }
  function renderNotice() {
    const n = $('#notice');
    n.hidden = !readOnly;
    n.textContent = readOnly;
  }

  // The day as a plan: what fits between Begin and End, against everything planned. The clock plays no part,
  // so a past day, today and tomorrow read the same way.
  function dayPlan(day, date) {
    const { left, done } = C.dayMinutes(day);
    const cap = C.capacity(day);
    const meet = meetingMinutes(day, date);
    return { left, done, cap, meet: meet || 0, free: cap === null ? null : cap - left - done - (meet || 0) };
  }
  function renderBudget() {
    const day = viewDay(ui.date);
    const plan = dayPlan(day, ui.date);
    const big = $('#left'), slack = $('#slack');
    big.innerHTML = `${C.fmtDur(plan.left)}<span class="unit"> left</span>`;
    if (plan.free === null) { slack.className = 'slack'; slack.textContent = ''; }
    else {
      slack.className = plan.free >= 0 ? 'slack free' : 'slack over';
      slack.textContent = plan.free >= 0 ? `${C.fmtDur(plan.free)} free` : `${C.fmtDur(-plan.free)} over`;
    }
    const b = $('#begin'), e = $('#end');
    if (document.activeElement !== b) b.value = showTime(day.begin);
    if (document.activeElement !== e) e.value = showTime(day.end);
    b.readOnly = e.readOnly = !!readOnly;
    $('#tasksTotal').textContent = plan.left + plan.done ? `${C.fmtDur(plan.left + plan.done)} planned${plan.done ? `, ${C.fmtDur(plan.done)} done` : ''}` : '';
    $('#doneTotal').textContent = plan.done ? `${C.fmtDur(plan.done)} done` : '';
    $('#meetTotal').textContent = plan.meet ? `${C.fmtDur(plan.meet)} of meetings` : '';
    $('#meetTotal').title = plan.meet ? 'Meetings in your working hours count against the free time. Change this in Settings, under Calendars.' : '';
    drawRibbon($('#ribbon'), day, plan, $('#ribbonLabels'));
  }

  // The working day shared out, left to right: done (striped grey), still to do (each project in its colour, tasks
  // without a project in plain grey), meetings, then free. What doesn't fit runs past a mark at the end, in red.
  // On the day's own bar, labels above say what each part is; on any bar, pointing at a part says it at once.
  function drawRibbon(r, day, plan, labels) {
    r.replaceChildren();
    if (labels) labels.replaceChildren();
    if (plan.cap === null) { r.hidden = true; if (labels) labels.hidden = true; return; }
    r.hidden = false;
    const cap = plan.cap;
    const used = plan.done + plan.left + plan.meet;
    const span = Math.max(cap, used);
    const pct = x => `${(x / span) * 100}%`;
    const add = (cls, from, to, tip) => {
      to = Math.min(to, cap);
      if (to <= from) return null;
      const s = document.createElement('span');
      s.className = cls;
      s.style.left = pct(from);
      s.style.width = pct(to - from);
      if (tip) s.dataset.tip = tip;
      r.append(s);
      return s;
    };
    for (let h = 60; h < cap; h += 60) add('tick', h, h + span / 900);
    add('seg done', 0, plan.done, plan.done ? `Done · ${C.fmtDur(plan.done)}` : '');
    let at = plan.done;
    for (const part of planParts(day)) {
      add(part.color ? `seg plan gc gc-${part.color}` : 'seg plan', at, at + part.min, `${part.label} · ${C.fmtDur(part.min)}`);
      at += part.min;
    }
    add('seg meetings', at, at + plan.meet, plan.meet ? `Meetings · ${C.fmtDur(plan.meet)}` : '');
    at += plan.meet;
    const free = Math.max(0, cap - used);
    if (free) add('seg freepart', at, cap, `Free · ${C.fmtDur(free)}`);
    if (used > cap) {
      const o = document.createElement('span');
      o.className = 'seg over';
      o.style.left = pct(cap);
      o.style.width = pct(used - cap);
      o.dataset.tip = `Over · ${C.fmtDur(used - cap)}`;
      r.append(o);
      const m = document.createElement('span');
      m.className = 'endmark';
      m.style.left = pct(cap);
      r.append(m);
    }
    r.dataset.tip = `${C.fmtRangeTime(day.begin, day.end, use12())} · ${C.fmtDur(cap)}`;
    r.removeAttribute('title');
    if (!labels) return;
    // One label per kind of block, over the whole of it: Done, To do (whatever its colours), Meetings, Free, Over.
    labels.hidden = false;
    const blocks = [
      ['done', 'Done', 0, Math.min(plan.done, cap)],
      ['todo', 'To do', plan.done, Math.min(plan.done + plan.left, cap)],
      ['meet', 'Meetings', plan.done + plan.left, Math.min(plan.done + plan.left + plan.meet, cap)],
      ['free', 'Free', used, cap],
      ['over', 'Over', cap, used]
    ];
    const total = { done: plan.done, todo: plan.left, meet: plan.meet, free, over: Math.max(0, used - cap) };
    for (const [k, name, from, to] of blocks) {
      if (to <= from || !total[k]) continue;
      const l = document.createElement('span');
      l.className = `rlabel ${k}`;
      l.style.left = pct(from);
      l.style.width = pct(to - from);
      l.textContent = `${name} ${C.fmtDur(total[k])}`;
      l.dataset.short = C.fmtDur(total[k]);
      labels.append(l);
    }
    // A label too long for its block shows just the time; if even that doesn't fit (15 minutes, say), it's left out.
    // Pointing at the block still says what it is.
    for (const l of labels.children) {
      if (l.scrollWidth <= l.clientWidth + 1) continue;
      l.textContent = l.dataset.short;
      if (l.scrollWidth > l.clientWidth + 1) l.classList.add('nofit');
    }
  }
  // Open work per top-level line, in order, with its project's colour; next to each other when alike.
  function planParts(day) {
    const L = day.lines || [];
    const out = [];
    for (const [s] of C.groups(L)) {
      const min = C.groupMinutes(L, s).open;
      if (!min) continue;
      const p = L[s].ref && proj(L[s].ref.p);
      const color = p && COLORS[p.color] ? p.color : '';
      const label = p ? p.name.trim() || `#${p.num}` : L[s].text.trim() || 'Untitled';
      const last = out[out.length - 1];
      if (last && last.color === color && (color || !p)) { last.min += min; if (!last.label.split(', ').includes(label)) last.label = `${last.label}, ${label}`; }
      else out.push({ min, color, label });
    }
    return out;
  }
  // The label that follows the pointer over a bar, at once rather than after the system's delay.
  (() => {
    const tip = $('#ribbonTip');
    const hide = () => { tip.hidden = true; };
    document.addEventListener('pointermove', e => {
      const bar = e.target.closest && e.target.closest('.ribbon');
      if (!bar || bar.hidden || document.body.classList.contains('sorting')) { hide(); return; }
      const seg = e.target.closest('[data-tip]');
      const text = seg ? seg.dataset.tip : '';
      if (!text) { hide(); return; }
      if (tip.textContent !== text) tip.textContent = text;
      tip.hidden = false;
      const w = tip.offsetWidth;
      tip.style.left = `${Math.max(6, Math.min(e.clientX - w / 2, window.innerWidth - w - 6))}px`;
      tip.style.top = `${bar.getBoundingClientRect().bottom + 6}px`;
    });
    document.addEventListener('scroll', hide, true);
    window.addEventListener('blur', hide);
  })();

  function previousDayWithLines(date) {
    return Object.keys(D.days).filter(k => k < date && D.days[k].lines.length).sort().pop() || null;
  }
  function renderBanners() {
    const tb = $('#tasksBanner'), gb = $('#goalsBanner');
    tb.replaceChildren(); gb.replaceChildren();
    if (readOnly) return;
    if (ui.date >= today()) {
      const src = previousDayWithLines(ui.date);
      const n = src ? C.openCount(D.days[src].lines) : 0;
      const day = D.days[ui.date];
      if (n && !(day && day.dismissed === src)) {
        tb.innerHTML = `<div class="banner"><p>${n} open ${n === 1 ? 'task' : 'tasks'} from ${esc(relative(src).toLowerCase() || C.fmtLong(src))}.</p>` +
          `<button type="button" class="btn" data-act="carry" data-src="${src}">Bring ${n === 1 ? 'it' : 'them'} over</button>` +
          `<button type="button" class="link" data-act="carry-dismiss" data-src="${src}">Not now</button></div>`;
      }
    }
    const mon = week();
    const w = D.weeks[mon];
    const prev = D.weeks[C.addDays(mon, -7)];
    const open = prev ? prev.goals.filter(g => g.text.trim() && !g.done) : [];
    if (open.length && !weekGoals().length && !(w && w.dismissed)) {
      gb.innerHTML = `<div class="banner"><p>Last week had ${open.length} open ${open.length === 1 ? 'goal' : 'goals'}.</p>` +
        `<button type="button" class="btn" data-act="goals-carry">Bring ${open.length === 1 ? 'it' : 'them'} over</button>` +
        '<button type="button" class="link" data-act="goals-dismiss">Not now</button></div>';
    }
  }

  /* ---------- calendars ----------
     A calendar added by its secret address keeps only the address in the data file. Its events are fetched by the
     app (never by this page) and kept on this Mac, so a background refresh never rewrites your data file.
     A calendar imported from an .ics file keeps its events in the data file. */
  const FETCHED_KEY = 'valleverde-pm-calendar-events';
  const REFRESH_EVERY = 15 * 60 * 1000;
  let fetched = {};
  try { fetched = JSON.parse(localStorage.getItem(FETCHED_KEY) || '{}') || {}; } catch { fetched = {}; }
  const saveFetched = () => { try { localStorage.setItem(FETCHED_KEY, JSON.stringify(fetched)); } catch {} };
  const calCache = new Map();
  const calById = id => D.calendars.find(c => c.id === id) || null;
  const calSource = c => (c.url ? fetched[c.id] || { tz: {}, events: [] } : c);
  // Occurrences around a date, from every calendar that's shown, cached per calendar and week.
  function eventsAround(date) {
    const from = C.addDays(C.mondayOf(date), -1), to = C.addDays(from, 9);
    let out = [];
    for (const c of D.calendars) {
      if (c.hidden) continue;
      const src = calSource(c);
      const key = `${c.id}|${from}|${src.at || c.imported || 0}|${(src.events || []).length}`;
      let hit = calCache.get(c.id);
      if (!hit || hit.key !== key) {
        let occ = [];
        try { occ = C.expandCalendar({ id: c.id, tz: src.tz || {}, events: src.events || [] }, from, to); } catch (e) { console.error(e); }
        hit = { key, occ };
        calCache.set(c.id, hit);
      }
      out = out.concat(hit.occ);
    }
    return out;
  }
  // Meetings you type in the plan: one-off, kept per day in the data file, shown with your calendars.
  const MINE = { id: 'mine', name: 'My meetings', color: '#b08a2e' };
  const myMeetings = date => (D.meetings[date] || []);
  function myOccurrences(date) {
    const base = C.parseYmd(date).getTime();
    return myMeetings(date).map(m => ({
      id: `mine:${m.id}`, mid: m.id, mine: true, cal: 'mine', title: m.title, loc: '', allDay: false, busy: true,
      start: base + C.toMin(m.start) * 60000, end: base + (m.end === '24:00' ? 1440 : C.toMin(m.end)) * 60000, ref: m.ref
    }));
  }
  function dayEvents(date) {
    // The same event in two calendars (an invitation in a shared calendar, or a calendar imported twice) shows once.
    const seen = new Set();
    const theirs = (D.calendars.length ? C.eventsOn(eventsAround(date), date) : []).filter(o => {
      const k = `${o.title.trim().toLowerCase()}|${o.allDay ? `${o.sd}|${o.ed}` : `${o.start}|${o.end}`}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    return theirs.concat(myOccurrences(date))
      .sort((a, b) => (a.allDay !== b.allDay ? (a.allDay ? -1 : 1) : (a.start || 0) - (b.start || 0) || a.title.localeCompare(b.title)));
  }
  // Busy meeting minutes inside the working day, or null when meetings don't count.
  function meetingMinutes(day, date) {
    if (!D.settings.meetingsInBudget || (!D.calendars.length && !myMeetings(date).length)) return null;
    const b = C.toMin(day.begin), e = C.toMin(day.end);
    if (b === null || e === null || e <= b) return null;
    return C.busyMinutes(dayEvents(date), date, b, e);
  }

  let refreshing = null;
  async function refreshCalendars(force) {
    if (refreshing) return refreshing;
    const due = D.calendars.filter(c => c.url && (force || !fetched[c.id] || Date.now() - (fetched[c.id].at || 0) > REFRESH_EVERY));
    if (!due.length) return null;
    renderAgendaInfo(true);
    refreshing = (async () => {
      for (const c of due) {
        try {
          const parsed = C.parseIcs(await Backend.fetchCalendar(c.url), new Date(Date.now() - 62 * 864e5));
          fetched[c.id] = { at: Date.now(), ok: Date.now(), tz: parsed.tz, events: parsed.events, error: '' };
        } catch (e) {
          fetched[c.id] = { ...(fetched[c.id] || { tz: {}, events: [] }), at: Date.now(), error: String((e && e.message) || e) };
        }
        calCache.delete(c.id);
      }
      saveFetched();
    })();
    try { await refreshing; } finally {
      refreshing = null;
      if (ui.view === 'plan') { renderAgenda(); renderBudget(); }
      if ($('#settings').open) renderCalList();
    }
    return null;
  }

  const fmtClock = ms => showTime(new Date(ms).toTimeString().slice(0, 5));
  function renderAgendaInfo(busy) {
    const btn = $('#calRefreshBtn');
    btn.hidden = !D.calendars.some(c => c.url && !c.hidden);
    btn.disabled = !!busy;
    btn.textContent = busy ? 'Refreshing…' : 'Refresh';
    $('#calConnectBtn').hidden = !!D.calendars.length || !!readOnly;
  }
  // What's being typed in the agenda survives a redraw (the 30-second clock tick, a calendar refresh).
  const agendaFocus = () => {
    const el = document.activeElement;
    if (!el || !el.closest || !el.closest('#agenda') || el.tagName !== 'INPUT') return null;
    const row = el.closest('[data-mid]');
    return { mid: row ? row.dataset.mid : null,
      field: el.hasAttribute('data-mtime') ? 'mtime' : el.hasAttribute('data-mtitle') ? 'mtitle' : 'mghost',
      value: el.value, a: el.selectionStart, b: el.selectionEnd };
  };
  function renderAgenda() {
    const box = $('#agenda');
    const f = agendaFocus();
    $('#agendaBlock').hidden = !!readOnly && !dayEvents(ui.date).length;
    renderAgendaInfo(!!refreshing);
    const shown = D.calendars.filter(c => !c.hidden);
    const evs = dayEvents(ui.date);
    const timed = evs.filter(o => !o.allDay);
    const busy = C.busyMinutes(evs, ui.date, 0, 1440);
    $('#agendaInfo').textContent = timed.length ? `${timed.length} ${timed.length === 1 ? 'meeting' : 'meetings'}${busy ? `, ${C.fmtDur(busy)}` : ''}` : '';
    const errors = shown.filter(c => c.url && fetched[c.id] && fetched[c.id].error);
    const waiting = shown.filter(c => c.url && !(fetched[c.id] && fetched[c.id].ok));
    const ro = readOnly ? ' readonly' : '';
    let h = evs.map(o => {
      const c = o.mine ? MINE : calById(o.cal) || {};
      const link = C.eventLink(o);
      const cls = `ev${o.allDay ? ' allday' : ''}${o.busy || o.allDay ? '' : ' free'}${o.mine ? ' mine' : ''}`;
      const join = link ? `<button type="button" class="link ev-join" data-act="ev-open" data-url="${esc(link)}">${icon('video')}Join</button>` : '';
      if (o.mine) {
        const m = myMeetings(ui.date).find(x => x.id === o.mid);
        const p = m.ref && proj(m.ref.p);
        return `<div class="${cls}" data-mid="${esc(m.id)}">` +
          `<span class="ev-dot cal-mine" title="${MINE.name}"></span>` +
          `<input class="ev-time-in" data-mtime value="${esc(C.meetingLabel(m, use12()))}" aria-label="Time of ${esc(m.title || 'the meeting')}" title="Change the time, like ${use12() ? '10:00–11:00 AM or 2 PM 1h' : '10:00–11:00 or 14:00 1h'}" ${INPUT_ATTRS}${ro}>` +
          `<input class="ev-title-in" data-mtitle value="${esc(m.title)}" aria-label="Meeting" placeholder="Meeting" ${INPUT_ATTRS}${ro}>` +
          (p ? `<button type="button" class="pchip${colorClass(p.color)}" data-act="open-project" data-pid="${esc(p.id)}" title="Open ${esc(projectTitle(p))}">${esc(projectTitle(p))}</button>` : '') +
          join + (readOnly ? '' : `<button type="button" class="link ev-del" data-act="meeting-remove" title="Remove this meeting">${icon('trash-2')}Remove</button>`) + '</div>';
      }
      const where = o.loc && !/^https?:\/\//i.test(o.loc) ? o.loc : '';
      return `<div class="${cls}" title="${esc([o.title, where, c.name].filter(Boolean).join('\n'))}">` +
        `<span class="ev-dot ${calClass(c.color)}"></span>` +
        `<span class="ev-time">${esc(C.eventTime(o, ui.date, use12()))}</span>` +
        `<span class="ev-title">${esc(o.title || 'Busy')}${where ? `<span class="ev-where">${esc(where)}</span>` : ''}</span>` + join + '</div>';
    }).join('');
    if (!evs.length && shown.length) h = `<p class="empty">${waiting.length && refreshing ? 'Loading your calendar…' : waiting.length && !errors.length ? 'Not loaded yet.' : 'No meetings.'}</p>`;
    if (!readOnly) h += '<div class="ev ev-add"><span class="ev-dot add" aria-hidden="true"></span>' +
      `<input class="ev-ghost-in" data-mghost value="${esc(ui.meetingText || '')}" placeholder="Add a meeting, like “10:00 Partena kick-off”" aria-label="Add a meeting: start with its time" ${INPUT_ATTRS}>` +
      '<span class="note ev-hint" id="meetingHint"></span></div>';
    if (errors.length) h += `<p class="ev-error">Couldn’t refresh ${errors.map(c => esc(c.name || 'a calendar')).join(', ')}: ${esc(fetched[errors[0].id].error)} <button type="button" class="link" data-act="settings">Calendars</button></p>`;
    box.innerHTML = h;
    meetingHint();
    if (f) {
      const sel = f.field === 'mghost' ? '[data-mghost]' : `[data-mid="${CSS.escape(f.mid || '')}"] [data-${f.field}]`;
      const el = box.querySelector(sel);
      if (el) {
        if (f.field !== 'mghost') el.value = f.value;
        el.focus({ preventScroll: true });
        try { el.setSelectionRange(f.a, f.b); } catch {}
      }
    }
  }
  // Under the add line: what will be added, or how to write it.
  function meetingHint() {
    const el = $('#meetingHint');
    if (!el) return;
    const t = (ui.meetingText || '').trim();
    const m = t && C.parseMeeting(t);
    el.textContent = !t ? '' : m ? `${C.meetingLabel(m, use12())}${m.title ? '' : ', add a title'}. Return to add it` : `Start with the time, like ${use12() ? '10:00 AM or 2:30 PM' : '10:00 or 14:30'}`;
    el.classList.toggle('bad', !!t && !m);
  }
  function addMeeting() {
    const t = (ui.meetingText || '').trim();
    const m = t && C.parseMeeting(t);
    if (!m || readOnly) { meetingHint(); return; }
    const p = ui.meetingRef && proj(ui.meetingRef);
    const meeting = { id: uid(), start: m.start, end: m.end, title: m.title || 'Meeting', ...(p && m.title.toLowerCase().includes(p.name.trim().toLowerCase()) ? { ref: { p: p.id } } : {}) };
    (D.meetings[ui.date] ||= []).push(meeting);
    D.meetings[ui.date].sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));
    ui.meetingText = '';
    ui.meetingRef = null;
    changed();
    renderAgenda();
    renderBudget();
    const g = $('#agenda [data-mghost]');
    if (g) g.focus();
  }
  function removeMeeting(id) {
    const list = myMeetings(ui.date);
    const i = list.findIndex(x => x.id === id);
    if (i < 0 || readOnly) return;
    list.splice(i, 1);
    if (!list.length) delete D.meetings[ui.date];
    changed();
    renderAgenda();
    renderBudget();
  }
  const meetingOf = el => { const row = el.closest('[data-mid]'); return row ? myMeetings(ui.date).find(x => x.id === row.dataset.mid) : null; };
  $('#agenda').addEventListener('input', e => {
    const el = e.target;
    if (el.hasAttribute('data-mghost')) { ui.meetingText = el.value; if (!el.value.trim()) ui.meetingRef = null; meetingHint(); return; }
    const m = meetingOf(el);
    if (!m || readOnly || !el.hasAttribute('data-mtitle')) return;
    m.title = el.value;
    const p = m.ref && proj(m.ref.p);
    if (p && !m.title.toLowerCase().includes(p.name.trim().toLowerCase())) { delete m.ref; const chip = el.parentElement.querySelector('.pchip'); if (chip) chip.remove(); }
    changed();
  });
  $('#agenda').addEventListener('change', e => {
    const el = e.target;
    const m = el.hasAttribute('data-mtime') && meetingOf(el);
    if (!m || readOnly) return;
    const len = C.toMin(m.end === '24:00' ? '23:59' : m.end) - C.toMin(m.start);
    const t = C.parseMeetingTime(el.value, len > 0 ? len : 30);
    if (!t) { el.value = C.meetingLabel(m, use12()); toast(use12() ? 'Write the time like 10:00 AM, 10:00–11:30 AM or 2 PM 1h' : 'Write the time like 10:00, 10:00–11:30 or 14:00 1h'); return; }
    Object.assign(m, t);
    myMeetings(ui.date).sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));
    changed();
    el.blur();
    renderAgenda();
    renderBudget();
  });
  $('#agenda').addEventListener('keydown', e => {
    const el = e.target;
    if (e.isComposing || el.tagName !== 'INPUT') return;
    if (e.key === 'Escape') { el.blur(); return; }
    if (el.hasAttribute('data-mghost')) { if (e.key === 'Enter') { e.preventDefault(); addMeeting(); } return; }
    if (e.key === 'Enter') { e.preventDefault(); if (el.hasAttribute('data-mtime')) el.blur(); else { const g = $('#agenda [data-mghost]'); if (g) g.focus(); } return; }
    if (e.key === 'Backspace' && el.hasAttribute('data-mtitle') && !el.value) {
      e.preventDefault();
      const m = meetingOf(el);
      if (m) { removeMeeting(m.id); const g = $('#agenda [data-mghost]'); if (g) g.focus(); }
    }
  });
  function agendaLines(date) {
    return dayEvents(date).map(o => `${C.eventTime(o, date, use12())} ${o.title || 'Busy'}`);
  }

  /* the calendar list in Settings */
  function calStatus(c) {
    if (!c.url) {
      const n = (c.events || []).length;
      return `Imported${c.file ? ` from ${c.file}` : ''}${c.imported ? ` on ${C.fmtShort(C.ymd(new Date(c.imported)))}` : ''}, ${n} ${n === 1 ? 'event' : 'events'}`;
    }
    const f = fetched[c.id];
    if (refreshing && (!f || !f.ok)) return 'Loading…';
    if (!f) return 'Not loaded yet';
    if (f.error) return `Couldn’t refresh: ${f.error}`;
    return `Updated ${C.ymd(new Date(f.ok)) === today() ? `at ${fmtClock(f.ok)}` : C.fmtShort(C.ymd(new Date(f.ok)))}`;
  }
  function renderCalList() {
    const ro = readOnly ? ' disabled' : '';
    $('#calList').innerHTML = D.calendars.length ? D.calendars.map(c =>
      `<div class="cal" data-cal="${esc(c.id)}"><span class="ev-dot ${calClass(c.color)}"></span>` +
      `<div class="cal-main"><input class="cal-name" data-cal-name value="${esc(c.name)}" aria-label="Calendar name" placeholder="Calendar" ${INPUT_ATTRS}${readOnly ? ' readonly' : ''}>` +
      `<span class="note${c.url && fetched[c.id] && fetched[c.id].error ? ' bad' : ''}">${esc(calStatus(c))}</span></div>` +
      `<label class="check small"><input type="checkbox" data-cal-show${c.hidden ? '' : ' checked'}${ro}> Show</label>` +
      (c.url ? `<button type="button" class="link" data-act="cal-refresh-one"${ro}>Refresh</button>` : `<button type="button" class="link" data-act="cal-file"${ro} title="Choose the file again to update this calendar">Update</button>`) +
      `<button type="button" class="link danger" data-act="cal-remove"${ro}>Remove</button></div>`).join('')
      : '<p class="hint">No calendars yet.</p>';
    $('#meetingsInBudget').checked = D.settings.meetingsInBudget;
    $('#meetingsInBudget').disabled = !!readOnly;
  }
  $('#calList').addEventListener('input', e => {
    const c = e.target.hasAttribute('data-cal-name') && calById(e.target.closest('[data-cal]').dataset.cal);
    if (!c || readOnly) return;
    c.name = e.target.value;
    changed();
  });
  $('#calList').addEventListener('change', e => {
    const c = e.target.hasAttribute('data-cal-show') && calById(e.target.closest('[data-cal]').dataset.cal);
    if (!c || readOnly) return;
    c.hidden = !e.target.checked;
    changed();
    if (ui.view === 'plan') { renderAgenda(); renderBudget(); }
    if (!c.hidden) refreshCalendars();
  });
  $('#meetingsInBudget').addEventListener('change', e => {
    if (readOnly) return;
    D.settings.meetingsInBudget = e.target.checked;
    changed();
    renderBudget();
  });

  function openCalAdd() {
    if (readOnly) return;
    $('#caUrl').value = '';
    $('#caName').value = '';
    $('#caState').textContent = '';
    $('#caGo').disabled = false;
    $('#calAdd').showModal();
    $('#caUrl').focus();
  }
  const nextColor = () => CAL_COLORS[D.calendars.length % CAL_COLORS.length];
  async function saveCalAdd() {
    const url = $('#caUrl').value.trim().replace(/^webcals?:\/\//i, 'https://');
    if (!/^https:\/\/\S+$/i.test(url)) { $('#caState').textContent = 'Paste an address that starts with https:// or webcal://.'; return; }
    if (D.calendars.some(c => c.url === url)) { $('#caState').textContent = 'That calendar is already in your list.'; return; }
    $('#caGo').disabled = true;
    $('#caState').textContent = 'Reading the calendar…';
    let parsed;
    try { parsed = C.parseIcs(await Backend.fetchCalendar(url), new Date(Date.now() - 62 * 864e5)); }
    catch (e) { $('#caState').textContent = String((e && e.message) || e); $('#caGo').disabled = false; return; }
    const c = { id: uid(), name: $('#caName').value.trim() || parsed.name || 'Calendar', url, color: nextColor(), hidden: false };
    D.calendars.push(c);
    fetched[c.id] = { at: Date.now(), ok: Date.now(), tz: parsed.tz, events: parsed.events, error: '' };
    saveFetched();
    D.settings.calendarHint = true;
    changed();
    $('#calAdd').close();
    if ($('#settings').open) renderCalList();
    if (ui.view === 'plan') { renderAgenda(); renderBudget(); }
    toast(`Added ${c.name}`);
  }
  $('#caUrl').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); saveCalAdd(); } });
  $('#caName').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); saveCalAdd(); } });
  // One calendar from an iCalendar text. A file imported again under the same name updates its calendar.
  function importIcs(fileName, text) {
    const parsed = C.parseIcs(text, new Date(Date.now() - 62 * 864e5));
    let c = D.calendars.find(x => !x.url && x.file === fileName);
    const fresh = !c;
    if (!c) { c = { id: uid(), name: parsed.name || fileName.replace(/\.(ics|ical|icalendar|ifb|vcs)$/i, ''), url: '', color: nextColor(), hidden: false, file: fileName }; D.calendars.push(c); }
    Object.assign(c, { tz: parsed.tz, events: parsed.events, imported: Date.now() });
    calCache.delete(c.id);
    return { c, fresh, n: parsed.events.length };
  }
  const isCalendarText = t => /^\s*(\ufeff)?BEGIN:VCALENDAR/i.test(t.slice(0, 2000));
  $('#icsFile').addEventListener('change', async e => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file || readOnly) return;
    if (file.size > 150e6) { toast(`${file.name} is too large to import (${Math.round(file.size / 1e6)} MB).`); return; }
    let sources = [];
    try {
      const buf = await file.arrayBuffer();
      const head = new Uint8Array(buf, 0, Math.min(4, buf.byteLength));
      if (head[0] === 0x50 && head[1] === 0x4b) {
        // Google Calendar's export: a zip with one .ics file per calendar.
        let files;
        try { files = await C.unzip(buf, ['.ics', '.ical', '.icalendar']); }
        catch (err) {
          toast(String(err && err.message) === 'no inflate' ? 'This version of macOS can’t open the zip here. Double-click it in Finder, then import the .ics files inside.' : `${file.name} couldn’t be opened as a zip.`);
          return;
        }
        sources = files.map(f => ({ name: f.name, text: new TextDecoder().decode(f.bytes) })).filter(f => isCalendarText(f.text));
        if (!sources.length) { toast(`${file.name} has no calendar (.ics) files in it.`); return; }
      } else {
        const text = new TextDecoder().decode(buf);
        if (!isCalendarText(text)) { toast(`${file.name} isn’t a calendar file. Export the calendar as .ics, or as Google’s .zip.`); return; }
        sources = [{ name: file.name, text }];
      }
    } catch { toast(`${file.name} couldn’t be read.`); return; }
    const done = sources.map(f => importIcs(f.name, f.text));
    D.settings.calendarHint = true;
    changed();
    if ($('#settings').open) renderCalList();
    if (ui.view === 'plan') { renderAgenda(); renderBudget(); }
    if (done.length === 1) toast(`${done[0].fresh ? 'Added' : 'Updated'} ${done[0].c.name}: ${done[0].n} ${done[0].n === 1 ? 'event' : 'events'}`);
    else toast(`Imported ${done.length} calendars: ${done.map(x => x.c.name).join(', ')}`);
  });

  /* ---------- projects ---------- */
  const proj = id => D.projects.find(p => p.id === id) || null;
  const projectTitle = p => `#${p.num} ${p.name.trim() || 'Untitled project'}`;
  const nameEq = (a, b) => C.label(a).trim().toLowerCase() === C.label(b).trim().toLowerCase();
  const openTodos = p => p.todos.filter(t => !t.done && t.text.trim()).length;
  // The list order is the user's own: drag a project, and its number follows its place.
  const byNum = (a, b) => a.num - b.num;
  const activeProjects = () => D.projects.filter(p => !p.archived);
  const dueHtml = due => (due ? `<span class="due${due.late ? ' late' : due.soon ? ' soon' : ''}">${esc(due.text)}</span>` : '');

  // The project a plan line belongs to: its own link, or for an action, its project line's link.
  function lineProject(L, i) {
    const l = L[i];
    if (l.ref) return proj(l.ref.p);
    if (l.level) { const s = C.groupStart(L, i); if (L[s].ref) return proj(L[s].ref.p); }
    return null;
  }
  function linkChip(l, i, L) {
    const own = l.ref && proj(l.ref.p);
    const parent = l.level ? lineProject(L, C.groupStart(L, i)) : null;
    const todo = own && l.ref.t ? own.todos.find(t => t.id === l.ref.t) : null;
    // The chip opens the project; the small link button next to it (or ⌘L) changes what the line is linked to.
    const relink = readOnly ? '' : `<button type="button" class="icon relink" data-act="link-line" aria-label="Change the link (${MOD}L)" title="Change the link (${MOD}L)">${icon('link')}</button>`;
    if (todo) {
      return `<button type="button" class="pchip todo${colorClass(own.color)}" data-act="open-line-project" data-pid="${esc(own.id)}" title="To-do of ${esc(projectTitle(own))}: ${esc(todo.text)}. Click to open the project">` +
        `${own !== parent ? `${esc(projectTitle(own))}, ` : ''}to-do</button>${relink}`;
    }
    if (own && own !== parent) return `<button type="button" class="pchip${colorClass(own.color)}" data-act="open-line-project" data-pid="${esc(own.id)}" title="Open ${esc(projectTitle(own))}">${esc(projectTitle(own))}</button>${relink}`;
    if (readOnly || (l.level && parent)) return '';
    return `<button type="button" class="link link-btn" data-act="link-line" title="Link to a project (${MOD}L)">Link</button>`;
  }

  // A to-do planned for today shows up in the day under its project, and checking either one checks both.
  function planTodo(p, todo) {
    const t = today();
    const L = ensureDay(t).lines;
    todo.planned = t;
    if (L.some(l => l.ref && l.ref.t === todo.id && !l.moved && !l.done)) return false;
    const g = C.groups(L).find(([s]) => !L[s].done && (L[s].ref ? L[s].ref.p === p.id && !L[s].ref.t : nameEq(p.name, L[s].text)));
    const line = { id: uid(), text: todo.text, level: 1, done: false, ref: { p: p.id, t: todo.id } };
    if (g) {
      if (!L[g[0]].ref) L[g[0]].ref = { p: p.id };
      L.splice(g[1], 0, line);
    } else {
      L.splice(C.firstDoneGroup(L), 0, { id: uid(), text: p.name.trim() || `Project ${p.num}`, level: 0, done: false, ref: { p: p.id } }, line);
    }
    return true;
  }
  function syncFromDay(lines) {
    for (const l of lines) {
      if (!l.ref || !l.ref.t) continue;
      const p = proj(l.ref.p);
      const i = p ? p.todos.findIndex(x => x.id === l.ref.t) : -1;
      if (i >= 0 && p.todos[i].done !== l.done) C.toggle(p.todos, i, true);
    }
  }
  function syncFromTodos(todos) {
    for (const t of todos) {
      for (const day of Object.values(D.days)) {
        const id = (day.lines.find(l => l.ref && l.ref.t === t.id && !l.moved && l.done !== t.done) || {}).id;
        if (!id) continue;
        C.toggle(day.lines, day.lines.findIndex(l => l.id === id), true);
      }
    }
  }

  /* ---------- suggestions while typing in the plan, like a Many2one ----------
     On a project line that isn't linked yet: your projects, filtered as you type, and Create project.
     On an action under a linked project: that project's open to-dos, and Add as a to-do.
     Nothing is chosen unless you pick it, so a line can always stay free text. */
  const sug = { items: [], active: -1, key: null, dismissed: null, head: '' };
  const sugBox = $('#suggest');
  const SUG_INPUTS = '#tasks input.txt, #agenda input[data-mghost], #agenda input[data-mtitle]';
  function sugContext() {
    const el = document.activeElement;
    if (readOnly || !el || !el.matches(SUG_INPUTS) || ui.view !== 'plan') return null;
    // A meeting: projects whose name matches its title, so typing "10:00 Par" offers Partena.
    if (el.closest('#agenda')) {
      const ghost = el.hasAttribute('data-mghost');
      const m = ghost ? null : meetingOf(el);
      if (!ghost && (!m || m.ref)) return null;
      if (ghost && ui.meetingRef) return null;
      const parsed = ghost ? C.parseMeeting(el.value) : { title: el.value };
      if (!parsed) return null;
      return { el, meeting: true, ghost, m, key: ghost ? 'mghost' : `m:${m.id}`, level: -1, text: el.value, title: parsed.title };
    }
    if (el.hasAttribute('data-ghost')) return { el, ghost: true, key: 'ghost', level: 0, text: el.value };
    const row = el.closest('.row[data-id]');
    const L = viewDay(ui.date).lines;
    const i = row ? L.findIndex(l => l.id === row.dataset.id) : -1;
    if (i < 0) return null;
    const line = L[i];
    if (line.done || line.moved) return null;
    const ctx = { el, ghost: false, key: line.id, line, i, L, level: line.level, text: el.value };
    if (line.level === 0) return line.ref ? null : ctx;
    if (line.ref && line.ref.t) return null;
    const gs = C.groupStart(L, i);
    ctx.project = lineProject(L, gs);
    ctx.parentKey = C.actionKey(L[gs].text);
    return ctx;
  }
  // Actions written on two or more other days, most used first. Recounted after each change; it's quick.
  let remCache = { sig: '', list: [] };
  function remembered() {
    const sig = `${edits}|${ui.date}|${D.forgottenActions.length}`;
    if (remCache.sig !== sig) remCache = { sig, list: C.rememberedActions(D.days, ui.date, D.forgottenActions, 2) };
    return remCache.list;
  }
  const remItem = (a, mixed) => ({ act: 'remember', a, label: a.text, note: mixed ? 'Used before' : '', forget: a.key });
  const inPlan = p => viewDay(ui.date).lines.some(l => l.level === 0 && !l.done && l.ref && l.ref.p === p.id && !l.ref.t);
  function sugBuild(ctx) {
    if (ctx.meeting) {
      const q = ctx.title.trim();
      if (!q || q.length > 60) return { items: [], active: -1 };
      const k = q.toLowerCase().replace(/^#/, '');
      const found = activeProjects().filter(p => p.name.trim().toLowerCase().startsWith(k) || String(p.num) === k).slice(0, 12);
      return { items: found.map(p => ({ act: 'meeting-project', p, label: projectTitle(p) })), active: found.length ? 0 : -1, head: 'Link the meeting to a project' };
    }
    const q = ctx.text.trim();
    if (q.length > 60) return { items: [], active: -1 };
    const key = C.actionKey(q);
    const firstStarting = (items, from) => { for (let k = from; k < items.length; k++) if (items[k].act === 'remember' && key && items[k].a.key.startsWith(key)) return k; return -1; };
    if (ctx.level === 0) {
      // Projects (unless a duration says it's a task), then lines like "1 - Meet" you've written on other days.
      const found = C.duration(q) ? [] : C.findProjects(activeProjects(), q).slice(0, 50);
      const items = found.map(p => ({ act: 'project', p, label: projectTitle(p), note: inPlan(p) ? 'In the plan' : '' }));
      const rem = remembered().filter(a => a.level === 0 && a.key !== key && (!key || a.key.includes(key)) && !D.projects.some(p => nameEq(p.name, a.text)));
      items.push(...rem.slice(0, key ? 6 : 4).map(a => remItem(a, found.length > 0)));
      if (!C.duration(q) && q.length >= 2 && !D.projects.some(p => nameEq(p.name, q))) items.push({ act: 'create', label: `Create project “${q}”`, quiet: true });
      const k = q.toLowerCase().replace(/^#/, '');
      const top = found[0];
      const auto = !!(k && top && (top.name.trim().toLowerCase().startsWith(k) || String(top.num) === k));
      return { items, active: auto ? 0 : firstStarting(items, 0), head: found.length || !rem.length ? 'Link to a project' : 'Used before' };
    }
    // An action: the project's open to-dos, then actions you've written before, those under the same heading first.
    const p = ctx.project;
    const items = [];
    const qq = C.stripDuration(q).toLowerCase();
    let todos = [];
    if (p) {
      const used = new Set(ctx.L.filter(l => l.ref && l.ref.t && !l.moved).map(l => l.ref.t));
      todos = p.todos.filter(t => !t.done && t.text.trim() && !used.has(t.id) && (!qq || t.text.toLowerCase().includes(qq)));
      items.push(...todos.slice(0, 30).map(t => ({ act: 'todo', p, t, label: t.text })));
    }
    const under = a => a.under[ctx.parentKey] || 0;
    const rem = remembered().filter(a => a.level === 1 && a.key !== key && (key ? a.key.includes(key) : under(a) > 0))
      .sort((x, y) => under(y) - under(x));
    items.push(...rem.slice(0, 8).map(a => remItem(a, todos.length > 0)));
    if (p && todos.length && qq.length >= 2 && !p.todos.some(t => t.text.trim().toLowerCase() === qq)) items.push({ act: 'new-todo', p, label: `Add “${C.stripDuration(q)}” as a to-do`, quiet: true });
    if (!items.length) return { items: [], active: -1 };
    const active = qq && todos.length && todos[0].text.toLowerCase().startsWith(qq) ? 0 : firstStarting(items, todos.length);
    return { items, active, head: todos.length ? `To-dos of ${projectTitle(p)}` : 'Used before' };
  }
  function sugHide() {
    if (sugBox.hidden) return;
    sugBox.hidden = true;
    sug.key = null;
    for (const el of document.querySelectorAll('#tasks input[aria-expanded="true"], #agenda input[aria-expanded="true"]')) { el.setAttribute('aria-expanded', 'false'); el.removeAttribute('aria-activedescendant'); }
  }
  function sugUpdate() {
    const ctx = sugContext();
    if (!ctx || sug.dismissed === `${ctx.key}|${ctx.text}` || !$('#picker').hidden) { sugHide(); return; }
    const r = sugBuild(ctx);
    if (!r.items.length) { sugHide(); return; }
    const same = sug.key === ctx.key && !sugBox.hidden;
    sug.items = r.items;
    sug.head = r.head;
    sug.active = same && sug.typed === ctx.text ? Math.min(sug.active, r.items.length - 1) : r.active;
    sug.typed = ctx.text;
    sug.key = ctx.key;
    sugPaint();
    sugBox.hidden = false;
    for (const x of document.querySelectorAll('#tasks input[aria-expanded="true"], #agenda input[aria-expanded="true"]')) if (x !== ctx.el) x.setAttribute('aria-expanded', 'false');
    ctx.el.setAttribute('aria-autocomplete', 'list');
    ctx.el.setAttribute('aria-controls', 'suggestList');
    ctx.el.setAttribute('aria-expanded', 'true');
    sugPlace(ctx.el);
  }
  function sugPaint() {
    $('#suggestHead').textContent = sug.head;
    $('#suggestList').innerHTML = sug.items.map((x, k) =>
      `<button type="button" role="option" tabindex="-1" id="sug-${k}" class="pick-item${x.quiet ? ' quiet' : ''}" data-k="${k}" aria-selected="${k === sug.active}">` +
      `<span>${esc(x.label)}</span>${x.note ? `<span class="note">${esc(x.note)}</span>` : ''}` +
      (x.forget ? `<span class="forget" data-forget="${esc(x.forget)}" role="button" aria-label="Stop suggesting “${esc(x.label)}”" title="Stop suggesting this">×</span>` : '') + '</button>').join('');
    const el = document.activeElement;
    if (el && el.matches(SUG_INPUTS)) {
      if (sug.active >= 0) el.setAttribute('aria-activedescendant', `sug-${sug.active}`); else el.removeAttribute('aria-activedescendant');
    }
    const cur = $(`#sug-${sug.active}`);
    if (cur) cur.scrollIntoView({ block: 'nearest' });
  }
  function sugPlace(input) {
    const r = input.getBoundingClientRect();
    const w = Math.min(380, window.innerWidth - 24);
    sugBox.style.width = `${w}px`;
    sugBox.style.left = `${Math.max(12, Math.min(r.left - 8, window.innerWidth - w - 12))}px`;
    const h = sugBox.offsetHeight;
    const below = r.bottom + 4;
    sugBox.style.top = `${below + h > window.innerHeight - 12 && r.top - h - 4 > 12 ? r.top - h - 4 : below}px`;
  }
  function sugChoose(k) {
    const x = sug.items[k];
    const ctx = sugContext();
    if (!x || !ctx) return;
    if (ctx.meeting) {
      // The title becomes the project's name, ready to go on: "10:00 Partena " then "kick-off".
      const name = x.p.name.trim();
      sugHide();
      if (ctx.ghost) {
        const head = ctx.text.slice(0, ctx.text.length - ctx.title.length);
        ui.meetingText = `${head}${name} `;
        ui.meetingRef = x.p.id;
        ctx.el.value = ui.meetingText;
        meetingHint();
      } else {
        ctx.m.title = `${name} `;
        ctx.m.ref = { p: x.p.id };
        changed();
        renderAgenda();
        ctx.el = $(`#agenda [data-mid="${CSS.escape(ctx.m.id)}"] [data-mtitle]`);
      }
      sug.dismissed = `${ctx.key}|${ctx.el.value}`;
      ctx.el.focus();
      ctx.el.setSelectionRange(ctx.el.value.length, ctx.el.value.length);
      return;
    }
    const L = ensureDay(ui.date).lines;
    const q = ctx.text.trim();
    let line = ctx.ghost ? null : L.find(l => l.id === ctx.line.id);
    if (ctx.ghost) {
      line = { id: uid(), text: '', level: 0, done: false };
      L.splice(C.firstDoneGroup(L), 0, line);
    }
    let i = L.indexOf(line);
    sugHide();
    if (x.act === 'remember') {
      const mins = C.duration(q);
      line.text = mins && mins !== C.duration(x.a.text) ? C.withDuration(x.a.text, mins) : x.a.text;
      if (line.level === 0 && C.groupEnd(L, i) === i + 1) {
        // A heading like "1 - Meet": open an action line under it, where its usual actions are offered.
        const child = { id: uid(), text: '', level: 1, done: false };
        L.splice(i + 1, 0, child);
        tasksOL.commit({ id: child.id, pos: 0 });
        return;
      }
      tasksOL.commit({ id: line.id, pos: null });
      return;
    }
    if (x.act === 'project' || x.act === 'create') {
      let p = x.p;
      if (x.act === 'create') {
        p = newProject();
        p.name = q;
        toast(`Created ${projectTitle(p)}. Its sheet is in Projects.`);
      }
      const hasKids = C.groupEnd(L, i) > i + 1;
      const other = C.groups(L).find(([s]) => L[s] !== line && !L[s].done && L[s].ref && L[s].ref.p === p.id && !L[s].ref.t);
      if (other && !hasKids) {
        // Already in the plan: add the new action under that project instead of a second copy of it.
        L.splice(i, 1);
        const g = C.groups(L).find(([s]) => L[s].ref && L[s].ref.p === p.id && !L[s].done && !L[s].ref.t);
        const child = { id: uid(), text: '', level: 1, done: false };
        L.splice(g[1], 0, child);
        if (x.act !== 'create') toast(`${projectTitle(p)} is already in the plan: write the next action under it`);
        tasksOL.commit({ id: child.id, pos: 0 });
        return;
      }
      line.text = p.name.trim() || `Project ${p.num}`;
      line.ref = { p: p.id };
      if (hasKids) { tasksOL.commit({ id: line.id, pos: null }); return; }
      const child = { id: uid(), text: '', level: 1, done: false };
      L.splice(i + 1, 0, child);
      tasksOL.commit({ id: child.id, pos: 0 });
      return;
    }
    const p = x.p;
    let todo = x.t;
    const mins = C.duration(q);
    if (x.act === 'new-todo') {
      todo = { id: uid(), text: C.stripDuration(q), level: 0, done: false };
      p.todos.splice(C.firstDoneGroup(p.todos), 0, todo);
    }
    line.ref = { p: p.id, t: todo.id };
    line.text = mins ? `${todo.text} - ${C.fmtDur(mins)}` : todo.text;
    todo.planned = ui.date;
    tasksOL.commit({ id: line.id, pos: null });
  }
  // Runs before the outline's own keys, so Return picks a highlighted suggestion and Esc closes the list first.
  const sugKeys = e => {
    if (sugBox.hidden || e.isComposing || !e.target.matches(SUG_INPUTS)) return;
    const n = sug.items.length;
    const stop = () => { e.preventDefault(); e.stopPropagation(); };
    if (e.key === 'ArrowDown' && !e.altKey && !e.metaKey && !e.ctrlKey) { stop(); sug.active = Math.min(n - 1, sug.active + 1); sugPaint(); return; }
    if (e.key === 'ArrowUp' && !e.altKey && !e.metaKey && !e.ctrlKey) {
      if (sug.active < 0) { sugHide(); return; }
      stop(); sug.active--; sugPaint(); return;
    }
    if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey && sug.active >= 0) { stop(); sugChoose(sug.active); return; }
    if (e.key === 'Escape') { stop(); const c = sugContext(); if (c) sug.dismissed = `${c.key}|${c.text}`; sugHide(); return; }
    if (e.key === 'Tab' || (e.metaKey || e.ctrlKey)) sugHide();
  };
  for (const box of [$('#tasks'), $('#agenda')]) {
    box.addEventListener('keydown', sugKeys, true);
    box.addEventListener('focusin', () => sugUpdate());
    box.addEventListener('input', () => sugUpdate());
    box.addEventListener('focusout', () => setTimeout(() => { if (!document.activeElement || !document.activeElement.matches(SUG_INPUTS)) sugHide(); }, 0));
  }
  sugBox.addEventListener('mousedown', e => e.preventDefault());
  sugBox.addEventListener('click', e => {
    const f = e.target.closest('[data-forget]');
    if (f) {
      if (readOnly) return;
      D.forgottenActions.push(f.dataset.forget);
      changed();
      toast('It won’t be suggested again');
      sugUpdate();
      return;
    }
    const b = e.target.closest('[data-k]');
    if (b) sugChoose(Number(b.dataset.k));
  });
  sugBox.addEventListener('mousemove', e => {
    const b = e.target.closest('[data-k]');
    if (b && Number(b.dataset.k) !== sug.active) { sug.active = Number(b.dataset.k); sugPaint(); }
  });
  window.addEventListener('resize', () => { if (!sugBox.hidden) sugUpdate(); });
  document.addEventListener('scroll', () => { const el = document.activeElement; if (!sugBox.hidden && el && el.matches(SUG_INPUTS)) sugPlace(el); }, true);

  /* ---------- choosing a goal's colour ---------- */
  const colorPop = { pid: null, from: null };
  function openColorPop(el) {
    const p = proj(ui.project);
    if (!p || readOnly) return;
    sugHide();
    colorPop.pid = p.id;
    colorPop.from = el;
    const box = $('#colorPop');
    $('#colorPopHead').textContent = `Colour of ${projectTitle(p)}`;
    const used = new Set(D.projects.filter(x => x !== p).map(x => x.color));
    $('#colorPopList').innerHTML = Object.entries(COLORS).map(([k, name]) =>
      `<button type="button" class="swatch gc gc-${k}${used.has(k) ? ' used' : ''}" data-color="${k}" aria-label="${name}${used.has(k) ? ', used by another project' : ''}" title="${name}${used.has(k) ? ' (used by another project)' : ''}" aria-pressed="${p.color === k}"></button>`).join('');
    box.hidden = false;
    const r = el.getBoundingClientRect();
    const w = box.offsetWidth, h = box.offsetHeight;
    box.style.left = `${Math.max(12, Math.min(r.left, window.innerWidth - w - 12))}px`;
    box.style.top = `${r.bottom + 6 + h > window.innerHeight - 12 ? r.top - h - 6 : r.bottom + 6}px`;
    const on = box.querySelector('[aria-pressed="true"]');
    (on || box.querySelector('.swatch')).focus();
  }
  function closeColorPop(refocus) {
    const box = $('#colorPop');
    if (box.hidden) return;
    box.hidden = true;
    if (refocus && colorPop.from && document.contains(colorPop.from)) colorPop.from.focus();
    colorPop.pid = colorPop.from = null;
  }
  $('#colorPopList').addEventListener('click', e => {
    const b = e.target.closest('[data-color]');
    const p = b && proj(colorPop.pid);
    if (!p || readOnly || !COLORS[b.dataset.color]) return;
    p.color = b.dataset.color;
    closeColorPop(true);
    changed();
    renderSheet(p);
  });
  $('#colorPop').addEventListener('keydown', e => {
    const list = [...$('#colorPopList').querySelectorAll('.swatch')];
    const i = list.indexOf(document.activeElement);
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeColorPop(true); }
    else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') { e.preventDefault(); list[Math.min(list.length - 1, i + 1)].focus(); }
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') { e.preventDefault(); list[Math.max(0, i - 1)].focus(); }
  });
  document.addEventListener('mousedown', e => { if (!$('#colorPop').hidden && !e.target.closest('#colorPop, [data-act="project-color"]')) closeColorPop(false); });
  window.addEventListener('resize', () => closeColorPop(false));

  /* ---------- linking a plan line to a project or to-do ---------- */
  const pick = { lineId: null, step: 'project', project: null };
  function openPicker(lineId) {
    if (readOnly) return;
    sugHide();
    const L = viewDay(ui.date).lines;
    const i = L.findIndex(l => l.id === lineId);
    if (i < 0) return;
    pick.lineId = lineId;
    const inherited = L[i].level ? lineProject(L, C.groupStart(L, i)) : null;
    const own = L[i].ref && proj(L[i].ref.p);
    pick.project = own || inherited;
    pick.step = pick.project && canLinkTodo(L, i) ? 'todo' : 'project';
    const box = $('#picker');
    box.hidden = false;
    $('#pickQ').value = '';
    renderPicker();
    placePicker();
    $('#pickQ').focus();
  }
  const canLinkTodo = (L, i) => L[i].level > 0 || C.groupEnd(L, i) === i + 1;
  function placePicker() {
    const row = $(`#tasks .row[data-id="${CSS.escape(pick.lineId)}"]`);
    const box = $('#picker');
    if (!row) return;
    const r = row.getBoundingClientRect();
    const w = Math.min(360, window.innerWidth - 24);
    box.style.width = `${w}px`;
    box.style.left = `${Math.max(12, Math.min(r.right - w, window.innerWidth - w - 12))}px`;
    const below = r.bottom + 6;
    const h = box.offsetHeight;
    box.style.top = `${below + h > window.innerHeight - 12 && r.top - h - 6 > 12 ? r.top - h - 6 : below}px`;
  }
  function closePicker(refocus) {
    if ($('#picker').hidden) return;
    $('#picker').hidden = true;
    const id = pick.lineId;
    pick.lineId = null;
    if (refocus && id) { tasksOL.focus = { id, pos: null }; tasksOL.restoreFocus(); }
  }
  function pickedLine() {
    const L = ensureDay(ui.date).lines;
    const i = L.findIndex(l => l.id === pick.lineId);
    return i < 0 ? null : { L, i, line: L[i] };
  }
  function renderPicker() {
    const hit = pickedLine();
    if (!hit) { closePicker(); return; }
    const { L, i, line } = hit;
    const q = $('#pickQ').value;
    const items = [];
    const own = line.ref && proj(line.ref.p);
    if (pick.step === 'project') {
      $('#pickQ').placeholder = 'Find a project by name or number';
      if (own) {
        items.push({ act: 'open', label: `Open ${projectTitle(own)}` });
        items.push({ act: 'unlink', label: 'Remove the link' });
      }
      const found = C.findProjects(activeProjects(), q);
      const suggest = !q.trim() ? found.filter(p => nameEq(p.name, line.text) || C.goalMatch(p.name, line.text)) : [];
      const list = suggest.concat(found.filter(p => !suggest.includes(p))).slice(0, 30);
      for (const p of list) items.push({ act: 'project', id: p.id, label: projectTitle(p), current: own === p && !line.ref.t });
      if (!list.length) items.push({ act: 'none', label: D.projects.length ? 'No project matches' : 'No projects yet: create them in Projects' });
    } else {
      const p = pick.project;
      $('#pickQ').placeholder = `Find a to-do of ${projectTitle(p)}`;
      const qq = q.trim().toLowerCase();
      const inherited = line.level ? lineProject(L, C.groupStart(L, i)) : null;
      items.push({ act: 'back', label: 'Another project' });
      if (own === p && line.ref.t) items.push({ act: 'project', id: p.id, label: `Just ${projectTitle(p)}, no to-do` });
      else if (inherited !== p) items.push({ act: 'project', id: p.id, label: `Just ${projectTitle(p)}`, current: own === p });
      const todos = p.todos.filter(t => t.text.trim() && !t.done && (!qq || t.text.toLowerCase().includes(qq)));
      for (const t of todos) items.push({ act: 'todo', id: t.id, label: t.text, current: line.ref && line.ref.t === t.id });
      const text = (q.trim() || line.text).trim();
      if (text && !p.todos.some(t => t.text.trim().toLowerCase() === text.toLowerCase())) items.push({ act: 'new-todo', label: `Add “${text}” as a to-do` });
      if (line.ref) items.push({ act: 'unlink', label: 'Remove the link' });
      if (!todos.length && qq) items.push({ act: 'none', label: 'No open to-do matches' });
    }
    pick.items = items;
    pick.active = Math.max(0, items.findIndex(x => x.act === 'project' || x.act === 'todo' || x.act === 'new-todo'));
    $('#pickHead').textContent = pick.step === 'project' ? 'Link to a project' : `Link to a to-do of ${projectTitle(pick.project)}`;
    paintPicker();
  }
  function paintPicker() {
    $('#pickList').innerHTML = pick.items.map((x, k) =>
      x.act === 'none'
        ? `<p class="pick-empty">${esc(x.label)}</p>`
        : `<button type="button" role="option" class="pick-item${x.act === 'unlink' ? ' quiet' : ''}${x.current ? ' current' : ''}" data-k="${k}" aria-selected="${k === pick.active}">${esc(x.label)}${x.current ? '<span class="note">Linked</span>' : ''}</button>`
    ).join('');
  }
  function choosePick(k) {
    const x = pick.items[k];
    const hit = pickedLine();
    if (!x || !hit || x.act === 'none') return;
    const { L, i, line } = hit;
    const done = () => { changed(); closePicker(true); tasksOL.render(); goalsOL.refresh(); renderBudget(); };
    if (x.act === 'back') { pick.step = 'project'; $('#pickQ').value = ''; renderPicker(); placePicker(); $('#pickQ').focus(); return; }
    if (x.act === 'open') { const id = line.ref.p; closePicker(); setView('projects', { project: id }); return; }
    if (x.act === 'unlink') { delete line.ref; done(); return; }
    if (x.act === 'project') {
      const p = proj(x.id);
      if (pick.step === 'project' && canLinkTodo(L, i) && (p.todos.some(t => !t.done && t.text.trim()) || line.text.trim())) {
        pick.project = p; pick.step = 'todo'; $('#pickQ').value = ''; renderPicker(); placePicker(); $('#pickQ').focus();
        return;
      }
      const inherited = line.level ? lineProject(L, C.groupStart(L, i)) : null;
      if (inherited === p) delete line.ref; else line.ref = { p: p.id };
      done();
      return;
    }
    const p = pick.project;
    let todo;
    if (x.act === 'todo') todo = p.todos.find(t => t.id === x.id);
    else {
      todo = { id: uid(), text: ($('#pickQ').value.trim() || line.text).trim(), level: 0, done: line.done };
      p.todos.splice(C.firstDoneGroup(p.todos), 0, todo);
    }
    if (!todo) return;
    line.ref = { p: p.id, t: todo.id };
    if (!line.text.trim()) line.text = todo.text;
    todo.planned = ui.date;
    if (todo.done && !line.done) { const j = p.todos.indexOf(todo); C.toggle(p.todos, j, true); }
    done();
  }
  $('#pickQ').addEventListener('input', renderPicker);
  $('#pickQ').addEventListener('keydown', e => {
    const n = pick.items ? pick.items.length : 0;
    const move = d => {
      let k = pick.active;
      for (let s = 0; s < n; s++) { k = (k + d + n) % n; if (pick.items[k].act !== 'none') break; }
      pick.active = k;
      paintPicker();
      const el = $(`#pickList [data-k="${k}"]`);
      if (el) el.scrollIntoView({ block: 'nearest' });
    };
    if (e.key === 'ArrowDown') { e.preventDefault(); move(1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1); }
    else if (e.key === 'Enter') { e.preventDefault(); choosePick(pick.active); }
    else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (pick.step === 'todo' && $('#pickQ').value) { $('#pickQ').value = ''; renderPicker(); }
      else closePicker(true);
    }
  });
  $('#pickList').addEventListener('click', e => { const b = e.target.closest('[data-k]'); if (b) choosePick(Number(b.dataset.k)); });
  document.addEventListener('mousedown', e => { if (!$('#picker').hidden && !e.target.closest('#picker, [data-act="link-line"]')) closePicker(); });
  window.addEventListener('resize', () => { if (!$('#picker').hidden) placePicker(); });
  document.addEventListener('scroll', () => { if (!$('#picker').hidden) placePicker(); }, true);

  /* ---------- project list ---------- */
  function renderProjects() {
    const p = proj(ui.project);
    if (!p) ui.project = null;
    $('#projList').hidden = !!p;
    $('#projSheet').hidden = !p;
    // Only the board is wide; a project's sheet keeps the reading width.
    if (p) { document.body.classList.remove('wide'); renderSheet(p); } else renderProjectList();
  }
  function projectRow(p) {
    const t = today();
    const due = C.dueLabel(p.fields.deadline, t);
    const n = openTodos(p);
    const who = C.firstLine(p.fields.spoc);
    const next = C.nextPhase(p);
    const nextDue = next && C.dueLabel(next.date, t);
    const sel = ui.selecting;
    const on = ui.sel.has(p.id);
    const meta = [who && esc(who), next && !p.archived && `Next: ${esc(next.text)}${nextDue ? `, ${esc(nextDue.text.replace(/^Due /, '').replace(/^today$/, 'today'))}` : ''}`].filter(Boolean);
    const grip = !sel && !p.archived && !readOnly
      ? `<button type="button" class="grip" data-grip aria-label="Move ${esc(projectTitle(p))}" title="Drag to reorder, or use the arrow keys"></button>`
      : '<span class="grip-space"></span>';
    return `<div class="srow" data-sort-id="${esc(p.id)}" data-sort-kind="project">${grip}` +
      `<button type="button" class="prow${on ? ' picked' : ''}${colorClass(p.color)}" data-act="${sel ? 'select-project' : 'open-project'}" data-pid="${esc(p.id)}"${sel ? ` role="checkbox" aria-checked="${on}"` : ''}>` +
      (sel ? `<span class="chk" aria-hidden="true"${on ? ' aria-pressed="true"' : ''}></span>` : '') +
      `<span class="pnum">${p.num}</span>` +
      `<span class="pmain"><span class="pname">${esc(p.name.trim() || 'Untitled project')}${p.archived ? '' : `<span class="stage-tag">${esc(stageName(p.stage))}</span>`}</span>` +
      meta.map(m => `<span class="pmeta">${m}</span>`).join('') + '</span>' +
      `<span class="pside">${n ? `<span class="note">${n} to ${n === 1 ? 'do' : 'dos'}</span>` : ''}${p.archived ? '' : dueHtml(due)}</span></button></div>`;
  }
  function renderProjectList() {
    const active = D.projects.filter(p => !p.archived);
    const archived = D.projects.filter(p => p.archived);
    for (const id of [...ui.sel]) if (!proj(id)) ui.sel.delete(id);
    const n = ui.sel.size;
    $('#projHead').innerHTML = ui.selecting
      ? `<h1>${n ? `${n} selected` : 'Select projects'}</h1>` +
        `<button type="button" class="link" data-act="select-all">${n === D.projects.length && n ? 'Select none' : 'Select all'}</button>` +
        `<button type="button" class="btn ghost" data-act="batch-duplicate"${n ? '' : ' disabled'}>Duplicate</button>` +
        `<button type="button" class="btn ghost" data-act="batch-export"${n ? '' : ' disabled'}>Export</button>` +
        `<button type="button" class="btn ghost" data-act="batch-archive"${n ? '' : ' disabled'}>${n && [...ui.sel].every(id => proj(id).archived) ? 'Reopen' : 'Mark as done'}</button>` +
        `<button type="button" class="btn ghost danger" data-act="batch-delete"${n ? '' : ' disabled'}>Delete</button>` +
        '<button type="button" class="btn" data-act="select-done">Done</button>'
      : '<h1>Projects</h1>' +
        (D.projects.length ? `<div class="seg" role="group" aria-label="Show as">${['list', 'board'].map(v =>
          `<button type="button" data-act="project-view" data-view="${v}" aria-pressed="${projectView() === v}">${icon(v === 'list' ? 'list' : 'kanban')}${v === 'list' ? 'List' : 'Board'}</button>`).join('')}</div>` : '') +
        (D.projects.length && projectView() === 'board' ? `<div class="seg group-by" role="group" aria-label="Group by"><span class="seg-label">Group by</span>${['stage', 'deadline'].map(g =>
          `<button type="button" data-act="board-group" data-group="${g}" aria-pressed="${boardGroup() === g}">${g === 'stage' ? 'Stage' : 'Deadline'}</button>`).join('')}</div>` : '') +
        (D.projects.length && projectView() === 'list' ? `<button type="button" class="btn ghost" data-act="select-start"${readOnly ? ' disabled' : ''}>${icon('square-check-big')}Select</button>` : '') +
        `<button type="button" class="btn ghost" data-act="md-open"${readOnly ? ' disabled' : ''} title="Import project notes saved as Markdown, for example from Notes">${icon('import')}Import</button>` +
        `<button type="button" class="btn" data-act="project-new"${readOnly ? ' disabled' : ''}>${icon('plus')}New project</button>`;
    document.body.classList.toggle('wide', projectView() === 'board' && !ui.selecting && !!active.length);
    if (projectView() === 'board' && !ui.selecting && active.length) {
      $('#projItems').innerHTML = renderBoard() + (archived.length ? `<p class="hint">${archived.length} done ${archived.length === 1 ? 'project isn’t' : 'projects aren’t'} on the board; they’re in the list.</p>` : '');
      return;
    }
    let h = active.length
      ? `<div class="plist" id="projOrder">${active.map(projectRow).join('')}</div>` +
        (active.length > 1 && !ui.selecting && !readOnly ? '<p class="hint list-hint">Drag a project by the dots to change its place. Its number follows its place in the list.</p>' : '')
      : `<p class="empty">${archived.length ? 'All your projects are done.' : 'Keep each project’s contacts, links, schedule, notes, to-dos and website copy in one place. Create one with New project, or bring your project notes over from Notes with Import.'}</p>`;
    if (archived.length) h += `<details class="archived"${ui.selecting || ui.showArchived ? ' open' : ''}><summary>Done (${archived.length})</summary><div class="plist">${archived.map(projectRow).join('')}</div></details>`;
    $('#projItems').innerHTML = h;
  }
  /* ---------- the project board: columns by stage or by deadline ---------- */
  const projectView = () => (D.settings.projectView === 'board' ? 'board' : 'list');
  const boardGroup = () => (D.settings.boardGroup === 'stage' ? 'stage' : 'deadline');
  const stageById = id => D.settings.stages.find(x => x.id === id) || null;
  const stageName = id => { const x = stageById(id) || D.settings.stages[0]; return x ? x.name.trim() || 'Untitled stage' : ''; };
  // The card of the project you last opened stays marked when you come back to the board.
  function boardCard(p) {
    const t = today();
    const due = C.dueLabel(p.fields.deadline, t);
    const who = C.firstLine(p.fields.spoc);
    const next = C.nextPhase(p);
    const n = openTodos(p);
    return `<button type="button" class="card${colorClass(p.color)}${ui.lastCard === p.id ? ' current' : ''}" data-act="open-project" data-pid="${esc(p.id)}" data-card="${esc(p.id)}">` +
      `<span class="card-name"><span class="cdot" aria-hidden="true"></span><span class="pnum">${p.num}</span> ${esc(p.name.trim() || 'Untitled project')}</span>` +
      (who ? `<span class="card-meta">${esc(who)}</span>` : '') +
      (next ? `<span class="card-meta">Next: ${esc(next.text)}</span>` : '') +
      `<span class="card-foot">${dueHtml(due)}${n ? `<span class="note">${n} to ${n === 1 ? 'do' : 'dos'}</span>` : ''}</span></button>`;
  }
  function renderBoard() {
    if (boardGroup() === 'stage') return renderStageBoard();
    const t = today();
    const ranges = C.bucketRanges(t);
    const open = activeProjects();
    const cols = C.BUCKETS.filter(b => b.id !== 'month' || ranges.month)
      .map(b => ({ ...b, items: open.filter(p => C.deadlineBucket(p.fields.deadline, t) === b.id) }))
      .filter(b => b.id !== 'overdue' || b.items.length);
    for (const c of cols) c.items.sort((a, b) => (a.fields.deadline || '9999') < (b.fields.deadline || '9999') ? -1 : (a.fields.deadline || '9999') > (b.fields.deadline || '9999') ? 1 : a.num - b.num);
    const span = id => {
      const r = ranges[id];
      if (!r || id === 'later') return '';
      return r[0] === r[1] ? C.fmtShort(r[0]) : `${C.fmtShort(r[0])} – ${C.fmtShort(r[1])}`;
    };
    return `<div class="board" id="board">${cols.map(c =>
      `<section class="col${c.id === 'overdue' ? ' late' : ''}" data-col="${c.id}" aria-label="${esc(c.name)}">` +
      `<header><h2>${esc(c.name)}</h2><span class="note">${c.items.length || ''}</span><span class="col-span">${esc(span(c.id))}</span></header>` +
      `<div class="col-cards">${c.items.map(boardCard).join('') || '<p class="col-empty">No projects</p>'}</div></section>`).join('')}</div>` +
      (readOnly ? '' : '<p class="hint list-hint">Drag a card to another column to change its deadline: the Friday of the week, the last working day of the month, a date you choose for Later, or none.</p>');
  }
  // Columns of your own: drag a card to change its stage, drag a column by its dots to reorder the stages.
  function renderStageBoard() {
    const open = activeProjects();
    const ro = readOnly ? ' disabled' : '';
    const cols = D.settings.stages.map(st => {
      const items = open.filter(p => C.stageOf(p, D.settings.stages) === st.id);
      const name = st.name.trim() || 'Untitled stage';
      const title = ui.renameStage === st.id && !readOnly
        ? `<input class="stage-name" data-stage-name="${esc(st.id)}" value="${esc(st.name)}" aria-label="Name of the stage" placeholder="Stage name" ${INPUT_ATTRS}>`
        : `<h2>${esc(name)}</h2><span class="note">${items.length || ''}</span>`;
      return `<section class="col stage" data-col="stage:${esc(st.id)}" data-stage-id="${esc(st.id)}" aria-label="${esc(name)}">` +
        `<header>${readOnly ? '' : `<button type="button" class="grip" data-grip aria-label="Move the stage ${esc(name)}" title="Drag to reorder the stages, or use the arrow keys"></button>`}${title}` +
        (readOnly ? '' : `<button type="button" class="icon col-menu" data-act="stage-menu" data-sid="${esc(st.id)}" aria-haspopup="menu" aria-label="Stage options for ${esc(name)}" title="Rename or delete">${icon('ellipsis')}</button>`) +
        `</header><div class="col-cards">${items.map(boardCard).join('') || '<p class="col-empty">No projects</p>'}</div></section>`;
    }).join('');
    return `<div class="board" id="board">${cols}` +
      (readOnly ? '' : `<button type="button" class="col add-stage" data-act="stage-add"${ro}>${icon('plus')}Add stage</button>`) + '</div>' +
      (readOnly ? '' : '<p class="hint list-hint">Drag a card to another column to change its stage. Drag a column by its dots to reorder the stages; ⋯ renames or deletes one.</p>');
  }
  function setStage(p, sid) {
    if (readOnly || C.stageOf(p, D.settings.stages) === sid || !stageById(sid)) return;
    p.stage = sid;
    changed();
    renderProjects();
    toast(`${projectTitle(p)} is now in ${stageName(sid)}`, [{ label: 'Undo', run: () => undoStep(false) }]);
  }
  function addStage() {
    if (readOnly) return;
    const st = { id: uid(), name: '' };
    D.settings.stages.push(st);
    ui.renameStage = st.id;
    changed();
    renderProjectList();
    const el = $(`[data-stage-name="${CSS.escape(st.id)}"]`);
    if (el) el.focus();
  }
  function renameStageDone(el, keep) {
    const st = stageById(el.dataset.stageName);
    ui.renameStage = null;
    if (st && !keep) { el.value = st.name; }
    if (st && !st.name.trim()) { st.name = 'New stage'; changed(); }
    renderProjectList();
  }
  // Deleting a stage never deletes a project: its projects move to the stage you choose.
  const stageDlg = { sid: null };
  async function deleteStage(sid) {
    const st = stageById(sid);
    if (!st || readOnly) return;
    if (D.settings.stages.length < 2) { toast('The board needs at least one stage'); return; }
    const inIt = D.projects.filter(p => C.stageOf(p, D.settings.stages) === sid);
    if (!inIt.length) {
      D.settings.stages = D.settings.stages.filter(x => x.id !== sid);
      changed();
      renderProjectList();
      toast(`Deleted the stage ${st.name.trim() || 'Untitled stage'}`, [{ label: 'Undo', run: () => undoStep(false) }]);
      return;
    }
    stageDlg.sid = sid;
    $('#sd-title').textContent = `Delete the stage ${st.name.trim() || 'Untitled stage'}?`;
    $('#sdBody').textContent = `${inIt.length === 1 ? 'Its project moves' : `Its ${inIt.length} projects move`} to the stage you choose. No project is deleted.`;
    $('#sdTo').innerHTML = D.settings.stages.filter(x => x.id !== sid).map(x => `<option value="${esc(x.id)}">${esc(x.name.trim() || 'Untitled stage')}</option>`).join('');
    $('#stageDlg').showModal();
  }
  function applyDeleteStage() {
    const sid = stageDlg.sid, to = $('#sdTo').value;
    if (!stageById(sid) || !stageById(to) || sid === to) return;
    const name = stageName(sid);
    for (const p of D.projects) if (C.stageOf(p, D.settings.stages) === sid) p.stage = to;
    D.settings.stages = D.settings.stages.filter(x => x.id !== sid);
    $('#stageDlg').close();
    changed();
    renderProjectList();
    toast(`Deleted the stage ${name}; its projects are in ${stageName(to)}`, [{ label: 'Undo', run: () => undoStep(false) }]);
  }
  function moveStage(id, toId, after) {
    if (readOnly || !C.moveById(D.settings.stages, id, toId, after)) return;
    changed();
    renderProjectList();
  }
  // The ⋯ on a column: a small menu with Rename and Delete.
  function openStageMenu(btn) {
    const m = $('#stageMenu');
    if (!m.hidden && m.dataset.sid === btn.dataset.sid) { closeStageMenu(); return; }
    m.dataset.sid = btn.dataset.sid;
    m.hidden = false;
    const r = btn.getBoundingClientRect();
    m.style.top = `${r.bottom + 4}px`;
    m.style.left = `${Math.max(8, Math.min(r.right - m.offsetWidth, window.innerWidth - m.offsetWidth - 8))}px`;
    m.querySelector('button').focus();
  }
  function closeStageMenu() { $('#stageMenu').hidden = true; }

  // Setting a deadline from the board, with an undo in the message.
  const dateDlg = { pid: null };
  function setDeadline(p, date, how) {
    const before = p.fields.deadline || '';
    if ((date || '') === before) return;
    if (date) p.fields.deadline = date; else delete p.fields.deadline;
    changed();
    renderProjects();
    toast(date ? `Deadline of ${projectTitle(p)}: ${C.fmtLong(date)}` : `${projectTitle(p)} has no deadline now`,
      [{ label: 'Undo', run: () => undoStep(false) }].concat(how === 'drop' && date ? [{ label: 'Change', run: () => askDeadline(p, '') }] : []));
  }
  function askDeadline(p, min) {
    dateDlg.pid = p.id;
    $('#dd-title').textContent = `Deadline of ${projectTitle(p)}`;
    $('#ddHint').textContent = min ? `Later means after ${C.fmtLong(C.addDays(min, -1))}.` : '';
    const input = $('#ddDate');
    input.min = min || '';
    input.value = p.fields.deadline && (!min || p.fields.deadline >= min) ? p.fields.deadline : min || today();
    $('#dateDlg').showModal();
    input.focus();
  }
  $('#ddDate').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); actions['date-apply'](); } });
  function dropCard(pid, col) {
    const p = proj(pid);
    if (p && col.startsWith('stage:')) { setStage(p, col.slice(6)); return; }
    if (!p || readOnly || col === 'overdue' || C.deadlineBucket(p.fields.deadline, today()) === col) return;
    if (col === 'none') { setDeadline(p, '', 'drop'); return; }
    if (col === 'later') { askDeadline(p, C.bucketRanges(today()).later[0]); return; }
    const date = C.bucketDate(col, today());
    if (date) setDeadline(p, date, 'drop');
  }
  // Dragging a card: a short move starts the drag, so a click still opens the project.
  (() => {
    let drag = null, swallow = false;
    const box = $('#projItems');
    const clear = () => { for (const el of box.querySelectorAll('.col.drop-into')) el.classList.remove('drop-into'); };
    box.addEventListener('pointerdown', e => {
      const card = e.target.closest('[data-card]');
      if (!card || readOnly || e.button !== 0) return;
      drag = { card, x0: e.clientX, y0: e.clientY, moved: false, to: null, id: e.pointerId };
    });
    box.addEventListener('pointermove', e => {
      if (!drag) return;
      if (!drag.moved) {
        if (Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) < 6) return;
        drag.moved = true;
        try { drag.card.setPointerCapture(drag.id); } catch {}
        drag.card.classList.add('dragging');
        document.body.classList.add('sorting');
      }
      clear();
      const el = document.elementFromPoint(e.clientX, e.clientY);
      const col = el && el.closest('.col');
      const from = drag.card.closest('.col');
      drag.to = col && col !== from && col.dataset.col !== 'overdue' ? col.dataset.col : null;
      if (drag.to) col.classList.add('drop-into');
    });
    const end = apply => {
      if (!drag) return;
      const { card, to, moved } = drag;
      drag = null;
      clear();
      card.classList.remove('dragging');
      document.body.classList.remove('sorting');
      // The click that ends a drag isn't an "open the project". Some engines send none, so don't wait for the next one.
      if (moved) { swallow = true; setTimeout(() => { swallow = false; }, 0); }
      if (apply && moved && to) dropCard(card.dataset.card, to);
    };
    box.addEventListener('pointerup', () => end(true));
    box.addEventListener('pointercancel', () => end(false));
    // After a drag, the click that follows isn't an "open the project".
    box.addEventListener('click', e => { if (swallow) { swallow = false; e.stopPropagation(); e.preventDefault(); } }, true);
  })();

  $('#projItems').addEventListener('toggle', e => { if (e.target.matches('details.archived')) ui.showArchived = e.target.open; }, true);
  sortable($('#projItems'), {
    accept: (a, t) => t.dataset.sortKind === 'project' && !!t.closest('#projOrder'),
    drop: (a, t, where) => { moveProject(a.dataset.sortId, t.dataset.sortId, where === 'after'); refocusGrip($('#projItems'), a.dataset.sortId); },
    step: (el, dir) => {
      const open = activeProjects();
      const i = open.findIndex(p => p.id === el.dataset.sortId);
      const to = open[i + dir];
      if (!to) return;
      moveProject(el.dataset.sortId, to.id, dir > 0);
      refocusGrip($('#projItems'), el.dataset.sortId);
    }
  });

  sortable($('#projItems'), {
    item: '[data-stage-id]', axis: 'x',
    accept: (a, t) => t.matches('[data-stage-id]'),
    drop: (a, t, where) => { moveStage(a.dataset.stageId, t.dataset.stageId, where === 'after'); refocusStageGrip(a.dataset.stageId); },
    step: (el, dir) => {
      const st = D.settings.stages;
      const i = st.findIndex(x => x.id === el.dataset.stageId);
      if (!st[i + dir]) return;
      moveStage(el.dataset.stageId, st[i + dir].id, dir > 0);
      refocusStageGrip(el.dataset.stageId);
    }
  });
  function refocusStageGrip(id) {
    const g = $(`[data-stage-id="${CSS.escape(id)}"] [data-grip]`);
    if (g) g.focus({ preventScroll: true });
  }
  $('#projItems').addEventListener('input', e => {
    const st = e.target.dataset && e.target.dataset.stageName && stageById(e.target.dataset.stageName);
    if (!st || readOnly) return;
    st.name = e.target.value;
    changed();
  });
  $('#projItems').addEventListener('keydown', e => {
    if (!e.target.dataset || !e.target.dataset.stageName) return;
    if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); e.target.blur(); }
  });
  $('#projItems').addEventListener('focusout', e => { if (e.target.dataset && e.target.dataset.stageName) renameStageDone(e.target, true); });

  function newProject(base) {
    const p = base || {
      id: uid(), num: C.nextNumber(D.projects), name: '', archived: false, lang: D.settings.me.lang,
      fields: {}, schedule: C.scheduleFrom(D.settings.defaultSchedule, uid), todos: [], copy: normalizeCopy(null)
    };
    if (!p.copy) p.copy = normalizeCopy(null);
    if (!COLORS[p.color] || base) p.color = freeColor(D.projects, p);
    // New projects start in the first stage, and with no emails (a duplicate doesn't copy them).
    p.stage = D.settings.stages[0] ? D.settings.stages[0].id : '';
    p.emails = [];
    const firstArchived = D.projects.findIndex(x => x.archived);
    D.projects.splice(firstArchived < 0 ? D.projects.length : firstArchived, 0, p);
    C.renumberProjects(D.projects);
    return p;
  }
  function deleteProjects(ids) {
    D.projects = D.projects.filter(p => !ids.includes(p.id));
    C.renumberProjects(D.projects);
    for (const id of ids) ui.sel.delete(id);
    for (const k of Object.keys(D.drafts)) if (ids.some(id => k.endsWith(`|${id}`))) delete D.drafts[k];
  }
  // Moves a project before or after another, or one place up or down; numbers follow.
  function moveProject(id, toId, after) {
    if (readOnly || !C.moveById(D.projects, id, toId, after)) return;
    C.renumberProjects(D.projects);
    changed();
    renderProjectList();
  }

  /* ---------- project sheet ---------- */
  function renderSheetSub() {
    const p = proj(ui.project);
    if (!p) return;
    const t = today();
    const due = C.dueLabel(p.fields.deadline, t);
    const next = C.nextPhase(p);
    const bits = [];
    if (p.archived) bits.push('<span class="note">Done</span>');
    bits.push(due ? dueHtml(due) : '<span class="note">No deadline</span>');
    if (next) bits.push(`<span class="note">Next: ${esc(next.text)}${next.date ? `, ${esc(C.fmtShort(next.date))}` : ''}</span>`);
    $('#pSub').innerHTML = bits.join('');
    const n = openTodos(p);
    $('#pTodoCount').textContent = n ? `${n} open` : '';
    const sched = (p.schedule || []).filter(x => x.text.trim());
    const doneN = sched.filter(x => x.done).length;
    $('#pSchedCount').textContent = sched.length ? `${doneN} of ${sched.length} done` : '';
  }
  // A date that can be left empty: "No deadline" until one is chosen, with a way to remove it again.
  function dateField(key, value, emptyLabel, label) {
    const ro = readOnly ? ' disabled' : '';
    if (value || ui.dateEdit === key) {
      return `<input type="date" data-date="${esc(key)}" value="${esc(value || '')}" aria-label="${esc(label)}"${readOnly ? ' readonly' : ''}>` +
        (value ? `<button type="button" class="link clear-date" data-act="clear-date" data-key="${esc(key)}" title="Remove the date"${ro}>Remove</button>` : '');
    }
    return `<button type="button" class="link set-date" data-act="set-date" data-key="${esc(key)}"${ro}>${esc(emptyLabel)}</button>`;
  }
  function renderSheet(p) {
    const dot = $('#pColor');
    dot.className = `pdot${colorClass(p.color)}`;
    dot.disabled = !!readOnly;
    dot.setAttribute('aria-label', `Colour of this project: ${COLORS[p.color] || 'none'}`);
    const name = $('#pName');
    if (document.activeElement !== name) name.value = p.name;
    name.readOnly = !!readOnly;
    const num = $('#pNum');
    if (document.activeElement !== num) num.value = p.num;
    num.readOnly = !!readOnly || p.archived;
    num.title = p.archived ? 'Done projects keep their last number' : 'Place in the project list: type another number to move it there';
    $('#archBtn').textContent = p.archived ? 'Reopen' : 'Mark as done';
    for (const b of document.querySelectorAll('#projSheet .crumbs .link')) b.disabled = !!readOnly && b.dataset.act !== 'project-mail';
    const tab = ['project', 'copy', 'emails'].includes(ui.sheetTab) ? ui.sheetTab : 'project';
    for (const t of ['project', 'copy', 'emails']) $('#st-' + t).setAttribute('aria-selected', String(tab === t));
    const toSend = p.emails.filter(e => !e.sent).length;
    $('#st-emails').textContent = toSend ? `Emails (${toSend})` : 'Emails';
    $('#sheetProject').hidden = tab !== 'project';
    $('#sheetCopy').hidden = tab !== 'copy';
    $('#sheetEmails').hidden = tab !== 'emails';
    if (tab === 'copy') { renderSheetSub(); renderCopy(p); return; }
    if (tab === 'emails') { renderSheetSub(); renderProjectEmails(p); return; }
    projTodosOL.render();
    renderSchedule(p);
    $('#pFields').innerHTML = `<div class="pf"><label for="pf-stage">Stage</label><div class="pv"><select id="pf-stage" data-pstage${readOnly ? ' disabled' : ''}>` +
      D.settings.stages.map(x => `<option value="${esc(x.id)}"${C.stageOf(p, D.settings.stages) === x.id ? ' selected' : ''}>${esc(x.name.trim() || 'Untitled stage')}</option>`).join('') +
      '</select></div></div>' + C.PROJECT_FIELDS.map(f => {
      const v = p.fields[f.key] || '';
      const id = `pf-${f.key}`;
      const common = `id="${id}" data-pfield="${f.key}" ${INPUT_ATTRS}${readOnly ? ' readonly' : ''}`;
      let ctl;
      if (f.type === 'date') ctl = dateField('deadline', v, 'No deadline. Set one', f.label);
      else if (f.long) ctl = `<textarea ${common} rows="1" placeholder="${esc(f.hint || `Add ${f.label.toLowerCase()}`)}">${esc(v)}</textarea>`;
      else ctl = `<input ${common} value="${esc(v)}" placeholder="${esc(f.hint || '')}">`;
      const extra = f.long || f.type === 'date' ? '' :
        `<button type="button" class="link open" data-act="open-link" data-key="${f.key}"${C.linkOf(v) ? '' : ' hidden'}>Open</button>`;
      const links = f.key === 'competitors' ? `<div class="plinks" id="pLinks-${f.key}">${lineLinks(v)}</div>` : '';
      return `<div class="pf${f.long ? ' long' : ''}"><label for="${id}">${esc(f.label)}</label><div class="pv${links ? ' stacked' : ''}">${ctl}${extra}${links}</div></div>`;
    }).join('') +
      `<div class="pf"><label for="pf-lang">Email language</label><div class="pv"><select id="pf-lang" data-plang${readOnly ? ' disabled' : ''}>` +
      C.LANGS.map(l => `<option value="${l}"${p.lang === l ? ' selected' : ''}>${esc(C.langName(l))}</option>`).join('') + '</select></div></div>';
    for (const ta of document.querySelectorAll('#pFields textarea')) grow(ta);
    renderSheetSub();
    focusDateEdit();
  }
  // Websites in a list of lines (one competitor per line), as buttons that open them.
  function lineLinks(v) {
    return String(v || '').split('\n').map(l => {
      const words = l.trim().split(/\s+/);
      const url = words.map(w => C.linkOf(w.replace(/^[(<]+|[)>.,;]+$/g, ''))).find(Boolean);
      if (!url) return '';
      const host = url.replace(/^https?:\/\//i, '').replace(/^www\./i, '').replace(/\/$/, '');
      return `<button type="button" class="link chip-link" data-act="open-url" data-url="${esc(url)}" title="Open ${esc(url)}">${icon('external-link')}${esc(host.length > 40 ? `${host.slice(0, 40)}…` : host)}</button>`;
    }).join('');
  }
  // Phases move like the lines of the plan: by their dots, or with Option and the arrows in the name.
  function renderSchedule(p) {
    const ro = readOnly ? ' disabled' : '';
    $('#pSchedule').innerHTML = (p.schedule || []).map((x, k) =>
      `<div class="phase${x.done ? ' done' : ''}" data-phase="${esc(x.id)}" data-sort-id="${esc(x.id)}" data-sort-kind="phase">` +
      (readOnly ? '<span class="grip-space"></span>' : `<button type="button" class="grip" data-grip aria-label="Move phase ${k + 1}" title="Drag to reorder, or use the arrow keys"></button>`) +
      `<span class="pstep">${k + 1}</span>` +
      `<button type="button" class="chk" data-act="phase-toggle" aria-pressed="${x.done}" aria-label="${x.done ? 'Mark not done' : 'Mark done'}"${ro}></button>` +
      `<input class="txt" data-phase-text value="${esc(x.text)}" aria-label="Phase ${k + 1}" placeholder="Phase name" ${INPUT_ATTRS}${readOnly ? ' readonly' : ''}>` +
      `<span class="pdate">${dateField(`phase:${x.id}`, x.date, 'No date', `Date for phase ${k + 1}`)}</span>` +
      `<button type="button" class="link remove" data-act="phase-remove" title="Remove this phase"${ro}>Remove</button></div>`
    ).join('') + (readOnly ? '' : '<button type="button" class="link add-phase" data-act="phase-add">Add a phase</button>');
  }
  function movePhase(p, id, toId, after, focusText) {
    if (readOnly || !C.moveById(p.schedule, id, toId, after)) return;
    changed();
    renderSchedule(p);
    renderSheetSub();
    const row = $(`.phase[data-phase="${CSS.escape(id)}"]`);
    if (!row) return;
    if (focusText) { const t = row.querySelector('input.txt'); t.focus(); t.setSelectionRange(focusText.pos, focusText.pos); }
    else refocusGrip($('#pSchedule'), id);
  }
  sortable($('#pSchedule'), {
    accept: (a, t) => t.dataset.sortKind === 'phase',
    drop: (a, t, where) => { const p = proj(ui.project); if (p) movePhase(p, a.dataset.sortId, t.dataset.sortId, where === 'after'); },
    step: (el, dir) => {
      const p = proj(ui.project);
      if (!p) return;
      const i = p.schedule.findIndex(x => x.id === el.dataset.sortId);
      if (p.schedule[i + dir]) movePhase(p, el.dataset.sortId, p.schedule[i + dir].id, dir > 0);
    }
  });
  function focusDateEdit() {
    if (!ui.dateEdit) return;
    const el = $(`#projSheet input[data-date="${CSS.escape(ui.dateEdit)}"]`);
    if (!el) return;
    el.focus();
    try { el.showPicker(); } catch {}
  }
  function setDate(p, key, value) {
    if (key === 'deadline') { if (value) p.fields.deadline = value; else delete p.fields.deadline; }
    else {
      const x = p.schedule.find(y => `phase:${y.id}` === key);
      if (x) x.date = value || '';
    }
    changed();
  }
  function grow(ta) { ta.style.height = 'auto'; ta.style.height = `${ta.scrollHeight + 2}px`; }

  $('#view-projects').addEventListener('input', e => {
    const p = proj(ui.project);
    if (!p || readOnly) return;
    const el = e.target;
    if (el.id === 'pName') { p.name = el.value; changed(); return; }
    if (el.id === 'pNum') return;
    if (el.hasAttribute('data-phase-text')) {
      const x = p.schedule.find(y => y.id === el.closest('.phase').dataset.phase);
      if (x) { x.text = el.value; changed(); renderSheetSub(); }
      return;
    }
    if (el.dataset.date) { if (el.value) { setDate(p, el.dataset.date, el.value); renderSheetSub(); } return; }
    const k = el.dataset.pfield;
    if (!k) return;
    if (el.value) p.fields[k] = el.value; else delete p.fields[k];
    changed();
    if (el.tagName === 'TEXTAREA') grow(el);
    const open = el.parentElement.querySelector('.open');
    if (open) open.hidden = !C.linkOf(el.value);
    const links = $(`#pLinks-${k}`);
    if (links) links.innerHTML = lineLinks(el.value);
  });
  // The number on a sheet is its place in the list: type another one to move the project there.
  $('#pNum').addEventListener('change', e => {
    const p = proj(ui.project);
    if (!p || readOnly) return;
    const n = parseInt(e.target.value, 10);
    if (p.archived || !(n > 0)) { e.target.value = p.num; return; }
    C.moveProjectTo(D.projects, p.id, n);
    e.target.value = p.num;
    changed();
    toast(`Now #${p.num} in the list`);
  });
  $('#pNum').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); } });
  $('#pFields').addEventListener('change', e => {
    const p = proj(ui.project);
    if (!p || readOnly) return;
    if (e.target.hasAttribute('data-pstage')) {
      if (!stageById(e.target.value)) return;
      p.stage = e.target.value;
      changed();
      toast(`Now in ${stageName(p.stage)}`);
      return;
    }
    if (!e.target.hasAttribute('data-plang')) return;
    p.lang = okLang(e.target.value);
    changed();
  });
  $('#view-projects').addEventListener('focusout', e => {
    const el = e.target;
    const p = proj(ui.project);
    if (el.id === 'pNum' && p) { el.value = p.num; return; }
    if (!el.dataset || !el.dataset.date || !p) return;
    // Leaving an empty date puts the "No date" button back.
    setTimeout(() => {
      if (document.activeElement && document.activeElement.closest('.pv, .pdate') === el.closest('.pv, .pdate')) return;
      if (ui.dateEdit === el.dataset.date) { ui.dateEdit = null; if (!el.value) renderSheet(p); }
    }, 150);
  });
  $('#view-projects').addEventListener('keydown', e => {
    if (e.target.hasAttribute('data-phase-text') && e.altKey && !e.metaKey && !e.ctrlKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault();
      const p = proj(ui.project);
      if (!p || readOnly) return;
      const id = e.target.closest('.phase').dataset.phase;
      const i = p.schedule.findIndex(y => y.id === id), dir = e.key === 'ArrowUp' ? -1 : 1;
      if (p.schedule[i + dir]) movePhase(p, id, p.schedule[i + dir].id, dir > 0, { pos: e.target.selectionStart || 0 });
      return;
    }
    if (e.key !== 'Enter' || !e.target.hasAttribute('data-phase-text') || e.isComposing) return;
    e.preventDefault();
    const p = proj(ui.project);
    if (!p || readOnly) return;
    const k = p.schedule.findIndex(y => y.id === e.target.closest('.phase').dataset.phase);
    const x = { id: uid(), text: '', date: '', done: false };
    p.schedule.splice(k + 1, 0, x);
    changed();
    renderSchedule(p);
    $(`.phase[data-phase="${x.id}"] input`).focus();
  });

  function renderWeekDeadlines() {
    const el = $('#weekDeadlines');
    const mon = week(), sun = C.addDays(mon, 6);
    const items = [];
    for (const p of D.projects) {
      if (p.archived) continue;
      if (p.fields.deadline >= mon && p.fields.deadline <= sun) items.push({ p, date: p.fields.deadline, what: 'deadline' });
      for (const x of p.schedule || []) if (!x.done && x.text.trim() && x.date >= mon && x.date <= sun) items.push({ p, date: x.date, what: x.text.trim() });
    }
    items.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    el.hidden = !items.length;
    el.innerHTML = items.length ? '<span>This week:</span>' + items.map(x =>
      `<button type="button" class="link" data-act="open-project" data-pid="${esc(x.p.id)}">${esc(x.p.name.trim() || `#${x.p.num}`)} ${esc(x.what)}, ${esc(C.fmtShort(x.date))}</button>`).join('') : '';
  }

  /* ---------- projects as Markdown files ---------- */
  async function exportProjects(list) {
    if (!list.length) return;
    try {
      const where = list.length === 1
        ? await Backend.saveText(C.fileNameFor(list[0]), C.projectToMarkdown(list[0]))
        : await Backend.saveTexts(list.map(p => ({ name: C.fileNameFor(p), content: C.projectToMarkdown(p) })));
      if (where) toast(list.length === 1 ? `Exported to ${where}` : `Exported ${list.length} projects to ${where}`);
    } catch (e) { toast(`Couldn’t export: ${e}`); }
  }

  const mdImport = { files: [], parsed: [] };
  function openMdImport() {
    if (readOnly) return;
    mdImport.files = [];
    $('#miText').value = '';
    $('#miFiles').textContent = '';
    renderMdPreview();
    $('#mdImport').showModal();
  }
  function matchFor(x) {
    return D.projects.find(p => x.name && nameEq(p.name, x.name)) || (x.num ? D.projects.find(p => p.num === x.num && !x.name) : null) || null;
  }
  function renderMdPreview() {
    const sources = mdImport.files.slice();
    const pasted = $('#miText').value.trim();
    if (pasted) sources.push({ name: 'Pasted note', text: pasted });
    mdImport.parsed = sources.map(src => {
      const x = C.parseProjectMarkdown(src.text, uid);
      if (!x.name) x.name = src.name.replace(/\.(md|markdown|txt)$/i, '').replace(/^#?\d+\s+/, '').trim();
      return x;
    }).filter(x => x.name || Object.keys(x.fields).length || x.todos.length);
    const rows = mdImport.parsed.map(x => {
      const m = matchFor(x);
      const bits = [x.todos.length && `${x.todos.length} to-do${x.todos.length === 1 ? '' : 's'}`,
        x.schedule && x.schedule.length && `${x.schedule.length} phase${x.schedule.length === 1 ? '' : 's'}`,
        Object.keys(x.fields).length && `${Object.keys(x.fields).length} detail${Object.keys(x.fields).length === 1 ? '' : 's'}`].filter(Boolean);
      return `<li><b>${esc(x.num ? `#${x.num} ` : '')}${esc(x.name || 'Untitled project')}</b> <span class="note">${esc(bits.join(', ') || 'nothing recognised yet')}${m ? `; matches ${esc(projectTitle(m))}` : ''}</span></li>`;
    });
    const matches = mdImport.parsed.filter(matchFor).length;
    $('#miPreview').innerHTML = rows.length
      ? `<ul class="mi-list">${rows.join('')}</ul>` + (matches ? `<fieldset class="mi-mode"><legend>${matches === 1 ? 'One of these is' : `${matches} of these are`} already in your projects</legend>` +
        '<label><input type="radio" name="miMode" value="update" checked> Update them: add what the note has, keep everything else</label>' +
        '<label><input type="radio" name="miMode" value="new"> Add them as new projects</label></fieldset>' : '')
      : '';
    $('#miGo').disabled = !rows.length;
    $('#miGo').textContent = rows.length > 1 ? `Import ${rows.length} projects` : 'Import';
  }
  function mergeProject(p, x) {
    for (const [k, v] of Object.entries(x.fields)) {
      if (k === 'notes' && p.fields.notes && !p.fields.notes.includes(v)) p.fields.notes = `${p.fields.notes}\n\n${v}`;
      else p.fields[k] = v;
    }
    for (const t of x.todos) {
      const have = p.todos.find(y => y.text.trim().toLowerCase() === t.text.trim().toLowerCase());
      if (have) { if (t.done && !have.done) have.done = true; } else p.todos.push(t);
    }
    for (const ph of x.schedule || []) {
      const have = p.schedule.find(y => y.text.trim().toLowerCase() === ph.text.trim().toLowerCase());
      if (have) { if (ph.date) have.date = ph.date; if (ph.done) have.done = true; } else p.schedule.push(ph);
    }
  }
  function importParsed() {
    const mode = ($('input[name="miMode"]:checked') || {}).value || 'new';
    let added = 0, updated = 0;
    const touched = [];
    for (const x of mdImport.parsed) {
      const m = mode === 'update' ? matchFor(x) : null;
      if (m) { mergeProject(m, x); updated++; touched.push(m); continue; }
      const p = newProject({
        id: uid(), num: 0, name: x.name, archived: false,
        lang: (C.parseLanguages(x.fields.languages || '').find(l => C.LANGS.includes(l))) || D.settings.me.lang,
        fields: x.fields, schedule: x.schedule || C.scheduleFrom(D.settings.defaultSchedule, uid),
        todos: C.normalize(x.todos, 1), copy: normalizeCopy(null)
      });
      touched.push(p);
      added++;
    }
    changed();
    $('#mdImport').close();
    if (touched.length === 1) setView('projects', { project: touched[0].id }); else render();
    toast([added && `Added ${added} ${added === 1 ? 'project' : 'projects'}`, updated && `updated ${updated}`].filter(Boolean).join(', ').replace(/^u/, 'U'));
  }
  $('#miText').addEventListener('input', renderMdPreview);
  $('#mdFiles').addEventListener('change', async e => {
    const files = [...(e.target.files || [])];
    e.target.value = '';
    for (const f of files) {
      if (f.size > 2e6) { toast(`${f.name} is too large to be a note`); continue; }
      mdImport.files.push({ name: f.name, text: await f.text() });
    }
    $('#miFiles').textContent = mdImport.files.length ? mdImport.files.map(f => f.name).join(', ') : '';
    renderMdPreview();
  });

  /* ---------- website copy ---------- */
  const copyLangs = p => {
    const langs = C.parseLanguages(p.fields.languages || '');
    for (const pg of p.copy.pages) for (const b of pg.blocks) for (const [l, v] of Object.entries(b.text)) if (v.trim() && !langs.includes(l)) langs.push(l);
    return langs.length ? langs : [p.lang];
  };
  function copyLang(p) {
    const langs = copyLangs(p);
    if (!langs.includes(ui.copyLang)) ui.copyLang = langs[0];
    return ui.copyLang;
  }
  const pageWritten = (pg, l) => pg.blocks.filter(b => (b.text[l] || '').trim()).length;
  const pageById = (p, id) => p.copy.pages.find(x => x.id === id) || null;
  function counter(b, l) {
    const n = (b.text[l] || '').trim().length;
    const k = C.kindOf(b.kind);
    if (k.limit) return `<span class="count${n > k.limit ? ' over' : ''}">${n}/${k.limit}</span>`;
    return n ? `<span class="count">${n}</span>` : '';
  }
  function renderCopy(p) {
    const box = $('#sheetCopy');
    const langs = copyLangs(p), lang = copyLang(p);
    const ro = readOnly ? ' readonly' : '';
    const dis = readOnly ? ' disabled' : '';
    const fromField = C.parseLanguages(p.fields.languages || '').length > 0;
    const b = p.copy.brief;
    const sitemapNew = C.sitemapPages(p.fields.sitemap).filter(n => !p.copy.pages.some(pg => pg.name.trim().toLowerCase() === n.toLowerCase()));
    let h = '<div class="copy-top">' +
      (langs.length > 1 ? `<div class="seg" role="group" aria-label="Language">${langs.map(l => `<button type="button" data-act="copy-lang" data-lang="${l}" aria-pressed="${l === lang}" title="${esc(C.langName(l))}">${l.toUpperCase()}</button>`).join('')}</div>` : `<span class="note">Writing in ${esc(C.langName(lang))}</span>`) +
      '<span class="grow"></span>' +
      (p.copy.pages.length ? `<button type="button" class="link" data-act="copy-export" data-scope="lang">Export ${lang.toUpperCase()}</button>` +
        (langs.length > 1 ? '<button type="button" class="link" data-act="copy-export" data-scope="all">Export all languages</button>' : '') : '') +
      '</div>' +
      `<p class="hint">${fromField ? 'Languages come from Languages involved, in Details.' : 'To write in several languages, list them under Languages involved, in Details, for example ES, EN, FR.'}</p>`;
    h += `<details class="brief"${ui.briefOpen || !Object.keys(b).length ? ' open' : ''}><summary>Brief <span class="note">${Object.keys(b).length ? `${Object.keys(b).length} of ${C.BRIEF_FIELDS.length} filled` : 'used for every draft'}</span></summary>` +
      ((p.fields.goal || '').trim() ? `<div class="ef"><span>Goal, from Details</span><p class="ro">${esc(p.fields.goal.trim())}</p></div>` : '') +
      C.BRIEF_FIELDS.map(f => `<label class="ef">${esc(f.label)}<textarea data-brief="${f.key}" rows="1" placeholder="${esc(f.hint)}" ${PROSE_ATTRS}${ro}>${esc(b[f.key] || '')}</textarea></label>`).join('') +
      '</details>';
    if (!p.copy.pages.length) {
      h += `<div class="empty"><p>Write the copy for each page of the site here: headlines, body text, calls to action, and SEO titles and descriptions with their character limits. Draft or translate a page with ${esc(assistantName())}, paste the answer back, and export the copy as Markdown for the designer or the client.</p>` +
        `<div class="actions">${sitemapNew.length ? `<button type="button" class="btn" data-act="pages-from-sitemap"${dis}>Add ${sitemapNew.length} ${sitemapNew.length === 1 ? 'page' : 'pages'} from the sitemap</button>` : ''}` +
        `<button type="button" class="btn ${sitemapNew.length ? 'ghost' : ''}" data-act="page-add"${dis}>Add a page</button></div></div>`;
      box.innerHTML = h;
      growAll(box);
      return;
    }
    h += p.copy.pages.map((pg, k) => {
      const open = ui.openPages.has(pg.id);
      const n = pageWritten(pg, lang);
      const other = langs.find(l => l !== lang && pageWritten(pg, l));
      const head = `<div class="page-head"><button type="button" class="page-toggle" data-act="page-toggle" aria-expanded="${open}">` +
        `<span class="caret" aria-hidden="true"></span><span class="page-title">${esc(pg.name.trim() || 'Untitled page')}</span></button>` +
        `<span class="note">${n} of ${pg.blocks.length} written</span></div>`;
      if (!open) return `<section class="page" data-page="${esc(pg.id)}">${head}</section>`;
      const blocks = pg.blocks.map(bk => `<div class="blk" data-block="${esc(bk.id)}">` +
        `<div class="blk-head"><input class="blk-label" data-blk-label value="${esc(bk.label)}" aria-label="Block name" ${INPUT_ATTRS}${ro}>` +
        `<select data-blk-kind aria-label="Kind of text"${dis}>${C.COPY_KINDS.map(x => `<option value="${x.key}"${x.key === bk.kind ? ' selected' : ''}>${esc(x.label)}</option>`).join('')}</select>` +
        `<span class="grow"></span>${counter(bk, lang)}<button type="button" class="link remove" data-act="block-remove"${dis}>Remove</button></div>` +
        `<textarea data-blk-text rows="1" lang="${lang}" placeholder="${esc(C.kindOf(bk.kind).hint || '')}" ${PROSE_ATTRS}${ro}>${esc(bk.text[lang] || '')}</textarea></div>`).join('');
      return `<section class="page open" data-page="${esc(pg.id)}">${head}` +
        `<label class="ef">Page name<input data-page-name value="${esc(pg.name)}" ${INPUT_ATTRS}${ro}></label>` +
        `<div class="actions page-actions">` +
        (other && !n ? `<button type="button" class="btn" data-act="copy-draft" data-from="${other}"${dis}>Translate from ${other.toUpperCase()} with ${esc(assistantName())}</button>` :
          `<button type="button" class="btn" data-act="copy-draft"${dis}>${n ? 'Improve' : 'Draft'} with ${esc(assistantName())}</button>`) +
        `<button type="button" class="btn ghost" data-act="copy-paste"${dis}>Paste the answer</button>` +
        `<button type="button" class="btn ghost" data-act="copy-page-text"${n ? '' : ' disabled'}>Copy page</button>` +
        `<span class="grow"></span><button type="button" class="link danger" data-act="page-remove"${dis}>Remove page</button></div>` +
        `<div class="blocks">${blocks}</div>` +
        `<button type="button" class="link add-phase" data-act="block-add"${dis}>Add a block</button></section>`;
    }).join('');
    h += `<div class="actions">${sitemapNew.length ? `<button type="button" class="btn ghost" data-act="pages-from-sitemap"${dis}>Add ${sitemapNew.length} ${sitemapNew.length === 1 ? 'page' : 'pages'} from the sitemap</button>` : ''}` +
      `<button type="button" class="btn ghost" data-act="page-add"${dis}>Add a page</button></div>`;
    box.innerHTML = h;
    growAll(box);
  }
  const growAll = el => { for (const ta of el.querySelectorAll('textarea')) grow(ta); };
  const copyCtx = el => {
    const p = proj(ui.project);
    const pg = p && el.closest('[data-page]') && pageById(p, el.closest('[data-page]').dataset.page);
    const bk = pg && el.closest('[data-block]') && pg.blocks.find(x => x.id === el.closest('[data-block]').dataset.block);
    return { p, pg, bk };
  };
  $('#sheetCopy').addEventListener('input', e => {
    const el = e.target;
    const { p, pg, bk } = copyCtx(el);
    if (!p || readOnly) return;
    if (el.tagName === 'TEXTAREA') grow(el);
    if (el.dataset.brief) { if (el.value) p.copy.brief[el.dataset.brief] = el.value; else delete p.copy.brief[el.dataset.brief]; }
    else if (el.hasAttribute('data-page-name') && pg) { pg.name = el.value; el.closest('.page').querySelector('.page-title').textContent = el.value.trim() || 'Untitled page'; }
    else if (el.hasAttribute('data-blk-label') && bk) bk.label = el.value;
    else if (el.hasAttribute('data-blk-text') && bk) {
      const l = copyLang(p);
      if (el.value) bk.text[l] = el.value; else delete bk.text[l];
      const head = el.closest('.blk').querySelector('.blk-head');
      const old = head.querySelector('.count');
      const html = counter(bk, l);
      if (old) old.outerHTML = html || '<span hidden></span>'; else if (html) head.querySelector('.remove').insertAdjacentHTML('beforebegin', html);
      el.closest('.page').querySelector('.page-head .note').textContent = `${pageWritten(pg, l)} of ${pg.blocks.length} written`;
    } else return;
    changed();
  });
  $('#sheetCopy').addEventListener('change', e => {
    if (!e.target.hasAttribute('data-blk-kind')) return;
    const { p, bk } = copyCtx(e.target);
    if (!bk || readOnly) return;
    const before = C.kindOf(bk.kind).label;
    bk.kind = C.kindOf(e.target.value).key;
    if (!bk.label.trim() || bk.label === before) bk.label = C.kindOf(bk.kind).label;
    changed();
    renderCopy(p);
  });
  $('#sheetCopy').addEventListener('toggle', e => { if (e.target.matches('details.brief')) ui.briefOpen = e.target.open; }, true);

  const paste = { page: null, lang: null };
  function openPaste(p, pg) {
    paste.page = pg.id;
    paste.lang = copyLang(p);
    $('#pd-title').textContent = `Paste the answer for ${pg.name.trim() || 'this page'}`;
    $('#pdHint').textContent = `Copy ${assistantName()}’s whole answer and paste it here. Each part under a [label] fills the block with that name, in ${C.langName(paste.lang)}; new labels become new blocks.`;
    $('#pdText').value = '';
    $('#pdPreview').textContent = '';
    $('#pdGo').disabled = true;
    $('#pasteDlg').showModal();
    $('#pdText').focus();
  }
  $('#pdText').addEventListener('input', () => {
    const parts = C.parseCopyAnswer($('#pdText').value);
    $('#pdGo').disabled = !parts.length;
    $('#pdPreview').textContent = parts.length ? `Found ${parts.length} ${parts.length === 1 ? 'part' : 'parts'}: ${parts.map(x => x.label).join(', ')}.` : ($('#pdText').value.trim() ? 'No [labels] found. Ask for the answer in the labelled format, or paste each part by hand.' : '');
  });

  /* ---------- mail ---------- */
  const tplById = id => D.templates.find(t => t.id === id) || null;
  const catById = id => D.templateCats.find(c => c.id === id) || null;
  const sameStarter = x => D.templates.find(t => t.name.trim().toLowerCase() === x.name.toLowerCase());
  const tplLangs = t => C.LANGS.filter(l => t[l] && (t[l].subject.trim() || t[l].body.trim()));
  const LANG = C.LANG_NAMES;
  // What the list shows under a name: the first subject written, or else the first line of the email.
  function tplSummary(t) {
    const langs = tplLangs(t);
    const withSubject = langs.find(l => t[l].subject.trim());
    if (withSubject) return C.plainMail(t[withSubject].subject).trim();
    const line = langs.length ? C.firstLine(C.plainMail(t[langs[0]].body)) : '';
    return line ? `No subject yet: “${line.length > 60 ? `${line.slice(0, 60)}…` : line}”` : 'Nothing written yet';
  }

  /* An email for a project is kept with the project, in its Emails tab: to send, then sent. It starts when you
     first fill in or change something. Without a project, what you fill in is a draft per template, as before. */
  const draftKey = () => `${ui.mail.tpl}|-`;
  const EMPTY_DRAFT = { to: '', toTouched: false, fields: {}, text: {} };
  const emailOf = (pid, eid) => { const p = proj(pid); return p && eid ? p.emails.find(e => e.id === eid) || null : null; };
  const curEmail = () => emailOf(ui.mail.project, ui.mail.email);
  const draft = () => curEmail() || (proj(ui.mail.project) ? EMPTY_DRAFT : D.drafts[draftKey()] || EMPTY_DRAFT);
  // The email you were writing from this template for this project, if there's one still to send.
  const latestDraft = (p, tid) => (p && tid ? p.emails.filter(e => !e.sent && e.tpl === tid).sort((a, b) => b.at - a.at)[0] || null : null);
  function draftForWrite() {
    const cur = curEmail();
    if (cur) { cur.at = Date.now(); return cur; }
    const p = proj(ui.mail.project), t = tplById(ui.mail.tpl);
    if (p && t) {
      const e = normalizeEmail({ id: uid(), tpl: t.id, name: t.name, lang: mailLang(t), created: Date.now() });
      p.emails.unshift(e);
      ui.mail.email = e.id;
      return e;
    }
    const k = draftKey();
    if (!D.drafts[k]) D.drafts[k] = { at: Date.now(), to: '', toTouched: false, fields: {}, text: {} };
    D.drafts[k].at = Date.now();
    return D.drafts[k];
  }
  const draftUsed = d => d && (d.toTouched || Object.keys(d.fields).length || Object.keys(d.text).length);
  function tidyDrafts() { for (const [k, d] of Object.entries(D.drafts)) if (!draftUsed(d)) delete D.drafts[k]; }

  function renderMail() {
    if (ui.mail.project && !proj(ui.mail.project)) ui.mail.project = '';
    if (ui.mail.email && !curEmail()) ui.mail.email = null;
    const t = tplById(ui.mail.tpl);
    if (!t) { ui.mail.tpl = null; ui.mail.editing = false; }
    const open = !!(t || curEmail());
    $('#mailList').hidden = open;
    $('#mailCompose').hidden = !open;
    renderBackLabels();
    if (open) renderCompose(t); else renderTemplateList();
  }

  // Templates grouped by category, in the order you set by dragging. Uncategorised ones come first.
  function tplGroups() {
    const groups = [{ id: '', name: 'Uncategorised', fixed: true }].concat(D.templateCats);
    return groups.map(g => ({ ...g, cat: g.fixed ? null : g, items: D.templates.filter(t => (t.cat || '') === g.id) }));
  }
  function templateRow(t) {
    const langs = tplLangs(t);
    const grip = readOnly ? '<span class="grip-space"></span>' : `<button type="button" class="grip" data-grip aria-label="Move ${esc(t.name.trim() || 'this template')}" title="Drag to reorder or to another category, or use the arrow keys"></button>`;
    return `<div class="srow" data-sort-id="${esc(t.id)}" data-sort-kind="tpl">${grip}` +
      `<button type="button" class="prow" data-act="tpl-open" data-tid="${esc(t.id)}">` +
      `<span class="pmain"><span class="pname">${esc(t.name.trim() || 'Untitled template')}</span>` +
      `<span class="pmeta">${esc(tplSummary(t))}</span></span>` +
      `<span class="pside">${C.LANGS.map(l => `<span class="lang${langs.includes(l) ? '' : ' off'}" title="${langs.includes(l) ? '' : 'Not written in '}${LANG[l]}">${l.toUpperCase()}</span>`).join('')}</span></button></div>`;
  }
  function renderMailFor() {
    const p = proj(ui.mail.project);
    const el = $('#mailFor');
    el.hidden = !p;
    if (!p) return;
    el.innerHTML = `<span>For ${esc(projectTitle(p))}: choose a template, or write a blank email. It’s kept in the project’s emails.</span>` +
      `<button type="button" class="btn ghost small" data-act="email-blank"${readOnly ? ' disabled' : ''}>${icon('mail-plus')}Blank email</button>` +
      '<button type="button" class="link" data-act="mail-for-clear" title="Write without a project">No project</button>';
  }
  function renderTemplateList() {
    renderMailFor();
    $('[data-act="tpl-new"]').disabled = !!readOnly;
    $('[data-act="cat-new"]').disabled = !!readOnly;
    $('[data-act="cat-new"]').hidden = !D.templates.length && !D.templateCats.length;
    if (!D.templates.length && !D.templateCats.length) {
      $('#tplItems').innerHTML = '<div class="empty"><p>Save the emails you send again and again, in English, Spanish, French or Italian. Write the parts that change in {{double braces}}: project details such as {{first_name}} or {{deadline}} fill in from the project, and anything else becomes a blank to fill in.</p>' +
        `<div class="actions"><button type="button" class="btn" data-act="tpl-new"${readOnly ? ' disabled' : ''}>Browse suggestions</button></div></div>`;
      return;
    }
    const ro = readOnly ? ' disabled' : '';
    const groups = tplGroups();
    const flat = !D.templateCats.length;
    let h = '<div class="plist tpl-list">';
    for (const g of groups) {
      if (flat) { h += g.items.map(templateRow).join(''); continue; }
      if (g.fixed && !g.items.length) {
        h += `<div class="srow cat-zone fixed" data-sort-id="" data-sort-kind="cat"><span class="grip-space"></span><span class="cat-name quiet">Uncategorised</span><span class="note">Drag a template here to take it out of its category</span></div>`;
        continue;
      }
      const c = g.cat;
      const open = g.fixed || !c.collapsed;
      const name = !g.fixed && ui.renameCat === c.id
        ? `<input class="cat-rename" data-cat-rename value="${esc(c.name)}" aria-label="Category name" ${INPUT_ATTRS}>`
        : `<button type="button" class="cat-toggle" data-act="cat-toggle"${g.fixed ? ' disabled' : ''} aria-expanded="${open}">${g.fixed ? '' : '<span class="caret" aria-hidden="true"></span>'}<span class="cat-name">${esc(g.fixed ? 'Uncategorised' : (c.name.trim() || 'Untitled category'))}</span></button>`;
      const grip = g.fixed || readOnly ? '<span class="grip-space"></span>' : `<button type="button" class="grip" data-grip aria-label="Move the ${esc(c.name.trim() || 'untitled')} category" title="Drag to reorder categories"></button>`;
      h += `<div class="srow cat-head${g.fixed ? ' fixed' : ''}" data-sort-id="${esc(g.id)}" data-sort-kind="cat">${grip}${name}` +
        `<span class="note">${g.items.length || ''}</span>` +
        (g.fixed ? '' : `<span class="cat-actions"><button type="button" class="link" data-act="cat-rename"${ro}>Rename</button><button type="button" class="link danger" data-act="cat-delete"${ro}>Delete</button></span>`) + '</div>';
      if (!open) continue;
      h += g.items.length ? g.items.map(templateRow).join('')
        : `<div class="srow cat-zone" data-sort-id="${esc(g.id)}" data-sort-kind="zone"><span class="grip-space"></span><span class="note">Drag templates here</span></div>`;
    }
    h += '</div>';
    if (!readOnly && D.templates.length > 1) h += `<p class="hint list-hint">Drag a template by the dots to reorder it${flat ? '' : ' or move it to another category'}. ${flat ? 'With New category, you can group them.' : ''}</p>`;
    $('#tplItems').innerHTML = h;
    const input = $('#tplItems [data-cat-rename]');
    if (input) { input.focus(); input.select(); }
  }
  function moveTemplateTo(id, target, after) {
    if (readOnly || !C.moveTemplate(D.templates, id, target, after)) return;
    changed();
    renderTemplateList();
    refocusGrip($('#tplItems'), id);
  }
  // Arrow keys on a template's grip: one place up or down, crossing into the next category at the ends.
  function stepTemplate(id, dir) {
    const groups = tplGroups().filter(g => g.fixed || !g.cat.collapsed);
    const gi = groups.findIndex(g => g.items.some(t => t.id === id));
    if (gi < 0) return;
    const items = groups[gi].items, i = items.findIndex(t => t.id === id), next = items[i + dir];
    if (next) { moveTemplateTo(id, { tpl: next.id }, dir > 0); return; }
    const other = groups[gi + dir];
    if (!other || !D.templateCats.length) return;
    if (dir < 0 && other.items.length) moveTemplateTo(id, { tpl: other.items[other.items.length - 1].id }, true);
    else moveTemplateTo(id, { cat: other.id }, false);
  }
  sortable($('#tplItems'), {
    accept: (a, t) => (a.dataset.sortKind === 'cat' ? t.dataset.sortKind === 'cat' && t.dataset.sortId !== '' : true),
    into: (a, t) => a.dataset.sortKind === 'tpl' && t.dataset.sortKind !== 'tpl',
    drop: (a, t, where) => {
      if (a.dataset.sortKind === 'cat') {
        if (C.moveById(D.templateCats, a.dataset.sortId, t.dataset.sortId, where === 'after')) { changed(); renderTemplateList(); refocusGrip($('#tplItems'), a.dataset.sortId); }
        return;
      }
      if (t.dataset.sortKind === 'tpl') moveTemplateTo(a.dataset.sortId, { tpl: t.dataset.sortId }, where === 'after');
      else {
        const c = catById(t.dataset.sortId);
        moveTemplateTo(a.dataset.sortId, { cat: t.dataset.sortId }, false);
        if (c && c.collapsed) toast(`Moved to ${c.name.trim() || 'the category'}`);
      }
    },
    step: (el, dir) => {
      if (el.dataset.sortKind === 'tpl') { stepTemplate(el.dataset.sortId, dir); return; }
      const i = D.templateCats.findIndex(c => c.id === el.dataset.sortId), to = D.templateCats[i + dir];
      if (to && C.moveById(D.templateCats, el.dataset.sortId, to.id, dir > 0)) { changed(); renderTemplateList(); refocusGrip($('#tplItems'), el.dataset.sortId); }
    }
  });
  $('#tplItems').addEventListener('input', e => {
    if (!e.target.hasAttribute('data-cat-rename') || readOnly) return;
    const c = catById(ui.renameCat);
    if (c) { c.name = e.target.value; changed(); }
  });
  $('#tplItems').addEventListener('keydown', e => {
    if (!e.target.hasAttribute('data-cat-rename')) return;
    if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); e.target.blur(); }
  });
  $('#tplItems').addEventListener('focusout', e => {
    if (!e.target.hasAttribute('data-cat-rename')) return;
    const c = catById(ui.renameCat);
    if (c && !c.name.trim()) { c.name = 'Untitled category'; changed(); }
    ui.renameCat = null;
    setTimeout(renderTemplateList, 0);
  });

  /* the suggestion picker behind New template */
  const pickTpl = { key: 'blank', lang: 'en' };
  function openTemplatePicker() {
    if (readOnly) return;
    pickTpl.key = 'blank';
    pickTpl.lang = D.settings.me.lang;
    renderTemplatePicker();
    $('#tplPick').showModal();
    const first = $('#tpList [aria-selected="true"]');
    if (first) first.focus();
  }
  function starterState(x) {
    const t = sameStarter(x);
    if (!t) return 'new';
    return C.LANGS.every(l => tplLangs(t).includes(l)) ? 'have' : 'partial';
  }
  function renderTemplatePicker() {
    const item = (key, name, about, badge) => `<button type="button" role="option" class="tp-item" data-tp="${esc(key)}" aria-selected="${pickTpl.key === key}">` +
      `<span class="tp-name">${esc(name)}${badge ? `<span class="tp-badge">${esc(badge)}</span>` : ''}</span><span class="tp-about">${esc(about)}</span></button>`;
    let h = item('blank', 'Blank template', 'Start from an empty page and write it yourself.', '');
    for (const cat of C.TEMPLATE_CATEGORIES) {
      const list = C.STARTER_TEMPLATES.filter(x => x.cat === cat);
      h += `<p class="tp-cat">${esc(cat)}</p>` + list.map(x => {
        const st = starterState(x);
        return item(x.name, x.name, x.about, st === 'have' ? 'Added' : st === 'partial' ? 'Some languages missing' : '');
      }).join('');
    }
    $('#tpList').innerHTML = h;
    const x = C.STARTER_TEMPLATES.find(y => y.name === pickTpl.key);
    const go = $('#tpUse');
    if (!x) {
      $('#tpPreview').innerHTML = '<p class="hint">A blank template in Uncategorised. Write it in one language or several, with the parts that change in {{double braces}}.</p>';
      go.textContent = 'Create a blank template';
      return;
    }
    const lang = pickTpl.lang;
    const st = starterState(x);
    $('#tpPreview').innerHTML = `<div class="seg" role="group" aria-label="Language">${C.LANGS.map(l => `<button type="button" data-tp-lang="${l}" aria-pressed="${l === lang}">${l.toUpperCase()}</button>`).join('')}</div>` +
      `<p class="psubj">${richHtml(x[lang].subject, {}, true)}</p><div class="pbody">${richHtml(x[lang].body, {})}</div>`;
    go.textContent = st === 'have' ? 'Open my copy' : st === 'partial' ? 'Add the missing languages' : `Add to ${x.cat}`;
  }
  $('#tpList').addEventListener('click', e => {
    const b = e.target.closest('[data-tp]');
    if (!b) return;
    pickTpl.key = b.dataset.tp;
    renderTemplatePicker();
    $(`#tpList [data-tp="${CSS.escape(pickTpl.key)}"]`).focus();
  });
  $('#tpList').addEventListener('dblclick', e => { if (e.target.closest('[data-tp]')) useTemplatePick(); });
  $('#tpList').addEventListener('keydown', e => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'Enter') return;
    e.preventDefault();
    if (e.key === 'Enter') { useTemplatePick(); return; }
    const items = [...$('#tpList').querySelectorAll('[data-tp]')];
    const i = items.findIndex(b => b.dataset.tp === pickTpl.key);
    const next = items[Math.max(0, Math.min(items.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))];
    pickTpl.key = next.dataset.tp;
    renderTemplatePicker();
    $(`#tpList [data-tp="${CSS.escape(pickTpl.key)}"]`).focus();
  });
  $('#tpPreview').addEventListener('click', e => {
    const b = e.target.closest('[data-tp-lang]');
    if (b) { pickTpl.lang = b.dataset.tpLang; renderTemplatePicker(); }
  });
  function categoryNamed(name) {
    let c = D.templateCats.find(x => x.name.trim().toLowerCase() === name.toLowerCase());
    if (!c) { c = { id: uid(), name }; D.templateCats.push(c); }
    return c;
  }
  function useTemplatePick() {
    if (readOnly) return;
    const x = C.STARTER_TEMPLATES.find(y => y.name === pickTpl.key);
    $('#tplPick').close();
    if (!x) {
      const t = { id: uid(), name: '', cat: '', ...Object.fromEntries(C.LANGS.map(l => [l, { subject: '', body: '' }])) };
      D.templates.unshift(t);
      changed();
      openTemplate(t.id);
      ui.mail.editing = true;
      ui.mail.lang = D.settings.me.lang;
      renderMail();
      $('[data-tpl="name"]').focus();
      return;
    }
    let t = sameStarter(x);
    if (t) {
      const missing = C.LANGS.filter(l => !tplLangs(t).includes(l));
      for (const l of missing) t[l] = { ...x[l] };
      if (missing.length) { changed(); toast(`Added ${missing.map(l => LANG[l]).join(', ')}`); }
    } else {
      const c = categoryNamed(x.cat);
      t = { id: uid(), name: x.name, cat: c.id, ...Object.fromEntries(C.LANGS.map(l => [l, { ...x[l] }])) };
      const first = D.templates.findIndex(y => y.cat === c.id);
      D.templates.splice(first < 0 ? D.templates.length : first, 0, t);
      c.collapsed = false;
      changed();
      toast(`Added to ${c.name}`);
    }
    ui.mail.lang = pickTpl.lang;
    openTemplate(t.id);
    ui.mail.lang = pickTpl.lang;
    renderMail();
  }

  function openTemplate(id, projectId) {
    const m = ui.mail;
    m.tpl = id; m.editing = false; m.lang = null;
    if (projectId !== undefined) m.project = projectId;
    if (m.project && !proj(m.project)) m.project = '';
    const d = latestDraft(proj(m.project), id);
    m.email = d ? d.id : null;
    if (d) m.lang = d.lang;
    renderMail();
    window.scrollTo(0, 0);
  }
  // An email of a project's, from its Emails tab: to keep writing it, or to see it as it was sent.
  function openEmail(pid, eid) {
    const e = emailOf(pid, eid);
    if (!e) return;
    const m = ui.mail;
    m.project = pid; m.email = eid; m.tpl = tplById(e.tpl) ? e.tpl : null; m.editing = false; m.lang = e.lang;
    setView('mail');
  }
  function mailLang(t) {
    const m = ui.mail, p = proj(m.project);
    if (!t) { const e = curEmail(); return e ? e.lang : (m.lang || D.settings.me.lang); }
    const langs = tplLangs(t);
    if (m.lang && (langs.includes(m.lang) || m.editing)) return m.lang;
    const want = (p && p.lang) || D.settings.me.lang;
    m.lang = langs.includes(want) || !langs.length ? want : langs[0];
    return m.lang;
  }
  function mailValues(t) {
    const lang = mailLang(t);
    const v = C.autoValues(proj(ui.mail.project), D.settings.me, lang, today());
    for (const [k, x] of Object.entries(draft().fields)) if (x && x.trim()) v[k] = x;
    return v;
  }
  const langSeg = (lang, langs, editing) => `<div class="seg" role="group" aria-label="Language">${C.LANGS.map(l =>
    `<button type="button" data-act="mail-lang" data-lang="${l}" aria-pressed="${lang === l}"${!editing && !langs.includes(l) ? ` disabled title="Not written in ${LANG[l]} yet"` : ''}>${LANG[l]}</button>`).join('')}</div>`;

  // Text with placeholders and [links], as HTML: links underlined, blanks still to fill marked.
  function richHtml(s, values, plain) {
    const filled = parts => parts.map(x => (x.blank ? `<mark class="blank">${esc(C.humanize(x.blank))}</mark>` : esc(x.text))).join('');
    if (plain) return filled(C.fillParts(C.plainMail(s), values)) || '<span class="note">No subject</span>';
    return C.linkParts(s).map(x => {
      if (!x.link) return filled(C.fillParts(x.text, values));
      const url = C.fill(x.url, values);
      const ok = C.linkHref(url);
      const tip = ok ? ok.replace(/^mailto:/i, '') : C.placeholders(x.url).length ? `Fill in ${C.placeholders(x.url).map(C.humanize).join(', ')}` : 'Not a web or email address';
      return `<a class="mlink${ok ? '' : ' broken'}" title="${esc(tip)}">${filled(C.fillParts(x.label, values))}</a>`;
    }).join('');
  }
  const hasLinks = s => C.linkParts(s).some(x => x.link) || /https?:\/\//i.test(s);

  function renderCompose(t) {
    const m = ui.mail;
    const btn = $('#tplEditBtn');
    const em = curEmail();
    btn.textContent = m.editing ? 'Done editing' : 'Edit template';
    btn.disabled = !!readOnly;
    btn.hidden = !t || !!(em && em.sent);
    if (m.editing && t) { renderEditor(t); return; }
    if (em && em.sent) { renderSent(em); return; }
    if (!t) { renderOwnEmail(em); return; }
    const langs = tplLangs(t);
    const box = $('#composeBody');
    if (!langs.length) {
      box.innerHTML = `<h1 class="ctitle">${esc(t.name.trim() || 'Untitled template')}</h1><p class="empty">This template is empty. Choose Edit template to write it in English, Spanish, French or Italian.</p>`;
      return;
    }
    const lang = mailLang(t);
    const c = t[lang];
    const p = proj(m.project);
    const d = draft();
    const own = d.text[lang];
    const auto = C.autoValues(p, D.settings.me, lang, today());
    const names = C.placeholders(c.subject + '\n' + c.body);
    const blanks = names.filter(n => !auto[n]);
    const filled = names.filter(n => auto[n]);
    const to = d.toTouched ? d.to : auto.spoc_email || '';
    const projOptions = activeProjects().concat(p && p.archived ? [p] : [])
      .map(x => `<option value="${esc(x.id)}"${x.id === m.project ? ' selected' : ''}>${esc(projectTitle(x))}</option>`).join('');
    let h =
      `<h1 class="ctitle">${esc(t.name.trim() || 'Untitled template')}</h1>` +
      '<div class="cgrid">' +
      `<label class="ef">Project<select data-mail="project"${em ? ' disabled title="This email is kept with its project. To write it for another project, choose Duplicate."' : ''}><option value="">No project</option>${projOptions}</select></label>` +
      `<div class="ef"><span>Language</span>${langSeg(lang, langs, false)}</div>` +
      `<label class="ef wide">To<input data-mail="to" type="email" value="${esc(to)}" placeholder="name@company.com" ${INPUT_ATTRS}${readOnly ? ' readonly' : ''}></label>` +
      '</div>';
    if (own) {
      h += '<div class="own"><p class="hint">You’re changing this email directly, so the template and its blanks no longer apply to it. Your changes are kept until you clear them.</p>' +
        `<label class="ef wide">Subject<input data-mtext="subject" value="${esc(own.subject)}" lang="${lang}" ${PROSE_ATTRS}${readOnly ? ' readonly' : ''}></label>` +
        `<label class="ef wide">Email<textarea data-mtext="body" rows="10" lang="${lang}" ${PROSE_ATTRS}${readOnly ? ' readonly' : ''}>${esc(own.body)}</textarea></label>` +
        `<div class="chips"><button type="button" class="chip" data-act="link-open"${readOnly ? ' disabled' : ''} title="Add a link (${MOD}K)">${icon('link')}Link…</button>` +
        '<span class="hint">Select some text first to turn it into a link.</span></div></div>';
    } else {
      if (blanks.length) h += `<div class="blanks"><h2>Fill in</h2>${blanks.map(n => {
        const v = esc(d.fields[n] || '');
        const ctl = C.isLongBlank(n)
          ? `<textarea data-mfield="${esc(n)}" rows="3" lang="${lang}" ${PROSE_ATTRS}${readOnly ? ' readonly' : ''}>${v}</textarea>`
          : `<input data-mfield="${esc(n)}" value="${v}" lang="${lang}" ${PROSE_ATTRS}${readOnly ? ' readonly' : ''}>`;
        return `<label class="ef${C.isLongBlank(n) ? ' wide' : ''}">${esc(C.humanize(n))}${ctl}</label>`;
      }).join('')}</div>`;
      if (filled.length) h += `<p class="hint">Filled in from ${p ? esc(p.name.trim() || 'the project') : 'your details'}: ${filled.map(n => esc(/^[A-Z]{2,}/.test(C.humanize(n)) ? C.humanize(n) : C.humanize(n).toLowerCase())).join(', ')}.</p>`;
      h += '<div class="preview" aria-live="polite"><p class="psubj" id="pvSubject"></p><div class="pbody" id="pvBody"></div></div>';
    }
    const raw = own ? own.body : c.body;
    h += mailActions(!!p) +
      '<div class="draft-bar">' +
      (own ? `<button type="button" class="link" data-act="mail-unedit"${readOnly ? ' disabled' : ''}>Back to the template’s text</button>`
        : `<button type="button" class="link" data-act="mail-edittext"${readOnly ? ' disabled' : ''}>Change the text of this email</button>`) +
      `<span class="note" id="draftNote"></span>` +
      `<button type="button" class="link${p ? ' danger' : ''}" data-act="mail-clear" id="draftClear"${readOnly ? ' disabled' : ''}>${p ? 'Delete email' : 'Clear'}</button></div>` +
      (hasLinks(raw) ? '<p class="hint">Copy email keeps the links clickable when you paste. Open in mail app writes them as text with the address in brackets.</p>' : '');
    box.innerHTML = h;
    for (const ta of box.querySelectorAll('textarea')) grow(ta);
    renderPreview(t);
  }
  function mailActions(forProject) {
    return `<div class="actions"><button type="button" class="btn" data-act="mail-copy" data-what="body">${icon('copy')}Copy email</button>` +
      '<button type="button" class="btn ghost" data-act="mail-copy" data-what="subject">Copy subject</button>' +
      `<button type="button" class="btn ghost" data-act="mail-open">${icon('send')}Open in mail app</button>` +
      `<button type="button" class="btn ghost" data-act="mail-review" title="Opens ${esc(assistantName())} with a request to check the language">${icon('sparkles')}Review with ${esc(assistantName())}</button>` +
      (forProject ? `<button type="button" class="btn ghost" data-act="mail-sent"${readOnly ? ' disabled' : ''} title="Keep it in the project’s emails as sent, as it is now">${icon('mail-check')}Mark as sent</button>` : '') +
      '<span class="missing" id="mailMissing"></span></div>';
  }
  // A blank email, or one whose template was deleted: its own subject and text, kept with the project.
  function renderOwnEmail(em) {
    const box = $('#composeBody');
    const p = proj(ui.mail.project);
    if (!em || !p) { box.innerHTML = ''; return; }
    const lang = em.lang;
    const own = em.text[lang] || { subject: '', body: '' };
    const ro = readOnly ? ' readonly' : '';
    const to = em.toTouched ? em.to : C.autoValues(p, D.settings.me, lang, today()).spoc_email || '';
    box.innerHTML =
      `<h1 class="ctitle">${esc(em.name.trim() || (em.tpl ? 'Email' : 'Blank email'))}</h1>` +
      `<p class="hint">For ${esc(projectTitle(p))}${em.tpl ? '. Its template was deleted, so this email keeps its own text.' : '.'}</p>` +
      '<div class="cgrid">' +
      `<label class="ef wide">To<input data-mail="to" type="email" value="${esc(to)}" placeholder="name@company.com" ${INPUT_ATTRS}${ro}></label></div>` +
      `<label class="ef wide">Subject<input data-mtext="subject" value="${esc(own.subject)}" lang="${lang}" ${PROSE_ATTRS}${ro}></label>` +
      `<label class="ef wide">Email<textarea data-mtext="body" rows="10" lang="${lang}" ${PROSE_ATTRS}${ro}>${esc(own.body)}</textarea></label>` +
      `<div class="chips"><button type="button" class="chip" data-act="link-open"${readOnly ? ' disabled' : ''} title="Add a link (${MOD}K)">${icon('link')}Link…</button>` +
      '<span class="hint">Select some text first to turn it into a link.</span></div>' +
      mailActions(true) +
      `<div class="draft-bar"><span class="note" id="draftNote"></span><button type="button" class="link danger" data-act="mail-clear" id="draftClear"${readOnly ? ' disabled' : ''}>Delete email</button></div>`;
    for (const ta of box.querySelectorAll('textarea')) grow(ta);
    renderPreview(null);
  }
  // An email marked as sent stays as it went. Duplicate starts a new one from it.
  function renderSent(em) {
    const p = proj(ui.mail.project);
    const x = em.sent;
    const tname = (tplById(em.tpl) || {}).name || em.name;
    const when = new Date(x.at);
    const meta = [`Sent ${C.fmtLong(C.ymd(when), C.ymd(when).slice(0, 4) !== today().slice(0, 4))}`, x.to && `to ${x.to}`].filter(Boolean).join(' ');
    const ro = readOnly ? ' disabled' : '';
    $('#composeBody').innerHTML =
      `<h1 class="ctitle">${esc(x.subject || 'No subject')}</h1>` +
      `<p class="sent-meta">${icon('mail-check')}<span>${esc(meta)}</span><span class="note">${esc([p && projectTitle(p), tname ? `from ${tname}` : 'blank email', LANG[em.lang]].filter(Boolean).join(', '))}</span></p>` +
      `<div class="preview sent"><p class="psubj">${esc(x.subject || 'No subject')}</p><div class="pbody">${richHtml(x.raw, {})}</div></div>` +
      `<div class="actions"><button type="button" class="btn ghost" data-act="mail-copy" data-what="body">${icon('copy')}Copy email</button>` +
      '<button type="button" class="btn ghost" data-act="mail-copy" data-what="subject">Copy subject</button>' +
      `<button type="button" class="btn" data-act="email-duplicate"${ro}>${icon('files')}Duplicate</button><span class="grow"></span>` +
      `<button type="button" class="link" data-act="email-unsend"${ro}>Mark as not sent</button>` +
      `<button type="button" class="link danger" data-act="mail-clear"${ro}>Delete email</button></div>`;
  }
  function renderDraftNote() {
    const p = proj(ui.mail.project);
    const em = curEmail();
    if (p) {
      $('#draftNote').textContent = em ? `In the emails of ${projectTitle(p)}, to send` : `Kept in the emails of ${projectTitle(p)} once you fill in or change something`;
      $('#draftClear').hidden = !em;
      return;
    }
    const used = draftUsed(D.drafts[draftKey()]);
    $('#draftNote').textContent = used ? 'Kept for when there’s no project' : '';
    $('#draftClear').hidden = !used;
  }
  function renderPreview(t) {
    const own = draft().text[mailLang(t)];
    const e = currentEmail();
    if (!own && t) {
      const c = t[mailLang(t)], v = mailValues(t);
      $('#pvSubject').innerHTML = richHtml(c.subject, v, true);
      $('#pvBody').innerHTML = richHtml(c.body, v);
    }
    $('#mailMissing').textContent = e.blanks ? `${e.blanks} ${e.blanks === 1 ? 'blank' : 'blanks'} left` : '';
    renderDraftNote();
  }

  let lastTplField = null;
  function renderEditor(t) {
    const lang = mailLang(t);
    const c = t[lang];
    const ro = readOnly ? ' readonly' : '';
    const chips = ['first_name', 'contact', 'project', 'deadline', 'db', 'website', 'task_link', 'version', 'ba', 'date', 'my_name', 'signature'];
    $('#composeBody').innerHTML =
      '<div class="cgrid">' +
      `<label class="ef">Template name<input data-tpl="name" value="${esc(t.name)}" placeholder="For example Weekly status" ${INPUT_ATTRS}${ro}></label>` +
      `<label class="ef">Category<select data-tpl-cat${readOnly ? ' disabled' : ''}><option value="">Uncategorised</option>${D.templateCats.map(x =>
        `<option value="${esc(x.id)}"${x.id === t.cat ? ' selected' : ''}>${esc(x.name.trim() || 'Untitled category')}</option>`).join('')}</select></label></div>` +
      `<div class="ef"><span>Language</span>${langSeg(lang, tplLangs(t), true)}</div>` +
      `<label class="ef wide">Subject<input data-tpl="subject" value="${esc(c.subject)}" lang="${lang}" ${PROSE_ATTRS}${ro}></label>` +
      `<label class="ef wide">Email<textarea data-tpl="body" rows="10" lang="${lang}" ${PROSE_ATTRS}${ro}>${esc(c.body)}</textarea></label>` +
      `<div class="chips" aria-label="Insert a project detail"><button type="button" class="chip link-chip" data-act="link-open"${readOnly ? ' disabled' : ''} title="Add a link (${MOD}K)">${icon('link')}Link…</button><span class="hint">Insert:</span>${chips.map(n =>
        `<button type="button" class="chip" data-act="tpl-insert" data-name="${n}"${readOnly ? ' disabled' : ''}>${esc(C.humanize(n))}</button>`).join('')}</div>` +
      '<p class="hint">Project details fill in by themselves. Anything else you write in {{double braces}}, like {{next_steps}}, becomes a blank to fill in when you use the template. A link is written [text](address); select some text and choose Link to add one. The address can be a detail too, like {{task_link}}.</p>' +
      `<div class="actions"><button type="button" class="btn" data-act="tpl-edit">Done editing</button>` +
      `<button type="button" class="btn ghost" data-act="tpl-review"${(c.subject + c.body).trim() ? '' : ' disabled'}>Review with ${esc(assistantName())}</button><span class="grow"></span><button type="button" class="link danger" data-act="tpl-delete"${readOnly ? ' disabled' : ''}>Delete template</button></div>`;
    lastTplField = null;
    const body = $('#composeBody textarea');
    if (body) grow(body);
  }

  $('#view-mail').addEventListener('focusin', e => { if (e.target.matches('[data-tpl="subject"], [data-tpl="body"], [data-mtext]')) lastTplField = e.target; });
  $('#view-mail').addEventListener('input', e => {
    const t = tplById(ui.mail.tpl);
    if (!t || readOnly) return;
    const el = e.target;
    if (el.dataset.tpl) {
      if (el.dataset.tpl === 'name') t.name = el.value;
      else t[mailLang(t)][el.dataset.tpl] = el.value;
      if (el.tagName === 'TEXTAREA') grow(el);
      changed();
      return;
    }
    if (el.dataset.mfield) {
      const d = draftForWrite();
      if (el.value) d.fields[el.dataset.mfield] = el.value; else delete d.fields[el.dataset.mfield];
      if (el.tagName === 'TEXTAREA') grow(el);
      changed();
      renderPreview(t);
      return;
    }
    if (el.dataset.mtext) {
      const d = draftForWrite();
      const own = d.text[mailLang(t)] || (d.text[mailLang(t)] = { subject: '', body: '' });
      own[el.dataset.mtext] = el.value;
      if (el.tagName === 'TEXTAREA') grow(el);
      changed();
      renderPreview(t);
      return;
    }
    if (el.dataset.mail === 'to') { const d = draftForWrite(); d.to = el.value; d.toTouched = true; changed(); renderDraftNote(); }
  });
  // A blank email has no template: its text is edited here.
  $('#view-mail').addEventListener('input', e => {
    if (tplById(ui.mail.tpl) || readOnly) return;
    const em = curEmail();
    const el = e.target;
    if (!em || em.sent) return;
    em.at = Date.now();
    if (el.dataset.mtext) {
      const own = em.text[em.lang] || (em.text[em.lang] = { subject: '', body: '' });
      own[el.dataset.mtext] = el.value;
      if (el.tagName === 'TEXTAREA') grow(el);
      changed();
      return;
    }
    if (el.dataset.mail === 'to') { em.to = el.value; em.toTouched = true; changed(); }
  });
  $('#view-mail').addEventListener('change', e => {
    const t = tplById(ui.mail.tpl);
    if (e.target.hasAttribute('data-tpl-cat')) {
      if (!t || readOnly) return;
      t.cat = catById(e.target.value) ? e.target.value : '';
      changed();
      return;
    }
    if (e.target.dataset.mail !== 'project') return;
    tidyDrafts();
    ui.mail.project = e.target.value;
    ui.mail.lang = null;
    const d = latestDraft(proj(ui.mail.project), ui.mail.tpl);
    ui.mail.email = d ? d.id : null;
    if (d) ui.mail.lang = d.lang;
    renderMail();
  });
  $('#view-mail').addEventListener('keydown', e => {
    if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k' && e.target.matches('[data-tpl="body"], [data-mtext="body"]')) {
      e.preventDefault();
      openLinkDialog(e.target);
    }
  });

  function insertPlaceholder(name) {
    const t = tplById(ui.mail.tpl);
    const el = lastTplField && document.contains(lastTplField) ? lastTplField : $('[data-tpl="body"]');
    if (!t || !el || readOnly) return;
    const token = `{{${name}}}`;
    const a = el.selectionStart ?? el.value.length, b = el.selectionEnd ?? a;
    el.value = el.value.slice(0, a) + token + el.value.slice(b);
    el.focus();
    el.setSelectionRange(a + token.length, a + token.length);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }

  /* links: [text](address) in the email text, added or changed with a small dialog */
  const linkEdit = { el: null, start: 0, end: 0, existing: false };
  function openLinkDialog(el) {
    el = el && el.matches && el.matches('textarea') ? el : (lastTplField && document.contains(lastTplField) && lastTplField.tagName === 'TEXTAREA' ? lastTplField : $('#composeBody textarea'));
    if (!el || readOnly) return;
    const a = el.selectionStart ?? el.value.length, b = el.selectionEnd ?? a;
    const hit = C.linkAt(el.value, a);
    Object.assign(linkEdit, hit && b <= hit.end ? { el, start: hit.start, end: hit.end, existing: true } : { el, start: a, end: b, existing: false });
    $('#ldText').value = hit && linkEdit.existing ? hit.label : el.value.slice(a, b).replace(/\n/g, ' ');
    $('#ldUrl').value = hit && linkEdit.existing ? hit.url : '';
    $('#ld-title').textContent = linkEdit.existing ? 'Change the link' : 'Add a link';
    $('#ldGo').textContent = linkEdit.existing ? 'Save link' : 'Add link';
    $('#ldRemove').hidden = !linkEdit.existing;
    checkLinkDialog();
    $('#linkDlg').showModal();
    ($('#ldText').value ? $('#ldUrl') : $('#ldText')).focus();
  }
  function linkAddress() {
    const u = $('#ldUrl').value.trim();
    if (/^\{\{\s*[\w.-]+\s*\}\}$/.test(u)) return u.replace(/\s+/g, '');
    const href = C.linkHref(u);
    return href ? (href.startsWith('mailto:') && !/^mailto:/i.test(u) ? u : href) : '';
  }
  function checkLinkDialog() {
    const u = $('#ldUrl').value.trim();
    const ok = linkAddress();
    $('#ldHint').textContent = !u ? 'A web address, an email address, or a project detail such as {{task_link}} or {{website}}.'
      : ok ? (ok.startsWith('{{') ? `Filled in from the project when you use the template.` : `Opens ${ok.replace(/^mailto:/i, 'a new email to ')}`) : 'That isn’t a web or email address.';
    $('#ldGo').disabled = !ok;
  }
  $('#ldUrl').addEventListener('input', checkLinkDialog);
  function applyLink(remove) {
    const { el, start, end } = linkEdit;
    if (!el || !document.contains(el)) { $('#linkDlg').close(); return; }
    const url = linkAddress();
    if (!remove && !url) return;
    const label = $('#ldText').value.trim();
    const text = remove ? label : C.linkMarkup(label || url.replace(/^mailto:/i, ''), url);
    el.value = el.value.slice(0, start) + text + el.value.slice(end);
    $('#linkDlg').close();
    el.focus();
    el.setSelectionRange(start + text.length, start + text.length);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }

  // The email as it will be sent: from your own changes when you made some, otherwise from the template.
  function currentEmail() {
    const em = curEmail();
    if (em && em.sent) return { subject: em.sent.subject, body: em.sent.body, raw: em.sent.raw, blanks: 0 };
    const t = tplById(ui.mail.tpl);
    const lang = mailLang(t);
    const own = draft().text[lang];
    if (!own && !t) return { subject: '', body: '', raw: '', blanks: 0 };
    const c = own || t[lang], v = mailValues(t);
    const subject = own ? own.subject : C.fill(c.subject, v);
    const body = own ? own.body : C.fill(c.body, v);
    return { subject: C.plainMail(subject), body: C.plainMail(body), raw: body, blanks: C.placeholders(subject + '\n' + body).length };
  }
  function mailTo() {
    const em = curEmail();
    if (em && em.sent) return em.sent.to;
    const t = tplById(ui.mail.tpl);
    const d = draft();
    return d.toTouched ? d.to : C.autoValues(proj(ui.mail.project), D.settings.me, mailLang(t), today()).spoc_email || '';
  }
  // Marking as sent keeps the email as it is now, with the date. Nothing is sent by the app.
  function markSent() {
    const p = proj(ui.mail.project);
    if (!p || readOnly) return;
    const before = curEmail();
    if (before && before.sent) return;
    const e = currentEmail();
    const to = mailTo().trim();
    const em = draftForWrite();
    if (!em || em.sent) return;
    em.lang = mailLang(tplById(ui.mail.tpl));
    em.sent = { at: Date.now(), to, subject: e.subject, body: e.body, raw: e.raw };
    changed();
    renderMail();
    toast(`Marked as sent, in the emails of ${projectTitle(p)}`, [{ label: 'Undo', run: () => undoStep(false) }]);
  }
  // What the Emails tab shows as an email's subject.
  function emailSubject(p, e) {
    if (e.sent) return e.sent.subject;
    const own = e.text[e.lang];
    if (own) return C.plainMail(own.subject);
    const t = tplById(e.tpl);
    if (!t || !t[e.lang]) return '';
    const v = C.autoValues(p, D.settings.me, e.lang, today());
    for (const [k, x] of Object.entries(e.fields)) if (x && x.trim()) v[k] = x;
    return C.plainMail(C.fill(t[e.lang].subject, v));
  }
  function renderProjectEmails(p) {
    const fmt = at => { const d = C.ymd(new Date(at)); return relative(d) || C.fmtShort(d); };
    const row = e => {
      const subject = emailSubject(p, e).trim();
      const tname = (tplById(e.tpl) || {}).name || e.name;
      const to = e.sent ? e.sent.to : e.toTouched ? e.to : C.autoValues(p, D.settings.me, e.lang, today()).spoc_email;
      const meta = [tname ? tname.trim() : 'Blank email', LANG[e.lang], to].filter(Boolean).map(esc).join(', ');
      return `<button type="button" class="prow email-row${e.sent ? ' sent' : ''}" data-act="email-open" data-eid="${esc(e.id)}">` +
        `<span class="pmain"><span class="pname">${esc(subject || 'No subject yet')}</span><span class="pmeta">${meta}</span></span>` +
        `<span class="pside"><span class="note">${e.sent ? `Sent ${esc(fmt(e.sent.at).toLowerCase())}` : `Edited ${esc(fmt(e.at).toLowerCase())}`}</span></span></button>`;
    };
    const toSend = p.emails.filter(e => !e.sent).sort((a, b) => b.at - a.at);
    const sent = p.emails.filter(e => e.sent).sort((a, b) => b.sent.at - a.sent.at);
    const ro = readOnly ? ' disabled' : '';
    $('#sheetEmails').innerHTML =
      `<div class="actions email-new"><button type="button" class="btn" data-act="project-mail"${ro}>${icon('mail')}Write from a template</button>` +
      `<button type="button" class="btn ghost" data-act="email-blank"${ro}>${icon('mail-plus')}Blank email</button></div>` +
      (!p.emails.length ? '<p class="empty">Emails you write for this project are kept here: to send while you work on them, then sent once you mark them so. The app doesn’t send them; copy them or open them in your mail app.</p>' :
        `<section class="block"><div class="block-head"><h2>To send</h2><span class="range">${toSend.length || ''}</span></div>` +
        (toSend.length ? `<div class="plist">${toSend.map(row).join('')}</div>` : '<p class="note">Nothing waiting to be sent.</p>') + '</section>' +
        `<section class="block"><div class="block-head"><h2>Sent</h2><span class="range">${sent.length || ''}</span></div>` +
        (sent.length ? `<div class="plist">${sent.map(row).join('')}</div>` : '<p class="note">Choose Mark as sent on an email once it’s gone, and it moves here, kept as it was.</p>') + '</section>');
  }
  function newBlankEmail() {
    const p = proj(ui.mail.project);
    if (!p || readOnly) return;
    const e = normalizeEmail({ id: uid(), tpl: '', name: '', lang: p.lang, text: { [p.lang]: { subject: '', body: '' } }, created: Date.now() });
    p.emails.unshift(e);
    changed();
    ui.mail.email = e.id; ui.mail.tpl = null; ui.mail.editing = false; ui.mail.lang = e.lang;
    setView('mail');
    const s = $('[data-mtext="subject"]');
    if (s) s.focus();
  }
  // Before a template goes, emails of projects that still use its text get their own copy of it.
  function detachEmails(t) {
    for (const p of D.projects) for (const e of p.emails) {
      if (e.tpl !== t.id || e.sent) continue;
      if (!e.text[e.lang] && t[e.lang]) {
        const v = C.autoValues(p, D.settings.me, e.lang, today());
        for (const [k, x] of Object.entries(e.fields)) if (x && x.trim()) v[k] = x;
        e.text[e.lang] = { subject: C.fill(t[e.lang].subject, v), body: C.fill(t[e.lang].body, v) };
      }
      if (!e.name) e.name = t.name;
    }
  }

  /* ---------- asking an AI assistant ---------- */
  const assistantName = () => C.ASSISTANTS[D.settings.assistant].label;
  async function askAssistant(prompt, what) {
    const link = C.assistantLink(D.settings.assistant, prompt);
    if (link.copy) {
      await copy(prompt, `${what} copied. Paste it into ${assistantName()}${link.url ? ', which is opening now' : ''}.`);
      if (link.url) Backend.open(link.url).catch(e => toast(String(e)));
      return;
    }
    Backend.open(link.url).then(() => toast(`Opening ${assistantName()}: check the request and send it.`)).catch(async e => {
      await copy(prompt, `Couldn’t open ${assistantName()} (${e}). The request is copied instead.`);
    });
  }

  /* ---------- going back to where you were ----------
     Opening a project, an email or another tab remembers where you were. ‹ (or Esc, ⌘[, the mouse's back button,
     or a two-finger swipe to the right) goes back there: the same day and view in the plan, the same project tab. */
  const nav = { stack: [] };
  function here() {
    return {
      view: ui.view, date: ui.date, planView: planMode(),
      project: ui.view === 'projects' ? ui.project : null, sheetTab: ui.sheetTab,
      mail: ui.view === 'mail' ? { tpl: ui.mail.tpl, email: ui.mail.email, project: ui.mail.project } : null
    };
  }
  function locKey(l) {
    if (l.view === 'plan') return `plan|${l.date}|${l.planView}`;
    if (l.view === 'projects') return `projects|${l.project || ''}`;
    return `mail|${(l.mail && (l.mail.email || l.mail.tpl)) || ''}`;
  }
  function locValid(l) {
    if (l.view === 'projects' && l.project) return !!proj(l.project);
    if (l.view === 'mail' && l.mail) {
      if (l.mail.email) return !!emailOf(l.mail.project, l.mail.email);
      if (l.mail.tpl) return !!tplById(l.mail.tpl);
    }
    return true;
  }
  function locLabel(l) {
    if (l.view === 'plan') return 'Plan';
    if (l.view === 'projects') { const p = l.project && proj(l.project); return p ? p.name.trim() || `#${p.num}` : 'Projects'; }
    const e = l.mail && l.mail.email && emailOf(l.mail.project, l.mail.email);
    if (e) return emailSubject(proj(l.mail.project), e).trim() || 'Email';
    const t = l.mail && l.mail.tpl && tplById(l.mail.tpl);
    return t ? t.name.trim() || 'Template' : 'Mail';
  }
  // Runs a change of place and remembers the place it left.
  function go(fn) {
    const before = here();
    fn();
    if (locKey(before) !== locKey(here())) {
      nav.stack.push(before);
      if (nav.stack.length > 50) nav.stack.shift();
    }
    renderBackLabels();
  }
  function backTarget() {
    for (let i = nav.stack.length - 1; i >= 0; i--) {
      const l = nav.stack[i];
      if (locValid(l) && locKey(l) !== locKey(here())) return l;
    }
    return null;
  }
  function restore(l) {
    if (ui.view === 'mail') tidyDrafts();
    // Going back closes the project or the email you leave, so its tab opens on the list next time.
    if (ui.view === 'mail' && l.view !== 'mail') { ui.mail.tpl = null; ui.mail.email = null; ui.mail.editing = false; }
    if (ui.view === 'projects' && l.view !== 'projects') ui.project = null;
    if (l.view === 'plan') {
      ui.date = l.date;
      if (planMode() !== l.planView) { D.settings.planView = l.planView; changed({ view: true }); }
    }
    if (l.view === 'projects' && l.project && l.project !== ui.project) ui.openPages.clear();
    if (l.view === 'projects') ui.sheetTab = l.sheetTab || 'project';
    if (l.view === 'mail') {
      Object.assign(ui.mail, { tpl: l.mail ? l.mail.tpl : null, email: l.mail ? l.mail.email : null, project: l.mail ? l.mail.project : ui.mail.project, editing: false, lang: null });
      const e = curEmail();
      if (e) ui.mail.lang = e.lang;
    }
    ui.dateEdit = null;
    setView(l.view, l.view === 'projects' ? { project: l.project } : {});
  }
  // Goes back one place. Returns false when there's nowhere to go back to.
  function back() {
    const l = backTarget();
    if (!l) return false;
    while (nav.stack.length && nav.stack[nav.stack.length - 1] !== l) nav.stack.pop();
    nav.stack.pop();
    restore(l);
    renderBackLabels();
    return true;
  }
  // The ‹ of a project or an email says where it goes: "Plan", "Projects", "Partena".
  function renderBackLabels() {
    const l = backTarget();
    const sheet = l ? locLabel(l) : 'Projects';
    const mail = l ? locLabel(l) : 'Mail templates';
    $('#projBackLabel').textContent = sheet;
    $('[data-act="projects-back"]').setAttribute('aria-label', `Back to ${sheet}`);
    $('[data-act="projects-back"]').title = `Back to ${sheet} (Esc)`;
    $('#mailBackLabel').textContent = mail;
    $('[data-act="mail-back"]').setAttribute('aria-label', `Back to ${mail}`);
    $('[data-act="mail-back"]').title = `Back to ${mail} (Esc)`;
  }
  function openProject(pid, tab) {
    if (!proj(pid)) return;
    go(() => {
      if (pid !== ui.project) { ui.sheetTab = 'project'; ui.openPages.clear(); }
      if (tab) ui.sheetTab = tab;
      ui.lastCard = pid;
      setView('projects', { project: pid });
    });
  }
  // The mouse's back button, and a two-finger swipe to the right on a trackpad, go back too.
  document.addEventListener('mouseup', e => { if (e.button === 3 && !document.querySelector('dialog[open]')) { e.preventDefault(); back(); } });
  (() => {
    let sum = 0, last = 0, fired = 0;
    document.addEventListener('wheel', e => {
      const now = Date.now();
      if (now - last > 250) sum = 0;
      last = now;
      if (e.ctrlKey || Math.abs(e.deltaX) < Math.abs(e.deltaY) * 2 || document.querySelector('dialog[open]') || now - fired < 900) return;
      // Only where nothing scrolls sideways, so swiping through a wide table stays a scroll.
      for (let el = e.target; el && el !== document.body; el = el.parentElement) {
        if (el.scrollWidth > el.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(el).overflowX)) return;
      }
      sum += e.deltaX;
      if (sum < -160) { sum = 0; fired = now; back(); }
    }, { passive: true });
  })();

  /* ---------- actions ---------- */
  function goToDate(date) {
    flush();
    closePicker();
    sugHide();
    closeColorPop(false);
    ui.meetingText = '';
    ui.meetingRef = null;
    ui.date = date;
    render();
  }
  const actions = {
    prev: () => goToDate(C.addDays(ui.date, planMode() === 'week' ? -7 : -1)),
    next: () => goToDate(C.addDays(ui.date, planMode() === 'week' ? 7 : 1)),
    'plan-mode': el => {
      D.settings.planView = el.dataset.mode === 'week' ? 'week' : 'day';
      changed({ view: true });
      renderPlan();
    },
    'open-day': el => { D.settings.planView = 'day'; changed({ view: true }); goToDate(el.dataset.date); },
    'project-view': el => {
      D.settings.projectView = el.dataset.view === 'board' ? 'board' : 'list';
      changed({ view: true });
      renderProjects();
    },
    'date-apply': () => {
      const p = proj(dateDlg.pid);
      const v = $('#ddDate').value;
      if (!p || !C.isDate(v)) return;
      if ($('#ddDate').min && v < $('#ddDate').min) { $('#ddHint').textContent = `Choose a date from ${C.fmtLong($('#ddDate').min)}.`; return; }
      $('#dateDlg').close();
      setDeadline(p, v, 'dialog');
    },
    today: () => goToDate(today()),
    carry: el => {
      const src = el.dataset.src;
      const n = C.carryOver(D.days[src].lines, ensureDay(ui.date).lines, ui.date, uid);
      changed(); render();
      toast(`Brought over ${n} ${n === 1 ? 'task' : 'tasks'}`);
    },
    'carry-dismiss': el => { ensureDay(ui.date).dismissed = el.dataset.src; changed(); renderBanners(); },
    'goals-carry': () => {
      const mon = week();
      const open = D.weeks[C.addDays(mon, -7)].goals.filter(g => g.text.trim() && !g.done);
      ensureWeek(mon).goals.push(...open.map(g => ({ id: uid(), text: g.text, level: 0, done: false })));
      changed(); render();
    },
    'goals-dismiss': () => { ensureWeek(week()).dismissed = true; changed(); renderBanners(); },
    menu: el => toggleMenu(el.getAttribute('aria-expanded') !== 'true'),
    'copy-day': () => { toggleMenu(false); copy(C.dayAsText(viewDay(ui.date), ui.date, (D.weeks[week()] || {}).goals, today(), agendaLines(ui.date), use12()), 'Day copied as text'); },
    'copy-week': () => { toggleMenu(false); copy(C.weekSummary(D.days, week(), id => { const p = proj(id); return p ? projectTitle(p) : ''; }), 'Week summary copied'); },
    settings: () => { toggleMenu(false); openSettings(); },
    'choose-folder': () => chooseFolder(),
    reveal: () => Backend.reveal && Backend.reveal().catch(e => toast(String(e))),
    'retry-save': () => { dirty = true; flush(); },
    view: el => go(() => setView(el.dataset.view)),
    'open-project': el => openProject(el.dataset.pid),
    'open-line-project': el => openProject(el.dataset.pid),
    'projects-back': () => { ui.dateEdit = null; if (!back()) setView('projects', { project: null }); },
    'board-group': el => {
      D.settings.boardGroup = el.dataset.group === 'stage' ? 'stage' : 'deadline';
      changed({ view: true });
      renderProjects();
    },
    'stage-add': () => addStage(),
    'stage-menu': el => openStageMenu(el),
    'stage-rename': () => {
      const sid = $('#stageMenu').dataset.sid;
      closeStageMenu();
      if (!stageById(sid) || readOnly) return;
      ui.renameStage = sid;
      renderProjectList();
      const input = $(`[data-stage-name="${CSS.escape(sid)}"]`);
      if (input) { input.focus(); input.select(); }
    },
    'stage-delete': () => { const sid = $('#stageMenu').dataset.sid; closeStageMenu(); deleteStage(sid); },
    'stage-apply': () => applyDeleteStage(),
    'open-url': el => Backend.open(el.dataset.url).catch(e => toast(String(e))),
    'timesheet-open': () => { toggleMenu(false); openTimesheet(planMode()); },
    'ts-mode': el => { ts.mode = el.dataset.mode === 'week' ? 'week' : 'day'; renderTimesheet(); },
    'ts-copy': el => tsCopy(el),
    'ts-copy-all': () => tsCopyAll(),
    'ts-csv': () => tsCsv(),
    'project-new': () => {
      if (readOnly) return;
      const p = newProject();
      changed();
      setView('projects', { project: p.id });
      $('#pName').focus();
    },
    'project-duplicate': () => {
      const p = proj(ui.project);
      if (!p || readOnly) return;
      const d = newProject(C.duplicateProject(p, D.projects, uid));
      changed();
      setView('projects', { project: d.id });
      toast(`Duplicated as #${d.num}`);
      $('#pName').select();
    },
    'select-start': () => { ui.selecting = true; ui.sel.clear(); renderProjectList(); },
    'select-done': () => { ui.selecting = false; ui.sel.clear(); renderProjectList(); },
    'select-all': () => {
      if (ui.sel.size === D.projects.length) ui.sel.clear(); else for (const p of D.projects) ui.sel.add(p.id);
      renderProjectList();
    },
    'select-project': el => {
      const id = el.dataset.pid;
      if (ui.sel.has(id)) ui.sel.delete(id); else ui.sel.add(id);
      renderProjectList();
      const again = $(`#projItems [data-pid="${CSS.escape(id)}"]`);
      if (again) again.focus();
    },
    'batch-duplicate': () => {
      if (readOnly || !ui.sel.size) return;
      const list = D.projects.filter(p => ui.sel.has(p.id)).sort(byNum);
      const made = list.map(p => newProject(C.duplicateProject(p, D.projects, uid)));
      ui.sel = new Set(made.map(p => p.id));
      changed();
      renderProjectList();
      toast(`Made ${made.length} ${made.length === 1 ? 'copy' : 'copies'}: ${made.map(p => '#' + p.num).join(', ')}. They’re selected now.`);
    },
    'batch-archive': () => {
      if (readOnly || !ui.sel.size) return;
      const list = D.projects.filter(p => ui.sel.has(p.id));
      const restore = list.every(p => p.archived);
      for (const p of list) p.archived = !restore;
      C.renumberProjects(D.projects);
      changed();
      renderProjectList();
      toast(`${restore ? 'Reopened' : 'Marked as done:'} ${list.length} ${list.length === 1 ? 'project' : 'projects'}`);
    },
    'batch-delete': async () => {
      if (readOnly || !ui.sel.size) return;
      const list = D.projects.filter(p => ui.sel.has(p.id));
      const ans = await ask({
        title: `Delete ${list.length === 1 ? projectTitle(list[0]) : `${list.length} projects`}?`,
        body: `${list.length === 1 ? 'Its' : 'Their'} details, schedule and to-dos will be removed. Tasks already in your daily plans stay, without the link. If ${list.length === 1 ? 'it’s' : 'they’re'} finished, mark ${list.length === 1 ? 'it' : 'them'} as done instead: ${list.length === 1 ? 'it' : 'they'} stay under Done.`,
        a: 'Delete', b: 'Mark as done'
      });
      if (ans === 'a') { deleteProjects(list.map(p => p.id)); toast(`Deleted ${list.length} ${list.length === 1 ? 'project' : 'projects'}`); }
      else if (ans === 'b') { for (const p of list) p.archived = true; C.renumberProjects(D.projects); }
      else return;
      changed();
      renderProjectList();
    },
    'link-line': el => {
      const row = el.closest('.row[data-id]');
      if (!row) return;
      if (!$('#picker').hidden && pick.lineId === row.dataset.id) { closePicker(); return; }
      openPicker(row.dataset.id);
    },
    'set-date': el => { ui.dateEdit = el.dataset.key; const p = proj(ui.project); if (p) renderSheet(p); },
    'clear-date': el => {
      const p = proj(ui.project);
      if (!p || readOnly) return;
      setDate(p, el.dataset.key, '');
      ui.dateEdit = null;
      renderSheet(p);
    },
    'phase-toggle': el => {
      const p = proj(ui.project);
      const x = p && p.schedule.find(y => y.id === el.closest('.phase').dataset.phase);
      if (!x || readOnly) return;
      x.done = !x.done;
      changed();
      renderSchedule(p);
      renderSheetSub();
    },
    'phase-remove': el => {
      const p = proj(ui.project);
      if (!p || readOnly) return;
      p.schedule = p.schedule.filter(y => y.id !== el.closest('.phase').dataset.phase);
      changed();
      renderSchedule(p);
      renderSheetSub();
    },
    'phase-add': () => {
      const p = proj(ui.project);
      if (!p || readOnly) return;
      const x = { id: uid(), text: '', date: '', done: false };
      p.schedule.push(x);
      changed();
      renderSchedule(p);
      $(`.phase[data-phase="${x.id}"] input`).focus();
    },
    'project-archive': () => {
      const p = proj(ui.project);
      if (!p || readOnly) return;
      p.archived = !p.archived;
      C.renumberProjects(D.projects);
      changed();
      toast(p.archived ? 'Done. It stays under Done in your projects.' : `Reopened, as #${p.num}`);
      renderProjects();
    },
    'project-delete': async () => {
      const p = proj(ui.project);
      if (!p || readOnly) return;
      const ans = await ask({ title: `Delete ${projectTitle(p)}?`, body: 'Its details, schedule and to-dos will be removed. Tasks already in your daily plans stay, without the link. If it’s finished, mark it as done instead: it stays under Done.', a: 'Delete', b: 'Mark as done' });
      if (ans === 'a') { deleteProjects([p.id]); changed(); setView('projects', { project: null }); toast('Project deleted'); }
      else if (ans === 'b') { p.archived = true; C.renumberProjects(D.projects); changed(); renderProjects(); }
    },
    'project-mail': () => go(() => { ui.mail.project = ui.project; ui.mail.tpl = null; ui.mail.email = null; ui.mail.editing = false; setView('mail'); }),
    'email-open': el => go(() => openEmail(ui.project, el.dataset.eid)),
    'email-blank': () => {
      if (readOnly) return;
      if (ui.view === 'projects') ui.mail.project = ui.project;
      go(() => newBlankEmail());
    },
    'mail-for-clear': () => { ui.mail.project = ''; ui.mail.email = null; renderMail(); },
    'mail-sent': () => markSent(),
    'email-unsend': () => {
      const em = curEmail();
      if (!em || !em.sent || readOnly) return;
      delete em.sent;
      em.at = Date.now();
      changed();
      renderMail();
      toast('Back in To send');
    },
    'email-duplicate': () => {
      const em = curEmail(), p = proj(ui.mail.project);
      if (!em || !p || readOnly) return;
      const x = em.sent;
      const text = x ? { [em.lang]: { subject: x.subject, body: x.raw } } : JSON.parse(JSON.stringify(em.text));
      const d = normalizeEmail({ id: uid(), tpl: em.tpl, name: em.name, lang: em.lang, to: x ? x.to : em.to, toTouched: x ? !!x.to : em.toTouched, fields: { ...em.fields }, text, created: Date.now() });
      p.emails.unshift(d);
      changed();
      go(() => { ui.mail.email = d.id; ui.mail.tpl = tplById(d.tpl) ? d.tpl : null; ui.mail.lang = d.lang; ui.mail.editing = false; renderMail(); window.scrollTo(0, 0); });
      toast('A copy, to send. Change what you need.');
    },
    'open-link': el => {
      const p = proj(ui.project);
      const url = p && C.linkOf(p.fields[el.dataset.key]);
      if (url) Backend.open(url).catch(e => toast(String(e)));
    },
    'plan-todo': el => {
      const p = proj(ui.project);
      const todo = p && p.todos.find(x => x.id === el.closest('.row').dataset.id);
      if (!todo || readOnly || !todo.text.trim()) return;
      const added = planTodo(p, todo);
      changed();
      projTodosOL.refresh();
      toast(added ? 'Added to today’s plan' : 'Already in today’s plan');
    },
    'tpl-open': el => go(() => openTemplate(el.dataset.tid)),
    'mail-back': () => {
      tidyDrafts();
      flush();
      if (back()) return;
      ui.mail.tpl = null; ui.mail.email = null; ui.mail.editing = false;
      renderMail();
    },
    'tpl-new': () => openTemplatePicker(),
    'cal-add': () => openCalAdd(),
    'cal-save': () => saveCalAdd(),
    'cal-file': () => { if (!readOnly) $('#icsFile').click(); },
    'cal-refresh': () => refreshCalendars(true),
    'cal-refresh-one': el => {
      const c = calById(el.closest('[data-cal]').dataset.cal);
      if (!c) return;
      if (fetched[c.id]) fetched[c.id].at = 0;
      refreshCalendars(false);
      renderCalList();
    },
    'cal-remove': async el => {
      const c = calById(el.closest('[data-cal]').dataset.cal);
      if (!c || readOnly) return;
      if (await ask({ title: `Remove ${c.name || 'this calendar'}?`, body: 'Its events stop showing in the plan. Your calendar itself isn’t changed.', a: 'Remove', b: '' }) !== 'a') return;
      D.calendars = D.calendars.filter(x => x !== c);
      delete fetched[c.id];
      saveFetched();
      calCache.delete(c.id);
      changed();
      renderCalList();
      if (ui.view === 'plan') { renderAgenda(); renderBudget(); }
    },
    'meeting-remove': el => { const m = meetingOf(el); if (m) removeMeeting(m.id); },
    'project-color': el => { if (!$('#colorPop').hidden && colorPop.from === el) closeColorPop(true); else openColorPop(el); },
    'ev-open': el => Backend.open(el.dataset.url).catch(e => toast(String(e))),
    'tp-use': () => useTemplatePick(),
    'cat-new': () => {
      if (readOnly) return;
      const c = { id: uid(), name: 'New category' };
      D.templateCats.push(c);
      ui.renameCat = c.id;
      changed();
      renderTemplateList();
    },
    'cat-rename': el => { ui.renameCat = el.closest('[data-sort-id]').dataset.sortId; renderTemplateList(); },
    'cat-toggle': el => {
      const c = catById(el.closest('[data-sort-id]').dataset.sortId);
      if (!c) return;
      c.collapsed = !c.collapsed;
      if (!c.collapsed) delete c.collapsed;
      changed();
      renderTemplateList();
      const again = $(`#tplItems [data-sort-id="${CSS.escape(c.id)}"] .cat-toggle`);
      if (again) again.focus();
    },
    'cat-delete': async el => {
      const c = catById(el.closest('[data-sort-id]').dataset.sortId);
      if (!c || readOnly) return;
      const n = D.templates.filter(t => t.cat === c.id).length;
      if (n && await ask({ title: `Delete the ${c.name.trim() || 'untitled'} category?`, body: `Its ${n === 1 ? 'template moves' : `${n} templates move`} to Uncategorised. No template is deleted.`, a: 'Delete category', b: '' }) !== 'a') return;
      D.templateCats = D.templateCats.filter(x => x !== c);
      for (const t of D.templates) if (t.cat === c.id) t.cat = '';
      changed();
      renderTemplateList();
    },
    'tpl-edit': () => {
      if (readOnly) return;
      ui.mail.editing = !ui.mail.editing;
      flush();
      renderMail();
    },
    'tpl-delete': async () => {
      const t = tplById(ui.mail.tpl);
      if (!t || readOnly) return;
      const ans = await ask({ title: `Delete ${t.name.trim() || 'this template'}?`, body: 'Every language version of it will be removed.', a: 'Delete', b: '' });
      if (ans !== 'a') return;
      detachEmails(t);
      D.templates = D.templates.filter(x => x !== t);
      for (const k of Object.keys(D.drafts)) if (k.startsWith(`${t.id}|`)) delete D.drafts[k];
      changed();
      ui.mail.tpl = null;
      ui.mail.editing = false;
      renderMail();
    },
    'tpl-insert': el => insertPlaceholder(el.dataset.name),
    'mail-lang': el => {
      const t = tplById(ui.mail.tpl);
      if (!t) return;
      ui.mail.lang = el.dataset.lang;
      const em = curEmail();
      if (em && !em.sent && em.lang !== ui.mail.lang && !readOnly) { em.lang = ui.mail.lang; changed(); }
      renderCompose(t);
    },
    'mail-copy': el => {
      const e = currentEmail();
      const left = e.blanks ? `, with ${e.blanks} ${e.blanks === 1 ? 'blank' : 'blanks'} still empty` : '';
      const em = curEmail();
      // For a project's email, copying it is when it's likely to be sent: offer to mark it.
      const offer = proj(ui.mail.project) && !(em && em.sent) && !readOnly && el.dataset.what !== 'subject' ? [{ label: 'Mark as sent', run: markSent }] : null;
      if (el.dataset.what === 'subject') copy(e.subject, 'Subject copied' + left);
      else if (C.htmlMail(e.raw).includes('<a ')) copyRich(C.htmlMail(e.raw), e.body, 'Email copied, with its links' + left, offer);
      else copy(e.body, 'Email copied' + left, offer);
    },
    'mail-edittext': () => {
      const t = tplById(ui.mail.tpl);
      if (!t || readOnly) return;
      const lang = mailLang(t), c = t[lang], v = mailValues(t);
      draftForWrite().text[lang] = { subject: C.fill(c.subject, v), body: C.fill(c.body, v) };
      changed();
      renderCompose(t);
      const body = $('[data-mtext="body"]');
      if (body) { body.focus(); body.setSelectionRange(0, 0); body.scrollTop = 0; }
    },
    'mail-unedit': async () => {
      const t = tplById(ui.mail.tpl);
      if (!t || readOnly) return;
      if (await ask({ title: 'Go back to the template’s text?', body: 'The changes you made to this email will be lost. What you filled in the blanks stays.', a: 'Go back', b: '' }) !== 'a') return;
      delete draftForWrite().text[mailLang(t)];
      tidyDrafts();
      changed();
      renderCompose(t);
    },
    'mail-clear': async () => {
      const em = curEmail();
      if (em && !readOnly) {
        const p = proj(ui.mail.project);
        if (await ask({ title: 'Delete this email?', body: `It’s removed from the emails of ${projectTitle(p)}.`, a: 'Delete', b: '' }) !== 'a') return;
        p.emails = p.emails.filter(x => x !== em);
        ui.mail.email = null;
        changed();
        if (!back()) { ui.mail.tpl = null; renderMail(); }
        toast('Email deleted', [{ label: 'Undo', run: () => undoStep(false) }]);
        return;
      }
      const t = tplById(ui.mail.tpl);
      if (!t || readOnly) return;
      if (await ask({ title: 'Clear this email?', body: 'What you filled in, the address and any changes to the text go back to the template.', a: 'Clear', b: '' }) !== 'a') return;
      delete D.drafts[draftKey()];
      changed();
      renderCompose(t);
    },
    'link-open': () => openLinkDialog(lastTplField),
    'link-apply': () => applyLink(false),
    'link-remove': () => applyLink(true),
    'mail-open': () => {
      const e = currentEmail();
      const url = C.mailto(mailTo().trim(), e.subject, e.body);
      Backend.open(url).catch(err => toast(String(err)));
      const em = curEmail();
      const offer = proj(ui.mail.project) && !(em && em.sent) && !readOnly ? [{ label: 'Mark as sent', run: markSent }] : null;
      if (url.length > 2000) toast('Long email: if your mail app cuts it short, use Copy email instead.', offer);
      else if (offer) toast('Opened in your mail app', offer);
    },
    'md-open': () => openMdImport(),
    'md-choose': () => $('#mdFiles').click(),
    'md-import': () => importParsed(),
    'project-export': () => { const p = proj(ui.project); if (p) exportProjects([p]); },
    'batch-export': () => exportProjects(D.projects.filter(p => ui.sel.has(p.id)).sort(byNum)),
    'sheet-tab': el => {
      ui.sheetTab = el.dataset.tab;
      const p = proj(ui.project);
      if (ui.sheetTab === 'copy' && p && p.copy.pages[0] && !ui.openPages.size) ui.openPages.add(p.copy.pages[0].id);
      if (p) renderSheet(p);
    },
    'copy-lang': el => { ui.copyLang = el.dataset.lang; renderCopy(proj(ui.project)); },
    'page-toggle': el => {
      const { p, pg } = copyCtx(el);
      if (!pg) return;
      if (ui.openPages.has(pg.id)) ui.openPages.delete(pg.id); else ui.openPages.add(pg.id);
      renderCopy(p);
    },
    'page-add': () => {
      const p = proj(ui.project);
      if (!p || readOnly) return;
      const pg = C.newPage('', uid);
      p.copy.pages.push(pg);
      ui.openPages.add(pg.id);
      changed();
      renderCopy(p);
      $(`#sheetCopy [data-page="${pg.id}"] [data-page-name]`).focus();
    },
    'pages-from-sitemap': () => {
      const p = proj(ui.project);
      if (!p || readOnly) return;
      const names = C.sitemapPages(p.fields.sitemap).filter(n => !p.copy.pages.some(pg => pg.name.trim().toLowerCase() === n.toLowerCase()));
      const made = names.map(n => C.newPage(n, uid));
      p.copy.pages.push(...made);
      if (made[0] && !ui.openPages.size) ui.openPages.add(made[0].id);
      changed();
      renderCopy(p);
      toast(`Added ${made.length} ${made.length === 1 ? 'page' : 'pages'}`);
    },
    'page-remove': async el => {
      const { p, pg } = copyCtx(el);
      if (!pg || readOnly) return;
      const written = C.LANGS.concat(copyLangs(p)).some(l => pageWritten(pg, l));
      if (written && await ask({ title: `Remove ${pg.name.trim() || 'this page'}?`, body: 'Its copy, in every language, will be removed.', a: 'Remove', b: '' }) !== 'a') return;
      p.copy.pages = p.copy.pages.filter(x => x !== pg);
      changed();
      renderCopy(p);
    },
    'block-add': el => {
      const { p, pg } = copyCtx(el);
      if (!pg || readOnly) return;
      const bk = C.newBlock('body', uid);
      pg.blocks.push(bk);
      changed();
      renderCopy(p);
      $(`#sheetCopy [data-block="${bk.id}"] [data-blk-label]`).select();
    },
    'block-remove': el => {
      const { p, pg, bk } = copyCtx(el);
      if (!bk || readOnly) return;
      pg.blocks = pg.blocks.filter(x => x !== bk);
      changed();
      renderCopy(p);
    },
    'copy-draft': el => {
      const { p, pg } = copyCtx(el);
      if (!pg) return;
      flush();
      askAssistant(C.pagePrompt(p, pg, copyLang(p), el.dataset.from || null), 'Request');
    },
    'copy-paste': el => { const { p, pg } = copyCtx(el); if (pg) openPaste(p, pg); },
    'paste-apply': () => {
      const p = proj(ui.project);
      const pg = p && pageById(p, paste.page);
      if (!pg || readOnly) return;
      const r = C.applyCopyAnswer(pg, paste.lang, $('#pdText').value, uid);
      $('#pasteDlg').close();
      changed();
      ui.copyLang = paste.lang;
      renderCopy(p);
      toast(`Filled ${r.filled} ${r.filled === 1 ? 'block' : 'blocks'}${r.added ? `, ${r.added} of them new` : ''}`);
    },
    'copy-page-text': el => { const { p, pg } = copyCtx(el); if (pg) copy(C.pageAsText(pg, copyLang(p)), 'Page copied'); },
    'copy-export': async el => {
      const p = proj(ui.project);
      if (!p) return;
      const langs = el.dataset.scope === 'all' ? copyLangs(p) : [copyLang(p)];
      const suffix = ` website copy${langs.length === 1 ? ` ${langs[0].toUpperCase()}` : ''}`;
      try {
        const where = await Backend.saveText(C.fileNameFor(p, suffix), C.copyDeckMarkdown(p, langs));
        if (where) toast(`Exported to ${where}`);
      } catch (e) { toast(`Couldn’t export: ${e}`); }
    },
    'mail-review': () => {
      const t = tplById(ui.mail.tpl);
      if (!t) return;
      const e = currentEmail();
      askAssistant(C.reviewPrompt(mailLang(t), e.subject, e.raw, false), 'Review request');
    },
    'tpl-review': () => {
      const t = tplById(ui.mail.tpl);
      if (!t) return;
      const c = t[mailLang(t)];
      askAssistant(C.reviewPrompt(mailLang(t), c.subject, c.body, true), 'Review request');
    }
  };
  document.addEventListener('click', e => {
    const a = e.target.closest('[data-act]');
    if (!e.target.closest('#stageMenu, [data-act="stage-menu"]')) closeStageMenu();
    if (a && actions[a.dataset.act]) { actions[a.dataset.act](a); return; }
    if (!e.target.closest('#menu, [data-act="menu"]')) toggleMenu(false);
  });

  // Begin and End: type a time either way (19:30, 7:30pm, 19.30); it shows in the format you chose.
  const timeHint = () => (use12() ? 'Write a time like 9:30 AM or 6:30 PM' : 'Write a time like 9:30 or 18:30');
  function timeField(el, get, set) {
    el.addEventListener('change', () => {
      if (readOnly) return;
      const t = C.parseClock(el.value);
      if (!t) { el.value = showTime(get()); toast(timeHint()); return; }
      set(t);
      el.value = showTime(t);
      changed();
    });
    el.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); el.blur(); }
      if (e.key === 'Escape') { el.value = showTime(get()); el.blur(); }
    });
    el.addEventListener('focus', () => el.select());
  }
  timeField($('#begin'), () => viewDay(ui.date).begin, t => { ensureDay(ui.date).begin = t; renderBudget(); });
  timeField($('#end'), () => viewDay(ui.date).end, t => { ensureDay(ui.date).end = t; renderBudget(); });

  function toggleMenu(open) {
    const btn = $('[data-act="menu"]'), menu = $('#menu');
    menu.hidden = !open;
    btn.setAttribute('aria-expanded', String(open));
    if (open) menu.querySelector('button').focus();
  }

  // Copies the email as rich text, so links stay clickable when pasted into Mail, Gmail or Outlook.
  async function copyRich(html, text, done, buttons) {
    try {
      if (window.ClipboardItem && navigator.clipboard && navigator.clipboard.write) {
        await navigator.clipboard.write([new ClipboardItem({
          'text/html': new Blob([html], { type: 'text/html' }),
          'text/plain': new Blob([text], { type: 'text/plain' })
        })]);
        toast(done, buttons);
        return;
      }
    } catch {}
    const box = document.createElement('div');
    box.contentEditable = 'true';
    box.innerHTML = html;
    box.style.cssText = 'position:fixed;left:-10000px;top:0;white-space:normal';
    document.body.append(box);
    const range = document.createRange();
    range.selectNodeContents(box);
    const sel = getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    let ok = false;
    try { ok = document.execCommand('copy'); } catch {}
    sel.removeAllRanges();
    box.remove();
    if (ok) toast(done, buttons); else copy(text, done, buttons);
  }

  async function copy(text, done, buttons) {
    try { await navigator.clipboard.writeText(text); }
    catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.append(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      if (!ok) { toast('Couldn’t reach the clipboard'); return; }
    }
    toast(done, buttons);
  }

  let toastTimer = 0;
  let toastActions = [];
  function toast(msg, buttons) {
    const t = $('#toast');
    toastActions = buttons || [];
    t.replaceChildren(document.createTextNode(msg));
    toastActions.forEach((b, i) => {
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'toast-btn';
      el.dataset.toast = String(i);
      el.textContent = b.label;
      t.append(el);
    });
    t.classList.toggle('actions', !!toastActions.length);
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), toastActions.length ? 7000 : 2600);
  }
  $('#toast').addEventListener('click', e => {
    const b = e.target.closest('[data-toast]');
    if (!b) return;
    const a = toastActions[Number(b.dataset.toast)];
    $('#toast').classList.remove('show');
    if (a) a.run();
  });

  /* ---------- settings ---------- */
  function renderSettings() {
    const file = Backend.kind === 'file';
    $('#dataPath').textContent = file ? info.path || '' : 'Saved in this browser';
    $('#dataHint').textContent = file
      ? 'Saved as you type. Before the first change each day, a copy goes to the backups folder next to the file; the last 30 are kept. Put the folder in iCloud Drive to use the same data on another Mac.'
      : 'This is the browser preview. Your data stays in this browser only; the desktop app saves it to a file.';
    $('#dataActions').hidden = !file;
    $('[data-act="reveal"]').textContent = isMac ? 'Show in Finder' : /Win/.test(navigator.userAgent) ? 'Show in Explorer' : 'Open folder';
    $('#assistant').value = D.settings.assistant;
    $('#assistant').disabled = !!readOnly;
    $('#defSchedule').value = D.settings.defaultSchedule.join('\n');
    $('#defSchedule').disabled = !!readOnly;
    $('#meName').value = D.settings.me.name;
    $('#meSignature').value = D.settings.me.signature;
    $('#meLang').value = D.settings.me.lang;
    for (const id of ['meName', 'meSignature', 'meLang']) $('#' + id).disabled = !!readOnly;
    $('#defBegin').value = showTime(D.settings.begin);
    $('#defEnd').value = showTime(D.settings.end);
    $('#defBegin').readOnly = $('#defEnd').readOnly = !!readOnly;
    const tf = $('#timeFormat');
    tf.value = D.settings.timeFormat;
    tf.disabled = !!readOnly;
    tf.querySelector('[value="system"]').textContent = `Like my Mac (${systemUses12() ? '12-hour' : '24-hour'})`;
    $('#version').textContent = `Valleverde PM ${APP_VERSION}`;
    renderCalList();
    for (const k of document.querySelectorAll('[data-mod]')) k.textContent = MOD;
    for (const k of document.querySelectorAll('[data-alt]')) k.textContent = isMac ? 'Option' : 'Alt';
  }
  function openSettings() { renderSettings(); $('#settings').showModal(); }
  timeField($('#defBegin'), () => D.settings.begin, t => { D.settings.begin = t; });
  timeField($('#defEnd'), () => D.settings.end, t => { D.settings.end = t; });
  $('#timeFormat').addEventListener('change', e => {
    if (readOnly || !['24', '12', 'system'].includes(e.target.value)) return;
    D.settings.timeFormat = e.target.value;
    changed();
    renderSettings();
    render();
  });

  $('#assistant').addEventListener('change', e => {
    if (readOnly || !C.ASSISTANTS[e.target.value]) return;
    D.settings.assistant = e.target.value;
    changed();
    render();
  });
  $('#defSchedule').addEventListener('input', e => {
    if (readOnly) return;
    D.settings.defaultSchedule = e.target.value.split('\n').map(x => x.trim()).filter(Boolean);
    changed();
  });
  for (const [id, key] of [['meName', 'name'], ['meSignature', 'signature'], ['meLang', 'lang']]) {
    $('#' + id).addEventListener(id === 'meLang' ? 'change' : 'input', e => {
      if (readOnly) return;
      D.settings.me[key] = key === 'lang' ? okLang(e.target.value) : e.target.value;
      changed();
    });
  }

  function ask({ title, body, a, b }) {
    const d = $('#confirm');
    $('#cf-title').textContent = title;
    $('#cf-body').textContent = body;
    $('#cf-a').textContent = a;
    $('#cf-b').textContent = b || '';
    $('#cf-b').hidden = !b;
    d.returnValue = '';
    d.showModal();
    return new Promise(res => d.addEventListener('close', () => res(d.returnValue), { once: true }));
  }

  async function chooseFolder() {
    await flush();
    let c;
    try { c = await Backend.chooseFolder(); } catch (e) { toast(String(e)); return; }
    if (!c) return;
    let mode = 'move';
    if (c.hasFile) {
      const ans = await ask({
        title: 'This folder already has Valleverde data',
        body: `${c.dir} already contains a valleverde.json file, perhaps from another computer. Open that file, or replace it with the data in this window? Replacing keeps a copy of the old file in its backups folder.`,
        a: 'Open it', b: 'Replace it'
      });
      if (ans === 'a') mode = 'open';
      else if (ans !== 'b') return;
    }
    if (mode === 'move' && readOnly) { toast('Fix the data file first; this window has nothing safe to save.'); return; }
    try {
      const r = await Backend.useFolder(mode, mode === 'move' ? JSON.stringify(D, null, 1) : null);
      applyLoaded(r);
      render();
      renderSettings();
      toast(mode === 'open' ? 'Opened the data in that folder' : 'Now saving to the new folder. The old file was left where it was.');
    } catch (e) { toast(String(e)); }
  }

  /* ---------- keyboard and lifecycle ---------- */
  document.addEventListener('keydown', e => {
    if ((e.metaKey || e.ctrlKey) && e.key === ',') { e.preventDefault(); openSettings(); return; }
    // Undo and redo are the app's, so they also bring back deleted lines, projects or deadlines.
    if ((e.metaKey || e.ctrlKey) && !e.altKey && (e.key === 'z' || e.key === 'Z') && !document.querySelector('dialog[open]')) {
      e.preventDefault();
      flush();
      undoStep(e.shiftKey);
      return;
    }
    if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && ['1', '2', '3'].includes(e.key) && !document.querySelector('dialog[open]')) {
      e.preventDefault();
      go(() => setView(VIEWS[Number(e.key) - 1]));
      return;
    }
    if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key === '[' && !document.querySelector('dialog[open]')) {
      e.preventDefault();
      flush();
      if (ui.view === 'projects' && ui.project) actions['projects-back']();
      else if (ui.view === 'mail' && (ui.mail.tpl || ui.mail.email)) actions['mail-back']();
      else back();
      return;
    }
    if (e.key === 'Escape' && !$('#stageMenu').hidden) { closeStageMenu(); return; }
    if (e.key === 'Escape' && !$('#menu').hidden) { toggleMenu(false); $('[data-act="menu"]').focus(); return; }
    const el = document.activeElement;
    const typing = el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT');
    if (typing || document.querySelector('dialog[open]')) return;
    if (e.key === 'Escape') {
      if (ui.view === 'projects' && ui.project) actions['projects-back']();
      else if (ui.view === 'mail' && (ui.mail.tpl || ui.mail.email)) actions['mail-back']();
      return;
    }
    if (e.metaKey || e.ctrlKey || e.altKey || ui.view !== 'plan') return;
    if (e.key === 'ArrowLeft') { e.preventDefault(); actions.prev(); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); actions.next(); }
    else if (e.key === 't' || e.key === 'T') actions.today();
    else if (e.key === 'd' || e.key === 'D' || e.key === 'w' || e.key === 'W') actions['plan-mode']({ dataset: { mode: /w/i.test(e.key) ? 'week' : 'day' } });
    else if (e.key === 'n' || e.key === 'N') { e.preventDefault(); tasksOL.focusGhost(); }
  });
  window.addEventListener('blur', () => flush());
  window.addEventListener('focus', () => { checkExternalChange(); refreshCalendars(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) flush(); else { checkExternalChange(); refreshCalendars(); } });
  window.addEventListener('beforeunload', () => flush());

  function tick() {
    const t = today();
    if (t !== ui.today) {
      const follow = ui.date === ui.today;
      ui.today = t;
      if (follow) { goToDate(t); return; }
    }
    refreshCalendars();
  }

  async function boot() {
    for (const el of document.querySelectorAll('[data-icon]')) el.insertAdjacentHTML('afterbegin', icon(el.dataset.icon));
    const scrolled = () => document.body.classList.toggle('scrolled', window.scrollY > 4);
    // Where sticky things stop: under the tabs, and under the view's own header (for the board's columns).
    const measure = () => {
      const root = document.documentElement.style;
      root.setProperty('--tabs-h', `${$('.tabs').offsetHeight}px`);
      const head = [...document.querySelectorAll('.sticky-view')].find(el => el.offsetParent && !el.closest('[hidden]'));
      root.setProperty('--head-h', `${head ? head.offsetHeight : 0}px`);
    };
    window.addEventListener('resize', measure);
    new ResizeObserver(measure).observe(document.body);
    window.addEventListener('scroll', scrolled, { passive: true });
    setupOutlines();
    try { applyLoaded(await Backend.load()); }
    catch (e) {
      readOnly = `Couldn’t open your data file: ${e}. Nothing will be saved until the app is restarted.`;
      D = blank();
    }
    try { sysClock = await Backend.clockFormat(); } catch { sysClock = null; }
    $('#app').hidden = false;
    render();
    setInterval(tick, 30000);
    refreshCalendars();
    if (!readOnly && !D.days[ui.date] && !weekGoals().length && !Object.keys(D.days).length) tasksOL.focusGhost();
  }
  boot();
})();
