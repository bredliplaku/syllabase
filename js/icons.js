// Font Awesome icon fields, shared by the course editor and the timetable admin. A field
// takes an icon's class ("fa-solid fa-circle-user") or the tag Font Awesome copies
// (<i class="fa-solid fa-circle-user"></i>) and keeps the class. The icon picker below chooses
// one from a panel instead.

// The class from either form.
function faIconClass(value) {
  const text = String(value || '').trim();
  const match = text.match(/class\s*=\s*["']([^"']*)["']/i);
  return (match ? match[1] : text.replace(/<\/?i\b[^>]*>/gi, '')).trim().replace(/\s+/g, ' ');
}

// A comma-separated list of classes, with pasted tags turned into their classes.
function faIconList(value) {
  const text = String(value || '');
  if (!/[<>]/.test(text)) return text;
  return [...text.matchAll(/class\s*=\s*["']([^"']*)["']/gi)].map(m => m[1].trim().replace(/\s+/g, ' ')).join(', ');
}

// An icon's markup, from its class or tag.
function faIconHtml(cls, fallback = 'fa-solid fa-question') {
  const value = faIconClass(cls) || fallback;
  return `<i class="${value.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`)}" aria-hidden="true"></i>`;
}

// Fields marked data-fa-icon (one icon) or data-fa-list (several) turn a pasted tag into
// its class as it arrives. An icon field redraws the .fa-preview beside it, any previews
// listed by id in data-fa-preview, and its picker's button.
document.addEventListener('input', event => {
  const input = event.target;
  if (!input.matches?.('[data-fa-icon], [data-fa-list]')) return;
  const list = input.matches('[data-fa-list]');
  if (/[<>]|class\s*=/i.test(input.value)) input.value = list ? faIconList(input.value) : faIconClass(input.value);
  if (list) return;
  const previews = [input.closest('.icon-input-wrap')?.querySelector('.fa-preview'),
    ...(input.dataset.faPreview || '').split(/\s+/).filter(Boolean).map(id => document.getElementById(id)),
    input.id && document.querySelector(`[data-icon-pick="${CSS.escape(input.id)}"]`)];
  for (const preview of previews.filter(Boolean)) preview.innerHTML = faIconHtml(input.value, preview.dataset.fallback);
});

// ── Icon picker ──
// A button with data-icon-pick="<id>" shows the icon of that field (hidden, data-fa-icon) and
// opens a panel to choose another: the icons a course needs, and by name any of Font Awesome's
// free ones. With data-colour-pick="<id>" too, the panel also chooses the colour kept in that
// field, from IconPicker.colours ({ html(value), value(group), css(value) }, the page's palette).
const IconPicker = (() => {
  // By heading: the style (r regular, s solid, b brands), the icon, and more words to find it by.
  const ICONS = {
    Files: `r file-powerpoint slides presentation lecture deck|r file-pdf document|r file-word document|r file-excel spreadsheet table
      |r file-lines text notes handout|r file-image picture photo|r file-video clip|r file-audio sound|r file-zipper zip archive|r file-code program script
      |r file blank template|r folder|r folder-open|s file-pen homework assignment exercise|s file-signature exam test|s file-arrow-up upload submission
      |s file-circle-check solutions answers|s file-csv data|s database dataset|r circle-down download`,
    Course: `s folder|s book textbook|s book-open chapter|s book-open-reader reading|s book-bookmark references|s graduation-cap university|s school
      |s chalkboard-user lecture teacher|s person-chalkboard presentation|s users students class|s people-group team group|s user-tie lecturer professor
      |s list-check syllabus plan tasks|s clipboard-list form checklist|s pencil exercises practice|r pen-to-square edit write|s circle-question quiz help question
      |s lightbulb idea fact|s bullhorn announcement news|r bell reminder|r calendar date schedule|r calendar-check exam date|r clock time deadline
      |r face-smile welcome introduction|s star important|s flag-checkered finish final|s trophy competition|s medal award|s certificate diploma
      |s note-sticky summary cheat sheet|s umbrella-beach summer practice holiday|s key answers|s bookmark|s circle-info information|s triangle-exclamation warning attention`,
    'Science and engineering': `s flask chemistry lab experiment|s flask-vial laboratory|s vial sample test|s atom physics chemistry|s microscope biology
      |s dna genetics|s magnet|s temperature-half heat thermodynamics|s fire combustion energy|s droplet water liquid fluid|s water hydraulics sea|s wind air
      |s bolt electricity energy|s sun solar|s leaf environment nature|s seedling agriculture|s mountain geology soil|r gem minerals crystal|s radiation nuclear physics|s earth-europe geography world
      |s map-location-dot gis map|s compass-drafting drawing design cad architecture|s ruler measure|s ruler-combined survey geometry|s building structure
      |s city urban planning|s house home residential|s bridge civil structure|s road transport highway|s train railway|s car vehicle traffic
      |s helmet-safety construction site|s trowel-bricks masonry concrete|s hammer|s screwdriver-wrench tools repair|s gear settings mechanics
      |s gears machine mechanism|s cube 3d model solid|s cubes materials blocks|s layer-group layers|s diagram-project project flowchart|s sitemap organisation
      |s calculator calculation|s square-root-variable mathematics formula algebra|s infinity calculus|s percent|s dice probability statistics games|s table-cells matrix table|s chart-line graph statistics|s chart-pie
      |s chart-simple bars results|s wave-square signal waves|s tower-cell telecommunication|s microchip electronics hardware|s laptop-code programming software
      |s code|s terminal console|s network-wired networks|s server|s robot automation|s brain intelligence machine learning psychology|s shield-halved security
      |s lock private|s heart-pulse health medicine|s stethoscope clinical|s pills pharmacy|s landmark history government|s gavel law justice|s scale-balanced balance law ethics
      |s coins finance money|s money-bill-trend-up economics investment|s briefcase business management|s handshake agreement|s palette art design colour
      |s camera photography|s music|s language languages translation|s comments discussion forum|s microphone speech podcast|s newspaper article paper research|s futbol sport football`,
    'Links and websites': `s link|s up-right-from-square open|s globe website web|s video recording meeting|r circle-play play watch|s envelope email mail contact
      |s phone call|s location-dot place room|s download|b youtube video|b google-drive|b google|b microsoft office|b windows|b github repository code|b python
      |b java|b js javascript|b html5 web|b r-project statistics|b figma design|b wikipedia-w|b whatsapp chat|b telegram|b discord|b slack|b linkedin|b instagram|b facebook`,
  };
  const STYLES = { r: 'fa-regular', s: 'fa-solid', b: 'fa-brands' };
  const MORE = 'https://fontawesome.com/search?ic=free-collection';
  const words = text => text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const groups = Object.entries(ICONS).map(([title, list]) => [title, list.split('|').map(entry => {
    const [style, name, ...more] = entry.trim().split(/\s+/);
    return { cls: `${STYLES[style]} fa-${name}`, name, words: [...words(name), ...more, ...words(title)] };
  })]);
  const chosen = groups.flatMap(([, icons]) => icons);

  // Every other free icon, from the stylesheet the page has loaded: the brands stand between
  // their own font and the next one. None when it can't be read; a pasted class still works.
  let others = null;
  function otherIcons() {
    if (others) return others;
    const known = new Set(chosen.map(icon => icon.name));
    others = [];
    for (const sheet of document.styleSheets) {
      if (!/font-?awesome/i.test(sheet.href || '')) continue;
      let rules = [];
      try { rules = sheet.cssRules; } catch { }
      let brand = false;
      for (const rule of rules) {
        if (rule instanceof CSSFontFaceRule) { brand = /6 Brands/.test(rule.style.getPropertyValue('font-family')); continue; }
        if (!rule.style?.getPropertyValue('--fa')) continue;
        const names = [...rule.selectorText.matchAll(/\.fa-([a-z0-9-]+)/g)].map(m => m[1]);
        if (!names.length || names.some(name => known.has(name))) continue;
        others.push({ cls: `${brand ? 'fa-brands' : 'fa-solid'} fa-${names[0]}`, name: names[0], words: names.flatMap(words) });
      }
    }
    return others;
  }

  // What the typed text finds: a class or tag itself, else icons with a word starting with each
  // typed word, those whose name has it first.
  function find(text) {
    const cls = faIconClass(text);
    if (/(^|\s)fa-[a-z0-9]/i.test(cls)) return [{ cls, name: cls.replace(/.*\bfa-/, '') }];
    const typed = words(text);
    if (!typed.length) return null;
    const rank = icon => (icon.name === typed.join('-') ? 0 : words(icon.name).some(w => w.startsWith(typed[0])) ? 1 : 2);
    const matches = list => list.filter(icon => typed.every(t => icon.words.some(w => w.startsWith(t)))).sort((a, b) => rank(a) - rank(b));
    return [...matches(chosen), ...matches(otherIcons())].slice(0, 96);
  }

  let panel = null, opener = null;
  const field = name => document.getElementById(opener?.dataset[name] || '');
  const iconButton = (icon, current) => `<button type="button" class="ip-icon${icon.cls === current ? ' is-current' : ''}" data-icon="${icon.cls.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`)}"
    title="${icon.name.replace(/-/g, ' ')}" aria-label="${icon.name.replace(/-/g, ' ')}">${faIconHtml(icon.cls)}</button>`;

  function drawIcons(text) {
    const list = panel.querySelector('.ip-list'), current = faIconClass(field('iconPick').value), found = find(text);
    list.innerHTML = !found ? groups.map(([title, icons]) => `<div class="ip-title">${title}</div><div class="ip-grid">${icons.map(i => iconButton(i, current)).join('')}</div>`).join('')
      : found.length ? `<div class="ip-grid">${found.map(i => iconButton(i, current)).join('')}</div>` : '<p class="ip-none">Nothing by that name. Find one on Font Awesome and paste it here.</p>';
    list.scrollTop = 0;
    if (!found) {
      const now = list.querySelector('.is-current');
      if (now) list.scrollTop = now.offsetTop - list.clientHeight / 2;
    }
  }

  function place() {
    const at = opener.getBoundingClientRect(), width = panel.offsetWidth, height = panel.offsetHeight;
    const below = window.innerHeight - at.bottom - 14, up = below < height && at.top - 14 > below;
    panel.style.left = `${Math.max(8, Math.min(at.left, window.innerWidth - width - 8))}px`;
    panel.style.top = `${Math.max(8, up ? at.top - 6 - height : Math.min(at.bottom + 6, window.innerHeight - height - 8))}px`;
  }

  function open(button) {
    close();
    if (button.disabled) return;
    opener = button;
    if (!field('iconPick')) { opener = null; return; }
    const colour = field('colourPick');
    panel = document.createElement('div');
    panel.className = 'icon-picker';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', button.title || 'Icon');
    panel.innerHTML = `${colour && IconPicker.colours ? `<div class="ip-colours">${IconPicker.colours.html(colour.value)}</div>` : ''}
      <input type="search" class="ip-search" placeholder="Search icons" aria-label="Search icons" autocomplete="off" spellcheck="false">
      <div class="ip-list"></div>
      <a class="ip-more" href="${MORE}" target="_blank" rel="noopener noreferrer">All icons on Font Awesome<i class="fa-solid fa-arrow-up-right-from-square" aria-hidden="true"></i></a>`;
    document.body.appendChild(panel);
    button.setAttribute('aria-expanded', 'true');
    drawIcons('');
    place();
    // Typing at once, but no keyboard over the icons on a phone.
    if (!matchMedia('(pointer: coarse)').matches) panel.querySelector('.ip-search').focus({ preventScroll: true });
    panel.addEventListener('input', event => { if (event.target.matches('.ip-search')) { drawIcons(event.target.value); place(); } });
    panel.addEventListener('change', event => {
      const group = event.target.closest('.ip-colours');
      if (!group || !IconPicker.colours) return;
      const value = IconPicker.colours.value(group.firstElementChild);
      opener.style.setProperty('--pick-colour', IconPicker.colours.css(value));
      set(field('colourPick'), value);
    });
    panel.addEventListener('click', event => {
      const icon = event.target.closest('[data-icon]');
      if (icon) choose(icon.dataset.icon);
    });
  }

  function set(input, value) {
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }
  function choose(cls) {
    set(field('iconPick'), cls);
    close(true);
  }
  function close(refocus = false) {
    if (!panel) return;
    const button = opener;
    panel.remove();
    panel = opener = null;
    button.setAttribute('aria-expanded', 'false');
    if (refocus && button.isConnected) button.focus({ preventScroll: true });
  }

  document.addEventListener('click', event => {
    const button = event.target.closest?.('[data-icon-pick]');
    if (button) { if (button === opener) close(true); else open(button); }
  });
  document.addEventListener('mousedown', event => {
    if (panel && !panel.contains(event.target) && !event.target.closest?.('[data-icon-pick]')) close();
  });
  // In the panel: Escape closes it (and nothing behind it), the arrows go through the icons, and
  // Enter takes the first one found.
  document.addEventListener('keydown', event => {
    if (!panel || !(panel.contains(event.target) || event.target === opener)) return;
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(true); return; }
    const icons = [...panel.querySelectorAll('.ip-icon')], at = icons.indexOf(event.target), typing = event.target.matches('.ip-search');
    if (event.key === 'Enter' && typing) {
      event.preventDefault();
      if (event.target.value.trim() && icons.length) choose(icons[0].dataset.icon);
      return;
    }
    if (typing ? event.key !== 'ArrowDown' : at < 0 || !/^Arrow/.test(event.key)) return;
    event.preventDefault();
    if (typing) { icons[0]?.focus(); return; }
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    // Up and down: the icon nearest in the next line.
    const here = event.target.getBoundingClientRect(), down = event.key === 'ArrowDown' ? 1 : -1;
    const next = step ? icons[at + step] : icons.map(el => ({ el, r: el.getBoundingClientRect() }))
      .filter(({ r }) => (r.top - here.top) * down > 4)
      .sort((a, b) => (a.r.top - b.r.top) * down || Math.abs(a.r.left - here.left) - Math.abs(b.r.left - here.left))[0]?.el;
    if (next) next.focus();
    else if (event.key === 'ArrowUp') panel.querySelector('.ip-search').focus();
  }, true);
  window.addEventListener('resize', () => { if (panel) close(); });
  document.addEventListener('scroll', event => { if (panel && !panel.contains(event.target)) place(); }, true);

  return { colours: null, close, isOpen: () => !!panel };
})();
