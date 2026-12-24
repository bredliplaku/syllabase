// What a student sees of an upload box: their files, those on their way, where to drop the next
// one, or why there is nothing yet. Two frames hold it: the upload page (js/scripts.js) and, in
// short, the assignment's card on the course page (js/mini.js). Signing in, checking and sending
// the files is js/uploader.js's; the looks are css/card.css's.
//
//   UploadCard.open({ node, box, mini, ask, draw, settled, back })   → { U, refresh, drop, ... }
//
// Plain script. Needs js/uploader.js.
(function () {
  'use strict';

  const { x, many, sizeOf, dateOf, shortDate, iconOf, nameHtml } = Uploader.words;
  const icon = name => `<i class="${name}" aria-hidden="true"></i>`;
  const button = (act, name, label, cls = '', data = '') => `<button type="button" class="up-btn${cls}" data-act="${act}"${data}>${name ? icon(name) : ''}<span>${label}</span></button>`;
  const GOOGLE = `<svg class="google-icon" viewBox="0 0 18 18" aria-hidden="true"><path d="M17.64 9.2c0-.637-.057-1.251-.164-1.84H9v3.481h4.844c-.209 1.125-.843 2.078-1.796 2.717v2.258h2.908c1.702-1.567 2.684-3.874 2.684-6.615z" fill="#4285F4"/><path d="M9 18c2.43 0 4.467-.806 5.956-2.18l-2.908-2.259c-.806.54-1.837.86-3.048.86-2.344 0-4.328-1.584-5.036-3.711H.957v2.332A8.997 8.997 0 0 0 9 18z" fill="#34A853"/><path d="M3.964 10.71A5.41 5.41 0 0 1 3.682 9c0-.593.102-1.17.282-1.71V4.958H.957A8.996 8.996 0 0 0 0 9c0 1.452.348 2.827.957 4.042l3.007-2.332z" fill="#FBBC05"/><path d="M9 3.58c1.321 0 2.508.454 3.44 1.345l2.582-2.58C13.463.891 11.426 0 9 0A8.997 8.997 0 0 0 .957 4.958L3.964 7.29C4.672 5.163 6.656 3.58 9 3.58z" fill="#EA4335"/></svg>`;
  const googleHtml = `<button type="button" class="up-google" data-act="signin">${GOOGLE}<span>Sign in with Google</span></button>`;

  // Written again only where something changed, keeping the focus and what was unfolded.
  function fill(node, html) {
    if (node._html === html) return;
    const at = node.contains(document.activeElement) ? document.activeElement.dataset : null;
    const unfolded = [...node.querySelectorAll('details[open]')].map(d => d.dataset.slot);
    node.innerHTML = node._html = html;
    unfolded.forEach(slot => { const d = node.querySelector(`details[data-slot="${slot}"]`); if (d) d.open = true; });
    if (at?.act) [...node.querySelectorAll('[data-act]')].find(b => b.dataset.act === at.act && b.dataset.slot === at.slot && b.dataset.job === at.job)?.focus({ preventScroll: true });
  }

  // node: the card, emptied and filled here. mini: the course page's short one, which has the
  // rules and the title around it already, and asks its questions in place. ask: a dialog
  // instead. draw(U): called after each drawing.
  function open({ node, box, mini = false, ask = null, draw: drawn = () => { }, settled, back }) {
    const body = document.createElement('div'), input = document.createElement('input');
    let question = null;
    body.className = 'up-body';
    Object.assign(input, { type: 'file', hidden: true, className: 'up-input', tabIndex: -1 });
    node.replaceChildren(body, input); // the input outside what is written again while its dialog is open

    const askHere = (text, { title, okLabel, okIcon = 'fa-check' }) => new Promise(resolve => {
      question?.answer(false);
      question = { text, title, okLabel, okIcon, answer: yes => { question = null; resolve(yes); draw(); } };
      draw();
      body.querySelector('[data-act="yes"]')?.focus({ preventScroll: true });
    });
    const say = ask || askHere;
    const U = Uploader.open({ box, draw, ask: say, progress, settled, back });
    const { P, load, signIn, signOut, known, taking, uploaded, freeSlots, turnsLeft, busy, typeNames, offered, take, download } = U;

    function draw() {
      node.removeAttribute('aria-busy');
      if (!P.user && question) return question.answer(false);
      const before = body.querySelector('.up-ask, .up-problems')?.className;
      fill(body, P.box ? bodyHtml() : troubleHtml());
      // A question, or what is wrong with a file, is never left below the screen.
      const said = body.querySelector('.up-ask, .up-problems');
      if (said && said.className !== before) said.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
      drawn(U);
    }

    // A state instead of files.
    const messageHtml = (name, text, more = '', actions = '') => `<div class="up-message">${mini ? '' : `<span class="up-message-icon">${icon(name)}</span>`}${text ? `<p class="up-message-text">${text}</p>` : ''}${more ? `<p class="up-message-more">${more}</p>` : ''}${actions ? `<div class="up-actions">${actions}</div>` : ''}</div>`;
    function troubleHtml() {
      const again = button('reload', 'fa-solid fa-rotate-right', 'Try again', ' is-main');
      const [name, text, more, actions] = {
        offline: ['fa-solid fa-wifi', 'Could not load. Check your connection.', '', again],
        gone: ['fa-regular fa-folder-open', `${x(P.message || 'This upload page is no longer available')}.`, mini ? '' : 'Open it from the assignment on your course page.', ''],
        missing: ['fa-regular fa-folder-open', 'No assignment chosen.', 'Open this page from an assignment on your course page.', ''],
        later: ['fa-solid fa-screwdriver-wrench', 'Uploads are not set up yet.', 'Try again later.', again],
      }[P.trouble] || ['fa-solid fa-triangle-exclamation', 'Could not load.', x(P.message), again];
      return messageHtml(name, text, more, actions);
    }

    function bodyHtml() {
      const { box } = P, { rules } = box;
      if (!box.email) {
        if (Uploader.insideApp) return messageHtml('fa-solid fa-arrow-up-right-from-square', 'Open this page in Chrome or Safari to sign in', '', button('copy-link', 'fa-regular fa-copy', 'Copy link', ' is-main') + googleHtml);
        return messageHtml('fa-solid fa-user-lock', mini ? '' : box.state === 'closed' ? 'Files are no longer taken. Sign in to see yours.' : `Sign in to ${box.state === 'early' ? 'see your files' : 'upload'}`, '', googleHtml);
      }
      if (!known()) {
        return messageHtml('fa-solid fa-user-xmark', `${x(box.email)} is not on the class list of ${x(box.course_code || 'this course')}`,
          'Use your university account, or ask your lecturer to add this one.', button('switch', 'fa-solid fa-right-left', 'Use another account', ' is-main'));
      }

      const slots = uploaded(), free = taking() ? freeSlots() : [], rows = [], notes = [];
      if (!box.listed) notes.push(['fa-solid fa-flask', 'You teach this course, so your files are kept as tests.', '']);
      else if (box.state === 'late' && taking()) notes.push(['fa-solid fa-clock', 'The deadline has passed. Files uploaded now are marked late.', ' is-warning']);
      [...new Set([...slots.keys(), ...P.jobs.map(job => job.slot)])].sort((a, b) => a - b).forEach(slot => rows.push(fileHtml(slot, slots.get(slot) || [], P.jobs.find(job => job.slot === slot))));
      if (!taking() && !rows.length) rows.push(`<li class="up-none">${box.state === 'early' ? `Uploads open ${x(dateOf(rules.opens))}.` : 'You uploaded no file. Files are no longer taken.'}</li>`);
      const count = rules.files > 1 && slots.size <= rules.files ? `<span class="up-count">${slots.size} of ${rules.files}</span>` : '';
      const who = box.listed ? `<span class="up-who-name">${x(box.name)}</span><span class="up-no">${x(box.student_no)}</span>` : `<span class="up-who-name">${x(P.user?.name || box.email)}</span>`;
      return `<div class="up-who"><span class="up-whose">${who}</span>${count}${mini ? '<button type="button" class="up-link" data-act="signout">Sign out</button>' : ''}</div>
        ${notes.map(([name, text, kind]) => `<p class="up-note${kind}">${icon(name)}<span>${text}</span></p>`).join('')}
        ${rows.length ? `<ul class="up-files">${rows.join('')}</ul>` : ''}
        ${P.notes.length ? `<div class="up-problems" role="alert">${icon('fa-solid fa-circle-exclamation')}<div>${P.notes.map(text => `<p>${x(text)}</p>`).join('')}</div></div>` : ''}
        ${question ? questionHtml() : free.length ? dropHtml(free) : ''}
        ${free.length || busy() || taking() && [...slots].some(([slot, versions]) => turnsLeft(slot, versions) > 0) ? '<p class="up-recorded">Your network, your device and the file’s own details are recorded.</p>' : ''}`;
    }

    const questionHtml = () => `<div class="up-ask" role="alertdialog" aria-label="${x(question.title)}">
        <strong>${x(question.title)}</strong><p>${x(question.text).replace(/\n+/g, '<br>')}</p>
        <div class="up-ask-acts">${button('no', '', 'Cancel')}${button('yes', `fa-solid ${question.okIcon}`, x(question.okLabel), ' is-main')}</div>
      </div>`;

    function dropHtml(free) {
      const { rules, names } = P.box, one = free.length === 1;
      const facts = [mini ? '' : rules.types.length ? typeNames() : 'Any type of file', mini ? '' : `At most ${rules.max_mb} MB${rules.files > 1 ? ' each' : ''}`,
        !mini && rules.files > 1 ? `Up to ${many(rules.files, 'file')}` : '', rules.again ? '' : 'Cannot be replaced afterwards'].filter(Boolean);
      let naming = '';
      if (names && rules.name_mode !== 'keep') {
        const shown = free.slice(0, 3).map(slot => names[slot - 1]).filter(Boolean), more = free.length > shown.length ? '<span>and so on</span>' : '';
        naming = `<div class="up-naming"><span>${rules.name_mode === 'rename' ? 'Saved as' : 'Name your file'}</span>${shown.map(name => `<span class="up-name"><code>${nameHtml(name)}</code>${rules.name_mode === 'match' && !name.includes('…')
          ? `<button type="button" class="up-copy" data-act="copy" data-name="${x(name)}" title="Copy" aria-label="Copy ${x(name)}">${icon('fa-regular fa-copy')}</button>` : ''}</span>`).join('')}${more}${shown.some(name => name.includes('…')) ? `<span>… is ${rules.name_mode === 'rename' ? 'the name you gave it' : 'your own text'}</span>` : ''}</div>`;
      }
      return `<div class="up-drop">
          <div class="up-drop-main">${icon('fa-solid fa-cloud-arrow-up up-drop-icon')}<span class="up-drop-text">Drop ${one ? 'a file' : 'files'} here or</span>${button('choose', '', one ? 'Choose file' : 'Choose files', ' is-main up-choose')}</div>
          ${facts.length ? `<p class="up-rules">${facts.map(fact => `<span>${x(fact)}</span>`).join('')}</p>` : ''}
          ${naming}
        </div>`;
    }

    function fileHtml(slot, versions, job) {
      const file = versions[0], older = versions.slice(1).filter(f => f.path && !P.box.prune?.includes(f.path)), left = turnsLeft(slot, versions), { rules } = P.box;
      const facts = file ? [`<span class="up-ok">${icon('fa-solid fa-circle-check')}Uploaded ${x(shortDate(file.at))}</span>`, file.late ? '<span class="up-pill is-soon">Late</span>' : '', `<span>${sizeOf(file.size)}</span>`,
        file.original && file.original !== file.name ? `<span class="up-from">was ${nameHtml(file.original)}</span>` : '', file.path ? '' : '<span>No longer stored</span>',
        taking() && rules.again && rules.times != null && slot <= rules.files ? `<span>${left ? `${many(left, 're-upload')} left` : 'No re-uploads left'}</span>` : ''] : [];
      const at = ` data-slot="${slot}"`, acts = file ? [file.path ? button('download', 'fa-solid fa-download', 'Download', '', ` data-file="${x(file.id)}"`) : '',
        taking() && left > 0 && !job ? button('replace', 'fa-solid fa-arrows-rotate', 'Replace', '', at) : ''].filter(Boolean) : [];
      return `<li class="up-file${file && file.id === P.fresh ? ' is-fresh' : ''}">
          <span class="up-file-icon">${icon(iconOf(file?.name || job?.name))}</span>
          <div class="up-file-main">
            <span class="up-file-name">${nameHtml(file?.name || job.file.name)}</span>
            ${facts.length ? `<span class="up-file-facts">${facts.filter(Boolean).join('')}</span>` : ''}
          </div>
          ${acts.length ? `<div class="up-file-acts">${acts.join('')}</div>` : ''}
          ${job ? jobHtml(job, !!file) : ''}
          ${older.length ? `<details class="up-older"${at}><summary>${icon('fa-solid fa-chevron-right')}${many(older.length, 'earlier version')}</summary><ul>${older.map(f => `<li><span class="up-older-name">${nameHtml(f.original || f.name)}</span><span>${x(shortDate(f.at))}</span><span>${sizeOf(f.size)}</span>
            <button type="button" class="up-link" data-act="download" data-file="${x(f.id)}">Download</button></li>`).join('')}</ul></details>` : ''}
        </li>`;
    }
    function jobHtml(job, replacing) {
      const key = ` data-job="${x(job.key)}"`, name = replacing ? ` <span class="up-job-name">${nameHtml(job.file.name)}</span>` : '';
      if (job.state === 'failed') return `<div class="up-job is-failed" role="alert"><span class="up-job-text">${x(job.problem)}${name}</span>${button('cancel', '', 'Remove', '', key)}${button('retry', 'fa-solid fa-rotate-right', 'Try again', ' is-main', key)}</div>`;
      const text = { waiting: 'Waiting', sending: 'Uploading', lost: 'Connection lost. Trying again' }[job.state], part = Math.round(job.part * 100);
      return `<div class="up-job"${key}><span class="up-job-text" role="status">${text}${name}</span><span class="up-job-part">${part ? `${part}%` : ''}</span>${button('cancel', '', 'Cancel', '', key)}<span class="up-bar"><span style="width:${part}%"></span></span></div>`;
    }
    // Only the bar moves while a file is sent.
    function progress(job, part) {
      const row = body.querySelector(`.up-job[data-job="${job.key}"]`), percent = Math.min(99, Math.round(part * 100)); // 100 once it is stored
      if (!row) return;
      row.querySelector('.up-bar > span').style.width = `${percent}%`;
      row.querySelector('.up-job-part').textContent = `${percent}%`;
    }

    async function copy(text, button) {
      try { await navigator.clipboard.writeText(text); } catch { return Notify.show('error', 'Could Not Copy'); }
      const mark = button.querySelector('i'), before = mark.className;
      mark.className = 'fa-solid fa-check';
      setTimeout(() => { mark.className = before; }, 1500);
    }
    function choose(slot = 0) {
      input.dataset.slot = slot;
      input.multiple = !slot && freeSlots().length > 1;
      input.accept = offered();
      input.value = ''; // the same file can be chosen again
      input.click();
    }
    async function leave() {
      if (busy() && !(await say('A file is still uploading.', { title: 'Sign Out?', okLabel: 'Sign out', okIcon: 'fa-right-from-bracket' }))) return;
      signOut();
    }
    const ACTIONS = {
      signin: signIn,
      signout: leave,
      switch: async () => { await signOut(); signIn(); },
      reload: async (_, button) => { button.disabled = true; await load(); button.disabled = false; },
      choose: () => choose(),
      replace: d => choose(Number(d.slot)),
      download: (d, button) => { const file = P.box.files.find(f => f.id === d.file); if (file) download(file, button); },
      copy: (d, button) => copy(d.name, button),
      'copy-link': (_, button) => copy(location.href, button),
      cancel: d => U.cancel(d.job),
      retry: d => U.retry(d.job),
      yes: () => question?.answer(true),
      no: () => question?.answer(false),
    };
    node.addEventListener('click', event => {
      const target = event.target.closest?.('[data-act]');
      if (target) ACTIONS[target.dataset.act]?.(target.dataset, target);
    });
    input.addEventListener('change', () => take(input.files, Number(input.dataset.slot)));

    return { U, draw, leave,
      // Files dropped on it: the next ones, or the only one again.
      drop(transfer) {
        if (!taking() || question) return;
        const items = [...transfer.items].filter(item => item.kind === 'file');
        if (items.some(item => item.webkitGetAsEntry?.()?.isDirectory)) { P.notes = ['A folder can’t be uploaded: make a ZIP of it first.']; return draw(); }
        const slots = uploaded(), only = !freeSlots().length && P.box.rules.files === 1 && !P.jobs.length && turnsLeft(1, slots.get(1) || []) > 0 ? 1 : 0;
        take(transfer.files, only);
      } };
  }

  // Files, not text, are being dragged.
  const carries = event => [...(event.dataTransfer?.types || [])].includes('Files');

  window.UploadCard = { open, fill, carries };
})();
