/* ==========================================================================
   scripts.js — the students' upload page: /upload/?b=<upload box>.

   An upload box is a row of an assignment or a module ("Student uploads" in the course editor);
   its card on the course page opens this page. Students sign in with Google, and only those on
   the course's class list go on. The course's own lecturers and assistants can try the page at
   any time: what they upload is kept as a test.

   The database decides everything (supabase/uploads/student-uploads.sql):
     upload_box(box)    the box and its rules; signed in, the student's own files too
     upload_start(…)    lets one file in: whose it is, its name, what is recorded with it
   The file then goes straight to Storage, to the path upload_start gave. The page checks the
   same rules first, so a file that would be refused is never sent.

   Plain (non-module) script. Loads last: after ../js/config.js, dialogs.js, notify.js,
   session-guard.js, ../exam/js/common.js and js/file-details.js.
   ========================================================================== */
(function () {
  'use strict';

  const MB = 1048576, BUCKET = 'assignment-uploads';
  const cfg = window.TEACHING_CONFIG;
  const KEY = `sb-${new URL(cfg.supabaseUrl).hostname.split('.')[0]}-upload-auth-token`; // this page's own sign-in
  const el = id => document.getElementById(id);
  const x = value => escapeHtml(String(value ?? ''));
  const icon = name => `<i class="${name}" aria-hidden="true"></i>`;
  const many = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

  // The page's state. box: upload_box's answer; user: the Google account; trouble: why there is
  // nothing to show ('offline', 'gone', 'missing', 'later'); jobs: files being uploaded; notes:
  // what was wrong with the files just chosen; skew: the server's clock less this one's.
  const P = { box: null, user: null, trouble: '', jobs: [], notes: [], fresh: '', skew: 0, loadedAt: 0 };
  const now = () => Date.now() + P.skew;


  /* === THE BOX, AND THE WAY BACK FROM GOOGLE ===============================
     Google returns the student to the same address, with the sign-in after its #. The tab
     remembers the box as well, in case the address came back without it.
     ======================================================================== */
  const inAddress = new URLSearchParams(location.search), afterHash = new URLSearchParams(location.hash.slice(1));
  const returned = afterHash.has('access_token') || afterHash.has('error') || inAddress.has('error');
  const refusal = [afterHash, inAddress].map(p => p.get('error') && (p.get('error_description') || p.get('error'))).find(Boolean) || '';
  const boxId = (() => {
    let id = (inAddress.get('b') || '').trim();
    try {
      if (!id && returned) id = sessionStorage.getItem('uploadBox') || '';
      if (id) sessionStorage.setItem('uploadBox', id);
    } catch { }
    return id;
  })();


  /* === THE SERVER ========================================================== */
  // A request without an answer after this long counts as no connection.
  async function patiently(input, init = {}) {
    const stop = new AbortController(), timer = setTimeout(() => stop.abort(), 30000);
    try { return await fetch(input, { ...init, signal: init.signal || stop.signal }); }
    catch (error) { throw stop.signal.aborted ? new TypeError('Failed to fetch: no answer in time') : error; }
    finally { clearTimeout(timer); }
  }
  let sb = null, guard = null;
  function connect() {
    if (sb || !window.supabase) return;
    SessionGuard.dropExpired(KEY); // unused for an hour: this page opens signed out
    sb = supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, {
      auth: { flowType: 'implicit', storageKey: KEY, detectSessionInUrl: true, persistSession: true }, global: { fetch: patiently },
    });
    guard = SessionGuard.watch({ storageKey: KEY, hasUnsavedWork: () => busy(), onExpire: async () => {
      await signOut();
      Notify.show('info', 'Signed Out', 'The page was not used for an hour.', 0);
    } });
  }
  const lost = error => !navigator.onLine || /failed to fetch|networkerror|load failed|network request failed|connection/i.test(error?.message || '');
  // Errors carry offline = true when the server was never reached, and the database's own hint.
  async function call(fn, args) {
    const { data, error } = await sb.rpc(fn, args).then(result => result, error => ({ error }));
    if (!error) return data;
    const offline = lost(error);
    throw Object.assign(new Error(offline ? 'No connection' : error.message || 'Something went wrong'), { offline, code: error.code, hint: error.hint, details: error.details });
  }

  let loading = 0;
  // quiet: what is shown stays when the server can't be reached.
  async function load({ quiet = false } = {}) {
    const mine = ++loading;
    if (!boxId) return fail('missing');
    connect();
    if (!sb) return fail('offline');
    try {
      let { data: { session } } = await sb.auth.getSession(), box;
      if (returned && location.hash !== '' || /#$/.test(location.href) || inAddress.has('error')) history.replaceState(history.state, '', `${location.pathname}?b=${encodeURIComponent(boxId)}`);
      try { box = await call('upload_box', { p_box: boxId }); }
      catch (error) {
        // A sign-in the server no longer takes: the page goes on signed out.
        if (!session || !/^PGRST30/.test(error.code || '') && !/jwt/i.test(error.message)) throw error;
        await forget();
        session = null;
        box = await call('upload_box', { p_box: boxId });
      }
      if (mine !== loading) return;
      const meta = session?.user?.user_metadata || {};
      P.user = session && box.email ? { email: box.email, name: meta.full_name || meta.name || box.email, picture: [meta.avatar_url, meta.picture].find(url => /^https:\/\//.test(url || '')) || '' } : null;
      Object.assign(P, { box, trouble: '', loadedAt: Date.now(), skew: Date.parse(box.now) - Date.now() });
      if (P.user) guard.start(); else guard.stop();
      clearReplaced();
      schedule();
      draw();
    } catch (error) {
      if (mine !== loading || quiet && P.box && error.offline) return;
      fail(error.offline ? 'offline' : error.hint === 'gone' ? 'gone' : error.code === 'PGRST202' ? 'later' : 'other', error.message);
    }
  }
  function fail(trouble, message = '') {
    Object.assign(P, { trouble, message });
    if (trouble !== 'offline' || !P.box) P.box = null;
    draw();
  }
  // Versions beyond the ones the lecturer keeps leave Storage here, as only their owner may
  // remove them. Not done: the next visit does it.
  function clearReplaced() {
    if (P.box.prune?.length) sb.storage.from(BUCKET).remove(P.box.prune).catch(() => { });
  }
  // The page changes by itself when uploads open and when the deadline comes.
  let turn = 0;
  function schedule() {
    clearTimeout(turn);
    const next = [P.box.rules.opens, P.box.rules.due].map(t => Date.parse(t || '')).filter(t => t > now()).sort((a, b) => a - b)[0];
    if (next) turn = setTimeout(() => load({ quiet: true }), Math.min(next - now() + 1500, 6 * 3600000));
  }


  /* === SIGNING IN ========================================================== */
  // Google does not sign anyone in inside another app's own browser (a link opened from a chat).
  const insideApp = /FBAN|FBAV|FB_IAB|Instagram|Line\/|MicroMessenger|Snapchat|TikTok|musical_ly|Bytedance|LinkedInApp|WhatsApp|Viber|Telegram|; wv\)/i.test(navigator.userAgent)
    || (/iPhone|iPad|iPod/.test(navigator.userAgent) && !/Safari\//.test(navigator.userAgent));

  // Always asks which account: phones and lab computers often have several.
  async function signIn() {
    const { error } = await sb.auth.signInWithOAuth({ provider: 'google',
      options: { redirectTo: `${location.origin}${location.pathname}?b=${encodeURIComponent(boxId)}`, queryParams: { prompt: 'select_account' } } }).catch(error => ({ error }));
    if (error) Notify.show('error', 'Could Not Sign In', lost(error) ? 'Check your connection.' : error.message);
  }
  // This page's sign-in only, not the account's others. Without a connection it is forgotten
  // here all the same, so the next person at this computer never finds it.
  async function forget() {
    const { error } = await sb.auth.signOut({ scope: 'local' }).catch(error => ({ error }));
    if (error) { try { localStorage.removeItem(KEY); } catch { } }
  }
  async function signOut() {
    P.jobs.forEach(job => stop(job));
    Object.assign(P, { jobs: [], notes: [], user: null, fresh: '' });
    guard?.stop();
    await forget();
    if (P.box) { P.box = { ...P.box, email: null, files: [], listed: undefined, staff: null, names: null }; draw(); }
    await load({ quiet: true });
  }


  /* === WHAT MAY BE UPLOADED ================================================ */
  const known = () => !!P.box?.email && (P.box.listed || !!P.box.staff);
  // Lecturers and assistants can try it before it opens and after the deadline.
  const taking = () => known() && (!!P.box.staff || P.box.state === 'open' || P.box.state === 'late');
  // The files uploaded so far: slot → its versions, newest first.
  function uploaded() {
    const slots = new Map();
    (P.box?.files || []).forEach(f => { if (!slots.has(f.slot)) slots.set(f.slot, []); slots.get(f.slot).push(f); });
    return slots;
  }
  function freeSlots() {
    const used = uploaded();
    return Array.from({ length: P.box.rules.files }, (_, i) => i + 1).filter(slot => !used.has(slot) && !P.jobs.some(job => job.slot === slot));
  }
  // How many more times this file may be replaced.
  function turnsLeft(slot, versions) {
    const { again, times, files } = P.box.rules;
    return !again || slot > files ? 0 : times == null ? Infinity : Math.max(0, times + 1 - versions.length);
  }
  const busy = () => P.jobs.some(job => job.state !== 'failed');

  const extOf = name => /\.[a-z0-9]{1,10}$/i.exec(name || '')?.[0].toLowerCase() || '';
  const typeNames = () => P.box.rules.types.map(t => t.slice(1).toUpperCase()).join(', ');
  // One format under two names; and what a phone calls a file it gives without an ending.
  const TWINS = { '.jpeg': '.jpg', '.jpg': '.jpeg', '.tif': '.tiff', '.tiff': '.tif', '.htm': '.html', '.html': '.htm' };
  const ENDINGS = { 'application/pdf': '.pdf', 'image/jpeg': '.jpg', 'image/png': '.png', 'image/heic': '.heic', 'image/webp': '.webp', 'image/gif': '.gif', 'text/plain': '.txt', 'text/csv': '.csv',
    'application/zip': '.zip', 'application/x-zip-compressed': '.zip', 'application/msword': '.doc', 'application/vnd.ms-excel': '.xls', 'application/vnd.ms-powerpoint': '.ppt',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation': '.pptx', 'video/mp4': '.mp4', 'video/quicktime': '.mov', 'audio/mpeg': '.mp3', 'audio/mp4': '.m4a' };
  // What the file dialog offers. A phone greys out every file whose ending it does not know
  // (.dwg, .rvt), so there such boxes offer all files, checked after choosing.
  function offered() {
    const { types } = P.box.rules, common = new Set([...Object.values(ENDINGS), '.jpeg', '.heif']);
    if (matchMedia('(pointer: coarse)').matches && !types.every(t => common.has(t))) return '';
    return types.flatMap(t => (TWINS[t] ? [t, TWINS[t]] : [t])).join(',');
  }

  // The name a chosen file goes under, or why it can't be uploaded.
  async function check(file) {
    const { types, max_mb: max } = P.box.rules;
    let name = file.name || 'file', ext = extOf(name);
    if (!ext && ENDINGS[file.type]) name += ext = ENDINGS[file.type];
    if (types.length && !types.includes(ext)) {
      if (!types.includes(TWINS[ext])) return { problem: `Only ${typeNames()} files are taken here.` };
      name = name.slice(0, -ext.length) + TWINS[ext];
    }
    if (name.length > 200) return { problem: 'Its name is too long.' };
    if (!file.size) return { problem: 'It is empty.' };
    if (file.size > max * MB) return { problem: `It is ${sizeOf(file.size)}: at most ${max} MB is taken.` };
    // A file only in the cloud, or open in a program that locks it, can't be read.
    try { await file.slice(0, 1).arrayBuffer(); await file.slice(-1).arrayBuffer(); }
    catch { return { problem: 'It can\'t be read. Close it in other programs or save it on this device first.' }; }
    return { name };
  }


  /* === UPLOADING ===========================================================
     One file after another. A job is one file on its way to a slot (file 1, 2, …): waiting,
     sending, lost (the connection went; tried again by itself) or failed, with Try again.
     ======================================================================== */
  const PAUSES = [1500, 4000, 10000];

  // slot: the file to replace, or none for new ones.
  async function take(list, slot = 0) {
    const files = [...list].filter(Boolean);
    if (!files.length || !taking()) return;
    P.notes = [];
    const places = slot ? [slot] : freeSlots(), note = text => { P.notes.push(text); draw(); };
    if (!places.length) return note('Every file is uploaded. Use Replace beside the one to change.');
    if (files.length > places.length) return note(places.length === 1 ? 'Choose one file.' : `Choose at most ${places.length} files.`);
    const ready = [];
    for (const file of files) {
      const { name, problem } = await check(file);
      if (problem) P.notes.push(`${file.name}: ${problem.charAt(0).toLowerCase()}${problem.slice(1)}`); else ready.push({ file, name });
    }
    draw();
    if (!ready.length || !(await sure(slot, ready))) return;
    ready.forEach(({ file, name }, i) => P.jobs.push({ key: `${Date.now()}-${places[i]}`, slot: places[i], file, name, state: 'waiting', part: 0 }));
    draw();
    work();
  }
  // Where a file can't be changed afterwards, or for the last time, that is said first.
  function sure(slot, ready) {
    const { again } = P.box.rules, names = ready.map(r => r.file.name).join('\n');
    if (!again) return confirmDialog(`${names}\n\n${ready.length === 1 ? 'It' : 'They'} cannot be replaced afterwards.`, { title: ready.length === 1 ? 'Upload This File?' : 'Upload These Files?', okLabel: 'Upload', okIcon: 'fa-arrow-up-from-bracket' });
    if (slot && turnsLeft(slot, uploaded().get(slot) || []) === 1) return confirmDialog(`${names}\n\nThis is the last time this file can be replaced.`, { title: 'Last Re-upload', okLabel: 'Upload', okIcon: 'fa-arrow-up-from-bracket' });
    return true;
  }

  let working = false;
  async function work() {
    if (working) return;
    working = true;
    for (let job; (job = P.jobs.find(j => j.state === 'waiting')); ) await send(job);
    working = false;
  }
  function set(job, state) {
    job.state = state;
    if (P.jobs.includes(job)) draw();
  }
  function stop(job) {
    job.stopped = true;
    P.jobs = P.jobs.filter(j => j !== job);
    job.xhr?.abort();
    job.wake?.();
  }

  async function send(job) {
    set(job, 'sending');
    try {
      job.info ??= { file: await UploadDetails.file(job.file), device: await UploadDetails.device() };
      if (job.stopped) return;
      // Let in for an hour: a later try asks again.
      if (!job.ticket || Date.now() - job.ticketAt > 50 * 60000) {
        job.ticket = await persist(job, () => admit(job));
        job.ticketAt = Date.now();
        if (!job.ticket || job.stopped) return stop(job), draw();
      }
      await persist(job, () => transfer(job));
      if (!job.stopped) await arrived(job);
    } catch (error) {
      if (job.stopped) return;
      if (!error.offline && error.hint) { // no longer allowed: the page says how things stand now
        stop(job);
        P.notes = [`${job.file.name}: ${error.message}.`];
        return load({ quiet: true });
      }
      job.problem = error.offline ? 'Not uploaded: the connection was lost.' : `Not uploaded: ${error.message}.`;
      set(job, 'failed');
    }
  }
  // A lost connection: tried again by itself, a few times, sooner when it comes back.
  async function persist(job, step) {
    for (let i = 0; ; i++) {
      try { return await step(); } catch (error) {
        if (!error.offline || job.stopped || i >= PAUSES.length) throw error;
        set(job, 'lost');
        await Promise.race([pause(PAUSES[i]), new Promise(resolve => { job.wake = resolve; })]);
        if (job.stopped) throw error;
        set(job, 'sending');
      }
    }
  }
  // A place for the file; null when the student does not want the name it must have.
  async function admit(job) {
    const ask = as => call('upload_start', { p_box: boxId, p_slot: job.slot, p_name: job.name, p_size: job.file.size, p_info: job.info, ...(as ? { p_as: as } : {}) });
    try { return await ask(job.as); } catch (error) {
      if (error.hint !== 'name' || !error.details) throw error;
      const yes = await confirmDialog(`${job.file.name}\n\nIt must be named:\n${error.details}`, { title: 'Rename File?', okLabel: 'Rename and upload', okIcon: 'fa-pen' });
      if (!yes) return null;
      job.as = error.details;
      return ask(job.as);
    }
  }
  // A plain request rather than the library's, for the progress. No progress for a minute: lost.
  async function transfer(job) {
    const { data: { session } } = await sb.auth.getSession();
    if (!session) throw Object.assign(new Error('You were signed out'), { hint: 'sign_in' });
    return new Promise((resolve, reject) => {
      const xhr = job.xhr = new XMLHttpRequest(), gone = () => reject(Object.assign(new Error('No connection'), { offline: true }));
      let timer = 0;
      const alive = () => { clearTimeout(timer); timer = setTimeout(() => xhr.abort(), 60000); };
      xhr.open('POST', `${cfg.supabaseUrl}/storage/v1/object/${job.ticket.bucket}/${job.ticket.path.split('/').map(encodeURIComponent).join('/')}`);
      Object.entries({ apikey: cfg.supabaseAnonKey, Authorization: `Bearer ${session.access_token}`, 'x-upsert': 'false', 'Content-Type': job.file.type || 'application/octet-stream' })
        .forEach(([name, value]) => xhr.setRequestHeader(name, value));
      xhr.upload.onprogress = event => { alive(); if (event.lengthComputable) progress(job, event.loaded / event.total); };
      xhr.onloadend = () => clearTimeout(timer);
      xhr.onerror = xhr.onabort = gone;
      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) return resolve();
        let message = '';
        try { message = JSON.parse(xhr.responseText).message || ''; } catch { }
        // It had arrived before the connection went.
        if (/already exists|duplicate/i.test(message)) return resolve();
        if (xhr.status >= 500 || xhr.status === 429) return gone();
        reject(new Error(message || `the server refused it (${xhr.status})`));
      };
      alive();
      xhr.send(job.file);
    });
  }
  async function arrived(job) {
    P.jobs = P.jobs.filter(j => j !== job);
    // Shown at once, as the server is about to list it.
    const others = P.box.files.map(f => (f.slot === job.slot ? { ...f, latest: false } : f)), version = 1 + Math.max(0, ...others.filter(f => f.slot === job.slot).map(f => f.version));
    P.box.files = [{ id: job.ticket.id, slot: job.slot, version, latest: true, name: job.ticket.name, original: job.file.name, size: job.file.size, at: new Date(now()).toISOString(), late: P.box.state === 'late', path: job.ticket.path }, ...others]
      .sort((a, b) => a.slot - b.slot || b.version - a.version);
    P.fresh = job.ticket.id;
    draw();
    Notify.show('success', 'Uploaded', job.ticket.name);
    await load({ quiet: true });
  }

  async function download(file, button) {
    button.disabled = true;
    const { data, error } = await sb.storage.from(BUCKET).createSignedUrl(file.path, 300, { download: file.name }).catch(error => ({ error }));
    button.disabled = false;
    if (error) return Notify.show('error', 'Could Not Download', lost(error) ? 'Check your connection.' : error.message);
    const link = document.createElement('a');
    link.href = data.signedUrl;
    link.download = file.name;
    document.body.append(link);
    link.click();
    link.remove();
  }


  /* === WORDS =============================================================== */
  const sizeOf = n => (n >= MB ? `${(n / MB).toFixed(n >= 10 * MB ? 0 : 1).replace(/\.0$/, '')} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
  const dateOf = value => new Date(value).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const shortDate = value => new Date(value).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', ...(new Date(value).getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) });
  // Never more than there is: 47 hours are "1 day".
  function lasting(ms) {
    const minutes = Math.floor(ms / 60000), hours = Math.floor(minutes / 60);
    if (minutes < 1) return 'less than a minute';
    if (hours < 1) return `${minutes} min`;
    if (hours < 24) return `${hours} h${hours < 6 && minutes % 60 ? ` ${minutes % 60} min` : ''}`;
    return many(Math.floor(hours / 24), 'day');
  }
  const FILE_ICONS = { pdf: 'pdf', doc: 'word', docx: 'word', odt: 'word', rtf: 'word', xls: 'excel', xlsx: 'excel', ods: 'excel', csv: 'csv', ppt: 'powerpoint', pptx: 'powerpoint', odp: 'powerpoint',
    jpg: 'image', jpeg: 'image', png: 'image', gif: 'image', heic: 'image', webp: 'image', tif: 'image', tiff: 'image', zip: 'zipper', rar: 'zipper', '7z': 'zipper', txt: 'lines', md: 'lines',
    mp4: 'video', mov: 'video', mp3: 'audio', m4a: 'audio', wav: 'audio', py: 'code', js: 'code', html: 'code', c: 'code', cpp: 'code', java: 'code', m: 'code', r: 'code', ipynb: 'code', dwg: 'drafting' };
  const iconOf = name => { const kind = FILE_ICONS[extOf(name).slice(1)]; return kind === 'drafting' ? 'fa-solid fa-compass-drafting' : `fa-regular fa-file${kind === 'csv' ? '-excel' : kind ? `-${kind}` : ''}`; };
  // The lecturer's text as typed: its lines, and its web addresses as links.
  const plainHtml = text => String(text || '').trim().split(/(https?:\/\/[^\s<>"']*[^\s<>"'.,;:!?)\]])/)
    .map((part, i) => (i % 2 ? `<a href="${x(part)}" target="_blank" rel="noopener noreferrer">${x(part)}</a>` : x(part).replace(/\r?\n/g, '<br>'))).join('');
  // Long file names break after a _ - or . rather than anywhere.
  const nameHtml = name => x(name).replace(/([_.-])(?=[^\s])/g, '$1<wbr>');


  /* === THE PAGE ============================================================ */
  // Drawn again only where something changed, keeping the focus and what was unfolded.
  function fill(node, html) {
    if (node._html === html) return;
    const at = node.contains(document.activeElement) ? document.activeElement.dataset : null;
    const open = [...node.querySelectorAll('details[open]')].map(d => d.dataset.slot);
    node.innerHTML = node._html = html;
    open.forEach(slot => { const d = node.querySelector(`details[data-slot="${slot}"]`); if (d) d.open = true; });
    if (at?.act) [...node.querySelectorAll('[data-act]')].find(b => b.dataset.act === at.act && b.dataset.slot === at.slot && b.dataset.job === at.job)?.focus({ preventScroll: true });
  }
  function draw() {
    const page = el('up-page');
    page.removeAttribute('aria-busy');
    courseColour.apply(document.documentElement, P.box?.course_colours || null);
    document.title = P.box ? `${P.box.title} | ${P.box.course_code || 'Syllabase'}` : 'Upload | Syllabase';
    el('top-user').hidden = el('signout-btn').hidden = !P.user;
    if (P.user) renderTopUser(P.user);
    fill(el('up-head'), P.box ? headHtml() : '');
    fill(el('up-card'), P.box ? cardHtml() : troubleHtml());
  }

  function headHtml() {
    const { box } = P, { opens, due } = box.rules, facts = [], left = Date.parse(due || '') - now();
    const fact = (name, label, value, pill = '', kind = '') => facts.push(`<span class="up-fact">${icon(name)}<span>${label}</span><strong>${x(value)}</strong>${pill ? `<span class="up-pill${kind}">${pill}</span>` : ''}</span>`);
    if (box.state === 'early') fact('fa-solid fa-hourglass-start', 'Opens', dateOf(opens), `In ${lasting(Date.parse(opens) - now())}`);
    if (due) fact('fa-regular fa-clock', 'Deadline', dateOf(due), box.state === 'late' ? 'Late files taken' : box.state === 'closed' ? 'Closed' : box.state === 'open' && left > 0 ? `${lasting(left)} left` : '',
      box.state === 'late' || left > 0 && left < 864e5 ? ' is-soon' : box.state === 'closed' ? ' is-closed' : '');
    return `<p class="up-kicker"><span>${x(box.course_code)}</span>${box.parent && box.parent !== box.title ? `<span>${x(box.parent)}</span>` : ''}</p>
      <h1>${x(box.title)}</h1>
      ${facts.length ? `<div class="up-facts">${facts.join('')}</div>` : ''}
      ${box.instructions ? `<p class="up-instructions">${plainHtml(box.instructions)}</p>` : ''}`;
  }

  const cardOf = (title, aside, body) => `<div class="settings-head"><span>${title}</span>${aside ? `<span>${aside}</span>` : ''}</div>${body}`;
  const messageHtml = (name, text, more = '', actions = '') => `<div class="settings-body up-message"><span class="up-message-icon">${icon(name)}</span><p class="up-message-text">${text}</p>${more ? `<p class="up-message-more">${more}</p>` : ''}${actions ? `<div class="up-actions">${actions}</div>` : ''}</div>`;
  const button = (act, name, label, cls = 'btn-sm', data = '') => `<button type="button" class="${cls}" data-act="${act}"${data}>${name ? icon(name) : ''}<span>${label}</span></button>`;

  function troubleHtml() {
    const again = button('reload', 'fa-solid fa-rotate-right', 'Try again');
    const [name, text, more, actions] = {
      offline: ['fa-solid fa-wifi', 'Could not load. Check your connection.', '', again],
      gone: ['fa-regular fa-folder-open', x(P.message || 'This upload page is no longer available') + '.', 'Open it from the assignment on your course page.', ''],
      missing: ['fa-regular fa-folder-open', 'No assignment chosen.', 'Open this page with the Submit button of an assignment.', ''],
      later: ['fa-solid fa-screwdriver-wrench', 'Uploads are not set up yet.', 'Try again later.', again],
    }[P.trouble] || ['fa-solid fa-triangle-exclamation', 'Could not load.', x(P.message), again];
    return messageHtml(name, text, more, actions);
  }

  const GOOGLE = `<svg class="google-icon" viewBox="0 0 18 18" aria-hidden="true"><path d="M17.64 9.2c0-.637-.057-1.251-.164-1.84H9v3.481h4.844c-.209 1.125-.843 2.078-1.796 2.717v2.258h2.908c1.702-1.567 2.684-3.874 2.684-6.615z" fill="#4285F4"/><path d="M9 18c2.43 0 4.467-.806 5.956-2.18l-2.908-2.259c-.806.54-1.837.86-3.048.86-2.344 0-4.328-1.584-5.036-3.711H.957v2.332A8.997 8.997 0 0 0 9 18z" fill="#34A853"/><path d="M3.964 10.71A5.41 5.41 0 0 1 3.682 9c0-.593.102-1.17.282-1.71V4.958H.957A8.996 8.996 0 0 0 0 9c0 1.452.348 2.827.957 4.042l3.007-2.332z" fill="#FBBC05"/><path d="M9 3.58c1.321 0 2.508.454 3.44 1.345l2.582-2.58C13.463.891 11.426 0 9 0A8.997 8.997 0 0 0 .957 4.958L3.964 7.29C4.672 5.163 6.656 3.58 9 3.58z" fill="#EA4335"/></svg>`;

  function cardHtml() {
    const { box } = P, course = x(box.course_code || 'this course');
    if (!box.email) {
      const what = box.state === 'closed' ? 'Files are no longer taken. Sign in to see yours.' : `Sign in to ${box.state === 'early' ? 'see your files' : 'upload'}`;
      const google = `<button type="button" class="up-google" data-act="signin">${GOOGLE}<span>Sign in with Google</span></button>`;
      return cardOf('Your files', '', insideApp
        ? messageHtml('fa-solid fa-arrow-up-right-from-square', 'Open this page in Chrome or Safari', 'Google does not sign anyone in inside another app.', button('copy-link', 'fa-regular fa-copy', 'Copy link') + google)
        : messageHtml('fa-solid fa-user-lock', what, `For the class list of ${course}. Use your university account.`, google));
    }
    if (!known()) {
      return cardOf('Your files', '', messageHtml('fa-solid fa-user-xmark', `${x(box.email)} is not on the class list of ${course}`,
        'Use your university account, or ask your lecturer to put this email on the list.', button('switch', 'fa-solid fa-right-left', 'Use another account')));
    }

    const slots = uploaded(), { rules } = box, free = taking() ? freeSlots() : [], rows = [], notes = [];
    if (!box.listed) notes.push(['fa-solid fa-flask', 'You teach this course: your uploads here are kept as tests.', '']);
    else if (box.state === 'late' && taking()) notes.push(['fa-solid fa-clock', 'The deadline has passed. Files uploaded now are marked late.', ' is-warning']);
    [...new Set([...slots.keys(), ...P.jobs.map(job => job.slot)])].sort((a, b) => a - b).forEach(slot => rows.push(fileHtml(slot, slots.get(slot) || [], P.jobs.find(job => job.slot === slot))));
    if (!taking() && !rows.length) rows.push(`<li class="up-none">${box.state === 'early' ? `Uploads open ${x(dateOf(rules.opens))}.` : 'You uploaded no file. Files are no longer taken.'}</li>`);
    const count = rules.files > 1 && slots.size <= rules.files ? `${slots.size} of ${rules.files}` : '';
    return cardOf(box.listed ? `${x(box.name)}<span class="up-no">${x(box.student_no)}</span>` : 'Your files', count, `
      ${notes.map(([name, text, kind]) => `<p class="up-note${kind}">${icon(name)}<span>${text}</span></p>`).join('')}
      ${rows.length ? `<ul class="up-files">${rows.join('')}</ul>` : ''}
      ${P.notes.length ? `<div class="up-problems" role="alert">${icon('fa-solid fa-circle-exclamation')}<div>${P.notes.map(text => `<p>${x(text)}</p>`).join('')}</div></div>` : ''}
      ${free.length ? dropHtml(free) : ''}
      ${free.length || busy() || taking() && [...slots].some(([slot, versions]) => turnsLeft(slot, versions) > 0) ? '<p class="up-recorded">Recorded with each upload: your name, the time, this network and device, and the file’s own details.</p>' : ''}`);
  }

  function dropHtml(free) {
    const { rules, names } = P.box, one = free.length === 1;
    const facts = [rules.types.length ? typeNames() : 'Any type of file', `At most ${rules.max_mb} MB${rules.files > 1 ? ' each' : ''}`, rules.files > 1 ? `Up to ${many(rules.files, 'file')}` : '', rules.again ? '' : 'Cannot be replaced afterwards'];
    let naming = '';
    if (names && rules.name_mode !== 'keep') {
      const shown = free.slice(0, 3).map(slot => names[slot - 1]).filter(Boolean), more = free.length > shown.length ? '<span>and so on</span>' : '';
      naming = `<div class="up-naming"><span>${rules.name_mode === 'rename' ? 'Saved as' : 'Name your file'}</span>${shown.map(name => `<span class="up-name"><code>${nameHtml(name)}</code>${rules.name_mode === 'match' && !name.includes('…')
        ? `<button type="button" class="up-copy" data-act="copy" data-name="${x(name)}" title="Copy" aria-label="Copy ${x(name)}">${icon('fa-regular fa-copy')}</button>` : ''}</span>`).join('')}${more}${shown.some(name => name.includes('…')) ? `<span>… is ${rules.name_mode === 'rename' ? 'the name you gave it' : 'your own text'}</span>` : ''}</div>`;
    }
    return `<div class="up-drop" id="up-drop">
        ${icon('fa-solid fa-cloud-arrow-up up-drop-icon')}
        <p class="up-drop-text">Drop ${one ? 'a file' : 'files'} here, or</p>
        ${button('choose', '', one ? 'Choose file' : 'Choose files', 'up-choose')}
        <p class="up-rules">${facts.filter(Boolean).map(fact => `<span>${x(fact)}</span>`).join('')}</p>
        ${naming}
      </div>`;
  }

  function fileHtml(slot, versions, job) {
    const file = versions[0], older = versions.slice(1).filter(f => f.path && !P.box.prune?.includes(f.path)), left = turnsLeft(slot, versions), { rules } = P.box;
    const facts = file ? [`<span class="up-ok">${icon('fa-solid fa-circle-check')}Uploaded ${x(shortDate(file.at))}</span>`, file.late ? '<span class="up-pill is-soon">Late</span>' : '', `<span>${sizeOf(file.size)}</span>`,
      file.original && file.original !== file.name ? `<span class="up-from">was ${nameHtml(file.original)}</span>` : '', file.path ? '' : '<span>No longer stored</span>',
      taking() && rules.again && rules.times != null && slot <= rules.files ? `<span>${left ? `${many(left, 're-upload')} left` : 'No re-uploads left'}</span>` : ''] : [];
    const at = ` data-slot="${slot}"`;
    return `<li class="up-file${file && file.id === P.fresh ? ' is-fresh' : ''}">
        ${icon(`${iconOf(file?.name || job?.name)} up-file-icon`)}
        <div class="up-file-main">
          <span class="up-file-name">${nameHtml(file?.name || job.file.name)}</span>
          ${facts.length ? `<span class="up-file-facts">${facts.filter(Boolean).join('')}</span>` : ''}
        </div>
        ${file ? `<div class="up-file-acts">
          ${file.path ? button('download', 'fa-solid fa-download', 'Download', 'btn-sm btn-secondary', ` data-file="${x(file.id)}"`) : ''}
          ${taking() && left > 0 && !job ? button('replace', 'fa-solid fa-arrows-rotate', 'Replace', 'btn-sm btn-secondary', at) : ''}</div>` : ''}
        ${job ? jobHtml(job, !!file) : ''}
        ${older.length ? `<details class="up-older"${at}><summary>${many(older.length, 'earlier version')}</summary><ul>${older.map(f => `<li><span class="up-older-name">${nameHtml(f.original || f.name)}</span><span>${x(shortDate(f.at))}</span><span>${sizeOf(f.size)}</span>
          <button type="button" class="up-link" data-act="download" data-file="${x(f.id)}">Download</button></li>`).join('')}</ul></details>` : ''}
      </li>`;
  }
  function jobHtml(job, replacing) {
    const key = ` data-job="${x(job.key)}"`, name = replacing ? ` <span class="up-job-name">${nameHtml(job.file.name)}</span>` : '';
    if (job.state === 'failed') return `<div class="up-job is-failed" role="alert"><span class="up-job-text">${x(job.problem)}${name}</span>${button('retry', 'fa-solid fa-rotate-right', 'Try again', 'btn-sm', key)}${button('cancel', '', 'Remove', 'btn-sm btn-secondary', key)}</div>`;
    const text = { waiting: 'Waiting', sending: 'Uploading', lost: 'Connection lost. Trying again' }[job.state], part = Math.round(job.part * 100);
    return `<div class="up-job"${key}><span class="up-job-text" role="status">${text}${name}</span><span class="up-job-part">${part ? `${part}%` : ''}</span>${button('cancel', '', 'Cancel', 'btn-sm btn-secondary', key)}<span class="up-bar"><span style="width:${part}%"></span></span></div>`;
  }
  // Only the bar moves while a file is sent.
  function progress(job, part) {
    job.part = part;
    const row = document.querySelector(`.up-job[data-job="${job.key}"]`), percent = Math.min(99, Math.round(part * 100)); // 100 once it is stored
    if (!row) return;
    row.querySelector('.up-bar > span').style.width = `${percent}%`;
    row.querySelector('.up-job-part').textContent = `${percent}%`;
  }


  /* === CLICKS, DROPS =======================================================  */
  async function copy(text, button) {
    try { await navigator.clipboard.writeText(text); } catch { return Notify.show('error', 'Could Not Copy'); }
    const mark = button.querySelector('i'), before = mark.className;
    mark.className = 'fa-solid fa-check';
    setTimeout(() => { mark.className = before; }, 1500);
  }
  function choose(slot = 0) {
    const input = el('up-input');
    input.dataset.slot = slot;
    input.multiple = !slot && freeSlots().length > 1;
    input.accept = offered();
    input.value = ''; // the same file can be chosen again
    input.click();
  }
  const ACTIONS = {
    signin: signIn,
    switch: async () => { await signOut(); signIn(); },
    reload: async (_, button) => { button.disabled = true; await load(); button.disabled = false; },
    choose: () => choose(),
    replace: d => choose(Number(d.slot)),
    download: (d, button) => { const file = P.box.files.find(f => f.id === d.file); if (file) download(file, button); },
    copy: (d, button) => copy(d.name, button),
    'copy-link': (_, button) => copy(location.href, button),
    cancel: d => { const job = P.jobs.find(j => j.key === d.job); if (job) { stop(job); draw(); } },
    retry: d => { const job = P.jobs.find(j => j.key === d.job); if (job) { set(job, 'waiting'); work(); } },
  };
  document.addEventListener('click', event => {
    const target = event.target.closest?.('[data-act]');
    if (target) ACTIONS[target.dataset.act]?.(target.dataset, target);
  });
  el('up-input').addEventListener('change', event => take(event.target.files, Number(event.target.dataset.slot)));
  el('signout-btn').addEventListener('click', async () => {
    if (busy() && !(await confirmDialog('A file is still uploading.', { title: 'Sign Out?', okLabel: 'Sign out', okIcon: 'fa-right-from-bracket' }))) return;
    signOut();
  });

  // Dropped anywhere on the page: the next file, or the only one again.
  const carriesFiles = event => [...(event.dataTransfer?.types || [])].includes('Files');
  let over = 0;
  const lift = on => document.body.classList.toggle('is-dropping', on && taking());
  window.addEventListener('dragenter', event => { if (carriesFiles(event)) { over++; lift(true); } });
  window.addEventListener('dragleave', event => { if (carriesFiles(event) && --over <= 0) { over = 0; lift(false); } });
  window.addEventListener('dragover', event => { if (carriesFiles(event)) { event.preventDefault(); event.dataTransfer.dropEffect = taking() ? 'copy' : 'none'; } });
  window.addEventListener('drop', event => {
    if (!carriesFiles(event)) return;
    event.preventDefault();
    over = 0;
    lift(false);
    if (!taking()) return;
    const items = [...event.dataTransfer.items].filter(item => item.kind === 'file');
    if (items.some(item => item.webkitGetAsEntry?.()?.isDirectory)) { P.notes = ['A folder can’t be uploaded: make a ZIP of it first.']; return draw(); }
    const slots = uploaded(), only = !freeSlots().length && P.box.rules.files === 1 && !P.jobs.length && turnsLeft(1, slots.get(1) || []) > 0 ? 1 : 0;
    take(event.dataTransfer.files, only);
  });

  window.addEventListener('beforeunload', event => { if (busy()) event.preventDefault(); });
  window.addEventListener('online', () => { P.jobs.forEach(job => job.wake?.()); if (P.trouble === 'offline') load(); });
  // Back in this tab after a while: another device may have uploaded, the deadline may have come.
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && P.box && !P.jobs.length && Date.now() - P.loadedAt > 60000) load({ quiet: true }); });
  setInterval(() => { if (P.box) fill(el('up-head'), headHtml()); }, 20000);

  setupThemeToggle();
  applyThemeDefaults();
  applyOwnerBranding();
  load().then(() => {
    if (refusal) Notify.show('error', 'Not Signed In', /denied|consent/i.test(refusal) ? 'The sign-in was cancelled.' : refusal.replace(/\+/g, ' '));
  });
})();
