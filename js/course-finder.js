// The course list of the homepage and of ?manage's sign-in page: every lecturer's courses, each
// opened on the lecturer's own page (/bplaku/#CE_121). A student signed in on the homepage has
// their own first ("My courses", by the class lists).
// "Courses" folds it, and each page stays as it was left:
// - Homepage: open at first; its filters are remembered too.
// - ?manage (also a lecturer website's): folded at first; filters are not saved. A lecturer
//   website starts on its lecturer.
(function () {
  'use strict';

  const root = document.getElementById('course-finder');
  if (!root) return;
  // An old copy of the page, kept by the browser, with this new script: the page is fetched again, once.
  if (!document.getElementById('signin-none') && performance.getEntriesByType('navigation')[0]?.type !== 'reload') { location.reload(); return; }
  const screen = document.getElementById('login-screen');
  const adminPage = !!window.TEACHING_EMBEDDED_ADMIN || new URLSearchParams(location.search).has('manage');
  const site = window.TEACHING_SITE || null;
  // Shown before the login screen appears, so loading never moves the buttons.
  root.hidden = false;
  screen.classList.add(adminPage ? 'is-admin' : 'is-home');
  if (!adminPage) screen.append(Account.corner()); // the photo of who is signed in
  // On a lecturer's website too, the timetable and the exams are Syllabase's.
  screen.querySelectorAll('a.signin-link').forEach(link => { link.href = new URL(link.getAttribute('href'), window.TEACHING_CONFIG.appBaseUrl).href; });

  const OPEN_KEY = adminPage ? 'course_finder_open_admin' : 'course_finder_open';
  const FILTERS_KEY = 'course_finder_filters';
  // A row names up to this many lecturers; beyond it, the first ones and "+N more".
  const LECTURERS_SHOWN = 3;
  const stored = {
    get(key) { try { return localStorage.getItem(key); } catch { return null; } },
    set(key, value) { try { localStorage.setItem(key, value); } catch { } }
  };
  const toggle = document.getElementById('finder-toggle');
  const results = document.getElementById('finder-results');
  const filters = document.getElementById('finder-filters'), filterButton = document.getElementById('finder-filter');
  const termSelect = document.getElementById('finder-term');
  const programmeSelect = document.getElementById('finder-programme');
  const lecturerSelect = document.getElementById('finder-lecturer');
  let courses = [], programmes = [], started = false, loaded = false;
  // filter: the tab, 'mine', 'active', 'archived' or 'all'. programme: '' for all, a programme id,
  // or 'none' for courses without one. picking: the three lists are open.
  let query = '', filter = 'active', term = '', lecturer = '', programme = '', picking = false;

  const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;
  // Accents are optional when searching: "gjergj" finds "Gjergj", "e" finds "ë".
  const fold = text => String(text || '').normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase();
  function semesterName(course) {
    const value = String(course.semester || '').trim();
    const match = value.match(/\b(Fall|Spring|Summer)\b/i);
    return match ? match[1][0].toUpperCase() + match[1].slice(1).toLowerCase() : value;
  }
  function yearName(course) {
    const value = String(course.year || '').trim();
    const years = value.match(/(\d{4})\D*(\d{4})?/);
    return years ? (years[2] ? `${years[1]}–${years[2]}` : years[1]) : value;
  }
  const courseTerm = course => [semesterName(course), yearName(course)].filter(Boolean).join(' ');
  function courseColour(course) {
    const colour = String(course.theme_colours || '').split(',')[0].trim();
    return /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(colour) ? colour : '';
  }

  // ── Open and closed ──
  function setOpen(open, remember = true) {
    root.classList.toggle('is-open', open);
    screen.classList.toggle('finder-open', open);
    toggle.setAttribute('aria-expanded', String(open));
    if (remember) stored.set(OPEN_KEY, open ? '1' : '0');
  }

  toggle.addEventListener('click', () => {
    const open = !root.classList.contains('is-open');
    setOpen(open);
    // On a short screen the list opens below the fold: bring it up once it has opened.
    if (open) setTimeout(() => {
      if (toggle.getBoundingClientRect().bottom > window.innerHeight * 0.7) {
        const motion = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
        toggle.parentElement.scrollIntoView({ behavior: motion, block: 'start' });
      }
    }, 280);
  });

  if ((stored.get(OPEN_KEY) ?? (adminPage ? '0' : '1')) === '1') {
    root.classList.add('finder-instant');
    setOpen(true, false);
    requestAnimationFrame(() => requestAnimationFrame(() => root.classList.remove('finder-instant')));
  }

  // ── Data ──
  async function load() {
    const directory = await TeachingSites.directory();
    programmes = directory.programmes || [];
    // The lecturer website this admin belongs to opens its courses on itself. Lecturers
    // without a published page (url '') are named too, unlinked.
    const byId = new Map(directory.lecturers.map(person => [person.id, {
      id: person.id, name: person.name || person.slug, photo: person.photo || '',
      url: (person.id === site?.id ? TeachingSites.sitePage(site) : person.url) || ''
    }]));
    // A course opens on one of its lecturers' pages; with none, it has nowhere to open.
    courses = directory.courses.map(course => {
      const people = (course.lecturers || []).map(id => byId.get(id)).filter(Boolean)
        .sort((a, b) => TeachingSites.compareLecturers(a.name, b.name));
      const offered = TeachingSites.courseProgrammes(course.programmes, programmes);
      const text = [course.code, course.title, course.sheet_name, course.semester, course.year, courseTerm(course),
        ...people.map(person => person.name), ...offered.map(TeachingSites.programmeLabel)].join(' ');
      return { ...course, icon: course.header_decoration, term: courseTerm(course), lecturers: people, offered, search: fold(text) };
    }).filter(course => course.lecturers.some(person => person.url)).sort(courseOrder);
    if (!courses.length && mineTab.hidden) { hide(); return; }
    loaded = true;
    chooseFilters();
    if (!mineTab.hidden) filter = 'mine';
    render();
  }

  function hide() {
    root.hidden = toggle.hidden = true;
    screen.classList.remove('finder-open');
  }

  // ── A student's own courses ──
  // Only on the homepage, and only a student is signed in there: the editor opens for anyone who
  // teaches. Their courses' keys by the class lists, once known (js/account.js); those on no
  // lecturer's page open on the common course page.
  const mineTab = root.querySelector('[data-finder-filter="mine"]');
  const keyOf = (archived, sheet) => `${!!archived}|${sheet}`;
  const none = document.getElementById('signin-none');
  let mine = null, mineFailed = false;
  const isMine = course => !!mine?.has(keyOf(course.is_archive, course.sheet_name));
  function setMine(list) {
    mine = list && new Map(list.map(own => [keyOf(own.archived, own.sheet), {
      sheet_name: own.sheet, is_archive: own.archived, code: own.code, title: own.title, semester: own.semester, year: own.year,
      term: courseTerm(own), lecturers: [], offered: [], search: fold([own.code, own.title, own.sheet, courseTerm(own)].join(' '))
    }]));
  }
  function ownCourses() {
    const listed = courses.filter(isMine), known = new Set(listed.map(course => keyOf(course.is_archive, course.sheet_name)));
    return [...listed, ...[...mine || []].filter(([key]) => !known.has(key)).map(([, course]) => course)].sort(courseOrder);
  }
  // On no class list: the card says so, and the course list is everyone's. That is asked each time,
  // as their lecturer may have added them since; courses known from before show at once.
  function showNone() {
    none.hidden = !mine || mine.size > 0;
    document.getElementById('signin-none-email').textContent = someone;
    mineTab.hidden = !someone || !none.hidden;
    if (loaded && mineTab.hidden && filter === 'mine') chooseFilters();
  }
  async function askMine() {
    mineFailed = false;
    await Account.lists().catch(() => { mineFailed = !Account.courses?.length; });
    if (!Account.user) return;
    setMine(mineFailed ? null : Account.courses);
    showNone();
    rerender();
  }
  document.getElementById('signin-out').addEventListener('click', async event => {
    const button = event.currentTarget;
    button.disabled = true;
    await Account.signOut();
    button.disabled = false;
  });
  // Signed in or out. Just now: the list opens on their courses.
  let someone = '', signedOutHere = /(^#|&)access_token=/.test(location.hash);
  function person() {
    const user = adminPage ? null : Account.user;
    screen.classList.toggle('is-signed-in', !!user);
    if ((user?.email || '') === someone) return;
    someone = user?.email || '';
    setMine(user && Account.courses?.length ? Account.courses : null);
    showNone();
    if (user) {
      filter = 'mine';
      if (signedOutHere) setOpen(true);
      askMine();
    }
    signedOutHere = !user;
    rerender();
  }

  // ── Filtering ──
  const inTab = course => (filter === 'mine' ? isMine(course) : filter === 'all' || course.is_archive === (filter === 'archived'));
  const hasLecturer = course => !lecturer || course.lecturers.some(person => person.id === lecturer);
  const inTerm = course => !term || course.term === term;
  const inProgramme = course => !programme ||
    (programme === 'none' ? !course.offered.length : course.offered.some(p => String(p.id) === programme));
  function visibleCourses() {
    const words = fold(query).trim().split(/\s+/), found = course => words.every(word => course.search.includes(word));
    return filter === 'mine' ? ownCourses().filter(found)
      : courses.filter(course => inTab(course) && inTerm(course) && hasLecturer(course) && inProgramme(course) && found(course));
  }

  // A lecturer website's admin starts on its lecturer; the homepage returns to its last
  // filters while they still match a course. Otherwise: current courses, or past ones
  // when there are none.
  function chooseFilters() {
    const offered = person => courses.some(course => course.lecturers.some(p => p.id === person));
    filter = 'active';
    if (site && offered(site.id)) lecturer = site.id;
    else if (!adminPage) {
      let saved = {};
      try { saved = JSON.parse(stored.get(FILTERS_KEY)) || {}; } catch { }
      if (['active', 'archived', 'all'].includes(saved.filter)) filter = saved.filter;
      if (saved.lecturer && offered(saved.lecturer)) lecturer = saved.lecturer;
      if (saved.programme && courses.some(course => inTab(course) && hasLecturer(course) &&
        (saved.programme === 'none' ? !course.offered.length : course.offered.some(p => String(p.id) === saved.programme)))) programme = saved.programme;
      if (saved.term && courses.some(course => inTab(course) && hasLecturer(course) && course.term === saved.term)) term = saved.term;
      if (courses.some(course => inTab(course) && hasLecturer(course))) { picking = !!(lecturer || programme || term); return; }
    }
    filter = courses.some(course => !course.is_archive && hasLecturer(course)) ? 'active' : 'archived';
    term = '';
    programme = '';
    picking = !!lecturer;
  }

  function saveFilters() {
    if (!adminPage && filter !== 'mine') stored.set(FILTERS_KEY, JSON.stringify({ filter, term, lecturer, programme }));
  }

  // The programme list follows the tab, lecturer and term; it appears once there is a
  // choice. "No programme" is offered while some of those courses have none.
  function renderProgrammes() {
    const shown = courses.filter(course => inTab(course) && hasLecturer(course) && inTerm(course));
    const ids = new Set(shown.flatMap(course => course.offered.map(p => String(p.id))));
    if (programme && programme !== 'none') ids.add(programme);
    const list = programmes.filter(p => ids.has(String(p.id)));
    const none = list.length > 0 && (shown.some(course => !course.offered.length) || programme === 'none');
    programmeSelect.innerHTML = `<option value="">All programmes</option>` +
      list.map(p => `<option value="${p.id}"${String(p.id) === programme ? ' selected' : ''} title="${x(p.name)}">${x(p.code)}</option>`).join('') +
      (none ? `<option value="none"${programme === 'none' ? ' selected' : ''}>No programme</option>` : '');
    programmeSelect.closest('.finder-pick').hidden = list.length + (none ? 1 : 0) < 2 && !programme;
  }

  // The term list follows the tab, lecturer and programme; it appears once there is a choice.
  function renderTerms() {
    const terms = [...new Set(courses.filter(course => inTab(course) && hasLecturer(course) && inProgramme(course))
      .map(course => course.term).filter(Boolean))];
    if (term && !terms.includes(term)) terms.push(term);
    termSelect.innerHTML = `<option value="">All terms</option>` +
      terms.map(value => `<option value="${x(value)}"${value === term ? ' selected' : ''}>${x(value)}</option>`).join('');
    termSelect.closest('.finder-pick').hidden = terms.length < 2 && !term;
  }

  // The lecturer list follows the tab, programme and term; it appears once there is a choice.
  function renderLecturers() {
    const people = new Map(courses.filter(course => inTab(course) && inTerm(course) && inProgramme(course))
      .flatMap(course => course.lecturers).map(person => [person.id, person]));
    if (lecturer && !people.has(lecturer)) {
      const chosen = courses.flatMap(course => course.lecturers).find(person => person.id === lecturer);
      if (chosen) people.set(lecturer, chosen);
    }
    const list = [...people.values()].sort((a, b) => TeachingSites.compareLecturers(a.name, b.name));
    lecturerSelect.innerHTML = '<option value="">All lecturers</option>' +
      list.map(person => `<option value="${x(person.id)}"${person.id === lecturer ? ' selected' : ''}>${x(stripTitles(person.name))}</option>`).join('');
    lecturerSelect.closest('.finder-pick').hidden = list.length < 2 && !lecturer;
  }

  // The three lists open under the search, by the button beside it, which stays marked while one
  // of them is set. My courses are few: no lists.
  function renderFilters() {
    renderProgrammes();
    renderTerms();
    renderLecturers();
    filterButton.hidden = filter === 'mine' || ![...filters.children].some(pick => !pick.hidden);
    filterButton.classList.toggle('is-set', !!(lecturer || programme || term));
    filterButton.setAttribute('aria-expanded', String(picking));
    filters.hidden = filterButton.hidden || !picking;
  }

  const faces = course => `<span class="finder-faces">${course.lecturers.slice(0, LECTURERS_SHOWN)
    .map(person => userAvatar(stripTitles(person.name), person.photo, 'finder-avatar finder-face')).join('')}</span>`;
  function lecturerNames(course) {
    const people = course.lecturers;
    if (people.length === 1) return x(people[0].name);
    const link = person => person.url
      ? `<a href="${x(TeachingSites.courseLink(person.url, course.sheet_name, course.is_archive))}">${x(person.name)}</a>` : x(person.name);
    if (people.length <= LECTURERS_SHOWN) return people.map(link).join(', ');
    const rest = people.slice(LECTURERS_SHOWN - 1);
    return people.slice(0, LECTURERS_SHOWN - 1).map(link).join(', ') +
      `, <span class="finder-row-more" title="${x(rest.map(person => person.name).join(', '))}">+${rest.length} more</span>`;
  }

  function row(course) {
    const code = course.code || course.sheet_name;
    const title = course.title && course.title !== code ? course.title : '';
    // Every lecturer's page shows the same course; prefer the one being filtered by, when
    // they have a page.
    const withPage = course.lecturers.filter(person => person.url);
    const page = (withPage.find(person => person.id === lecturer) || withPage[0])?.url || new URL('courses/', location.href).href;
    const colour = courseColour(course);
    return `<div class="finder-row"${colour ? ` style="--course:${colour}"` : ''}>
      <span class="finder-row-icon" aria-hidden="true"><i class="${x(course.icon || 'fa-solid fa-graduation-cap')}"></i></span>
      <a class="finder-row-code" href="${x(TeachingSites.courseLink(page, course.sheet_name, course.is_archive))}"
        aria-label="${x([code, title].filter(Boolean).join(' '))}">${x(code)}</a>
      <span class="finder-row-title">${x(title)}${course.offered.map(p =>
        ` <span class="finder-row-programmes" title="${x(TeachingSites.programmeLabel(p))}">${x(p.code)}</span>`).join('')}</span>
      <span class="finder-row-people">${faces(course)}<span class="finder-row-names">${lecturerNames(course)}</span></span>
      <span class="finder-row-go" aria-hidden="true"><i class="fa-solid fa-arrow-right"></i></span>
    </div>`;
  }

  const waiting = results.innerHTML; // its grey shapes
  function render() {
    renderFilters();
    const own = filter === 'mine', visible = visibleCourses();
    // Grouped under their term, newest first (the courses are already in that order).
    const terms = new Map();
    for (const course of visible) {
      const key = `${course.is_archive}|${course.term}`;
      if (!terms.has(key)) terms.set(key, { term: course.term || 'Other', past: course.is_archive, courses: [] });
      terms.get(key).courses.push(course);
    }
    const asking = own && !mine && !mineFailed;
    results.innerHTML = asking ? waiting : [...terms.values()].map(group =>
      `<h3 class="finder-term-row">${x(group.term)}${group.past && (own || filter === 'all') ? ' (past)' : ''}</h3>` +
      group.courses.map(row).join('')).join('');
    results.toggleAttribute('aria-busy', asking);
    results.hidden = !visible.length && !asking;

    if (visible.length || asking) say('');
    else if (own && mineFailed) say('Could not load your courses. Check your connection.', 'Try again', () => { mineFailed = false; render(); askMine(); });
    else if (own) say('No courses match.');
    else if (courses.some(inTab)) say('No courses match.', 'Clear filters', clearFilters);
    else say(filter === 'archived' ? 'No past courses yet.' : 'No current courses yet.');
    document.getElementById('finder-status').textContent = plural(visible.length, 'course');

    root.querySelectorAll('[data-finder-filter]').forEach(button => {
      button.setAttribute('aria-pressed', String(button.dataset.finderFilter === filter));
    });
    placeThumb();
  }

  // In place of the list: what is wrong with it, and what to do.
  function say(text, label = '', act = null) {
    const note = document.getElementById('finder-empty'), button = note.querySelector('button');
    note.hidden = !text;
    note.querySelector('span').textContent = text;
    button.hidden = !label;
    button.textContent = label;
    button.onclick = act;
  }

  // The tabs share one raised thumb that slides to the pressed one. They differ in width, so it
  // takes the pressed one's place and size; the first time, and when they resize, it jumps there.
  const tabs = root.querySelector('.finder-tabs');
  let thumbAt = null;
  function placeThumb() {
    const pressed = tabs.querySelector('[aria-pressed="true"]');
    if (!pressed || !pressed.offsetWidth) return;
    tabs.classList.toggle('is-sliding', !!thumbAt && thumbAt !== pressed);
    thumbAt = pressed;
    tabs.style.setProperty('--thumb-x', `${pressed.offsetLeft}px`);
    tabs.style.setProperty('--thumb-w', `${pressed.offsetWidth}px`);
    tabs.classList.add('has-thumb');
  }
  new ResizeObserver(() => { thumbAt = null; placeThumb(); }).observe(tabs);
  tabs.addEventListener('transitionend', () => tabs.classList.remove('is-sliding'));

  // ── Events ──
  function rerender() { if (loaded) render(); }
  // Search text is not remembered; the tab, term and lecturer are (homepage only).
  const refilter = () => { saveFilters(); rerender(); };
  const search = document.getElementById('finder-search');
  search.addEventListener('input', event => { query = event.target.value; rerender(); });
  search.addEventListener('keydown', event => {
    if (event.key !== 'Enter' || event.isComposing) return;
    const links = results.querySelectorAll('.finder-row-code');
    if (links.length === 1) links[0].click();
  });
  // "/" jumps to the search while the list is open.
  document.addEventListener('keydown', event => {
    if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey || !root.classList.contains('is-open')) return;
    if (event.target.closest?.('input, select, textarea, [contenteditable]') || !screen.getClientRects().length) return;
    event.preventDefault();
    search.focus();
  });
  root.querySelectorAll('[data-finder-filter]').forEach(button => button.addEventListener('click', () => {
    filter = button.dataset.finderFilter; refilter();
  }));
  termSelect.addEventListener('change', () => { term = termSelect.value; refilter(); });
  programmeSelect.addEventListener('change', () => { programme = programmeSelect.value; refilter(); });
  lecturerSelect.addEventListener('change', () => { lecturer = lecturerSelect.value; refilter(); });
  filterButton.addEventListener('click', () => { picking = !picking; renderFilters(); });
  function clearFilters() {
    query = ''; term = ''; lecturer = ''; programme = '';
    search.value = '';
    refilter();
  }

  // Called as the login screen appears, so the editor's visits never load the list, and again
  // when a student signs in or out there.
  window.showCourseFinder = function () {
    person();
    if (started) return;
    started = true;
    start();
  };
  function start() {
    results.innerHTML = waiting;
    results.hidden = false;
    results.toggleAttribute('aria-busy', true);
    load().catch(error => {
      console.error('Course finder:', error);
      results.hidden = true;
      say('Could not load the courses. Check your connection.', 'Try again', () => { say(''); start(); });
    });
  }
})();
