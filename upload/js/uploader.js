// Uploading to an upload box, for the students' upload page (/upload/) and the small uploader in
// a course page's card; js/card.js shows it. Nothing is decided here; the
// database does (supabase/uploads/student-uploads.sql):
//   upload_box(box)    the box and its rules; signed in, the student's own files too
//   upload_start(…)    lets one file in: whose it is, its name, what is recorded with it
// The file then goes straight to Storage, to the path upload_start gave. The same rules are checked
// here first, so a file that would be refused is never sent.
//
//   Uploader.open({ box, draw, ask, progress, … })   one box; draw() is called as its state (.P) changes
//   Uploader.words                                   sizes, dates, file icons
//
// Plain script. Needs supabase-js, js/config.js, notify.js, session-guard.js and file-details.js.
(function () {
  'use strict';

  const MB = 1048576, BUCKET = 'assignment-uploads';
  const cfg = window.TEACHING_CONFIG;
  const KEY = `sb-${new URL(cfg.supabaseUrl).hostname.split('.')[0]}-upload-auth-token`; // uploading's own sign-in, one for both
  const x = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const many = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

  // ── The server ──
  // A request without an answer after this long counts as no connection.
  async function patiently(input, init = {}) {
    const stop = new AbortController(), timer = setTimeout(() => stop.abort(), 30000);
    try { return await fetch(input, { ...init, signal: init.signal || stop.signal }); }
    catch (error) { throw stop.signal.aborted ? new TypeError('Failed to fetch: no answer in time') : error; }
    finally { clearTimeout(timer); }
  }
  // Someone is signed in here, whether or not the server still takes it.
  const holds = () => { try { return !!JSON.parse(localStorage.getItem(KEY))?.refresh_token; } catch { return false; } };
  let sb = null, guard = null; // one sign-in, whichever boxes are open
  const opened = new Set();
  function connect() {
    if (sb || !window.supabase) return;
    SessionGuard.dropExpired(KEY); // unused for an hour: opens signed out
    sb = supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, {
      auth: { flowType: 'implicit', storageKey: KEY, persistSession: true,
        detectSessionInUrl: /\/upload\/(index\.html)?$/.test(location.pathname) }, // elsewhere the address is the course's
      global: { fetch: patiently },
    });
    guard = SessionGuard.watch({ storageKey: KEY, hasUnsavedWork: () => [...opened].some(box => box.busy()), onExpire: async () => {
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

  // ── Signing in ──
  // Google does not sign anyone in inside another app's own browser (a link opened from a chat).
  const insideApp = /FBAN|FBAV|FB_IAB|Instagram|Line\/|MicroMessenger|Snapchat|TikTok|musical_ly|Bytedance|LinkedInApp|WhatsApp|Viber|Telegram|; wv\)/i.test(navigator.userAgent)
    || (/iPhone|iPad|iPod/.test(navigator.userAgent) && !/Safari\//.test(navigator.userAgent));
  // This sign-in only, not the account's others. Without a connection it is forgotten here all
  // the same, so the next person at this computer never finds it.
  async function forget() {
    const { error } = await sb.auth.signOut({ scope: 'local' }).catch(error => ({ error }));
    if (error) { try { localStorage.removeItem(KEY); } catch { } }
  }
  async function signOut() {
    opened.forEach(box => box.empty());
    guard?.stop();
    await forget();
    await Promise.all([...opened].map(box => box.load({ quiet: true })));
  }

  // ── Words ──
  const extOf = name => /\.[a-z0-9]{1,10}$/i.exec(name || '')?.[0].toLowerCase() || '';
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
  const nameHtml = name => { // .pdf stays with the word before it
    const end = /\.[^.\s]{1,8}$/.exec(name)?.index ?? name.length;
    return x(name.slice(0, end)).replace(/([_.-])(?=[^\s])/g, '$1<wbr>') + x(name.slice(end));
  };

  // ── One box ──
  // box: its id. ask(text, { title, okLabel, okIcon }): a question, true for yes. progress(job,
  // part): how far a file is, 0 to 1. settled(): the sign-in in the address has been read; false
  // when the page is about to be left.
  // back: the address Google's sign-in comes back to (a course page), else this page.
  function open({ box: boxId, draw, ask, progress, settled = () => true, back = null }) {
    // box: upload_box's answer; user: the Google account; trouble: why there is nothing to show
    // ('offline', 'gone', 'missing', 'later'); jobs: files being uploaded; notes: what was wrong
    // with the files just chosen; skew: the server's clock less this one's.
    const P = { box: null, user: null, trouble: '', jobs: [], notes: [], fresh: '', skew: 0, loadedAt: 0 };
    const now = () => Date.now() + P.skew;

    let loading = 0;
    // quiet: what is shown stays when the server can't be reached.
    async function load({ quiet = false } = {}) {
      const mine = ++loading;
      if (!boxId) return fail('missing');
      connect();
      if (!sb) return fail('offline');
      try {
        let { data: { session } } = await sb.auth.getSession(), box;
        if (settled() === false) return; // on its way back to the course page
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
    // It changes by itself when uploads open and when the deadline comes.
    let turn = 0;
    function schedule() {
      clearTimeout(turn);
      const next = [P.box.rules.opens, P.box.rules.due].map(t => Date.parse(t || '')).filter(t => t > now()).sort((a, b) => a - b)[0];
      if (next) turn = setTimeout(() => load({ quiet: true }), Math.min(next - now() + 1500, 6 * 3600000));
    }

    // Always asks which account: phones and lab computers often have several. A course page's
    // sign-in also passes through /upload/ (the address Google knows), which goes back to it.
    async function signIn() {
      try {
        sessionStorage.setItem('uploadBox', boxId);
        if (back) sessionStorage.setItem('uploadBack', back()); else sessionStorage.removeItem('uploadBack');
      } catch { }
      const page = back ? new URL('upload/', cfg.appBaseUrl).href : `${location.origin}${location.pathname}`;
      const { error } = await sb.auth.signInWithOAuth({ provider: 'google',
        options: { redirectTo: `${page}?b=${encodeURIComponent(boxId)}`, queryParams: { prompt: 'select_account' } } }).catch(error => ({ error }));
      if (error) Notify.show('error', 'Could Not Sign In', lost(error) ? 'Check your connection.' : error.message);
    }
    // Signed out, here or in another box: nothing of the student stays on screen.
    function empty() {
      P.jobs.forEach(job => stop(job));
      Object.assign(P, { jobs: [], notes: [], user: null, fresh: '' });
      if (P.box) { P.box = { ...P.box, email: null, files: [], listed: undefined, staff: null, names: null }; draw(); }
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
      if (!again) return ask(`${names}\n\n${ready.length === 1 ? 'It' : 'They'} cannot be replaced afterwards.`, { title: ready.length === 1 ? 'Upload This File?' : 'Upload These Files?', okLabel: 'Upload', okIcon: 'fa-arrow-up-from-bracket' });
      if (slot && turnsLeft(slot, uploaded().get(slot) || []) === 1) return ask(`${names}\n\nThis is the last time this file can be replaced.`, { title: 'Last Re-upload', okLabel: 'Upload', okIcon: 'fa-arrow-up-from-bracket' });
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
      const enter = as => call('upload_start', { p_box: boxId, p_slot: job.slot, p_name: job.name, p_size: job.file.size, p_info: job.info, ...(as ? { p_as: as } : {}) });
      try { return await enter(job.as); } catch (error) {
        if (error.hint !== 'name' || !error.details) throw error;
        const yes = await ask(`${job.file.name}\n\nIt must be named:\n${error.details}`, { title: 'Rename File?', okLabel: 'Rename and upload', okIcon: 'fa-pen' });
        if (!yes) return null;
        job.as = error.details;
        return enter(job.as);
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
        xhr.upload.onprogress = event => { alive(); if (event.lengthComputable) progress(job, job.part = event.loaded / event.total); };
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

    // Back in this tab: signed in or out elsewhere, another device's upload, the deadline.
    const seen = () => {
      if (document.visibilityState === 'visible' && P.box && !P.jobs.length && (holds() !== !!P.user || Date.now() - P.loadedAt > 60000)) load({ quiet: true });
    };
    const online = () => { P.jobs.forEach(job => job.wake?.()); if (P.trouble === 'offline') load(); };
    document.addEventListener('visibilitychange', seen);
    window.addEventListener('online', online);

    const U = { P, now, load, signIn, signOut, empty, known, taking, uploaded, freeSlots, turnsLeft, busy, typeNames, offered, take, download,
      cancel: key => { const job = P.jobs.find(j => j.key === key); if (job) { stop(job); draw(); } },
      retry: key => { const job = P.jobs.find(j => j.key === key); if (job) { set(job, 'waiting'); work(); } } };
    opened.add(U);
    return U;
  }

  window.addEventListener('beforeunload', event => { if ([...opened].some(box => box.busy())) event.preventDefault(); });

  window.Uploader = { open, insideApp, signedIn: () => { SessionGuard.dropExpired(KEY); return holds(); }, words: { x, many, sizeOf, dateOf, shortDate, lasting, iconOf, extOf, nameHtml, plainHtml } };
})();
