/* ==========================================================================
   scripts.js — the students' upload page: /upload/?b=<upload box>.

   An upload box is a row of an assignment or a module ("Upload" in the course editor). Its card on
   the course page has a small uploader of its own (js/mini.js) and opens this page. Students sign
   in with Google, and only those on the course's class list go on. The course's own lecturers and
   assistants can try the page at any time: what they upload is kept as a test.

   The student's files are js/card.js's, sending them js/uploader.js's; here is the page around
   them: the course, the title, the deadline, the rules, the instructions.

   Plain (non-module) script. Loads last: after ../js/config.js, dialogs.js, notify.js,
   session-guard.js, account.js, ../exam/js/common.js, js/file-details.js, js/uploader.js and js/card.js.
   ========================================================================== */
(function () {
  'use strict';

  const el = id => document.getElementById(id);
  const { x, many, dateOf, lasting, plainHtml } = Uploader.words;


  /* === THE BOX, AND THE WAY BACK FROM GOOGLE ===============================
     Google returns the student to the same address, with the sign-in after its #. The tab
     remembers the box as well, in case the address came back without it. Signed in from a
     course page (js/mini.js), the student goes back to it.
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
  const back = (() => {
    if (!returned) return '';
    try {
      const address = sessionStorage.getItem('uploadBack');
      sessionStorage.removeItem('uploadBack');
      return address && new URL(address, location.origin).origin === location.origin ? address : '';
    } catch { return ''; }
  })();
  // The sign-in in the address has been read.
  function settled() {
    if (back) {
      try { sessionStorage.setItem('uploadReturn', JSON.stringify({ box: boxId, refused: !!refusal })); } catch { }
      location.replace(back);
      return false;
    }
    if (returned && location.hash !== '' || /#$/.test(location.href) || inAddress.has('error')) history.replaceState(history.state, '', `${location.pathname}?b=${encodeURIComponent(boxId)}`);
  }


  /* === THE PAGE ============================================================ */
  const card = UploadCard.open({ node: el('up-card'), box: boxId, ask: confirmDialog, settled, draw });
  const { P, now, load, taking } = card.U;

  function draw({ P }) {
    el('up-page').removeAttribute('aria-busy');
    courseColour.apply(document.documentElement, P.box?.course_colours || null);
    document.title = P.box ? `${P.box.course_code || ''} ${P.box.title}`.trim() : 'Upload';
    el('top-user').hidden = el('signout-btn').hidden = !P.user;
    if (P.user) renderTopUser(P.user);
    head(P);
  }
  function head({ box }) {
    el('up-head').hidden = !box;
    UploadCard.fill(el('up-head'), box ? headHtml(box) : '');
    el('up-about').hidden = !box?.instructions;
    UploadCard.fill(el('up-about'), box?.instructions ? plainHtml(box.instructions) : '');
  }

  function headHtml(box) {
    const { opens, due, types, files, max_mb: max, again } = box.rules, left = Date.parse(due || '') - now(), facts = [];
    const fact = (html, when = '', soon = false) => facts.push(`<span>${html}${when ? `<strong class="up-when${soon ? ' is-soon' : ''}">${when}</strong>` : ''}</span>`);
    if (box.state === 'early') fact(`Opens ${x(dateOf(opens))}`, `In ${lasting(Date.parse(opens) - now())}`);
    // Opens and closes on one day, such as a lab: the date once.
    if (due) fact(`Due ${x(box.state === 'early' && new Date(opens).toDateString() === new Date(due).toDateString() ? dateOf(due).slice(-5) : dateOf(due))}`, box.state === 'late' ? 'Late files accepted' : box.state === 'closed' ? 'Closed' : box.state === 'open' && left > 0 ? `${lasting(left)} left` : '',
      box.state === 'late' || box.state === 'open' && left < 864e5);
    if (box.state === 'closed' && !due) fact('<strong>Closed</strong>'); // the course ended
    if (types.length) fact(x(card.U.typeNames()));
    if (files > 1) fact(`Up to ${many(files, 'file')}`);
    fact(`Max ${max} MB${files > 1 ? ' each' : ''}`);
    if (!again) fact('No re-uploads');
    return `<p class="up-kicker"><span>${x(box.course_code)}</span>${box.parent && box.parent !== box.title ? `<span>${x(box.parent)}</span>` : ''}</p>
      <h1>${x(box.title)}</h1>
      <div class="up-facts">${facts.join('')}</div>`;
  }

  el('signout-btn').addEventListener('click', card.leave);

  // Dropped anywhere on the page.
  const { carries } = UploadCard;
  let over = 0;
  const lift = on => el('up-card').classList.toggle('is-dropping', on && taking());
  window.addEventListener('dragenter', event => { if (carries(event)) { over++; lift(true); } });
  window.addEventListener('dragleave', event => { if (carries(event) && --over <= 0) { over = 0; lift(false); } });
  window.addEventListener('dragover', event => { if (carries(event)) { event.preventDefault(); event.dataTransfer.dropEffect = taking() ? 'copy' : 'none'; } });
  window.addEventListener('drop', event => {
    if (!carries(event)) return;
    event.preventDefault();
    over = 0;
    lift(false);
    card.drop(event.dataTransfer);
  });

  setInterval(() => { if (P.box) head(P); }, 20000);

  setupThemeToggle();
  applyThemeDefaults();
  applyOwnerBranding();
  load().then(() => {
    if (refusal && !back) Notify.show('error', 'Not Signed In', /denied|consent/i.test(refusal) ? 'The sign-in was cancelled.' : refusal.replace(/\+/g, ' '));
    if (P.box && !Uploader.insideApp) Account.prompt(); // only while signed out
  });
})();
