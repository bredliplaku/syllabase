// One sign-in for all of Syllabase: the homepage and the course editor, the timetable panel, the
// course pages, uploads and exams use the Google sign-in kept here, so signing in or out on one of
// them does it on all. Browsers keep it for each website apart: syllabase.al has one for its pages
// and the lecturers' folders on it, a lecturer's own domain another.
//
//   Account.user                     { email, name, picture }, or null
//   Account.role, Account.courses    'teacher', 'student' or '' and the courses whose class lists
//                                    have their email (or null), as last told: a hint to draw with
//   Account.look(), lists()          asks the server for both, or for the courses only
//   Account.learn({ role, lists })   what a page was told itself (lists: exam_dashboard's courses)
//   Account.on(changed)              changed(user, expired): signed in or out, here or in another tab
//   Account.use(client), connect()   the page's own Supabase client, or one made for a page without
//   Account.signIn(address)          to Google, and back to that address
//   Account.prompt({ signing })      Google's own prompt, on the homepage while nobody is signed in; cancel()
//   Account.signOut()
//   Account.busy(check)              while check() is true there is unsaved work: nobody is signed out
//   Account.phone                    a phone, so its owner's alone; computers may be shared
//   Account.renew(error)             the server refused the sign-in as over: renewed, true to ask again
//   Account.corner(links)            the person's photo, with a small menu: who, links, Sign out
//
// Plain script. Needs js/config.js and js/session-guard.js; adds the Supabase library and Google's
// script itself where the page has neither.
(function () {
  'use strict';

  const cfg = window.TEACHING_CONFIG;
  const BASE = `sb-${new URL(cfg.supabaseUrl).hostname.split('.')[0]}`, KEY = `${BASE}-auth-token`;
  const ABOUT = 'account';   // localStorage: { email, role, courses, at }, what the server said last
  const ASK = 'account_ask'; // localStorage: signed out, so Google's prompt waits for a click
  const HOUR = 60 * 60 * 1000;

  const get = key => { try { return localStorage.getItem(key); } catch { return null; } };
  const set = (key, value) => { try { localStorage.setItem(key, value); } catch { } };
  const drop = key => { try { localStorage.removeItem(key); } catch { } };
  const json = text => { try { return JSON.parse(text); } catch { return null; } };
  const x = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);


  // ── Who is signed in ──
  // As supabase-js keeps it. An access token past its hour is normal, the refresh token renews it.
  const stored = () => { const kept = json(get(KEY)); return kept?.access_token && kept.refresh_token ? kept : null; };
  function current() {
    const account = stored()?.user, email = String(account?.email || '').toLowerCase(), meta = account?.user_metadata || {};
    return email ? { email, name: meta.full_name || meta.name || email, picture: [meta.avatar_url, meta.picture].find(url => /^https:\/\//.test(url || '')) || '' } : null;
  }
  const about = () => { const known = json(get(ABOUT)); return known && known.email === current()?.email ? known : null; };
  function learn({ lists, ...facts }) {
    const user = current();
    if (lists) Object.assign(facts, { at: Date.now(), courses: lists.map(course => (
      { sheet: course.sheet_name, archived: !!course.archived, code: course.code || '', title: course.title || '', semester: course.semester || '', year: course.year || '' })) });
    if (user) set(ABOUT, JSON.stringify({ ...about(), ...facts, email: user.email }));
  }

  // It ends when unused for an hour, as computers are shared; on a student's own phone, a month.
  const phone = matchMedia('(pointer: coarse)').matches && !matchMedia('(any-pointer: fine)').matches;
  const limit = () => (phone && about()?.role === 'student' ? 30 * 24 * HOUR : HOUR);

  // Before any client reads it: one of no use, or unused for too long, goes. A lecturer's then
  // waits for a click in Google's prompt; a student with one Google account is signed in again.
  function dropExpired() {
    const student = about()?.role === 'student';
    if (get(KEY) && !stored()) drop(KEY);
    if (!SessionGuard.dropExpired(KEY, limit())) return;
    drop(ABOUT);
    if (!student) set(ASK, '1');
  }
  dropExpired();

  // Exams, uploads and each lecturer's website had a sign-in of their own until 2026-12-25; the
  // page that kept it hands it over, once. usedAt: when it was last used, if kept elsewhere.
  function adopt(name, usedAt) {
    const old = `${BASE}-${name}-auth-token`, kept = get(old), used = SessionGuard.usedKey;
    if (!kept) return;
    if (!stored() && json(kept)?.refresh_token) {
      set(KEY, kept);
      set(used(KEY), String(usedAt ?? get(used(old)) ?? 0));
      dropExpired();
    }
    drop(old);
    drop(used(old));
    changed();
  }


  // ── Signed in or out, here or in another tab ──
  const listeners = [], checks = [];
  let shown = current()?.email || '', expiring = false;
  function changed() {
    const user = current();
    if (user) drop(ASK);
    if ((user?.email || '') === shown) return;
    shown = user?.email || '';
    if (user) { cancel(); guard.start(); } else guard.stop();
    const expired = expiring && !user;
    expiring = false;
    listeners.forEach(listener => listener(user, expired));
  }
  window.addEventListener('storage', event => { if (event.key === KEY || event.key === null) changed(); });
  window.addEventListener('pageshow', event => { if (event.persisted) changed(); });

  const guard = SessionGuard.watch({
    storageKey: KEY, limit, hasUnsavedWork: () => checks.some(check => check()),
    onExpire: () => { expiring = true; signOut({ ask: about()?.role !== 'student' }); },
  });
  if (shown) { drop(ASK); guard.start(); }


  // ── The Supabase client, one a page ──
  const added = {};
  function script(src) {
    return added[src] ||= new Promise((resolve, reject) => {
      const node = Object.assign(document.createElement('script'), { src, async: true, onload: resolve });
      node.onerror = () => { node.remove(); delete added[src]; reject(new TypeError(`Failed to fetch: ${src}`)); };
      document.head.append(node);
    });
  }
  // A request without an answer after half a minute counts as no connection.
  async function patiently(input, init = {}) {
    const stop = new AbortController(), timer = setTimeout(() => stop.abort(), 30000);
    try { return await fetch(input, { ...init, signal: init.signal || stop.signal }); }
    catch (error) { throw stop.signal.aborted ? new TypeError('Failed to fetch: no answer in time') : error; }
    finally { clearTimeout(timer); }
  }
  let client = null, connecting = null;
  function use(made) {
    client = made;
    client.auth.onAuthStateChange(() => { setTimeout(changed); }); // once the library is done with it
    return client;
  }
  function connect() {
    if (client) return Promise.resolve(client);
    connecting ||= (window.supabase ? Promise.resolve() : script('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/dist/umd/supabase.min.js'))
      .then(() => client || use(supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, {
        auth: { flowType: 'implicit', storageKey: KEY, persistSession: true,
          detectSessionInUrl: /\/upload\/(index\.html)?$/.test(location.pathname) }, // elsewhere the address after # is a course
        global: { fetch: patiently },
      }))).finally(() => { connecting = null; });
    return connecting;
  }

  // The library renews a sign-in by this computer's clock. Where that runs behind, as some in the
  // labs do, the server counts it as over first: renewed then, and the question asked again.
  const renew = async error => /^PGRST30[13]$/.test(error?.code || '') && !!stored() && !(await client.auth.refreshSession()).error;
  async function ask(fn, args) {
    const made = await connect();
    let { data, error } = await made.rpc(fn, args);
    if (error && await renew(error)) ({ data, error } = await made.rpc(fn, args));
    if (error) throw error;
    return data;
  }

  // The courses whose class lists have their email.
  async function lists() {
    const email = current()?.email, data = await ask('exam_dashboard', { p_token: null });
    if (current()?.email === email) learn({ lists: data?.courses || [] });
  }
  // With whether they teach: a lecturer or assistant is a 'teacher', anyone else a 'student'.
  let looking = null;
  function look() {
    const email = current()?.email;
    if (!email) return Promise.resolve();
    if (looking?.email === email) return looking.answer;
    const role = ask('teaching_access').then(data => { if (current()?.email === email) learn({ role: data ? 'teacher' : 'student' }); });
    const answer = Promise.all([role, lists()]).finally(() => { if (looking?.answer === answer) looking = null; });
    looking = { email, answer };
    return answer;
  }


  // ── Signing in ──
  // Google always asks which account: phones and lab computers often have several.
  async function signIn(address) {
    cancel();
    const made = await connect();
    const { error } = await made.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: address, queryParams: { prompt: 'select_account' } } });
    if (error) throw error;
  }

  // Google's prompt, as on Stando: the one Google account that has signed in here before goes on by
  // itself, several wait to be chosen. After a sign-out it waits for a click, or signing out would
  // sign straight in again. signing(on): on while the choice is checked.
  // Only on Syllabase's homepage (and its ?manage), whoever asks: over a course or an exam it is in
  // the way.
  // The nonce: Google puts its SHA-256 in the token, Supabase checks it against the one sent.
  // The website's address must be among the Google client's authorised origins; else nothing shows.
  const homepage = location.origin + location.pathname.replace(/index\.html$/, '') === cfg.appBaseUrl;
  let asked = null, nonce = '';
  async function prompt({ signing = () => { } } = {}) {
    if (!homepage || stored() || !window.crypto?.subtle) return;
    if (asked) { asked.signing = signing; return; }
    const mine = asked = { signing };
    const google = await googleId();
    if (asked !== mine) return;
    if (!google || stored()) { asked = null; return; }
    nonce = Array.from(crypto.getRandomValues(new Uint8Array(24)), byte => byte.toString(16).padStart(2, '0')).join('');
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(nonce));
    if (asked !== mine) return;
    google.initialize({
      client_id: cfg.googleClientId, callback: chosen, context: 'signin',
      nonce: Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join(''),
      auto_select: !get(ASK), cancel_on_tap_outside: false, itp_support: true, use_fedcm_for_prompt: true,
    });
    google.prompt();
  }
  async function chosen({ credential }) {
    const mine = asked;
    mine?.signing(true);
    const { error } = await connect().then(made => made.auth.signInWithIdToken({ provider: 'google', token: credential, nonce })).catch(error => ({ error }));
    if (asked === mine) asked = null;
    if (!error) return changed();
    mine?.signing(false);
    window.Notify?.show('error', 'Could Not Sign In', /failed to fetch|networkerror|load failed/i.test(error.message || '') ? 'Check your connection.' : error.message);
  }
  function cancel() {
    if (!asked) return;
    asked = null;
    try { window.google.accounts.id.cancel(); } catch { }
  }
  // Google's script: the page's own tag, or added now.
  let gsi = null;
  function googleId() {
    const ready = () => window.google?.accounts?.id || null;
    if (ready()) return Promise.resolve(ready());
    return gsi ||= new Promise(resolve => {
      const own = document.querySelector('script[src^="https://accounts.google.com/gsi/client"]');
      const loaded = () => resolve(ready()), failed = () => { gsi = null; resolve(null); };
      if (!own) return script('https://accounts.google.com/gsi/client').then(loaded, failed);
      own.addEventListener('load', loaded);
      own.addEventListener('error', failed);
    });
  }


  // ── Signing out ──
  // This browser only, not the account's other computers and phones. Without an answer from the
  // server it is forgotten here all the same, so the next person at this computer never finds it.
  async function signOut({ ask = true } = {}) {
    guard.stop();
    if (ask) {
      set(ASK, '1');
      try { window.google?.accounts?.id?.disableAutoSelect(); } catch { }
      try { navigator.credentials?.preventSilentAccess?.()?.catch(() => { }); } catch { }
    }
    // First, so it is over even if the page closes before the answer (dropExpired).
    drop(SessionGuard.usedKey(KEY));
    drop(ABOUT);
    const answer = connect().then(made => made.auth.signOut({ scope: 'local' })).catch(error => ({ error }));
    const { error } = await Promise.race([answer, new Promise(done => setTimeout(done, 5000, { error: true }))]);
    if (error) drop(KEY);
    changed();
  }


  // ── The photo, and its menu ──
  const photo = user => `<span class="account-photo" aria-hidden="true">${x(user.name.split(/[\s@._-]+/).filter(Boolean).slice(0, 2).map(part => part[0]).join('').toLocaleUpperCase())}${user.picture
    ? `<img src="${x(user.picture)}" alt="" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}</span>`;
  // links(): what the page adds to the menu, as [{ href, icon, label, detail, colour }]; asked each
  // time it opens. leave(): asked before signing out; false stops it.
  function corner({ links = () => [], leave = () => true } = {}) {
    const node = Object.assign(document.createElement('div'), { className: 'account' });
    let menu = null;
    const button = () => node.querySelector('.account-button');
    const close = (refocus = false) => {
      menu?.remove();
      menu = null;
      button()?.setAttribute('aria-expanded', 'false');
      if (refocus) button()?.focus();
    };
    const draw = user => {
      close();
      node.hidden = !user;
      node.innerHTML = user ? `<button type="button" class="account-button" aria-expanded="false" aria-label="Account" title="${x(user.name)}">${photo(user)}</button>` : '';
    };
    // Above everything where the browser can (a popover, there placed by hand), so a row that
    // scrolls sideways never cuts it; else under the photo by its styles.
    function place() {
      if (!menu?.popover) return;
      const box = button().getBoundingClientRect(), page = document.documentElement;
      menu.style.inset = `${box.bottom + scrollY + 8}px ${Math.max(12, page.clientWidth - box.right)}px auto auto`;
    }
    function open() {
      const user = current();
      if (!user) return draw(null);
      menu = Object.assign(document.createElement('div'), { className: 'account-menu' });
      menu.innerHTML = [
        `<p class="account-who"><strong>${x(user.name)}</strong>${user.name === user.email ? '' : `<span>${x(user.email)}</span>`}</p>`,
        links().map(link => `<a href="${x(link.href)}"${link.colour ? ` style="--course:${x(link.colour)}"` : ''}><i class="${x(link.icon)}" aria-hidden="true"></i><span>${x(link.label)}${link.detail ? `<small>${x(link.detail)}</small>` : ''}</span></a>`).join(''),
        '<button type="button" class="account-leave"><i class="fa-solid fa-right-from-bracket" aria-hidden="true"></i><span>Sign out</span></button>',
      ].filter(Boolean).join('<hr>');
      node.append(menu);
      if (menu.showPopover) { menu.popover = 'manual'; menu.showPopover(); place(); }
      button().setAttribute('aria-expanded', 'true');
    }
    window.addEventListener('resize', place);
    node.addEventListener('click', async event => {
      if (event.target.closest('.account-button')) { if (menu) close(); else open(); return; }
      if (event.target.closest('a')) return close();
      if (!event.target.closest('.account-leave') || !(await leave())) return;
      event.target.closest('button').disabled = true;
      await signOut();
      close();
    });
    document.addEventListener('click', event => { if (menu && !node.contains(event.target)) close(); });
    document.addEventListener('keydown', event => { if (menu && event.key === 'Escape') { event.stopPropagation(); close(true); } });
    draw(current());
    listeners.push(draw);
    return node;
  }

  window.Account = {
    KEY, get user() { return current(); }, get role() { return about()?.role || ''; }, get courses() { return about()?.courses || null; },
    get lookedAt() { return about()?.at || 0; }, phone, learn, look, lists, on: listener => listeners.push(listener), adopt, use, connect, renew,
    signIn, signOut, prompt, cancel, busy: check => checks.push(check), corner,
  };
})();
