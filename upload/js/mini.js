// The small uploader inside an assignment's card on the course page: Submit (or My files) opens it
// there, and "Open full page" in it the upload page (/upload/). Same sign-in, same files, same
// rules: js/uploader.js and js/card.js. js/course-page.js loads all of them at the first Submit, or
// at once for a student already signed in, whose cards then say what is uploaded.
//
//   UploadMini.toggle(box)   Submit pressed
//   UploadMini.mount()       the course page was drawn again: what was open is put back
(function () {
  'use strict';

  const { x, shortDate } = Uploader.words;
  const minis = new Map(); // box → { box, card, node, brief, shown }, kept while the page is open
  const cardsOf = box => [...document.querySelectorAll('.upload-card[data-upload-box]')].filter(card => card.dataset.uploadBox === box);
  const cardOf = box => cardsOf(box).find(card => card.offsetWidth) || cardsOf(box)[0];

  function miniOf(box) {
    if (!minis.has(box)) {
      const mini = { box, shown: false, node: document.createElement('div'), brief: document.createElement('p') };
      mini.node.className = 'up-card up-mini';
      mini.brief.className = 'up-brief';
      mini.card = UploadCard.open({ node: mini.node, box, mini: true, draw: () => { place(mini); arrive(mini); }, back: () => location.href });
      UploadCard.fill(mini.node.firstChild, '<div class="up-mini-wait"><span class="skeleton"></span><span class="skeleton"></span></div>');
      minis.set(box, mini);
      mini.card.U.load();
    }
    return minis.get(box);
  }

  // Into the card as it is now: open, the uploader; closed, one line about what is uploaded.
  function place(mini) {
    const card = cardOf(mini.box);
    if (!card) return;
    const put = (node, on, into) => { if (!on) node.remove(); else if (node.parentElement !== into) into.append(node); };
    put(mini.node, mini.shown, card);
    card.classList.toggle('is-uploading', mini.shown);
    const text = mini.shown ? '' : briefHtml(mini.card.U);
    if (mini.brief._html !== text) mini.brief.innerHTML = mini.brief._html = text;
    put(mini.brief, !!text, card.querySelector('.material-info'));
    const button = card.querySelector('[data-upload-toggle]');
    if (!button) return;
    button.setAttribute('aria-expanded', mini.shown);
    // js/course-page.js COURSE_ACTIONS: the card's own until what is uploaded is known.
    const { U } = mini.card, action = !U.P.box || !U.known() ? button.dataset.action : U.freeSlots().length && (U.taking() || U.P.box.state === 'early') ? 'submit' : 'files';
    const [colour, icon, label] = mini.shown ? ['btn-more', 'fa-solid fa-xmark', 'Close'] : COURSE_ACTIONS[action], html = `<span><i class="${icon}" aria-hidden="true"></i> ${label}</span>`;
    if (button.innerHTML === html) return;
    button.innerHTML = html;
    button.classList.remove('btn-more', 'btn-purple', 'btn-blue');
    button.classList.add(colour);
  }
  function briefHtml(U) {
    if (!U.P.box || !U.known()) return '';
    if (U.busy()) return '<i class="fa-solid fa-arrow-up-from-bracket" aria-hidden="true"></i>Uploading';
    const files = [...U.uploaded().values()].map(versions => versions[0]), { rules } = U.P.box;
    if (!files.length) return '';
    const last = files.reduce((a, b) => (a.at > b.at ? a : b));
    return `<i class="fa-solid fa-circle-check" aria-hidden="true"></i>${rules.files > 1 ? `${files.length} of ${rules.files} uploaded` : 'Uploaded'} ${x(shortDate(last.at))}${last.late ? '<span class="up-late">Late</span>' : ''}`;
  }

  // Opened: glides into view, whole when it fits, else from the top of its card.
  function show(mini) {
    const card = cardOf(mini.box);
    if (!card) return;
    const { top, bottom } = card.getBoundingClientRect(), room = innerHeight - 90, by = bottom - top > room ? top - 80 : Math.min(top - 80, Math.max(0, bottom - innerHeight + 16));
    if (by > 0 || top < 60) window.scrollBy({ top: by, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
  }
  // Again when its answer comes, which is taller than the grey shapes.
  function arrive(mini) {
    if (!mini.arriving) return;
    mini.arriving = false;
    requestAnimationFrame(() => show(mini));
  }
  function toggle(box, shown = !minis.get(box)?.shown) {
    const mini = miniOf(box);
    mini.shown = shown;
    mini.arriving = shown && !mini.card.U.P.box;
    place(mini);
    if (shown) requestAnimationFrame(() => show(mini));
  }

  // A signed-in student's cards say what is uploaded as they come into view.
  const seen = window.IntersectionObserver && new IntersectionObserver(entries => entries.forEach(({ target, isIntersecting }) => {
    if (!isIntersecting) return;
    seen.unobserve(target);
    place(miniOf(target.dataset.uploadBox));
  }));
  function mount() {
    minis.forEach(mini => place(mini));
    seen?.disconnect();
    if (Uploader.signedIn()) document.querySelectorAll('.upload-card[data-upload-box]').forEach(card => seen?.observe(card));
  }

  // Back from Google: the same card, open.
  function resume({ box, refused }) {
    toggle(box, true);
    if (refused) Notify.show('error', 'Not Signed In', 'The sign-in was cancelled.');
  }

  // Dropped on the card. Beside it, the browser would leave the page for the file.
  let over = null;
  const target = event => { const mini = minis.get(event.target.closest?.('.upload-card[data-upload-box]')?.dataset.uploadBox); return mini?.shown && mini.card.U.taking() ? mini : null; };
  const anyOpen = () => [...minis.values()].some(mini => mini.shown && mini.node.isConnected);
  const light = mini => { if (over === mini) return; over?.node.classList.remove('is-dropping'); (over = mini)?.node.classList.add('is-dropping'); };
  document.addEventListener('dragover', event => {
    if (!UploadCard.carries(event) || !anyOpen()) return;
    const mini = target(event);
    event.preventDefault();
    event.dataTransfer.dropEffect = mini ? 'copy' : 'none';
    light(mini);
  });
  document.addEventListener('dragleave', event => { if (!event.relatedTarget) light(null); });
  document.addEventListener('drop', event => {
    if (!UploadCard.carries(event) || !anyOpen()) return;
    event.preventDefault();
    const mini = target(event);
    light(null);
    mini?.card.drop(event.dataTransfer);
  });

  window.UploadMini = { toggle, mount, resume };
})();
