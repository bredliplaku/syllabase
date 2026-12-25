// Public course catalog, course content, navigation and page interactions.
let isArchiveMode = false;
const lecturerSite = window.TEACHING_SITE || null;
let catalogSequence = 0;

// Isolate course preferences on websites sharing a hostname. Keep the central
// page's existing keys, and tolerate disabled browser storage.
function teachingStorage(kind) {
    const keyFor = key => lecturerSite && key !== 'theme-preference' ? `teaching_${lecturerSite.id}_${key}` : key;
    return {
        getItem(key) { try { return window[kind].getItem(keyFor(key)); } catch { return null; } },
        setItem(key, value) { try { window[kind].setItem(keyFor(key), value); } catch { } },
        removeItem(key) { try { window[kind].removeItem(keyFor(key)); } catch { } }
    };
}
const courseStorage = teachingStorage('localStorage');
const courseSessionStorage = teachingStorage('sessionStorage');

// The address names the course and, after a slash, one of its modules: #CHM_103/lab-1-titration.
function addressParts() {
    const [course = '', module = ''] = window.location.hash.slice(1).split('/');
    try { return { course: decodeURIComponent(course), module: decodeURIComponent(module) }; }
    catch { return { course: '\u0000', module: '' }; }
}

function requestedCourse() {
    const { course } = addressParts();
    if (course && !course.startsWith('module-')) return course;
    return lecturerSite ? TeachingSites.routeCourse(lecturerSite) : '';
}

function matchSiteCourse(requested, names = availableCourses, codes = courseMap) {
    if (!requested) return '';
    if (names.includes(requested)) return requested;
    const compact = value => String(value).replace(/[^a-z0-9]/gi, '').toLowerCase();
    const matches = names.filter(name => compact(name) === compact(requested) || compact(codes[name] || '') === compact(requested));
    return matches.length === 1 ? matches[0] : '';
}

let availableCourses = [];
let currentCourse = '';
let courseViewSequence = 0;
let courseHeaderAnimation = null;
let courseMap = {};
let courseYearMap = {};
let courseSemesterMap = {};
let courseIconMap = {}; // header_decoration: the course's own icon on its tab
let courseColourMap = {}; // The first of its theme_colours, which tints that icon
let courseTitleMap = {}; // Full course name, shown on the selected tab
let courseProgrammeMap = {}; // 'programmes' metadata: the course's programme ids ("5,12")
let programmeList = []; // Study programmes (TeachingSites.programmes), for grouping the tabs
let pendingNotifications = [];
let isInitializing = true;
let criticalErrorsOnly = true;
const courseData = { metadata: {}, modules: [] };
const courseDataCache = {};
let isProgrammaticScroll = false;

// ── Who is signed in (js/account.js; without it the page works as well) ──
// A student's own courses, by the class lists, have their tabs first, and one of them opens where
// the address names none. The photo, with its menu, is at the end of the tabs.
let redrawTabs = null; // Draws the tabs again at once, when they have been drawn (populateCourseButtons)
let browsing = !!addressParts().course; // Asked for a course, or using the page: it stays open
['pointerdown', 'keydown', 'wheel'].forEach(type =>
    window.addEventListener(type, () => { browsing = true; }, { once: true, passive: true, capture: true }));
const accountPhoto = window.Account?.corner({
    links: () => {
        const app = window.TEACHING_CONFIG.appBaseUrl;
        return Account.role === 'teacher' ? [
            { href: document.getElementById('footer-admin').href, icon: 'fa-solid fa-pen-to-square', label: 'Manage courses' },
            { href: `${app}exam/manage/`, icon: 'fa-solid fa-file-pen', label: 'Manage exams' }
        ] : [
            { href: app, icon: 'fa-solid fa-book-open', label: 'My courses' },
            { href: `${app}exam/`, icon: 'fa-solid fa-file-pen', label: 'Exams' }
        ];
    }
});
function ownCourses() {
    if (isArchiveMode || window.Account?.role !== 'student') return [];
    const own = new Set((Account.courses || []).filter(course => !course.archived).map(course => course.sheet));
    return availableCourses.filter(sheetName => own.has(sheetName));
}
// Signed in or out, or their courses have come.
function showAccount() {
    document.getElementById('footer-admin').hidden = window.Account?.role === 'student';
    redrawTabs?.();
    const own = ownCourses();
    if (browsing || !own.length || own.includes(currentCourse)) return;
    history.replaceState(history.state, '', `${location.pathname}${location.search}#${encodeURIComponent(own[0])}`);
    selectCourse(own[0]);
}
// What the server says about them, asked again after ten minutes.
async function askAccount() {
    if (Account.role && Date.now() - Account.lookedAt < 10 * 60 * 1000) return;
    const known = () => JSON.stringify([Account.role, Account.courses]), before = known();
    await Account.look().catch(() => { });
    if (known() !== before) showAccount();
}
// Once the page is up. Signed out, Google's prompt offers to sign in.
let accountStarted = false;
function startAccount() {
    if (!window.Account || accountStarted) return;
    accountStarted = true;
    document.getElementById('footer-admin').hidden = Account.role === 'student';
    Account.on(user => { showAccount(); mountUploads(); if (user) askAccount(); });
    if (Account.user) askAccount(); else Account.prompt();
}

// The icons (a font, from another website) never hold the page up: their styles are only
// applied here, once this script runs, and a course waits for them at most a moment.
const iconsReady = new Promise(resolve => {
    const link = document.querySelector('link[data-icons]');
    if (!link) return resolve();
    link.addEventListener('load', resolve);
    link.addEventListener('error', resolve);
    link.rel = 'stylesheet';
    setTimeout(resolve, 1200);
});

// Course content is authored by people with different access levels. It must never
// execute script on this origin, which also hosts the signed-in control panel.
function courseHtmlText(value) {
    return String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;')
        .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function safeCourseUrl(value, imageOnly = false) {
    const raw = String(value || '').trim();
    if (!raw || /[\u0000-\u001f\u007f]/.test(raw)) return '';
    try {
        // Relative content links belong to the app root, not courses/ or a lecturer's folder.
        const base = !/^[#?]/.test(raw) ? window.TEACHING_CONFIG.appBaseUrl : document.baseURI;
        const url = new URL(raw, base);
        const protocols = imageOnly ? ['http:', 'https:'] : ['http:', 'https:', 'mailto:', 'tel:'];
        if (!protocols.includes(url.protocol)) return '';
        // A picture on EPOKA's sites goes through the proxy (js/config.js TEACHING_PHOTO).
        return imageOnly && window.TEACHING_PHOTO ? window.TEACHING_PHOTO(url.href) : url.href;
    } catch { return ''; }
}

const COURSE_ACTIONS = {
    view: ['btn-blue', 'fa-regular fa-eye', 'View'],
    download: ['btn-green', 'fa-regular fa-save', 'Download'],
    submit: ['btn-green', 'fa-solid fa-upload', 'Submit'],
    files: ['btn-blue', 'fa-regular fa-folder-open', 'My files']
};
function courseActionButton(url, action, iconOnly = false) {
    const safeUrl = safeCourseUrl(url);
    if (!safeUrl) return '';
    const [color, icon, label] = COURSE_ACTIONS[action];
    return `<button data-course-action="${courseHtmlText(safeUrl)}" class="${color}" aria-label="${label}"><span><i class="${icon}"></i>${iconOnly ? '' : ` ${label}`}</span></button>`;
}

// The editor's colour choices (PALETTE in js/course-editor.js): the course's theme colours,
// then the basic button colours, saved by name. Older forms read too: '' (the course
// colour), btn-blue, var(--secondary-color), and the old announcement colours
// var(--danger-color) and var(--warning-color) as Red and Orange; anything else is not a
// palette name ('').
const PALETTE_THEME = ['primary', 'secondary', 'tertiary', 'accent', 'success'];
const PALETTE_BASIC = { blue: '#1e88e5', red: '#e53935', green: '#43a047', orange: '#ef6c00', purple: '#7b1fa2' };
const PALETTE_ALIASES = { danger: 'red', warning: 'orange' };
function paletteKey(value) {
    const v = String(value || '').trim().toLowerCase();
    if (!v) return 'primary';
    const match = v.match(/^(?:btn-|var\(--)?([a-z]+)(?:-color\))?$/)?.[1];
    const key = PALETTE_ALIASES[match] || match;
    return PALETTE_THEME.includes(key) || Object.hasOwn(PALETTE_BASIC, key ?? '') ? key : '';
}
// A button's class (main.css .btn-theme-secondary, .btn-blue…); the course colour otherwise.
function paletteClass(value) {
    const key = paletteKey(value) || 'primary';
    return PALETTE_THEME.includes(key) ? `btn-theme-${key}` : `btn-${key}`;
}
// A CSS colour, or '' for a value that is not a palette name.
function paletteCss(value) {
    const key = paletteKey(value);
    return !key ? '' : PALETTE_THEME.includes(key) ? `var(--${key}-color)` : PALETTE_BASIC[key];
}

// A file's own buttons (column g): a JSON list of { label, url, color }, or, in older files,
// one plain link, their orange Open. Mirrors customButtonsOf in js/course-editor.js.
function customButtonsOf(value) {
    const raw = String(value || '').trim();
    if (!raw) return [];
    if (!raw.startsWith('[')) return [{ label: '', url: raw, color: 'orange' }];
    try {
        const list = JSON.parse(raw);
        return Array.isArray(list) ? list.filter(b => b && typeof b === 'object') : [];
    } catch { return []; }
}

// No label shows "Open"; no colour (or an unknown one) is the course colour.
function customActionButton(b) {
    const safeUrl = safeCourseUrl(b.url);
    if (!safeUrl) return '';
    const label = courseHtmlText(String(b.label || '').trim() || 'Open');
    return `<button data-course-action="${courseHtmlText(safeUrl)}" class="${paletteClass(b.color)}" aria-label="${label}"><span><i class="fa-solid fa-external-link-alt"></i> ${label}</span></button>`;
}

// View, Download, then the file's own buttons. Past three, all after the first two go in
// a ⋯ menu, which carries their markup until opened (openCourseMore).
function materialActionsHtml(material) {
    const buttons = [courseActionButton(material.viewLink, 'view'), courseActionButton(material.downloadLink, 'download'),
        ...material.customButtons.map(customActionButton)].filter(Boolean);
    if (buttons.length <= 3) return buttons.join('');
    return buttons.slice(0, 2).join('') + `<button class="btn-more" data-course-more="${courseHtmlText(buttons.slice(2).join(''))}"
        aria-label="More" aria-haspopup="menu" aria-expanded="false"><span><i class="fa-solid fa-ellipsis"></i></span></button>`;
}

// The ⋯ menu opens on the page body, beside its button: module bodies clip what overflows.
function closeCourseMore() {
    document.querySelector('.course-more-menu')?.remove();
    document.querySelectorAll('[data-course-more][aria-expanded="true"]').forEach(b => b.setAttribute('aria-expanded', 'false'));
}
function openCourseMore(button) {
    const wasOpen = button.getAttribute('aria-expanded') === 'true';
    closeCourseMore();
    if (wasOpen) return;
    const menu = document.createElement('div');
    menu.className = 'course-more-menu';
    menu.setAttribute('role', 'menu');
    menu.innerHTML = button.dataset.courseMore;
    document.body.appendChild(menu);
    button.setAttribute('aria-expanded', 'true');
    const r = button.getBoundingClientRect();
    menu.style.left = `${Math.max(8, Math.min(r.right - menu.offsetWidth, innerWidth - menu.offsetWidth - 8))}px`;
    menu.style.top = `${r.bottom + 6 + menu.offsetHeight > innerHeight - 8 ? r.top - 6 - menu.offsetHeight : r.bottom + 6}px`;
    menu.querySelector('button')?.focus();
}
document.addEventListener('keydown', event => { if (event.key === 'Escape') closeCourseMore(); });
window.addEventListener('scroll', closeCourseMore, { passive: true });
window.addEventListener('resize', closeCourseMore, { passive: true });

function courseRichHtml(value) {
    // Fail closed if the sanitizer cannot load; the original content stays readable.
    if (!window.DOMPurify) return courseHtmlText(value);
    const fragment = window.DOMPurify.sanitize(String(value || ''), {
        RETURN_DOM_FRAGMENT: true,
        ALLOWED_TAGS: ['p', 'br', 'strong', 'b', 'em', 'i', 'u', 's', 'ul', 'ol', 'li',
            'a', 'img', 'span', 'div', 'blockquote', 'pre', 'code', 'table', 'thead', 'tbody',
            'tfoot', 'tr', 'th', 'td', 'hr', 'sub', 'sup', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
            'details', 'summary'],
        ALLOWED_ATTR: ['href', 'src', 'alt', 'title', 'class', 'target', 'rel', 'colspan', 'rowspan'],
        ALLOW_DATA_ATTR: false,
        ALLOW_ARIA_ATTR: false
    });
    fragment.querySelectorAll('a').forEach(link => {
        const url = safeCourseUrl(link.getAttribute('href'));
        if (url) link.setAttribute('href', url); else link.removeAttribute('href');
        link.setAttribute('rel', 'noopener noreferrer');
    });
    fragment.querySelectorAll('img').forEach(image => {
        const url = safeCourseUrl(image.getAttribute('src'), true);
        if (url) image.setAttribute('src', url); else image.removeAttribute('src');
    });
    const container = document.createElement('div');
    container.appendChild(fragment);
    return container.innerHTML;
}

function safeCourseColor(value) {
    const raw = String(value || '').trim();
    const names = ['primary', 'secondary', 'tertiary', 'accent', 'success', 'warning', 'info', 'danger'];
    if (names.includes(raw)) return `var(--${raw}-color)`;
    if (/^--[a-z][a-z0-9_-]*$/i.test(raw)) return `var(${raw})`;
    if (/^var\(--[a-z][a-z0-9_-]*\)$/i.test(raw)) return raw;
    // Reject declaration/attribute escapes and resource URLs before asking CSS to parse.
    if (/^(?:#[0-9a-f]{3,8}|[a-z]+|(?:rgb|hsl)a?\([0-9.,%+\-\s/degturnrad]+\))$/i.test(raw)
        && window.CSS?.supports('color', raw)) return raw;
    return 'var(--primary-color)';
}

// URLs are data, never JavaScript fragments. Rich text cannot add this attribute.
document.addEventListener('click', event => {
    const more = event.target.closest?.('button[data-course-more]');
    if (more) { openCourseMore(more); return; }
    const upload = event.target.closest?.('button[data-upload-toggle]');
    if (upload) toggleUpload(upload);
    const button = event.target.closest?.('button[data-course-action]');
    if (button) handleActionClick(button, button.dataset.courseAction);
    // A click anywhere else, or on one of its buttons, closes the ⋯ menu.
    if (button || !event.target.closest?.('.course-more-menu')) closeCourseMore();
});

// Course tabs, the Archives button and module headers are divs marked role="button":
// Enter and Space press them, as they would a real button.
document.addEventListener('keydown', event => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const target = event.target;
    if (target.getAttribute?.('role') !== 'button' || target.matches('button, a')) return;
    event.preventDefault();
    target.click();
});

function getCachePrefix() {
    return isArchiveMode ? 'archive_' : 'active_';
}

function applyClickFeedback(selector, duration = 1500) {
    document.addEventListener('click', function (event) {
        const button = event.target.closest(selector);

        if (button) {
            if (button.classList.contains('is-stuck')) return;

            button.classList.add('is-stuck');
            setTimeout(() => {
                button.classList.remove('is-stuck');
            }, duration);
        }
    });
}

function handleActionClick(button, url) {
    const safeUrl = safeCourseUrl(url);
    if (!safeUrl) return;
    // The pressed style renders (forced reflow) before the new tab opens, and clears
    // before the visitor returns.
    button.classList.add('is-stuck');
    void button.offsetHeight;
    window.open(safeUrl, '_blank', 'noopener,noreferrer');
    setTimeout(() => {
        button.classList.remove('is-stuck');
    }, 1500);
}

function setupMobileFab() {
    const fab = document.getElementById('mobile-fab');
    const overlay = document.getElementById('fab-overlay');
    const menu = document.getElementById('mobile-fab-menu');

    const mq = window.matchMedia('(max-width: 1400px)');
    const applyFabVisibility = () => {
        if (!fab) return;
        if (mq.matches) fab.classList.add('is-ready');
        else fab.classList.remove('is-ready');
    };
    mq.addEventListener?.('change', applyFabVisibility);
    applyFabVisibility();

    if (!fab || !overlay || !menu) return;

    const toggleMenu = () => {
        fab.classList.toggle('active');
        overlay.classList.toggle('active');
        menu.classList.toggle('active');

        document.documentElement.classList.toggle('no-scroll');
        document.body.classList.toggle('no-scroll');
    };
    fab.addEventListener('click', toggleMenu);
    overlay.addEventListener('click', toggleMenu);
    document.addEventListener('keydown', event => {
        if (event.key === 'Escape' && fab.classList.contains('active')) toggleMenu();
    });
}

function init() {
    applyThemeDefaults();
    updateYear();
    applyOwnerBranding();
    initContainers();
    setupMobileFab();
    applyClickFeedback('#sort-button');
    setupThemeToggle();
    setupCatCompanion();
    checkUrlForCourse();
    loadModuleStates();
    setupSideNavToggle();
    applySideNavState();
    if (new URLSearchParams(window.location.search).has('archive')) {
        isArchiveMode = true;
    }

    initBackend();

    setTimeout(() => {
        initializeScrollFaders();
    }, 50);

    window.addEventListener('scroll', updateActiveNavLink);

    window.addEventListener('hashchange', () => {
        const hash = requestedCourse();
        if (hash && availableCourses.length > 0) {
            if (availableCourses.includes(hash)) {
                if (hash !== currentCourse) selectCourse(hash);
                else openAddressModule();
            } else {
                // Trigger backend lookup if hash doesn't exist in current mode
                tryPublicAccess();
            }
        }
    });
}

function handleArchiveToggle(e) {
    e.preventDefault();

    // Leaving an archive opened from the current courses is Back (as the browser's and the
    // phone's own): the current courses are the entry before it, and popstate shows them.
    if (isArchiveMode && history.state?.fromActive) {
        history.back();
        return;
    }

    // Hold the height and show skeletons while the other list loads.
    const courseContent = document.getElementById('course-content');
    const courseButtons = document.getElementById('course-buttons-container');

    if (courseContent) {
        unperchCatFrom(courseContent);

        courseContent.style.minHeight = courseContent.offsetHeight + 'px';
        // The loading skeleton's modules, so there is one shape to keep up to date.
        const modules = document.querySelector('#skeleton-loader .skel-modules');
        courseContent.replaceChildren(...(modules ? [modules.cloneNode(true)] : []));
    }

    if (courseButtons) {
        courseButtons.style.minHeight = courseButtons.offsetHeight + 'px';
        const tabs = document.querySelector('#skeleton-loader .skel-course-tabs');
        courseButtons.replaceChildren(...(tabs ? [tabs.cloneNode(true)] : []));
    }

    isArchiveMode = !isArchiveMode;

    // A shareable URL for the list shown.
    const url = new URL(window.location);
    if (lecturerSite) url.pathname = lecturerSite.base_path;
    if (isArchiveMode) {
        url.searchParams.set('archive', '');
    } else {
        url.searchParams.delete('archive');
    }

    // Wipe the hash so the toggle resets cleanly to the last remembered course for that
    // view, and the reload doesn't read it as a requested course.
    url.hash = '';

    // A history entry, so Back returns to the other list. fromActive marks an archive whose
    // way back is Back (selectCourse keeps it on the archive's one entry). Clean up the
    // trailing '=' added by searchParams.set('archive', '').
    window.history.pushState({ archive: isArchiveMode, fromActive: isArchiveMode }, '',
        url.toString().replace(/archive=(&|$)/, 'archive$1'));

    resetForModeSwitch();
}

// Back and forward switch between the active and archived lists.
window.addEventListener('popstate', (e) => {
    if (lecturerSite) {
        const archive = new URLSearchParams(location.search).has('archive');
        if (archive !== isArchiveMode) { isArchiveMode = archive; resetForModeSwitch(); return; }
        const course = matchSiteCourse(requestedCourse());
        if (course && course !== currentCourse) selectCourse(course);
        else if (!course && !location.hash.startsWith('#module-')) tryPublicAccess();
        return;
    }
    if (e.state && e.state.archive !== undefined) {
        if (isArchiveMode !== e.state.archive) {
            isArchiveMode = e.state.archive;
            resetForModeSwitch();
        }
    } else {
        // If there's no state object (e.g. back to initial load), check the URL again
        const urlParams = new URLSearchParams(window.location.search);
        const shouldBeArchive = urlParams.has('archive');
        if (isArchiveMode !== shouldBeArchive) {
            isArchiveMode = shouldBeArchive;
            resetForModeSwitch();
        }
    }
});

function resetForModeSwitch() {
    document.body.classList.add('is-loading');

    // Clear both lists' data so active and archived courses never mix.
    availableCourses = [];
    currentCourse = '';
    courseMap = {};
    courseYearMap = {};
    courseSemesterMap = {};
    courseIconMap = {};
    courseColourMap = {};
    courseTitleMap = {};
    courseProgrammeMap = {};

    for (let key in courseDataCache) {
        delete courseDataCache[key];
    }

    courseStorage.removeItem('active_courseCodesCache');
    courseStorage.removeItem('archive_courseCodesCache');

    document.getElementById('course-buttons-container').innerHTML = '';
    const contentEl = document.getElementById('course-content');
    unperchCatFrom(contentEl);
    contentEl.innerHTML = '';

    initBackend();
}

function setupSideNavToggle() {
    const toggleBtn = document.getElementById('side-nav-toggle');
    const sideNav = document.getElementById('side-nav-container');

    if (!toggleBtn || !sideNav) return;

    toggleBtn.addEventListener('click', () => {
        sideNav.classList.toggle('collapsed');
        toggleBtn.classList.toggle('toggled');

        const isCollapsed = sideNav.classList.contains('collapsed');
        courseStorage.setItem('sideNavState', isCollapsed ? 'collapsed' : 'expanded');
    });
}

function applySideNavState() {
    const sideNav = document.getElementById('side-nav-container');
    const toggleBtn = document.getElementById('side-nav-toggle');
    const savedState = courseStorage.getItem('sideNavState');

    if (sideNav && toggleBtn && savedState === 'collapsed') {
        sideNav.classList.add('collapsed');
        toggleBtn.classList.add('toggled');
    }
}

// What the cat companion says on the course pages. The cat itself, its bubble, and where and
// when it shows come from bredliplaku.com/js/cat-companion.js (shared with the other websites)
// and #cat-companion in courses/index.html. The page never waits for that script: this runs as
// the page starts and again when the script arrives, which may be after the course is shown.
let catExpected = false; // A course is shown: the cat may slide in.
document.addEventListener('load', event => {
    if (/\/cat-companion\.js(\?|$)/.test(event.target?.src || '')) setupCatCompanion();
}, true);

function setupCatCompanion() {
    // Opt-out kill switch: config.catCompanion === false takes the cat away (the element too,
    // in case the shared script did not load).
    if (window.TEACHING_CONFIG?.catCompanion === false) {
        window.CatCompanion?.configure({ enabled: false });
        document.getElementById('cat-companion')?.remove();
        return;
    }
    if (!window.CatCompanion) return;
    const messages = [
        // --- Study "Encouragement" ---
        "That's a lot of reading material. Have you considered just absorbing it through osmosis while you nap? 😴",
        "I see you have a deadline. I, too, have a deadline... for my next nap.",
        "Remember to take breaks. I recommend a 4-hour break for every 15 minutes of work. It's about balance. ⚖️",
        "You look stressed. Have you tried purring? It's been shown to lower heart rate. My heart rate, specifically.",
        "Is that a textbook or a doorstop? The line is often blurry. 🤔",
        "The key to productivity is a well-placed nap on the keyboard. It forces a mandatory break.",
        "You're still here? I admire your dedication. I would have taken a nap three lectures ago.",

        // --- Grade & Course Commentary ---
        "A CC grade? Excellent. It obviously stands for 'Cat Companion' approved. 👍",
        "Don't worry about that quiz score. The only thing that truly matters is the structural integrity of this cardboard box.",
        "That final exam percentage looks... significant. 😬",
        "Final exam coming up? Sounds stressful. You should probably pet me. It helps.",
        "Ah, the homework section. Also known as the 'generous donation to my nap-time-on-warm-laptop fund'.",

        // --- Technical "Support" ---
        "Psst. I helped build this page... mostly by sitting on the keyboard.",
        "I'm not sleeping, I'm compiling. It's a very complex process. ⏳",
        "Your computer is warm. This is good. It is performing its primary function as a heated bed.",
        "I have de-bugged your code by chasing the cursor. You're welcome. 😼",
        "The page is loading slowly because the data packets have to travel around me. I am a significant physical object.",
        "I've optimized the CSS. By sleeping on the warm laptop, I prevented the human from adding more `!important` tags.",

        // --- Sassy & Interactive ---
        "Go on, click me again. I dare you. 👀",
        "I am not a button. I am a supervisor. Please show some respect.",
        "Was that click necessary? I was in the middle of a very important... thought. 🤫",
        "Ah, the human requires attention. A brief scratch behind the ears would be an acceptable offering. 👑",
        "That clicking sound from your keyboard is disrupting my nap. Please type softer.",
        "Don't worry, I'm supervising. Every click you make is being carefully monitored from this very comfortable spot.",

        // --- Philosophical Musings ---
        "The meaning of life is finding the perfect sunbeam. Everything else is just... filler. ☀️",
        "If I fits, I sits. This is the first law of feline physics.",
        "To nap, or not to nap? That is the question. And the answer is always to nap. 😌",
        "My bones are merely a suggestion. It allows for optimal napping positions.",
        "I think, therefore I am... sleepy. 🥱",

        // --- General Commentary ---
        "You work hard so I can live a life of leisure. I appreciate your contribution to my well-being.",
        "Alert! The red dot has been sighted. All other tasks are now low priority. 🔴",
        "Blinking slowly at you. That's a sign of trust, you know. 😉",
        "Need a study buddy? I'm available for moral support, provided it doesn't involve moving.",
        "I see the food bowl is only 98% full. We need to talk about these service levels. 📉",
        "Sunbeam detected on the floor. Relocating to primary charging station.",

        // --- Local Albanian Flavour ---
        "Kalofsh një ditë të bukur!",
        "Mirë se vjen!",
        "Suksese në provime! 🤞",
        "Si je? Shpresoj që ditën e ke pasur të mbarë.",
        "Mos u streso, bëj një pushim.",
        "Po vjen koha e kafes. ☕"
    ];

    window.CatCompanion.configure({ messages });
    if (catExpected) {
        positionCatCompanion();
        window.CatCompanion.show();
    }
}

// Below 1400px the mobile menu button takes the cat's corner, so it perches on a module
// header instead (CatCompanion.perch: a zero-height anchor just before that module), and moves
// with the modules as they open, close or re-sort.
function positionCatCompanion() {
    const companion = window.CatCompanion;
    if (!companion?.element) return;

    if (!window.matchMedia('(max-width: 1400px)').matches) {
        companion.unperch();
        return;
    }

    // The lowest-numbered module, not the last in the DOM, which changes with the sort order.
    const modules = document.querySelectorAll('#course-content .module:not(.hidden)');
    let targetModule = null;
    let lowestOrder = Infinity;
    modules.forEach(m => {
        const num = parseInt((m.id || '').replace('module-', ''), 10);
        const order = isNaN(num) ? Infinity : num;
        if (order < lowestOrder) {
            lowestOrder = order;
            targetModule = m;
        }
    });
    if (!targetModule) targetModule = modules[modules.length - 1]; // no numeric ids at all

    // No module to perch on (empty search results, etc.): back to its corner, which has no
    // room for it at this width.
    if (targetModule) companion.perch(targetModule);
    else companion.unperch();
}

// A perched cat lives inside the content about to be replaced: back to its corner first
// (hidden there below 1400px) until positionCatCompanion() perches it again.
function unperchCatFrom(container) {
    const cat = document.getElementById('cat-companion');
    if (cat && container?.contains(cat)) window.CatCompanion?.unperch();
}

/* Theme selector logic */
function setupThemeToggle() {
    const KEY = 'theme-preference';
    const ICON = document.getElementById('theme-toggle-icon');
    const BTN = document.getElementById('theme-toggle');
    const icons = { auto: 'fa-solid fa-adjust', light: 'fa-regular fa-sun', dark: 'fa-regular fa-moon' };

    const getSaved = () => courseStorage.getItem(KEY) || 'auto';

    const applyTheme = (pref) => {
        const html = document.documentElement;
        if (pref === 'auto') {
            html.removeAttribute('data-theme');
        } else {
            html.setAttribute('data-theme', pref);
        }
        courseStorage.setItem(KEY, pref);
        updateUI(pref);
        updateThemeColorMeta();
    };

    const updateUI = (pref) => {
        const oldIcon = document.getElementById('theme-toggle-icon');
        if (oldIcon) {
            const i = document.createElement('i');
            i.id = 'theme-toggle-icon';
            i.className = icons[pref] || icons.auto;
            i.setAttribute('aria-hidden', 'true');
            oldIcon.replaceWith(i);
        }
        if (BTN) {
            const label = pref.charAt(0).toUpperCase() + pref.slice(1);
            BTN.setAttribute('aria-label', `Theme: ${label}`);
            BTN.title = `Theme: ${label}`;
        }
    };

    const currentIsDark = () => {
        const forced = document.documentElement.getAttribute('data-theme');
        if (forced) return forced === 'dark';
        return window.matchMedia('(prefers-color-scheme: dark)').matches;
    };

    const updateThemeColorMeta = () => {
        const meta = document.querySelector('meta[name="theme-color"]');
        if (meta) {
            meta.setAttribute('content', currentIsDark() ? '#000000' : '#ffffff');
        }
    };

    const initialPref = getSaved();
    applyTheme(initialPref);

    if (BTN) {
        BTN.addEventListener('click', () => {
            const currentPref = getSaved();
            const isSystemDark = window.matchMedia('(prefers-color-scheme: dark)').matches;

            let newPref;
            if (currentPref === 'auto') {
                // If we are in auto mode, switch to the opposite of the system theme
                newPref = isSystemDark ? 'light' : 'dark';
            } else {
                // If we are in a manual mode (light or dark), switch back to auto
                newPref = 'auto';
            }
            applyTheme(newPref);

            // Immediately recalculate custom colors since the theme flipped
            if (typeof window.forceThemeColorRefresh === 'function') {
                window.forceThemeColorRefresh();
            }
        });
    }

    // Listen for system theme changes to update UI if in auto mode
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', (e) => {
        if (getSaved() === 'auto') {
            applyTheme('auto');
            // Re-apply courses theme to recalculate bright/dark contrast colors
            if (courseData.metadata && courseData.metadata.theme_colours) {
                applyColorTheme(courseData.metadata);
            }
        }
    });

    // Re-applies the course colours after a theme change.
    window.forceThemeColorRefresh = () => {
        if (courseData.metadata && courseData.metadata.theme_colours) {
            applyColorTheme(courseData.metadata);
        }
    };
}

function getFileTypeClass(iconClass) {
    if (!iconClass) return '';
    const icon = String(iconClass).toLowerCase();
    if (icon.includes('pdf')) return 'ft-pdf';
    if (icon.includes('word')) return 'ft-word';
    if (icon.includes('excel')) return 'ft-excel';
    if (icon.includes('csv')) return 'ft-csv';
    if (icon.includes('powerpoint')) return 'ft-powerpoint';
    if (icon.includes('image')) return 'ft-image';
    if (icon.includes('video')) return 'ft-video';
    if (icon.includes('audio')) return 'ft-audio';
    if (icon.includes('code')) return 'ft-code';
    if (icon.includes('zip') || icon.includes('archive')) return 'ft-zip';
    return '';
}

// Save and load module states
// Structure: { moduleId: { userInteracted: boolean, state: boolean, sheetDefault: string } }
function saveModuleState(moduleId, isExpanded, wasUserInteraction = false) {
    const cacheKey = `moduleStates_${currentCourse}`;
    let states = {};
    try {
        const saved = courseStorage.getItem(cacheKey);
        if (saved) states = JSON.parse(saved);
    } catch (e) { /* ignore parse errors */ }

    const module = document.getElementById(moduleId);
    const sheetDefault = module ? module.dataset.initiallyCollapsed : 'false';

    states[moduleId] = {
        state: isExpanded,
        userInteracted: wasUserInteraction || (states[moduleId]?.userInteracted || false),
        sheetDefault: sheetDefault
    };

    courseStorage.setItem(cacheKey, JSON.stringify(states));
}

function loadModuleStates() {
}

function applyModuleStates() {
    const cacheKey = `moduleStates_${currentCourse}`;
    let savedStates = null;
    try {
        const saved = courseStorage.getItem(cacheKey);
        if (saved) savedStates = JSON.parse(saved);
    } catch (e) { /* ignore parse errors */ }

    document.querySelectorAll('.module').forEach(module => {
        const moduleId = module.id;
        const currentSheetDefault = module.dataset.initiallyCollapsed || 'false';

        const cached = savedStates ? savedStates[moduleId] : null;

        // Which state applies:
        // 1. If no cached state, use sheet default
        // 2. If cached state exists but user never interacted, use sheet default
        // 3. If user interacted AND sheet default hasn't changed, use cached state
        // 4. If user interacted BUT sheet default changed, reset to new sheet default

        let useSheetDefault = true;

        if (cached && cached.userInteracted) {
            if (cached.sheetDefault === currentSheetDefault) {
                useSheetDefault = false;
                if (cached.state) {
                    module.classList.add('active');
                } else {
                    module.classList.remove('active');
                }
            }
        }

        if (useSheetDefault) {
            const isInitiallyCollapsed = currentSheetDefault === 'true';
            if (isInitiallyCollapsed) {
                module.classList.remove('active');
            } else {
                module.classList.add('active');
            }
        }
        markExpanded(module);
    });
}

// Says whether a module is open to a screen reader too.
function markExpanded(module) {
    module.querySelector('.module-header')?.setAttribute('aria-expanded', String(module.classList.contains('active')));
}

// Opens a module and brings it into view: its middle when all of it fits, else its top.
function showModule(module, behavior = 'smooth') {
    if (!module.classList.contains('active')) toggleModule(module);
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) behavior = 'auto';
    const height = module.querySelector('.module-header').offsetHeight + module.querySelector('.module-content').scrollHeight;
    module.scrollIntoView({ behavior, block: height < window.innerHeight * 0.8 ? 'center' : 'start' });
}

const moduleBySlug = slug => [...document.querySelectorAll('#course-content .module')].find(module => module.dataset.slug === slug);

// The module the address names, once its course is shown.
function openAddressModule(behavior = 'smooth') {
    const { module: slug } = addressParts();
    const module = slug && moduleBySlug(slug);
    if (!module) return;
    clearSearch();
    showModule(module, behavior);
}

// A link to a module of this course: goes there, and leaves its address to copy.
document.addEventListener('click', event => {
    const link = event.target.closest?.('a[data-module]');
    if (!link || event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const module = moduleBySlug(link.dataset.module);
    if (!module) return;
    event.preventDefault();
    const fab = document.getElementById('mobile-fab');
    if (fab?.classList.contains('active')) fab.click();
    history.replaceState(history.state, '', link.getAttribute('href'));
    clearSearch();
    isProgrammaticScroll = true;
    setTimeout(() => { isProgrammaticScroll = false; }, 1000);
    document.querySelectorAll('.side-nav-item').forEach(item => item.classList.toggle('active', item.dataset.module === link.dataset.module));
    showModule(module);
});

// Rows that scroll sideways fade at an edge while there is more past it (js/rows.js); each
// row follows its own scrolling, size and content once watched.
function updateScrollFaders(el) {
    RowLayout.fade(el);
}

function initializeScrollFaders() {
    document.querySelectorAll('.course-buttons-container, .course-tabs-wrapper, .course-info, .course-actions, .materials-grid, .project-groups-grid')
        .forEach(updateScrollFaders);
}

function toggleModule(moduleEl) {
    const content = moduleEl.querySelector('.module-content');
    if (!content) return;

    // Clear any inline styles to ensure scrollHeight is accurate
    content.style.maxHeight = '';
    // Opened by the search until now: from here on, as chosen.
    delete moduleEl.dataset.searchOpened;

    if (moduleEl.classList.contains('active')) {
        // Closing: from the current height to 0.
        content.style.maxHeight = content.scrollHeight + 'px';
        requestAnimationFrame(() => {
            content.style.maxHeight = '0px';
            moduleEl.classList.remove('active');
            markExpanded(moduleEl);
        });
        saveModuleState(moduleEl.id, false, true);
    } else {
        // Opening: to the full height, then 'none' so the content can resize.
        moduleEl.classList.add('active');
        markExpanded(moduleEl);
        content.style.maxHeight = content.scrollHeight + 'px';

        const handleTransitionEnd = () => {
            if (moduleEl.classList.contains('active')) {
                content.style.maxHeight = 'none';
            }
            content.removeEventListener('transitionend', handleTransitionEnd);
        };
        content.addEventListener('transitionend', handleTransitionEnd);
        saveModuleState(moduleEl.id, true, true);
    }
}

function checkUrlForCourse() {
    const { course } = addressParts();
    if (course && !course.startsWith('module-')) courseStorage.setItem('urlSelectedCourse', course);
}

// A course's main colour, the first of its theme_colours ("#3949ab, #ffa726, …"), or ''.
function firstThemeColour(value) {
    const colour = String(value || '').split(',')[0].trim();
    return /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(colour) ? colour : '';
}

function darkenHex(hex, amount = 0.25) {
    hex = hex.replace('#', '');
    if (hex.length === 3) hex = hex.split('').map(c => c + c).join('');
    const r = Math.max(0, Math.round(parseInt(hex.substring(0, 2), 16) * (1 - amount)));
    const g = Math.max(0, Math.round(parseInt(hex.substring(2, 4), 16) * (1 - amount)));
    const b = Math.max(0, Math.round(parseInt(hex.substring(4, 6), 16) * (1 - amount)));
    return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
}

function lightenHex(hex, amount = 0.4) {
    hex = hex.replace('#', '');
    if (hex.length === 3) hex = hex.split('').map(c => c + c).join('');
    const r = Math.min(255, Math.round(parseInt(hex.substring(0, 2), 16) + (255 - parseInt(hex.substring(0, 2), 16)) * amount));
    const g = Math.min(255, Math.round(parseInt(hex.substring(2, 4), 16) + (255 - parseInt(hex.substring(2, 4), 16)) * amount));
    const b = Math.min(255, Math.round(parseInt(hex.substring(4, 6), 16) + (255 - parseInt(hex.substring(4, 6), 16)) * amount));
    return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
}

function checkIsDarkActive() {
    const forced = document.documentElement.getAttribute('data-theme');
    if (forced) return forced === 'dark';
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

function applyColorTheme(metadata) {
    // The next loading skeleton for this course starts in its colour (js/skeleton.js).
    const themeColours = String(metadata.theme_colours || '').split(',');
    window.TeachingSkeleton?.rememberColour(currentCourse, themeColours.length >= 5 ? themeColours[0] : '');
    if (metadata.theme_colours) {
        const isDark = checkIsDarkActive();
        // A copy: the cached course data must stay unchanged.
        const originalColors = metadata.theme_colours.split(',').map(c => c.trim());
        let colors = [...originalColors];

        // In dark mode, lighten slightly so colours stand out from the #121212 background.
        if (isDark) {
            colors = colors.map(c => lightenHex(c, 0.1));
        }

        if (colors.length >= 5) {
            document.body.setAttribute('data-theme-color', 'custom');
            document.documentElement.style.setProperty('--theme-primary', colors[0]);
            document.documentElement.style.setProperty('--theme-primary-dark', isDark ? lightenHex(colors[0], 0.2) : darkenHex(colors[0], 0.25));
            // Keep the header distinct regardless of theme
            if (isDark) {
                document.documentElement.style.setProperty('--course-header-bg1', darkenHex(colors[0], 0.4));
                document.documentElement.style.setProperty('--course-header-bg2', darkenHex(colors[0], 0.6));
            } else {
                document.documentElement.style.setProperty('--course-header-bg1', colors[0]);
                document.documentElement.style.setProperty('--course-header-bg2', darkenHex(colors[0], 0.25));
            }

            document.documentElement.style.setProperty('--theme-secondary', colors[1]);
            document.documentElement.style.setProperty('--theme-tertiary', colors[2]);
            document.documentElement.style.setProperty('--theme-accent', colors[3]);
            document.documentElement.style.setProperty('--theme-success', colors[4]);
        }
    } else {
        document.body.removeAttribute('data-theme-color');
        // Clear the previous course's colours.
        ['--theme-primary', '--theme-primary-dark', '--course-header-bg1', '--course-header-bg2', '--theme-secondary', '--theme-tertiary', '--theme-accent', '--theme-success'].forEach(prop => {
            document.documentElement.style.removeProperty(prop);
        });
    }

    const decorationContainer = document.getElementById('header-decoration');
    const newIconClass = metadata.header_decoration?.toLowerCase() || 'fa-graduation-cap';
    if (decorationContainer.dataset.currentIcon === newIconClass) return;
    decorationContainer.dataset.currentIcon = newIconClass;
    decorationContainer.innerHTML = `<i class="fa-solid ${courseHtmlText(newIconClass)}"></i>`;
}

function showMainContent() {
    const loadingIndicator = document.getElementById('app-loading');
    const mainContainer = document.getElementById('main-container');
    if (loadingIndicator) {
        loadingIndicator.style.opacity = '0';
        setTimeout(() => { loadingIndicator.style.display = 'none'; }, 500);
    }
    if (mainContainer) {
        mainContainer.classList.remove('content-hidden');

        // Release the temporary minHeight locks placed by handleArchiveToggle
        const courseContent = document.getElementById('course-content');
        const courseButtons = document.getElementById('course-buttons-container');
        if (courseContent) courseContent.style.minHeight = '';
        if (courseButtons) courseButtons.style.minHeight = '';
    }
}

function initContainers() {
    const timetableContainer = document.getElementById('timetable-container');
    if (timetableContainer) {
        timetableContainer.style.display = 'none';
    }

    // Delegated once on the (never-replaced) container — safe across
    // every innerHTML swap loadTimetable() does inside it.
    const nativeContainer = document.getElementById('native-timetable-container');
    if (nativeContainer) {
        wireTimetableTooltips(nativeContainer);
    }

    // Re-fit the timetable, and re-check the cat's perch breakpoint, on resize / orientation change.
    let ttResizeTimer;
    window.addEventListener('resize', () => {
        clearTimeout(ttResizeTimer);
        ttResizeTimer = setTimeout(() => {
            const c = document.getElementById('native-timetable-container');
            if (c && c.classList.contains('visible')) fitTimetable(c);
            positionCatCompanion();
        }, 150);
    });
}

// The timetable/class pair currently shown (or being fetched); lets a
// late fetch response recognise it has been superseded or dismissed.
let activeTimetableKey = null;
// Bumped by every open, close and reset, so a close's delayed hide only acts if nothing
// happened since (a quick close, open, close otherwise cut the second collapse short).
let ttGeneration = 0;
const timetableKeyOf = btn => `${btn.dataset.timetableId || ''}::${btn.dataset.classId || ''}`;

// Remembers, per course, whether a timetable was left open and which one.
function saveTimetableState(open, index) {
    const cacheKey = `timetableState_${currentCourse}`;
    try {
        if (open) courseStorage.setItem(cacheKey, JSON.stringify({ open: true, index }));
        else courseStorage.removeItem(cacheKey);
    } catch (e) { /* ignore */ }
}

function restoreTimetableState() {
    let saved = null;
    try { saved = JSON.parse(courseStorage.getItem(`timetableState_${currentCourse}`)); } catch (e) { /* ignore */ }
    if (!saved || !saved.open) return;
    const btn = document.getElementById(`timetable-btn-${saved.index}`);
    if (btn) toggleTimetable(saved.index, btn.dataset.btnName || 'Timetable');
}

async function toggleTimetable(index, btnName) {
    const timetableContainer = document.getElementById("timetable-container");
    const container = document.getElementById("native-timetable-container");
    const inner = container.querySelector('.tt-inner');

    const clickedButton = document.getElementById(`timetable-btn-${index}`);
    const targetTimetableId = clickedButton.dataset.timetableId;
    const targetClassId = clickedButton.dataset.classId;

    const isCurrentlyActive = clickedButton.classList.contains('active');
    const allTimetableBtns = document.querySelectorAll('.timetable-btn');
    const generation = ++ttGeneration;

    if (isCurrentlyActive) {
        // Hide the open timetable.
        activeTimetableKey = null;
        saveTimetableState(false);
        hideTtPopover();
        container.classList.remove('visible'); // animates the collapse
        clickedButton.classList.remove('active');

        // Wait for the collapse transition itself before display:none: a timer matching the
        // CSS duration fires early under load. The fallback covers a transition that never
        // fires (reduced motion).
        let settled = false;
        const finish = () => {
            if (settled) return;
            settled = true;
            container.removeEventListener('transitionend', onEnd);
            clearTimeout(fallback);
            // Only fully hide if nothing was opened (or closed again) during the collapse.
            if (generation === ttGeneration && !activeTimetableKey) timetableContainer.style.display = 'none';
        };
        const onEnd = e => { if (e.target === container && e.propertyName === 'grid-template-rows') finish(); };
        container.addEventListener('transitionend', onEnd);
        const fallback = setTimeout(finish, 600);
        return;
    }

    // Show or switch.
    allTimetableBtns.forEach(btn => btn.classList.remove('active'));
    clickedButton.classList.add('active');

    const requestKey = timetableKeyOf(clickedButton);
    activeTimetableKey = requestKey;
    saveTimetableState(true, index);

    timetableContainer.style.display = '';
    inner.innerHTML = '<div class="iframe-loader"></div>';
    // Commit the collapsed (0fr) state before .visible opens it, or the browser skips the
    // animation (rAF alone is unreliable after display:none).
    void container.offsetHeight;
    container.classList.add('visible');

    try {
        // A public Supabase Edge Function (verify_jwt off) proxies EIS, which sends no CORS
        // headers, and returns the table. The headers only match the page's other calls.
        const response = await fetch(
            `${SUPABASE_URL}/functions/v1/eis-timetable?tId=${encodeURIComponent(targetTimetableId || '')}&cId=${encodeURIComponent(targetClassId || '')}${lecturerSite ? '&lecturer=' + encodeURIComponent(lecturerSite.id) : ''}`,
            { headers: { 'apikey': SUPABASE_ANON_KEY, 'Authorization': `Bearer ${SUPABASE_ANON_KEY}` } }
        );
        if (!response.ok) throw new Error(`HTTP error ${response.status}`);
        const html = await response.text();
        // The user may have switched timetables (or closed this one)
        // while the request was in flight — drop stale responses.
        if (activeTimetableKey !== requestKey) return;
        if (!html.includes('<table')) {
            inner.innerHTML = html.includes('tt-error')
                ? DOMPurify.sanitize(html)
                : '<div class="tt-error">No timetable found for this class.</div>';
            return;
        }
        // The proxy only strips <script>; this is the real sanitising. FORCE_BODY keeps the
        // allowed <style> tags, which DOMPurify otherwise drops from a fragment.
        inner.innerHTML = DOMPurify.sanitize(html, { ADD_TAGS: ['style'], FORCE_BODY: true });
        fitTimetable(container);
    } catch (error) {
        console.error('Timetable load error:', error);
        if (activeTimetableKey !== requestKey) return;
        inner.innerHTML = '<div class="tt-error">Could not load the timetable. Please try again later.</div>';
    }
}

function initBackend() {
    // The message also clears the loading skeleton, which otherwise stays up.
    const fail = () => showSiteMessage('Courses not loaded', 'Could not load. Check your connection.', true);
    tryPublicAccess().then(success => {
        if (success) { showMainContent(); startAccount(); } else fail();
    }).catch(fail);
}

function selectInitialCourse() {
    if (availableCourses.length === 0) return;
    const urlCourse = courseStorage.getItem('urlSelectedCourse');
    const prefix = isArchiveMode ? 'archive_' : 'active_';
    const lastCourse = courseStorage.getItem(prefix + 'lastSelectedCourse');

    // The requested course, one carried over a tryPublicAccess() reload, then the last course in
    // this mode, which for a signed-in student is one of their own.
    const own = ownCourses(), choices = own.length ? own : availableCourses;
    const hash = lecturerSite ? matchSiteCourse(requestedCourse()) : requestedCourse();

    selectCourse(
        (hash && availableCourses.includes(hash)) ? hash :
            (urlCourse && availableCourses.includes(urlCourse) ? urlCourse :
                (lastCourse && choices.includes(lastCourse) ? lastCourse : choices[0]))
    );
    courseStorage.removeItem('urlSelectedCourse');
}

async function tryPublicAccess() {
    const sequence = ++catalogSequence;
    const archive = isArchiveMode;
    try {
        const rows = await fetchPublicCatalog();
        if (sequence !== catalogSequence || archive !== isArchiveMode) return true;

        const seen = new Set();
        availableCourses = [];
        const codes = {};
        const years = {};
        const semesters = {};
        const icons = {};
        const colours = {};
        const titles = {};
        rows.forEach(r => {
            if (!seen.has(r.sheet_name)) { seen.add(r.sheet_name); availableCourses.push(r.sheet_name); }
            const bKey = String(r.b || '').trim().toLowerCase();
            if (bKey === 'code') codes[r.sheet_name] = String(r.c || '').trim();
            if (bKey === 'year') years[r.sheet_name] = String(r.c || '').trim();
            if (bKey === 'semester') semesters[r.sheet_name] = String(r.c || '').trim();
            if (bKey === 'header_decoration') icons[r.sheet_name] = String(r.c || '').trim();
            if (bKey === 'theme_colours') colours[r.sheet_name] = firstThemeColour(r.c);
            if (bKey === 'title') titles[r.sheet_name] = String(r.c || '').trim();
            if (bKey === 'programmes') courseProgrammeMap[r.sheet_name] = String(r.c || '').trim();
        });

        Object.assign(courseMap, codes);
        Object.assign(courseYearMap, years);
        Object.assign(courseSemesterMap, semesters);
        Object.assign(courseIconMap, icons);
        Object.assign(courseColourMap, colours);
        Object.assign(courseTitleMap, titles);
        availableCourses.sort((a, b) => courseOrder(a, b));
        try {
            courseStorage.setItem(getCachePrefix() + 'courseCodesCache', JSON.stringify({
                codes, years, semesters, icons, colours, titles, timestamp: Date.now()
            }));
        } catch (e) { }

        await populateCourseButtons();
        if (sequence !== catalogSequence || archive !== isArchiveMode) return true;

        if (lecturerSite) {
            const requested = requestedCourse();
            if (requested && !matchSiteCourse(requested)) {
                if (!isArchiveMode && !new URLSearchParams(location.search).has('archive')) {
                    const archived = await TeachingSites.rows(lecturerSite, true);
                    if (sequence !== catalogSequence || archive !== isArchiveMode) return true;
                    const codes = {};
                    for (const row of archived) {
                        if (String(row.b).trim().toLowerCase() === 'code') codes[row.sheet_name] = row.c;
                    }
                    if (matchSiteCourse(requested, [...new Set(archived.map(row => row.sheet_name))], codes)) {
                        isArchiveMode = true;
                        const url = new URL(location.href); url.searchParams.set('archive', '');
                        history.replaceState({ archive: true }, '', url);
                        resetForModeSwitch(); return true;
                    }
                }
                showSiteMessage('Course not available', 'Choose a course above or return to the course list.');
                return true;
            }
        }

        const hash = requestedCourse();
        if (!lecturerSite && hash && !availableCourses.includes(hash)) {
            if (!isArchiveMode && !new URLSearchParams(window.location.search).has('archive')) {
                isArchiveMode = true;
                const url = new URL(window.location);
                url.searchParams.set('archive', '');
                let newUrlString = url.toString().replace(/archive=(&|$)/, 'archive$1');
                window.history.replaceState({ archive: true }, '', newUrlString || url);
                resetForModeSwitch();
                return true;
            }
        }

        // Nothing to list: offer the current courses, or everyone's on the Syllabase homepage.
        if (!availableCourses.length) {
            if (isArchiveMode) {
                showSiteMessage('No archived courses', 'Past courses will appear here once archived.', false,
                    { label: 'Current courses', onclick: handleArchiveToggle });
            } else {
                showSiteMessage('No active courses', 'Courses will appear here when assigned.', false,
                    { label: 'Browse all courses', onclick: () => { location.href = window.TEACHING_CONFIG.appBaseUrl; } });
            }
            return true;
        }

        selectInitialCourse();
        return true;
    } catch (error) {
        console.error('Error during Supabase access:', error);
        return sequence !== catalogSequence || archive !== isArchiveMode;
    }
}

const SUPABASE_URL = window.TEACHING_CONFIG.supabaseUrl;
const SUPABASE_ANON_KEY = window.TEACHING_CONFIG.supabaseAnonKey;

// action: { label, onclick } replaces the default button (Try again, or Course list).
function showSiteMessage(title, message, retry = false, action = null) {
    ++courseViewSequence;
    currentCourse = '';
    document.body.classList.add('teaching-empty', 'theme-ready');
    document.body.classList.remove('is-loading', 'is-switching');
    document.getElementById('course-code').textContent = lecturerSite?.display_name || window.TEACHING_CONFIG.owner?.name || '';
    document.getElementById('course-title').textContent = title;
    const decoration = document.getElementById('header-decoration');
    decoration.replaceChildren();
    delete decoration.dataset.currentIcon;
    const content = document.getElementById('course-content');
    unperchCatFrom(content);
    const detail = document.createElement('p'); detail.className = 'teaching-site-message'; detail.textContent = message;
    const button = document.createElement('button'); button.textContent = action?.label || (retry ? 'Try again' : 'Course list');
    button.onclick = action?.onclick || (() => {
        history.replaceState({ archive: isArchiveMode }, '', (lecturerSite?.base_path || location.pathname) + location.search);
        resetForModeSwitch();
    });
    content.replaceChildren(detail, button);
    document.title = title;
    showMainContent();
}

// Both catalogs are limited to their owner's assigned courses: a lecturer's
// website to theirs, and the central page to the configured admin's.
function fetchPublicCatalog() {
    return lecturerSite ? TeachingSites.rows(lecturerSite, isArchiveMode) : TeachingSites.centralRows(isArchiveMode);
}

// Lecturers assigned in Settings ([{ name, photo }]), or null if unavailable; the header
// then falls back to the lecturer entries stored with the course.
async function fetchCourseLecturers(sheetName) {
    try {
        const rows = await TeachingSites.rpc('teaching_lecturers', { p_sheet_name: sheetName, p_archive: isArchiveMode });
        return Array.isArray(rows) ? rows.map(r => ({ name: r.name, photo: r.photo || '' })) : null;
    } catch { return null; }
}

async function fetchPublicSheetData(sheetName) {
    const rows = await (lecturerSite ? TeachingSites.rows(lecturerSite, isArchiveMode, sheetName) :
        TeachingSites.centralRows(isArchiveMode, sheetName));
    return rows.map(r => [r.type, r.b, r.c, r.d, r.e, r.f, r.g, r.h, r.i, r.j]);
}

function yearStart(y) {
    const m = String(y || '').match(/(\d{4})/);
    return m ? parseInt(m[1], 10) : -1;
}

// Course order, shared with the admin sidebar and Settings: newest academic year first,
// then Summer → Spring → Fall, then course number with the code's letters as tie-break
// (CE 123, ARCH 203, CE 345). Courses without a year or semester come last.
const SEMESTER_ORDER = ['Summer', 'Spring', 'Fall'];
function semesterRank(s) {
    const m = String(s || '').match(/^\s*(Fall|Spring|Summer)/);
    const i = m ? SEMESTER_ORDER.indexOf(m[1]) : -1;
    return i === -1 ? SEMESTER_ORDER.length : i;
}
function courseOrder(a, b, useCourseMap = true) {
    return (yearStart(courseYearMap[b]) - yearStart(courseYearMap[a]))
        || (semesterRank(courseSemesterMap[a]) - semesterRank(courseSemesterMap[b]))
        || compareCourseCodes(useCourseMap ? (courseMap[a] || a) : a, useCourseMap ? (courseMap[b] || b) : b);
}

// Strips academic and professional titles (Prof., Dr., Assoc., Acad., MSc., Mr., Ms., Mrs. and combinations)
function stripTitles(str) {
    let s = String(str || '').trim();
    const titleToken = /\b(?:Prof(?:essor)?|Dr|Assoc(?:\.?\s*Prof(?:essor)?)?|Acad(?:emician)?|M\.?Sc|Mr|Ms|Mrs)\.?/i;
    const titlePattern = new RegExp(`^(?:${titleToken.source}\\s*)+`, 'i');
    const stripped = s.replace(titlePattern, '').trim();
    return stripped || s;
}

// Extracts the course number (e.g. 211 from "CE 211") and prefix text (e.g. "CE").
function parseCourseCode(str) {
    const s = String(str || '').trim();
    const cleanStr = stripTitles(s);
    const match = cleanStr.match(/^(.*?)(?:[\s\-_]*)(\d+)(.*)$/);
    if (match) {
        const prefix = match[1].trim();
        const num = parseInt(match[2], 10);
        const suffix = match[3].trim();
        const text = [prefix, suffix].filter(Boolean).join(' ').trim();
        return {
            hasNum: true,
            num,
            text: text || cleanStr,
            raw: s,
            clean: cleanStr,
        };
    }
    return {
        hasNum: false,
        num: Infinity,
        text: cleanStr,
        raw: s,
        clean: cleanStr,
    };
}

function compareCourseCodes(aCode, bCode) {
    // Cross-listed codes ("SWE / CE 101") come after all single codes, A–Z among themselves.
    const crossA = String(aCode || '').includes('/'), crossB = String(bCode || '').includes('/');
    if (crossA !== crossB) return crossA ? 1 : -1;
    if (crossA) return String(aCode).localeCompare(String(bCode), undefined, { numeric: true, sensitivity: 'base' });
    const a = parseCourseCode(aCode);
    const b = parseCourseCode(bCode);

    if (a.hasNum && b.hasNum) {
        if (a.num !== b.num) return a.num - b.num;
        const textCmp = a.text.localeCompare(b.text, undefined, { sensitivity: 'base' });
        if (textCmp !== 0) return textCmp;
        return a.raw.localeCompare(b.raw, undefined, { numeric: true, sensitivity: 'base' });
    }

    if (a.hasNum && !b.hasNum) return -1;
    if (!a.hasNum && b.hasNum) return 1;

    const cleanCmp = a.clean.localeCompare(b.clean, undefined, { numeric: true, sensitivity: 'base' });
    if (cleanCmp !== 0) return cleanCmp;

    return a.raw.localeCompare(b.raw, undefined, { numeric: true, sensitivity: 'base' });
}

function formatCourseCode(code) {
    return code.replace(/_/g, ' ');
}

// The open course's tab is pressed. A course shared by two programmes has a tab under
// each: the one chosen is pressed and the other stands back (is-duplicate), saying the
// course is already open when tapped.
let activeTabProgramme = '';
let archiveProgramme = '';
let archiveYear = ''; // the academic year the archive shows // the archive's programme pill: '' for all, an id, or 'none'
function markActiveTabs() {
    const tabs = [...document.querySelectorAll('.course-button[data-sheet]')];
    const open = tabs.filter(tab => tab.dataset.sheet === currentCourse);
    const chosen = open.find(tab => (tab.dataset.programme || '') === activeTabProgramme) || open[0];
    tabs.forEach(tab => {
        const duplicate = open.includes(tab) && tab !== chosen;
        tab.classList.toggle('active', tab === chosen);
        tab.classList.toggle('is-duplicate', duplicate);
        if (duplicate) tab.setAttribute('aria-disabled', 'true'); else tab.removeAttribute('aria-disabled');
    });
}

// On a phone, where the tab row swipes sideways, brings the open course's tab into view,
// clear of the edge fades. Only the row scrolls, never the page.
function revealActiveTab() {
    const tab = document.querySelector('.course-button.active');
    const row = tab?.closest('.course-tabs-wrapper');
    if (!row || row.scrollWidth <= row.clientWidth) return;
    const left = tab.getBoundingClientRect().left - row.getBoundingClientRect().left + row.scrollLeft;
    const room = 40;
    if (left - room < row.scrollLeft) row.scrollLeft = Math.max(0, left - room);
    // The Archives button sits over the row's right end on a phone: keep clear of it too.
    else if (left + tab.offsetWidth + room * 2 > row.scrollLeft + row.clientWidth) row.scrollLeft = left + tab.offsetWidth + room * 2 - row.clientWidth;
}

function sayAlreadySelected(tab) {
    document.querySelector('.tab-note')?.remove();
    const chosen = [...document.querySelectorAll('.course-button.active')].find(other => other.dataset.sheet === tab.dataset.sheet);
    const note = document.createElement('div');
    note.className = 'tab-note';
    note.setAttribute('role', 'status');
    note.textContent = chosen?.dataset.programmeCode ? `Already selected under ${chosen.dataset.programmeCode}` : 'Already selected';
    document.body.appendChild(note);
    // Below the tab (tabs sit at the top of the page), kept inside the screen; its arrow
    // points at the tab.
    const box = tab.getBoundingClientRect();
    const middle = box.left + box.width / 2;
    const left = Math.min(Math.max(8, middle - note.offsetWidth / 2), document.documentElement.clientWidth - note.offsetWidth - 8);
    note.style.left = `${left + window.scrollX}px`;
    note.style.top = `${box.bottom + window.scrollY + 10}px`;
    note.style.setProperty('--arrow', `${middle - left}px`);
    setTimeout(() => note.classList.add('is-leaving'), 1600);
    setTimeout(() => note.remove(), 1900);
}

async function populateCourseButtons() {
    const sequence = catalogSequence;
    const archive = isArchiveMode;
    const container = document.getElementById('course-buttons-container');
    if (!container) return;
    container.innerHTML = '';
    // A selected tab grows to its full course name and the previous one shrinks back,
    // which can change how the tabs wrap: re-round the rows once that settles, and
    // bring the grown tab into view when the tab bar scrolls sideways (mobile).
    if (!container._tabGrowth) {
        container._tabGrowth = true;
        container.addEventListener('transitionend', event => {
            if (event.propertyName !== 'grid-template-columns' || !event.target.classList.contains('course-button-full')) return;
            const wrapper = event.target.closest('.course-tabs-wrapper');
            if (!wrapper) return;
            updateButtonRows(event.target.closest('.tab-cluster-tabs') || wrapper);
            updateScrollFaders(wrapper);
            if (event.target.closest('.course-button.active')) revealActiveTab();
        });
    }

    const createCourseButton = (sheetName, label, programme = null) => {
        const button = document.createElement('div');
        button.setAttribute('class', 'course-button' + (currentCourse === sheetName ? ' active' : ''));
        button.setAttribute('role', 'button');
        button.tabIndex = 0;
        // The course's own header icon (or the generic list icon), then its code. The
        // selected tab drops the icon (the header already shows it) and grows to show
        // the full course name in place of the code.
        const icon = /^[a-z0-9 -]+$/i.test(courseIconMap[sheetName] || '') ? courseIconMap[sheetName].toLowerCase() : 'fa-th-list';
        const code = formatCourseCode(label);
        const title = (courseTitleMap[sheetName] || '').trim();
        const full = title && title.toLowerCase() !== code.toLowerCase() ? title : '';
        button.classList.toggle('has-full-name', !!full);
        if (full) button.title = `${code} ${full}`;
        // The icon takes a faded tint of the course's own colour (main.css), so courses can be
        // told apart at a glance.
        if (courseColourMap[sheetName]) button.style.setProperty('--course-colour', courseColourMap[sheetName]);
        button.innerHTML = `<i class="fa-solid ${courseHtmlText(icon)} fa-fw course-button-icon" aria-hidden="true"></i>` +
            `<span class="course-button-label"><span class="course-button-swap course-button-code"><span>${courseHtmlText(code)}</span></span>` +
            (full ? `<span class="course-button-swap course-button-full"><span>${courseHtmlText(full)}</span></span>` : '') + `</span>`;
        button.dataset.sheet = sheetName;
        if (programme) { button.dataset.programme = String(programme.id); button.dataset.programmeCode = programme.code; }
        button.onclick = () => {
            if (button.classList.contains('is-duplicate')) { sayAlreadySelected(button); return; }
            activeTabProgramme = button.dataset.programme || '';
            if (sheetName === currentCourse) { markActiveTabs(); return; }
            selectCourse(sheetName);
        };
        return button;
    };

    const createArchiveButton = () => {
        const button = document.createElement('div');
        button.setAttribute('class', 'course-button archive-course-btn');
        button.setAttribute('role', 'button');
        button.tabIndex = 0;

        if (isArchiveMode) {
            // Back (the browser's, the phone's gesture) leaves the archive, so this button
            // shows only for someone with an accessibility setting on (main.css), or where
            // Back would leave the site instead: an archive opened from a link.
            button.classList.add('archive-back');
            button.classList.toggle('is-needed', !history.state?.fromActive);
            button.innerHTML = `<i class="fa-solid fa-arrow-left"></i><span>&nbsp; Back</span>`;
            button.title = 'Back to Active Courses';
            button.style.backgroundColor = 'transparent';
            button.style.border = '1.5px solid var(--primary-color)';
            button.style.color = 'var(--primary-color)';
            button.style.boxShadow = 'none';
        } else {
            button.innerHTML = `<i class="fa-solid fa-box-archive"></i><span class="desktop-only">&nbsp; Archives</span>`;
            button.title = 'View Past Courses';
            button.style.backgroundColor = 'transparent';
            button.style.border = '1px solid #e0e0e0';
            button.style.color = '#757575';
            button.style.boxShadow = 'none';
        }

        button.onclick = handleArchiveToggle;
        button.setAttribute('aria-label', button.title); // Phones hide the label text.
        return button;
    };

    const updateFaderForButtons = () => {
        container.querySelectorAll('.course-tabs-wrapper').forEach(tabsWrapper => {
            updateScrollFaders(tabsWrapper);
        });
    };

    // Fills a tab row with clusters of tabs: [{ label, programme, items }]. A cluster with a
    // label (a programme, or an archived term) sits inline with the others and flows on with
    // them, so grouping never adds a row of its own; each cluster rounds its own ends.
    const fillTabs = (wrapper, clusters, useCourseMap) => {
        wrapper.classList.toggle('has-clusters', clusters.some(cluster => cluster.label));
        clusters.forEach(cluster => {
            let holder = wrapper;
            if (cluster.label) {
                const el = document.createElement('div');
                el.className = 'tab-cluster';
                el.innerHTML = `<span class="tab-cluster-label" title="${courseHtmlText(cluster.title || cluster.label)}">` +
                    `${courseHtmlText(cluster.label)}</span>`;
                holder = document.createElement('div');
                holder.className = 'tab-cluster-tabs';
                el.appendChild(holder);
                wrapper.appendChild(el);
            }
            cluster.items.forEach((sheetName, index) => {
                const btn = createCourseButton(sheetName, useCourseMap ? (courseMap[sheetName] || sheetName) : sheetName, cluster.programme);
                if (cluster.items.length === 1) btn.style.borderRadius = '20px';
                else if (index === 0) btn.style.borderRadius = '20px 8px 8px 20px';
                else if (index === cluster.items.length - 1) btn.style.borderRadius = '8px 20px 20px 8px';
                holder.appendChild(btn);
            });
            if (!holder._resizeObserver) {
                holder._resizeObserver = new ResizeObserver(() => updateButtonRows(holder));
                holder._resizeObserver.observe(holder);
            }
        });
        wrapper.addEventListener('scroll', () => updateScrollFaders(wrapper), { passive: true });
    };
    const programmeCluster = group => ({
        programme: group.programme,
        label: group.programme ? group.programme.code : 'Other',
        title: group.programme ? TeachingSites.programmeLabel(group.programme) : 'Courses without a programme',
        items: group.items
    });

    const renderButtons = (useCourseMap) => {
        // Back slides in on entering the archive, not each time a year or programme redraws it.
        const settled = isArchiveMode && container.classList.contains('is-archive-mode');
        container.innerHTML = '';
        container.classList.remove('is-programme-mode');

        if (!isArchiveMode) {
            container.classList.remove('is-archive-mode');
            const archiveBtn = createArchiveButton();

            availableCourses.sort((a, b) => courseOrder(a, b, useCourseMap));

            // A student's own courses first. The others of two or more programmes cluster under
            // each programme's code, inline; a course shared by two degrees has a tab in each.
            const own = ownCourses(), others = availableCourses.filter(sheetName => !own.includes(sheetName)), split = !!own.length && !!others.length;
            const rest = split ? others : availableCourses;
            const groups = TeachingSites.groupByProgramme(rest, sheetName => courseProgrammeMap[sheetName], programmeList);
            const tabsWrapper = document.createElement('div');
            tabsWrapper.setAttribute('class', 'course-tabs-wrapper');
            fillTabs(tabsWrapper, [...(split ? [{ label: 'My courses', items: own }] : []),
                ...(groups ? groups.map(group => programmeCluster(group)) : [{ label: split ? 'Other' : '', title: 'Other courses', items: rest }])], useCourseMap);

            if (archiveBtn) archiveBtn.style.marginLeft = '2px';
            container.appendChild(tabsWrapper);
            if (archiveBtn) container.appendChild(archiveBtn);
            if (accountPhoto) container.appendChild(accountPhoto);
            updateFaderForButtons();
        } else {
            // Archive: one academic year at a time, chosen beside Back (the open course's
            // year at first), its semesters (Summer, Spring, Fall) clustered inline on one row
            // that swipes on a phone. Each course shows once. When the archive spans two or
            // more programmes, pills narrow it to one programme.
            container.classList.add('is-archive-mode');

            // Top navigation bar with the Back button
            const navBar = document.createElement('div');
            navBar.className = 'archive-nav-bar';
            const backBtn = createArchiveButton();
            backBtn.classList.toggle('is-settled', settled);
            navBar.appendChild(backBtn);
            container.appendChild(navBar);

            const programmesOf = sheetName => TeachingSites.courseProgrammes(courseProgrammeMap[sheetName], programmeList);
            const offered = new Map();
            let unfiled = false;
            availableCourses.forEach(sheetName => {
                const found = programmesOf(sheetName);
                found.forEach(programme => offered.set(programme.id, programme));
                if (!found.length) unfiled = true;
            });
            const choices = [...offered.values()].sort(TeachingSites.compareProgrammes);
            if (archiveProgramme && archiveProgramme !== 'none' && !offered.has(Number(archiveProgramme))) archiveProgramme = '';
            if (archiveProgramme === 'none' && !unfiled) archiveProgramme = '';
            if (choices.length > 1) {
                const pills = document.createElement('div');
                pills.className = 'archive-programmes';
                pills.setAttribute('role', 'group');
                pills.setAttribute('aria-label', 'Programme');
                const pill = (value, text, title) => `<button type="button" data-archive-programme="${value}" aria-pressed="${archiveProgramme === value}"` +
                    `${title ? ` title="${courseHtmlText(title)}"` : ''}>${courseHtmlText(text)}</button>`;
                pills.innerHTML = pill('', 'All') + choices.map(p => pill(String(p.id), p.code, TeachingSites.programmeLabel(p))).join('') +
                    (unfiled ? pill('none', 'Other', 'Courses without a programme') : '');
                pills.addEventListener('click', event => {
                    const button = event.target.closest('[data-archive-programme]');
                    if (!button || button.dataset.archiveProgramme === archiveProgramme) return;
                    archiveProgramme = button.dataset.archiveProgramme;
                    renderButtons(useCourseMap);
                });
                navBar.appendChild(pills);
                updateScrollFaders(pills);
            }
            if (accountPhoto) navBar.appendChild(accountPhoto);
            const shown = availableCourses.filter(sheetName => !archiveProgramme ||
                (archiveProgramme === 'none' ? !programmesOf(sheetName).length
                    : programmesOf(sheetName).some(programme => String(programme.id) === archiveProgramme)));

            const yearOf = sheetName => (courseYearMap[sheetName] || '').trim() || 'Other';
            const years = [...new Set(shown.map(yearOf))].sort((a, b) => (yearStart(b) - yearStart(a)) || a.localeCompare(b));
            if (!years.includes(archiveYear)) {
                const open = [currentCourse, matchSiteCourse(requestedCourse()), courseStorage.getItem('archive_lastSelectedCourse')]
                    .find(sheetName => sheetName && shown.includes(sheetName));
                archiveYear = open ? yearOf(open) : years[0] || '';
            }
            // The year: a list when there is a choice, else just its name.
            const yearBox = document.createElement('label');
            yearBox.className = 'archive-year-select';
            yearBox.innerHTML = '<i class="fa-regular fa-calendar" aria-hidden="true"></i>';
            if (years.length > 1) {
                const select = document.createElement('select');
                select.setAttribute('aria-label', 'Academic year');
                select.innerHTML = years.map(year => `<option value="${courseHtmlText(year)}"${year === archiveYear ? ' selected' : ''}>${courseHtmlText(year)}</option>`).join('');
                select.addEventListener('change', () => { archiveYear = select.value; renderButtons(useCourseMap); });
                yearBox.appendChild(select);
            } else {
                yearBox.classList.add('is-single');
                yearBox.append(document.createTextNode(archiveYear));
            }
            backBtn.after(yearBox);

            // The year's courses are already in term order (Summer, Spring, Fall).
            const semesters = new Map();
            shown.filter(sheetName => yearOf(sheetName) === archiveYear)
                .sort((a, b) => courseOrder(a, b, useCourseMap))
                .forEach(sheetName => {
                    const semester = (String(courseSemesterMap[sheetName] || '').match(/\b(Fall|Spring|Summer)\b/i) || [])[1] || '';
                    const name = semester ? semester[0].toUpperCase() + semester.slice(1).toLowerCase() : 'Other';
                    if (!semesters.has(name)) semesters.set(name, []);
                    semesters.get(name).push(sheetName);
                });
            const tabsWrapper = document.createElement('div');
            tabsWrapper.className = 'course-tabs-wrapper archive-term-tabs';
            fillTabs(tabsWrapper, [...semesters].map(([semester, items]) =>
                ({ label: semester, title: semester === 'Other' ? 'No semester' : `${semester} Semester`, items })), useCourseMap);
            container.appendChild(tabsWrapper);
            updateFaderForButtons();
        }
        markActiveTabs();
        revealActiveTab();
    };

    try {
        const [, programmes] = await Promise.all([fetchCourseCodes(), TeachingSites.programmes()]);
        programmeList = programmes || [];
        if (sequence !== catalogSequence || archive !== isArchiveMode) return;
        renderButtons(true);
        redrawTabs = () => { if (sequence === catalogSequence && archive === isArchiveMode) renderButtons(true); };
    } catch (err) {
        renderButtons(false);
    }
}

// Dynamically tags info-item chips in .course-info by which visual row they sit on
function updateInfoItemRows() {
    const courseInfoEl = document.getElementById('course-info');
    if (!courseInfoEl) return;

    // Collect ALL .info-item descendants (professors-container has display:contents
    // so its children participate in the same flex row as the direct .info-item spans)
    const items = Array.from(courseInfoEl.querySelectorAll('.info-item'))
        .filter(el => el.offsetParent !== null);

    items.forEach(el => {
        el.classList.remove('first-in-row', 'last-in-row', 'only-in-row', 'middle-in-row');
    });

    if (items.length === 0) return;

    // Group by offsetTop (fuzzy ±5px for subpixel zoom)
    const rows = {};
    items.forEach(el => {
        const top = el.offsetTop;
        const existingKey = Object.keys(rows).find(k => Math.abs(parseInt(k) - top) < 5);
        if (existingKey) {
            rows[existingKey].push(el);
        } else {
            rows[top] = [el];
        }
    });

    const rowArrays = Object.values(rows);
    rowArrays.sort((a, b) => a[0].offsetTop - b[0].offsetTop);

    rowArrays.forEach((rowItems, index) => {
        if (rowItems.length === 1) {
            rowItems[0].classList.add(index === 0 ? 'only-in-row' : 'middle-in-row');
        } else {
            rowItems[0].classList.add('first-in-row');
            rowItems[rowItems.length - 1].classList.add('last-in-row');
        }
    });
}

// Dynamically tags buttons that fall onto new lines so CSS can round their outer edges
function updateButtonRows(container) {
    const buttons = Array.from(container.children).filter(b => b.style.display !== 'none');
    if (buttons.length === 0) return;

    buttons.forEach(b => {
        b.classList.remove('first-in-row', 'last-in-row', 'only-in-row', 'grow-row', 'middle-in-row');
    });

    // Group by vertical position, with a tolerance for subpixel zoom.
    const rows = {};
    buttons.forEach(btn => {
        const top = btn.offsetTop;
        const existingRowKey = Object.keys(rows).find(k => Math.abs(parseInt(k) - top) < 5);

        if (existingRowKey) {
            rows[existingRowKey].push(btn);
        } else {
            rows[top] = [btn];
        }
    });

    const rowArrays = Object.values(rows);
    rowArrays.sort((a, b) => a[0].offsetTop - b[0].offsetTop);

    // Each line rounds its own ends; a button alone on its line rounds fully.
    rowArrays.forEach(rowButtons => {
        if (rowButtons.length === 1) {
            rowButtons[0].classList.add('only-in-row');
        } else if (rowButtons.length > 1) {
            rowButtons[0].classList.add('first-in-row');
            rowButtons[rowButtons.length - 1].classList.add('last-in-row');
        }
    });
}

async function fetchCourseCodes() {
    const sequence = catalogSequence;
    const archive = isArchiveMode;
    const prefix = getCachePrefix();
    const CACHE_KEY = prefix + 'courseCodesCache';
    const CACHE_EXPIRY = 5 * 60 * 1000;

    try {
        const cached = courseStorage.getItem(CACHE_KEY);
        if (cached) {
            const parsed = JSON.parse(cached);
            if (parsed.codes && Date.now() - parsed.timestamp < CACHE_EXPIRY) {
                Object.assign(courseMap, parsed.codes);
                if (parsed.years) Object.assign(courseYearMap, parsed.years);
                if (parsed.semesters) Object.assign(courseSemesterMap, parsed.semesters);
                if (parsed.icons) Object.assign(courseIconMap, parsed.icons);
                if (parsed.colours) Object.assign(courseColourMap, parsed.colours);
                if (parsed.titles) Object.assign(courseTitleMap, parsed.titles);
                if (parsed.programmes) Object.assign(courseProgrammeMap, parsed.programmes);
                return courseMap;
            } else if (parsed.data && Date.now() - parsed.timestamp < CACHE_EXPIRY) {
                Object.assign(courseMap, parsed.data);
                return courseMap;
            }
        }
    } catch (e) { }

    try {
        const rows = await fetchPublicCatalog();
        if (sequence !== catalogSequence || archive !== isArchiveMode) return courseMap;
        const codes = {};
        const years = {};
        const semesters = {};
        const icons = {};
        const colours = {};
        const titles = {};
        rows.forEach(r => {
            const bKey = String(r.b || '').trim().toLowerCase();
            if (bKey === 'code') codes[r.sheet_name] = String(r.c || '').trim();
            if (bKey === 'year') years[r.sheet_name] = String(r.c || '').trim();
            if (bKey === 'semester') semesters[r.sheet_name] = String(r.c || '').trim();
            if (bKey === 'header_decoration') icons[r.sheet_name] = String(r.c || '').trim();
            if (bKey === 'theme_colours') colours[r.sheet_name] = firstThemeColour(r.c);
            if (bKey === 'title') titles[r.sheet_name] = String(r.c || '').trim();
            if (bKey === 'programmes') courseProgrammeMap[r.sheet_name] = String(r.c || '').trim();
        });
        Object.assign(courseMap, codes);
        Object.assign(courseYearMap, years);
        Object.assign(courseSemesterMap, semesters);
        Object.assign(courseIconMap, icons);
        Object.assign(courseColourMap, colours);
        Object.assign(courseTitleMap, titles);
        try {
            courseStorage.setItem(CACHE_KEY, JSON.stringify({
                codes, years, semesters, icons, colours, titles, programmes: courseProgrammeMap, timestamp: Date.now()
            }));
        } catch (e) { }
        return courseMap;
    } catch (error) {
        console.error('Course codes fetch failed:', error);
    }

    availableCourses.forEach(sheetName => { if (!courseMap[sheetName]) courseMap[sheetName] = sheetName; });
    return courseMap;
}

// The search bar: "/" jumps to it, as on the course finder, and a phone's Enter puts the
// keyboard away, off the results.
function setupSearchFilter() {
    const searchBar = document.getElementById('search-bar');
    if (!searchBar || setupSearchFilter.ready) return;
    setupSearchFilter.ready = true;
    document.addEventListener('keydown', event => {
        if (event.key !== '/' || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
        if (event.target.closest?.('input, select, textarea, [contenteditable]')) return;
        if (searchBar.disabled || !searchBar.getClientRects().length) return;
        event.preventDefault();
        searchBar.focus();
        searchBar.select();
    });
    searchBar.addEventListener('keydown', event => {
        if (event.key === 'Enter' && window.matchMedia('(pointer: coarse)').matches) searchBar.blur();
    });
    searchBar.addEventListener('input', applySearch);
}

function clearSearch() {
    const searchBar = document.getElementById('search-bar');
    if (!searchBar?.value) return;
    searchBar.value = '';
    applySearch();
}

// Every word must be in the module's title or in the card itself: files, submissions, groups and
// their members, descriptions and fun facts. A module found by its title keeps all of its
// content; any other opens on what matches, and closes again after the search.
function applySearch() {
    const content = document.getElementById('course-content');
    const { foldText } = TeachingSites;
    const words = foldText(document.getElementById('search-bar').value).trim().split(/\s+/).filter(Boolean);
    const text = (part, ...selectors) => selectors.map(selector => part.querySelector(selector)?.textContent || '').join(' ');
    let shown = 0;
    content.querySelectorAll('.module').forEach(module => {
        const title = foldText(text(module, '.module-name', '.module-background-number'));
        const has = value => words.every(word => title.includes(word) || value.includes(word));
        const whole = has('');
        let found = false;
        module.querySelectorAll('.material-card, .project-group-card, .project-module-description, .fun-fact').forEach(part => {
            const match = whole || has(foldText(part.matches('.material-card') ? text(part, '.material-title', '.material-description') : part.textContent));
            part.classList.toggle('is-no-match', !match);
            if (match && !whole) found = true;
        });
        // Groups with nothing above them need no line over them.
        module.querySelector('.project-groups-grid')?.classList.toggle('is-alone', !whole &&
            !module.querySelector(':is(.material-card, .project-module-description):not(.is-no-match)'));
        module.classList.toggle('hidden', !whole && !found);
        if (whole || found) shown++;
        const active = module.classList.contains('active');
        if (found && !active) {
            module.dataset.searchOpened = '';
            module.querySelector('.module-content').style.maxHeight = '';
            module.classList.add('active');
        } else if (!found && 'searchOpened' in module.dataset) {
            delete module.dataset.searchOpened;
            module.classList.remove('active');
        }
        markExpanded(module);
    });

    let none = document.getElementById('no-search-results');
    if (words.length && !shown && !none) {
        none = document.createElement('div');
        none.id = 'no-search-results';
        none.className = 'empty-content';
        none.innerHTML = '<i class="fa-solid fa-search"></i><br>Nothing found.';
        content.appendChild(none);
    } else if (shown || !words.length) none?.remove();
    positionCatCompanion();
}

function selectCourse(sheetName) {
    if (lecturerSite && !availableCourses.includes(sheetName)) return;
    if (lecturerSite && !currentCourse) document.body.classList.add('is-loading');
    document.body.classList.remove('teaching-empty');
    const sequence = ++courseViewSequence;
    const archive = isArchiveMode;
    courseHeaderAnimation?.cancel();
    // If not the initial load, start the loading state
    if (currentCourse) {
        document.body.classList.add('is-switching');
    }
    document.body.classList.remove('theme-ready'); // Hide themed elements to prevent flash

    const prefix = isArchiveMode ? 'archive_' : 'active_';
    courseStorage.setItem(prefix + 'lastSelectedCourse', sheetName);
    currentCourse = sheetName;
    // The module the address names stays in it, for this course.
    const address = addressParts();
    const hash = '#' + encodeURIComponent(sheetName) +
        (address.module && matchSiteCourse(address.course) === sheetName ? '/' + encodeURIComponent(address.module) : '');
    // Each current course gets a history entry; the archive keeps to its one, so Back
    // leaves the archive in one go (whichever of its courses is open).
    if (isArchiveMode) {
        const path = (lecturerSite ? lecturerSite.base_path : location.pathname) + location.search + hash;
        history.replaceState({ ...history.state, archive: true }, '', path);
    } else if (lecturerSite) {
        const path = lecturerSite.base_path + window.location.search + hash;
        if (location.pathname !== lecturerSite.base_path) history.replaceState({ archive: isArchiveMode }, '', path);
        else if (location.hash !== hash) history.pushState({ archive: isArchiveMode }, '', path);
    } else if (location.hash !== hash) window.location.hash = hash;

    // Remove fab-visible so it re-animates on new course load
    const fabEl = document.getElementById('mobile-fab');
    if (fabEl) fabEl.classList.remove('fab-visible');

    const searchBar = document.getElementById('search-bar');
    if (searchBar) searchBar.value = '';
    resetUIElements();
    // An archived course of another year (a link, the browser's back): show its year.
    const courseYear = (courseYearMap[sheetName] || '').trim();
    if (isArchiveMode && courseYear && courseYear !== archiveYear && document.querySelector('.archive-year-select')) {
        archiveYear = courseYear;
        populateCourseButtons();
    }
    markActiveTabs();
    revealActiveTab();

    fetchCourseData(sheetName).then(async data => {
        if (sequence !== courseViewSequence || archive !== isArchiveMode) return;
        if (data) {
            Object.assign(courseData, data);
            window.currentCourseData = data; // Expose globally for dismissal re-renders

            let titleBase = data.metadata.code ? `${formatCourseCode(data.metadata.code)} ${data.metadata.title || 'Course'}` : 'Course Materials';
            let announcementCount = 0;
            document.title = titleBase;

            updateCourseMetadata(data.metadata, data.lecturers);
            populateActionButtons(data.actionButtons, data.metadata);
            restoreTimetableState();
            applyColorTheme(data.metadata);
            renderAnnouncements(data.announcements);
            loadExamSchedule(sheetName, sequence, archive);
            setupSortAndRender();

            // Complete the header's icon layout before revealing its title and metadata.
            const header = document.getElementById('course-header');
            await iconsReady;
            if (sequence !== courseViewSequence || archive !== isArchiveMode) return;
            updateInfoItemRows();
            document.body.classList.add('theme-ready');
            document.body.classList.remove('is-loading');
            document.body.classList.remove('is-switching');
            openAddressModule('auto');
            if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
                courseHeaderAnimation = header.animate([
                    { opacity: 0, transform: 'translateY(12px)' },
                    { opacity: 1, transform: 'translateY(0)' }
                ], { duration: 380, easing: 'cubic-bezier(.22, 1, .36, 1)' });
            }

            setTimeout(() => {
                if (sequence !== courseViewSequence || archive !== isArchiveMode) return;
                catExpected = true;
                window.CatCompanion?.show();

                const fab = document.getElementById('mobile-fab');
                if (fab && !fab.classList.contains('nav-hidden')) fab.classList.add('fab-visible');

            }, 250); // Lets rendering finish first.

            // Prefetch other courses in background for faster switching
            setTimeout(() => {
                if (sequence !== courseViewSequence || archive !== isArchiveMode) return;
                availableCourses.forEach(c => {
                    if (c !== sheetName && !courseDataCache[getCachePrefix() + c]) fetchCourseData(c).catch(() => { });
                });
            }, 1000);
        } else {
            document.body.classList.remove('is-switching');
            showSiteMessage('Course not available', 'This course may have been moved or unassigned.', true);
        }
    }).catch(error => {
        console.error('Course not shown:', error);
        if (sequence !== courseViewSequence || archive !== isArchiveMode) return;
        showSiteMessage('Course not loaded', 'Could not load. Check your connection.', true);
    });
}

function setupSortAndRender() {
    const sortButton = document.getElementById('sort-button');
    if (!sortButton) return;

    // Modules sort by their ID (number).
    const getSortableValue = (module) => {
        if (module.id) {
            const num = parseInt(module.id, 10);
            return isNaN(num) ? Infinity : num;
        }
        return Infinity;
    };

    const sortModules = (order) => {
        courseData.modules.sort((a, b) => {
            const valA = getSortableValue(a);
            const valB = getSortableValue(b);
            if (order === 'asc') return valA - valB;
            else return valB - valA;
        });
    };

    const renderContent = () => {
        const contentDiv = document.getElementById('course-content');
        // A perched cat lives in contentDiv: out first; positionCatCompanion() perches it again below.
        unperchCatFrom(contentDiv);
        contentDiv.innerHTML = generateCourseContentHtml(courseData.modules);
        document.querySelectorAll('.module-header').forEach(header => {
            // toggleModule() saves the new state itself. Saving again here would still see
            // 'active' on a closing module (removed in a later frame) and undo the collapse.
            header.onclick = () => toggleModule(header.parentNode);
        });
        applyModuleStates();
        setupSearchFilter();
        if (document.getElementById('search-bar')?.value) applySearch();
        initializeScrollFaders();
        positionCatCompanion();
        mountUploads();
    };

    const updateButtonState = (order) => {
        const oldIcon = sortButton.querySelector('i, svg');
        if (oldIcon) {
            const i = document.createElement('i');
            i.className = order === 'asc' ? 'fa-solid fa-sort-amount-up' : 'fa-solid fa-sort-amount-down';
            oldIcon.replaceWith(i);
        }
        sortButton.title = order === 'asc' ? 'Sort Descending' : 'Sort Ascending';
        sortButton.dataset.order = order;
    };

    let sortOrders = JSON.parse(courseStorage.getItem('courseSortOrders')) || {};
    let currentOrder = sortOrders[currentCourse] || 'desc';

    sortModules(currentOrder);
    updateButtonState(currentOrder);
    renderContent();

    sortButton.onclick = () => {
        sortButton.classList.remove('rotating');
        void sortButton.offsetWidth;
        sortButton.classList.add('rotating');

        const newOrder = sortButton.dataset.order === 'asc' ? 'desc' : 'asc';
        sortOrders[currentCourse] = newOrder;
        courseStorage.setItem('courseSortOrders', JSON.stringify(sortOrders));

        sortModules(newOrder);
        updateButtonState(newOrder);
        renderContent();
    };
}

async function fetchCourseData(sheetName, forceRefresh = false) {
    const cacheKeyString = getCachePrefix() + sheetName;

    if (!forceRefresh && courseDataCache[cacheKeyString]) {
        return courseDataCache[cacheKeyString];
    }

    // Stale-while-revalidate: show cached data instantly, refresh in background
    // On page reload the in-memory cache is empty, so check sessionStorage
    if (!forceRefresh) {
        try {
            const cached = courseSessionStorage.getItem('courseData_' + cacheKeyString);
            if (cached) {
                const { data } = JSON.parse(cached);
                courseDataCache[cacheKeyString] = data;
                // Return stale data NOW, but revalidate in background
                revalidateCourseInBackground(sheetName, cacheKeyString);
                return data;
            }
        } catch (e) { /* ignore parse errors */ }
    }

    try {
        const [rows, lecturers] = await Promise.all([fetchPublicSheetData(sheetName, 'A2:J'), fetchCourseLecturers(sheetName)]);
        const data = rows.length === 0 ? null : processCourseData(rows);
        if (data) data.lecturers = lecturers;
        if (data) {
            courseDataCache[cacheKeyString] = data;
            try { courseSessionStorage.setItem('courseData_' + cacheKeyString, JSON.stringify({ data })); } catch (e) { }
        }
        return data;
    } catch (error) {
        console.error('Course data:', error);
        throw error;
    }
}

// Background revalidation: fetch fresh data and re-render if it changed
function revalidateCourseInBackground(sheetName, cacheKeyString) {
    Promise.all([fetchPublicSheetData(sheetName, 'A2:J'), fetchCourseLecturers(sheetName)]).then(([rows, lecturers]) => {
        const freshData = rows.length === 0 ? null : processCourseData(rows);
        if (freshData) freshData.lecturers = lecturers;
        if (!freshData) return;

        courseDataCache[cacheKeyString] = freshData;
        try { courseSessionStorage.setItem('courseData_' + cacheKeyString, JSON.stringify({ data: freshData })); } catch (e) { }

        // If this is the currently displayed course and data actually changed,
        // silently re-render the UI
        if (cacheKeyString === getCachePrefix() + currentCourse) {
            const oldJSON = JSON.stringify(courseData);
            const newJSON = JSON.stringify(freshData);
            if (oldJSON !== newJSON) {
                Object.assign(courseData, freshData);
                window.currentCourseData = freshData;

                let titleBase = freshData.metadata.code ? `${formatCourseCode(freshData.metadata.code)} ${freshData.metadata.title || 'Course'}` : 'Course Materials';
                document.title = titleBase;

                updateCourseMetadata(freshData.metadata, freshData.lecturers);
                populateActionButtons(freshData.actionButtons, freshData.metadata);
                applyColorTheme(freshData.metadata);
                renderAnnouncements(freshData.announcements);
                if (!isArchiveMode) renderExamSchedule(examScheduleCache[cacheKeyString] || []);
                setupSortAndRender();
            }
        }
    }).catch(() => { /* silent fail — stale data is still displayed */ });
}

// A project group's people, the leader first: d is the leader, e to h hold a member each and i
// the rest, with commas between; in old courses j holds one more. The leader may be written
// among the members too, and "N/A" is nobody.
function groupPeople(row) {
    const names = [...row.slice(3, 8), ...String(row[8] || '').split(','), row[9]]
        .map(name => String(name || '').trim()).map(name => name.toUpperCase() === 'N/A' ? '' : name);
    let leader = names.shift();
    const key = name => name.replace(/\s+R(\s+EX)?$/i, '').toLowerCase(); // without EIS's status
    const members = names.filter(name => {
        if (!name || !leader || key(name) !== key(leader)) return name;
        if (name.length > leader.length) leader = name; // keeps the status
        return false;
    });
    return { leader, students: leader ? [leader, ...members] : members };
}

function processCourseData(rows) {
    const data = { metadata: {}, modules: [], actionButtons: [], announcements: [] };
    let currentModule = null;

    // A PigeonFiles submission is a material or project file marked 'pigeon' in column i; an
    // upload box one marked 'upload', with its id in h and its rules in j (JSON).
    const getMaterialObject = (r) => r[8] === 'pigeon' ? {
        kind: 'pigeon', icon: r[1] || 'fa-solid fa-dove', title: r[2], description: r[3],
        link: r[4], fileName: r[5], maxSize: r[6], deadline: r[7], fileTypes: r[9]
    } : r[8] === 'upload' ? {
        kind: 'upload', icon: r[1] || 'fa-solid fa-file-arrow-up', title: r[2], description: r[3],
        box: String(r[7] || '').trim(), rules: uploadRules(r[9])
    } : {
        icon: r[1], title: r[2], description: r[3],
        viewLink: r[4], downloadLink: r[5], customButtons: customButtonsOf(r[6]),
        fileTypeClass: getFileTypeClass(r[1])
    };

    const parseModuleRow = (row, type) => {
        const colFValue = String(row[5] || '').toLowerCase().trim();
        if (!colFValue) return null;
        const defaults = type === 'project'
            ? { icon: 'fa-solid fa-flask', title: 'Untitled Assignment' }
            : { icon: 'fa-solid fa-folder', title: 'Untitled Module' };
        return {
            type: type === 'project' ? 'project' : 'standard',
            id: row[1] || Date.now().toString(),
            order: parseFloat(row[1]) || 0, // shared module/project Order (col b) — see sort below
            title: row[2] || defaults.title,
            icon: row[3] || defaults.icon,
            moduleNumber: row[4] || '',
            isInitiallyCollapsed: colFValue === 'hide',
            materials: [], funFacts: [],
            ...(type === 'project' ? { groups: [], assessment: row[6] || '', weight: row[7] || '' } : {})
        };
    };

    rows.forEach(row => {
        if (!row || row.length === 0) return;
        const type = String(row[0] || '').toLowerCase();

        if (type === 'metadata') {
            const key = String(row[1] || '').toLowerCase().replace(/\s+/g, '_');
            if (key) {
                data.metadata[key] = row[2] || '';
                if (row[3]) data.metadata[key + '_status'] = row[3];
            }
        } else if (type === 'button') {
            data.actionButtons.push({
                name: row[1] || 'Button',
                icon: row[2] || 'fa-solid fa-external-link-alt',
                link: row[3] || '#',
                colorClass: paletteClass(row[4])
            });
        } else if (type === 'module' || type === 'project') {
            const parsed = parseModuleRow(row, type);
            if (parsed) {
                currentModule = parsed;
                data.modules.push(currentModule);
            } else {
                currentModule = null; // Reset so materials don't attach to previous module
            }
        } else if (type === 'announcement') {
            // Expect format: type, icon, color, time, title, text, actionLink, actionIcons, visibility
            const iconStr = row[1] || 'fa-solid fa-bullhorn';
            const colorStr = row[2] || 'var(--warning-color)';
            const timeStr = row[3] || '';
            const titleStr = row[4] || '';
            const textStr = row[5] || '';
            const actionLinkStr = row[6] || '';
            const actionIconsStr = row[7] || '';
            const visibilityStr = String(row[8] || 'HIDE').toUpperCase().trim();

            if (timeStr || titleStr || textStr) {
                data.announcements.push({
                    icon: iconStr,
                    color: colorStr,
                    time: timeStr,
                    title: titleStr,
                    text: textStr,
                    actionLink: actionLinkStr,
                    actionIcons: actionIconsStr,
                    visibility: visibilityStr
                });
            }
        } else if (type === 'project_description' && currentModule) {
            currentModule.materials.push({ isDescription: true, text: row[1] || row[2] || '' });
        } else if (type === 'material' && currentModule && currentModule.type === 'standard') {
            currentModule.materials.push(getMaterialObject(row));
        } else if (type === 'project_file' && currentModule && currentModule.type === 'project') {
            currentModule.materials.push(getMaterialObject(row));
        } else if (type === 'project_group' && currentModule && currentModule.type === 'project') {
            currentModule.groups.push({ topic: row[1], description: row[2], ...groupPeople(row), files: [] });
        } else if (type === 'group_file' && currentModule?.type === 'project' && currentModule.groups.length > 0) {
            currentModule.groups[currentModule.groups.length - 1].files.push(getMaterialObject(row));
        } else if (type === 'funfact' && currentModule) {
            currentModule.funFacts.push({ text: row[1] || '' });
        }
    });

    // A group shows once it has a member.
    data.modules.forEach(module => { if (module.groups) module.groups = module.groups.filter(group => group.students.length); });
    // What an assignment counts for: the weight typed for it, else that of the assessment it is.
    data.modules.forEach(module => { if (module.type === 'project') module.weight = parseFloat(module.weight || data.metadata[module.assessment]) || 0; });
    data.announcements.reverse(); // Show newest announcements first (opposite of backend)

    // Modules and projects share one Order number (col b); highest first, as in the admin.
    // The sort is stable, so equal Orders keep their row order.
    data.modules.sort((a, b) => b.order - a.order);
    return data;
}


// A timetable button: its icon, then its name. While open (.active) the icon folds away and
// the name turns bold, like the course tabs; data-label keeps room for the bold text.
function timetableBtnHtml(name) {
    return `<i class="fa-solid fa-calendar-week timetable-btn-icon" aria-hidden="true"></i>` +
        `<span class="timetable-btn-label" data-label="${courseHtmlText(name)}">${courseHtmlText(name)}</span>`;
}

function populateActionButtons(buttons, metadata) {
    const container = document.getElementById('course-action-buttons');
    if (!container) return;
    container.innerHTML = '';

    const timetableContainer = document.getElementById('timetable-container');

    let addedAny = false;
    for (let i = 1; i <= 10; i++) {
        const tId = metadata[`timetable${i}_id`] !== undefined ? metadata[`timetable${i}_id`] : (i === 1 ? metadata['timetable_id'] : undefined);
        const cId = metadata[`class${i}_id`] !== undefined ? metadata[`class${i}_id`] : (i === 1 ? metadata['class_id'] : undefined);

        // Hidden in the editor's Links tab: kept, but not shown.
        if (tId !== undefined && tId !== '' && metadata[`timetable${i}_hidden`] !== '1') {
            const btnName = metadata[`timetable${i}_name`] || 'Timetable';
            const btnColor = metadata[`timetable${i}_colour`] || 'btn-primary';

            const timetableBtn = document.createElement('button');
            timetableBtn.id = `timetable-btn-${i}`;
            timetableBtn.setAttribute('class', `timetable-btn ${btnColor}`);
            timetableBtn.innerHTML = timetableBtnHtml(btnName);
            timetableBtn.dataset.timetableId = tId;
            timetableBtn.dataset.classId = cId !== undefined ? cId : '';
            timetableBtn.dataset.btnName = btnName;
            timetableBtn.onclick = () => toggleTimetable(i, btnName);
            // A background refresh rebuilds the buttons: the open timetable's stays active.
            if (activeTimetableKey && timetableKeyOf(timetableBtn) === activeTimetableKey && !container.querySelector('.timetable-btn.active')) {
                timetableBtn.classList.add('active');
                saveTimetableState(true, i);
            }
            container.appendChild(timetableBtn);
            addedAny = true;
        }
    }
    // The open timetable was removed from the course meanwhile: close it.
    if (activeTimetableKey && !container.querySelector('.timetable-btn.active')) {
        activeTimetableKey = null;
        ttGeneration++;
        saveTimetableState(false);
        hideTtPopover();
        document.getElementById('native-timetable-container')?.classList.remove('visible');
        if (timetableContainer) timetableContainer.style.display = 'none';
    }

    buttons.forEach(buttonData => {
        const button = document.createElement('button');
        button.setAttribute('class', buttonData.colorClass);
        button.innerHTML = `<i class="${courseHtmlText(buttonData.icon)}"></i> ${courseHtmlText(buttonData.name)}`;
        button.onclick = () => handleActionClick(button, buttonData.link);
        container.appendChild(button);
    });

    // Track wrapped rows for proper CSS edge rounding
    if (!container._resizeObserver) {
        container._resizeObserver = new ResizeObserver(() => updateButtonRows(container));
        container._resizeObserver.observe(container);
    } else {
        updateButtonRows(container);
    }
}

// The editor's date and time, "DD-MM-YYYY, HH:MM", as local time.
function parseCourseDateTime(value) {
    const m = String(value || '').match(/^(\d{1,2})-(\d{1,2})-(\d{4})[,\s]+(\d{1,2}):(\d{2})/);
    return m ? new Date(+m[3], m[2] - 1, +m[1], +m[4], +m[5]) : null;
}

// Extensions a list of accepted file types may name without a dot.
const FILE_EXTENSIONS = new Set(('pdf doc docx ppt pptx pps ppsx xls xlsx xlsm csv tsv txt rtf md odt ods odp key pages ' +
    'numbers epub tex bib jpg jpeg png gif webp bmp tif tiff heic svg psd ai eps mp4 mov avi mkv webm mp3 wav m4a ogg ' +
    'flac zip rar 7z tar gz py ipynb java js ts html css c h cpp cs m mlx mat r rmd sql json xml yaml yml sh ino dwg ' +
    'dxf rvt rfa skp stl obj step stp iges igs sdb edb shp kml kmz geojson').split(' '));

// "Due tomorrow", "5 days left" or "Closed", and how the card shows it.
function timeLeft(due) {
    if (due.getTime() <= Date.now()) return { when: 'Closed', state: ' is-closed' };
    const day = d => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    const days = Math.round((day(due) - day(new Date())) / 86400000);
    return { when: days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : `${days} days left`, state: days <= 1 ? ' is-soon' : '' };
}
const cardDate = date => date.toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

// Where students hand in, a row of its own: the title and, in one line, when it is due and what is
// taken (facts: html); its button on the right.
function submissionCardHtml({ className, icon, title, description, button, facts, box = '' }) {
    return `
            <div class="material-card ${className}"${box ? ` data-upload-box="${courseHtmlText(box)}"` : ''}>
                <div class="material-card-header">
                    <i class="${courseHtmlText(icon)} material-icon"></i>
                    <div class="material-info">
                        <div class="material-title">${courseHtmlText(title || 'Submission')}</div>
                        ${description ? `<div class="material-description">${description}</div>` : ''}
                        ${facts.length ? `<div class="pigeon-facts">${facts.map(fact => `<span>${fact}</span>`).join('')}</div>` : ''}
                    </div>
                </div>
                <div class="material-card-actions">${button}</div>
            </div>`;
}
const dueFact = (date, when) => `Due ${courseHtmlText(date)}${when ? ` <span class="pigeon-when">${when}</span>` : ''}`;

// A PigeonFiles submission: Submit opens the lecturer's upload page; the facts are the deadline
// with the time left, the accepted types, the size limit (a bare number is MB) and the file name
// format. A list of extensions ("pdf, .docx") reads "PDF, DOCX"; other text,
// such as "Any PDF or Word file", stays as typed.
function pigeonCardHtml(m) {
    const typeList = String(m.fileTypes || '').trim();
    const extensions = typeList.split(/[\s,;/|]+/).filter(Boolean);
    const fileTypes = extensions.every(t => /^\.[a-z0-9]{1,5}$/i.test(t) || FILE_EXTENSIONS.has(t.toLowerCase()))
        ? extensions.map(t => t.replace(/^\./, '').toUpperCase()).join(', ') : typeList;
    const due = parseCourseDateTime(m.deadline);
    const { when, state } = due ? timeLeft(due) : { when: '', state: '' };
    const size = String(m.maxSize || '').trim();
    const facts = [];
    if (m.deadline) facts.push(dueFact(due ? cardDate(due) : m.deadline, when));
    if (fileTypes) facts.push(courseHtmlText(fileTypes));
    if (size) facts.push(`Max ${courseHtmlText(/^\d+(\.\d+)?$/.test(size) ? `${size} MB` : size)}`);
    if (m.fileName) facts.push(`File name <code>${courseHtmlText(m.fileName)}</code>`);
    return submissionCardHtml({ className: `pigeon-card${state}`, icon: m.icon, title: m.title, description: courseRichHtml(m.description),
        button: courseActionButton(m.link, 'submit'), facts });
}

// An upload box's rules, a default for each one missing (supabase/uploads/student-uploads.sql,
// upload_private.rules).
function uploadRules(json) {
    let r = null;
    try { r = JSON.parse(json || '{}'); } catch { }
    r = r && typeof r === 'object' ? r : {};
    const date = value => { const d = new Date(value || NaN); return isNaN(d) ? null : d; };
    return { types: Array.isArray(r.types) ? r.types.map(String) : [], opens: date(r.opens), due: date(r.due), late: r.late === true };
}

// Plain text: its lines kept, its web addresses links.
function coursePlainHtml(value) {
    return String(value || '').trim().split(/(https?:\/\/[^\s<>"']*[^\s<>"'.,;:!?)\]])/).map((part, i) => i % 2
        ? `<a href="${courseHtmlText(part)}" target="_blank" rel="noopener noreferrer">${courseHtmlText(part)}</a>`
        : courseHtmlText(part).replace(/\r?\n/g, '<br>')).join('');
}

// An upload box: only when it opens, when it is due and the file types; the rest is said where it
// matters, as a file is chosen. Its one button opens a small uploader in the card, where a student on
// the class list signs in and uploads: Submit, or My files when nothing more is taken
// (upload/js/mini.js keeps it right).
function uploadCardHtml(m) {
    const { types, late } = m.rules, facts = [];
    // Text rather than a date when the course comes from the tab's own copy (JSON).
    const opens = m.rules.opens && new Date(m.rules.opens), due = m.rules.due && new Date(m.rules.due);
    const early = opens > new Date();
    let { when, state } = due ? timeLeft(due) : { when: '', state: '' };
    if (state === ' is-closed' && late) { when = 'Late files accepted'; state = ' is-soon'; }
    if (early) { when = ''; state = ''; facts.push(`Opens ${courseHtmlText(cardDate(opens))}`); }
    // Opens and closes on one day, such as a lab: the date once.
    if (due) facts.push(dueFact(early && opens.toDateString() === due.toDateString() ? cardDate(due).slice(-5) : cardDate(due), when));
    if (types.length) facts.push(courseHtmlText(types.map(t => t.replace(/^\./, '').toUpperCase()).join(', ')));
    return submissionCardHtml({ className: `upload-card${state}`, icon: m.icon, title: m.title, description: coursePlainHtml(m.description),
        button: m.box ? uploadButtonHtml(m.box, state === ' is-closed' ? 'files' : 'submit') : '', facts, box: m.box });
}
function uploadButtonHtml(box, action) {
    const [color, icon, label] = COURSE_ACTIONS[action];
    return `<button data-upload-toggle="${courseHtmlText(box)}" data-action="${action}" class="${color}" aria-expanded="false"><span><i class="${icon}"></i> ${label}</span></button>`;
}

// The small uploader and what it needs (upload/js/mini.js), loaded at the first Submit, or at once
// for a student who is signed in or just back from Google.
const UPLOADS_HERE = (() => { try { return new URL(window.TEACHING_CONFIG.appBaseUrl).origin === location.origin; } catch { return false; } })();
let uploadsReady = null;
function loadUploads() {
    if (uploadsReady) return uploadsReady;
    const at = path => new URL(path, window.TEACHING_CONFIG.appBaseUrl).href;
    // In parallel, run in this order.
    const add = src => new Promise((resolve, reject) => {
        const script = Object.assign(document.createElement('script'), { src, async: false, onload: resolve, onerror: () => { script.remove(); reject(new Error(`Not loaded: ${src}`)); } });
        document.head.append(script);
    });
    const style = href => new Promise(resolve => document.head.append(Object.assign(document.createElement('link'), { rel: 'stylesheet', href, onload: resolve, onerror: resolve })));
    const styles = ['card', 'mini'].map(name => at(`upload/css/${name}.css`));
    const scripts = [...(window.Account ? [] : [at('js/session-guard.js'), at('js/account.js')]), ...['file-details', 'uploader', 'card', 'mini'].map(name => at(`upload/js/${name}.js`))];
    // Checked with the server first: after an update, never some old and some new.
    const fresh = Promise.all([...styles, ...scripts].map(url => fetch(url, { cache: 'no-cache' }).then(answer => answer.blob()).catch(() => { })));
    window.Account?.connect().catch(() => { }); // meanwhile
    return uploadsReady = fresh.then(() => Promise.all([...styles.map(style), ...scripts.map(add)])).catch(error => { uploadsReady = null; throw error; });
}
async function toggleUpload(button) {
    const box = button.dataset.uploadToggle;
    // Google's page can't come back to a lecturer's own website: signed out there, the upload page.
    if (!UPLOADS_HERE && !window.Account?.user) return handleActionClick(button, `upload/?b=${encodeURIComponent(box)}`);
    button.disabled = true;
    try {
        await loadUploads();
        UploadMini.toggle(box);
    } catch {
        Notify.show('error', 'Could Not Load', 'Check your connection and try again.');
    }
    button.disabled = false;
}
// After the course is drawn: what was open stays open, and signed-in students see what they uploaded.
function mountUploads() {
    if (!document.querySelector('.upload-card[data-upload-box]')) return;
    let back = null;
    try { back = JSON.parse(sessionStorage.getItem('uploadReturn') || 'null'); } catch { }
    if (!back && !window.Account?.user && !window.UploadMini) return;
    loadUploads().then(() => {
        const card = back && document.querySelector(`.upload-card[data-upload-box="${CSS.escape(back.box)}"]`);
        if (card) {
            sessionStorage.removeItem('uploadReturn');
            const module = card.closest('.module');
            if (module && !module.classList.contains('active')) toggleModule(module);
            UploadMini.resume(back);
        }
        UploadMini.mount();
    }).catch(() => { });
}

const SUBMISSION_CARDS = { pigeon: pigeonCardHtml, upload: uploadCardHtml };

// A module's or an assignment's header, with what the assignment counts for beside its title.
function moduleBarHtml(module) {
    return `<div class="module-header" role="button" tabindex="0">
            ${module.moduleNumber ? `<span class="module-background-number">${courseHtmlText(module.moduleNumber)}</span>` : ''}
            <span class="module-title"><i class="${courseHtmlText(module.icon)}"></i> <span class="module-name">${courseHtmlText(module.title)}</span>${module.weight > 0
                ? `<span class="module-weight" title="${module.weight}% of the grade">${module.weight}%</span>` : ''}</span>
            <i class="fa-solid fa-chevron-down module-toggle-chevron"></i>
        </div>`;
}

function generateProjectModuleHtml(module, slug) {
    const moduleId = `module-${module.id}`;
    let filesHtml = '';

    if (module.materials.length > 0) {
        const materialCount = module.materials.filter(m => !m.isDescription).length;
        let gridClass = 'materials-grid';
        if (materialCount === 1) gridClass += ' materials-1';
        else if (materialCount === 2) gridClass += ' materials-2';

        let inGrid = false;
        module.materials.forEach(material => {
            if (material.isDescription) {
                if (inGrid) { filesHtml += `</div>`; inGrid = false; }
                filesHtml += `<div class="project-module-description">${courseRichHtml(material.text)}</div>`;
            } else if (material.kind) {
                if (!inGrid) { filesHtml += `<div class="${gridClass}">`; inGrid = true; }
                filesHtml += SUBMISSION_CARDS[material.kind](material);
            } else {
                if (!inGrid) { filesHtml += `<div class="${gridClass}">`; inGrid = true; }
                filesHtml += `
            <div class="material-card ${courseHtmlText(material.fileTypeClass || '')}">
                <div class="material-card-header">
                    <i class="${courseHtmlText(material.icon || 'fa-regular fa-file-alt')} material-icon"></i>
                    <div class="material-info">
                        <div class="material-title">${courseHtmlText(material.title)}</div>
                        <div class="material-description">${courseRichHtml(material.description)}</div>
                    </div>
                </div>
<div class="material-card-actions">
    ${materialActionsHtml(material)}
</div>
            </div>`;
            }
        });
        if (inGrid) filesHtml += `</div>`;
    }

    let groupsHtml = '';
    if (module.groups.length > 0) {
        const scrollClass = module.groups.length > 6 ? ' desktop-scrollable' : '';
        groupsHtml += `<div class="project-groups-grid${scrollClass}">`;
        module.groups.forEach(group => {
            let studentsList = '<ul class="student-list">';
            group.students.forEach(student => {
                const className = student === group.leader ? 'class="leader"' : '';

                let displayName = courseHtmlText(student);
                const match = student.match(/^(.*?)\s+(R|R\s+EX)$/i);
                if (match) {
                    displayName = `${courseHtmlText(match[1])} <span class="student-status-warning">${courseHtmlText(match[2].toUpperCase())}</span>`;
                }

                studentsList += `<li ${className}>${displayName}</li>`;
            });
            studentsList += '</ul>';

            let groupFilesHtml = '';
            if (group.files && group.files.length > 0) {
                groupFilesHtml += '<div class="group-files-container">';
                group.files.forEach(file => {
                    groupFilesHtml += `
                    <div class="group-material-card ${courseHtmlText(file.fileTypeClass || '')}">
                        <i class="${courseHtmlText(file.icon || 'fa-regular fa-file-alt')} material-icon"></i>
                        <div class="material-info">
                            <div class="material-title">${courseHtmlText(file.title)}</div>
                            <div class="material-description">${courseRichHtml(file.description)}</div>
                        </div>
                        <div class="material-card-actions">
                             ${courseActionButton(file.viewLink, 'view', true)}
 ${courseActionButton(file.downloadLink, 'download', true)}
                        </div>
                    </div>`;
                });
                groupFilesHtml += '</div>';
            }

            groupsHtml += `
            <div class="project-group-card">
                <div class="project-group-title">${courseHtmlText(group.topic)}</div>
                ${group.description ? `<div class="project-group-description">${courseRichHtml(group.description)}</div>` : ''}
                ${studentsList}
                ${groupFilesHtml}
            </div>`;
        });
        groupsHtml += `</div>`;
    }

    let funFactsHtml = '';
    module.funFacts.forEach(funFact => {
        funFactsHtml += `<div class="fun-fact"><i class="fa-solid fa-lightbulb fun-fact-icon"></i><span class="fun-fact-text">${courseRichHtml(funFact.text)}</span></div>`;
    });

    return `
    <div class="module module-project" id="${courseHtmlText(moduleId)}" data-slug="${courseHtmlText(slug)}" data-initially-collapsed="${module.isInitiallyCollapsed === true}">
        ${moduleBarHtml(module)}
        <div class="module-content">
            ${filesHtml}
            ${groupsHtml}
            ${funFactsHtml}
        </div>
    </div>`;
}

function resetUIElements() {
    const timetableBtns = document.querySelectorAll('.timetable-btn');
    timetableBtns.forEach(btn => btn.classList.remove('active'));

    activeTimetableKey = null;
    ttGeneration++;
    hideTtPopover();
    const nativeContainer = document.getElementById('native-timetable-container');
    if (nativeContainer) {
        nativeContainer.classList.remove('visible');
    }

    const timetableContainer = document.getElementById('timetable-container');
    if (timetableContainer) {
        timetableContainer.style.display = 'none';
    }

    const announcementBanner = document.getElementById('announcement-banner');
    if (announcementBanner) {
        announcementBanner.style.display = 'none';
        announcementBanner.innerHTML = '';
    }

    const examSchedule = document.getElementById('exam-schedule');
    if (examSchedule) examSchedule.hidden = true;
}

// ── Exam schedule ──
// A compact schedule of an active course's upcoming exams (date, duration, hall; never
// questions or results). An exam open now links to the exam app. Hidden when there are none
// or the exam functions are not installed.
const EXAM_TYPE_INFO = {
    quiz: ['Quiz', 'fa-solid fa-question'],
    assignment: ['Assignment', 'fa-solid fa-book'],
    project: ['Project', 'fa-solid fa-diagram-project'],
    midterm_project: ['Midterm Project', 'fa-solid fa-diagram-project'],
    final_project: ['Final Project', 'fa-solid fa-diagram-project'],
    other: ['Other', 'fa-solid fa-ellipsis'],
    final_exam: ['Final Exam', 'fa-solid fa-graduation-cap'],
    midterm_exam: ['Midterm Exam', 'fa-solid fa-pen-to-square'],
    resit_exam: ['Resit Exam', 'fa-solid fa-rotate'],
    additional_exam: ['Additional Exam', 'fa-solid fa-plus'],
};
const examScheduleCache = {};

async function loadExamSchedule(sheetName, sequence, archive) {
    const section = document.getElementById('exam-schedule');
    if (!section) return;
    if (archive) { section.hidden = true; return; }
    const key = getCachePrefix() + sheetName;
    renderExamSchedule(examScheduleCache[key] || []);
    let exams;
    try {
        exams = await TeachingSites.rpc('exam_schedule', { p_sheet: sheetName, p_archive: false });
    } catch { return; }
    if (!Array.isArray(exams)) return;
    examScheduleCache[key] = exams;
    if (sequence === courseViewSequence && archive === isArchiveMode) renderExamSchedule(exams);
}

// A group as students read it: a letter or number alone as "Group A", "Group 2"; a name as it is
// ("Lab 1"), never "Group Lab 1". (As js/course-exams.js groupLabel.)
function examGroupLabel(g) {
    const name = String(g ?? '').trim();
    return /^[\p{L}\p{N}]{1,3}$/u.test(name) ? `Group ${name}` : name;
}

// The hand-ins due in the next two weeks, of those open now.
function upcomingDeadlines() {
    const now = Date.now(), soon = now + 14 * 86400000, slugs = slugsOf(courseData.modules);
    return courseData.modules.flatMap(module => module.materials.filter(m => m.kind).map(m => ({
        title: m.title || 'Submission', icon: m.icon, module, slug: slugs.get(module),
        opens: m.rules?.opens ? new Date(m.rules.opens) : null,
        due: m.kind === 'pigeon' ? parseCourseDateTime(m.deadline) : m.rules?.due ? new Date(m.rules.due) : null
    }))).filter(({ opens, due }) => due && due > now && due <= soon && !(opens && opens > now));
}

function renderExamSchedule(exams) {
    const section = document.getElementById('exam-schedule');
    const now = Date.now();
    // Finished exams drop off the schedule.
    // A date without a time lasts the whole day; one taken in turns, until its last group ends.
    const lasts = e => (e.date_only ? 86400000 : e.sittings?.length && e.ends_at ? Date.parse(e.ends_at) - Date.parse(e.starts_at) : (e.duration_minutes || 0) * 60000);
    exams = exams.filter(e => !e.starts_at || Date.parse(e.starts_at) + lasts(e) > now);
    const deadlines = upcomingDeadlines();
    if (!exams.length && !deadlines.length) { section.hidden = true; return; }
    const examUrl = new URL('exam/', window.TEACHING_CONFIG.appBaseUrl).href;
    const day = d => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    const inDays = date => {
        const days = Math.round((day(date) - day(new Date())) / 86400000);
        return days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : `In ${days} days`;
    };
    const rows = exams.map(exam => {
        const [typeLabel, icon] = EXAM_TYPE_INFO[exam.type] || ['Exam', 'fa-solid fa-file-pen'];
        const start = exam.starts_at ? new Date(exam.starts_at) : null;
        const end = start && (exam.duration_minutes || exam.date_only) ? start.getTime() + lasts(exam) : start?.getTime();
        let when = '', state = '';
        if (start) {
            if (end <= now && start.getTime() < now) { when = 'Done'; state = 'is-past'; }
            else if (start.getTime() <= now) { when = exam.date_only ? 'Today' : 'Now'; state = exam.date_only ? '' : 'is-now'; }
            else when = inDays(start);
        }
        const meta = [];
        // Taken in turns: the day, then each group's time (and hall, when it has its own).
        const sittings = Array.isArray(exam.sittings) ? exam.sittings : [];
        const sameDay = sittings.every(s => new Date(s.starts_at).toDateString() === new Date(sittings[0]?.starts_at).toDateString());
        if (start) meta.push(`<span><i class="fa-regular fa-calendar" aria-hidden="true"></i>${courseHtmlText(start.toLocaleString('en-GB',
            { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', ...(exam.date_only || sittings.length ? {} : { hour: '2-digit', minute: '2-digit' }) }))}</span>`);
        if (exam.duration_minutes) meta.push(`<span><i class="fa-regular fa-clock" aria-hidden="true"></i>${courseHtmlText(exam.duration_minutes)} min${sittings.length ? ' each' : ''}</span>`);
        if (exam.hall) meta.push(`<span><i class="fa-solid fa-location-dot" aria-hidden="true"></i>${courseHtmlText(exam.hall)}</span>`);
        // One group's own paper: whose.
        if (exam.for_group) meta.push(`<span><i class="fa-solid fa-users" aria-hidden="true"></i>${courseHtmlText(examGroupLabel(exam.for_group))} only</span>`);
        // Each group's sitting as a card under the line: the group, from and until, and its own
        // hall; the one on now in green, those over faded.
        const clock = d => d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
        const groups = sittings.length ? `<span class="exam-schedule-groups">${sittings.map(s => {
            const from = new Date(s.starts_at), to = exam.duration_minutes ? new Date(from.getTime() + exam.duration_minutes * 60000) : null;
            const live = to && from.getTime() <= now && now < to.getTime(), over = to && to.getTime() <= now;
            return `<span class="exam-group${live ? ' is-now' : over ? ' is-past' : ''}">
                <span class="exam-group-name"><i class="fa-solid fa-users" aria-hidden="true"></i>${courseHtmlText(examGroupLabel(s.group))}</span>
                <span class="exam-group-time">${sameDay ? '' : `${courseHtmlText(from.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }))} `}${courseHtmlText(clock(from))}${to ? `–${courseHtmlText(clock(to))}` : ''}</span>
                ${s.hall && s.hall !== exam.hall ? `<span class="exam-group-hall"><i class="fa-solid fa-location-dot" aria-hidden="true"></i>${courseHtmlText(s.hall)}</span>` : ''}
            </span>`;
        }).join('')}</span>` : '';
        // Only an exam taken online links to the exam app; one held on paper just says Now.
        const action = state === 'is-now' && exam.has_questions
            ? `<a class="exam-schedule-go" href="${courseHtmlText(examUrl)}"><i class="fa-solid fa-play" aria-hidden="true"></i>Go to exam</a>`
            : when ? `<span class="exam-schedule-when">${when}</span>` : '';
        return { at: start ? start.getTime() : Infinity, html: `<li class="exam-schedule-item ${state}">
            <span class="exam-schedule-icon"><i class="${icon}" aria-hidden="true"></i></span>
            <span class="exam-schedule-name">${courseHtmlText(exam.label || typeLabel)}</span>
            ${meta.length ? `<span class="exam-schedule-meta">${meta.join('')}</span>` : ''}
            ${action}
            ${groups}
        </li>` };
    });
    // A deadline's row leads to where students hand in.
    deadlines.forEach(({ title, icon, due, module, slug }) => rows.push({ at: due.getTime(), html: `<li class="exam-schedule-item is-deadline${timeLeft(due).state}">
            <span class="exam-schedule-icon"><i class="${courseHtmlText(icon)}" aria-hidden="true"></i></span>
            <span class="exam-schedule-name"><a href="${courseHtmlText(moduleHref(slug))}" data-module="${courseHtmlText(slug)}">${courseHtmlText(title)}</a></span>
            <span class="exam-schedule-meta"><span><i class="fa-regular fa-clock" aria-hidden="true"></i>Due ${courseHtmlText(cardDate(due))}</span>${
                TeachingSites.foldText(module.title).trim() === TeachingSites.foldText(title).trim() ? '' : `<span><i class="${courseHtmlText(module.icon)}" aria-hidden="true"></i>${courseHtmlText(module.title)}</span>`}</span>
            <span class="exam-schedule-when">${inDays(due)}</span>
        </li>` }));
    section.innerHTML = `<ul class="exam-schedule-list">${rows.sort((a, b) => a.at === b.at ? 0 : a.at - b.at).map(row => row.html).join('')}</ul>`;
    section.hidden = false;
}

function getDismissedAnnouncements() {
    try {
        return JSON.parse(courseStorage.getItem('dismissedAnnouncements') || '[]');
    } catch (e) {
        return [];
    }
}

function updateAnnouncementCorners() {
    document.querySelectorAll('.announcement-row-group').forEach(group => {
        const rows = Array.from(group.querySelectorAll('.announcement-row:not(.swipe-dismissing)'));

        group.querySelectorAll('.announcement-row').forEach(row => {
            row.classList.remove('first-in-col', 'last-in-col', 'middle-in-col', 'only-in-col');
        });

        if (rows.length === 1) {
            rows[0].classList.add('only-in-col');
        } else if (rows.length > 1) {
            rows.forEach((row, index) => {
                if (index === 0) row.classList.add('first-in-col');
                else if (index === rows.length - 1) row.classList.add('last-in-col');
                else row.classList.add('middle-in-col');
            });
        }
    });
}

function dismissAnnouncement(id, cardElement) {
    const dismissed = getDismissedAnnouncements();
    if (!dismissed.includes(id)) {
        dismissed.push(id);
        courseStorage.setItem('dismissedAnnouncements', JSON.stringify(dismissed));
    }

    if (cardElement) {
        // If they passed the inner card instead of the row, find it
        const targetRow = cardElement.classList.contains('announcement-row') ? cardElement : cardElement.closest('.announcement-row');
        if (targetRow) targetRow.classList.add('swipe-dismissing');
        else cardElement.classList.add('swipe-dismissing');

        updateAnnouncementCorners();

        setTimeout(() => {
            // Force a re-render of announcements from the cached data source
            if (window.currentCourseData && window.currentCourseData.announcements) {
                renderAnnouncements(window.currentCourseData.announcements);
            }
        }, 300); // Wait for transition
    }
}

function clearAllAnnouncements() {
    if (window.currentCourseData && window.currentCourseData.announcements) {
        const visibleIds = window.currentCourseData.announcements.map((ann) => btoa(encodeURIComponent(currentCourse + (ann.title || '') + (ann.text || '') + (ann.time || ''))));
        const dismissed = getDismissedAnnouncements();

        visibleIds.forEach(id => {
            if (!dismissed.includes(id)) {
                dismissed.push(id);
            }
        });

        courseStorage.setItem('dismissedAnnouncements', JSON.stringify(dismissed));
        renderAnnouncements(window.currentCourseData.announcements);
    }
}

function toggleAnnouncements() {
    const collapsedDiv = document.getElementById('announcements-collapsed-view');
    const toggleBtn = document.getElementById('announcements-toggle-btn');

    if (collapsedDiv && toggleBtn) {
        if (collapsedDiv.style.maxHeight && collapsedDiv.style.maxHeight !== '0px') {
            collapsedDiv.style.maxHeight = '0px';
            collapsedDiv.style.opacity = '0';
            collapsedDiv.dataset.expanded = 'false';
            toggleBtn.innerHTML = '<i class="fa-solid fa-chevron-down"></i> Show older';

            // Wait for the CSS transition to finish before hiding it structurally
            setTimeout(() => {
                if (collapsedDiv.style.maxHeight === '0px') {
                    collapsedDiv.style.display = 'none';
                }
            }, 300); // 0.3s matches the CSS transition time
        } else {
            collapsedDiv.style.display = 'flex';

            // Force a reflow so the browser registers the flex display before applying height
            void collapsedDiv.offsetHeight;

            collapsedDiv.style.maxHeight = collapsedDiv.scrollHeight + 'px';
            collapsedDiv.style.opacity = '1';
            collapsedDiv.dataset.expanded = 'true';
            toggleBtn.innerHTML = '<i class="fa-solid fa-chevron-up"></i> Hide older';
        }
    }
}

function renderAnnouncements(announcements) {
    const banner = document.getElementById('announcement-banner');
    if (!banner) return;

    // Generate reproducible IDs and filter out dismissed ones
    const dismissedIds = getDismissedAnnouncements();
    const visibleAnnouncements = (announcements || []).map((ann) => {
        const id = btoa(encodeURIComponent(currentCourse + (ann.title || '') + (ann.text || '') + (ann.time || '')));
        return { ...ann, id };
    }).filter(ann => !dismissedIds.includes(ann.id));

    if (visibleAnnouncements.length === 0) {
        banner.style.display = 'none';
        banner.innerHTML = '';
        return;
    }

    let html = '';

    const renderCardHtml = (ann) => {
        // A palette colour, else an older free-form one (var(--warning-color), a hex…).
        const cssColorVar = paletteCss(ann.color) || safeCourseColor(ann.color);

        let infoHtml = '';
        if (ann.icon) {
            const profMatch = ann.icon.match(/^professor(\d+)$/i);
            if (profMatch && window.currentCourseData && window.currentCourseData.metadata) {
                const profNum = profMatch[1];
                const photoUrl = safeCourseUrl(window.currentCourseData.metadata[`professor${profNum}_photo`], true);
                const profName = window.currentCourseData.metadata[`professor${profNum}`];
                if (photoUrl) {
                    infoHtml += `<img src="${courseHtmlText(photoUrl)}" alt="Lecturer" class="announcement-avatar" style="border-color: ${cssColorVar};">`;
                } else {
                    // Fallback if professor specified but no photo provided
                    infoHtml += `<i class="fa-solid fa-user-circle announcement-icon" style="color: ${cssColorVar};"></i>`;
                }
                if (profName) {
                    // Strip common academic titles and prefixes before grabbing the first name
                    const titleRegex = /^(?:assoc\.|prof\.|dr\.|mr\.|ms\.|mrs\.|ing\.|eng\.|prof|dr|mr|ms|mrs|ing|eng)\s+/gi;
                    const cleanName = profName.replace(titleRegex, '').replace(titleRegex, '').trim();
                    const firstName = cleanName.split(' ')[0];
                    infoHtml += `<div class="announcement-prof-name" style="color: ${cssColorVar};">${courseHtmlText(firstName)}</div>`;
                }
            } else {
                infoHtml += `<i class="${courseHtmlText(ann.icon)} announcement-icon" style="color: ${cssColorVar};"></i>`;
            }
        }

        let timeHtml = '';
        if (ann.time) {
            timeHtml = `<span class="announcement-date" style="color: ${cssColorVar};">${courseHtmlText(ann.time)}</span>`;
        }

        let actionHtml = '';
        if (ann.actionLink) {
            const links = ann.actionLink.split(',').map(l => l.trim()).filter(l => l);
            const icons = (ann.actionIcons || '').split(',').map(i => i.trim());
            if (links.length > 0) {
                actionHtml = '<div class="material-card-actions">';
                links.forEach((link, i) => {
                    const safeUrl = safeCourseUrl(link);
                    if (!safeUrl) return;
                    const btnBgStyle = ann.color ? `background-color: ${cssColorVar}; border-color: rgba(0,0,0,0.15);` : '';
                    const defaultClass = ann.color ? '' : 'btn-primary';

                    let posClass = '';
                    if (links.length === 1) posClass = 'only-in-row';
                    else if (i === 0) posClass = 'first-in-row';
                    else if (i === links.length - 1) posClass = 'last-in-row';
                    else posClass = 'middle-in-row';

                    const iconClass = icons[i] || 'fa-solid fa-up-right-from-square';

                    actionHtml += `
                                <button data-course-action="${courseHtmlText(safeUrl)}" class="${defaultClass} ${posClass}" style="${btnBgStyle}" title="Open Link">
                                    <i class="${courseHtmlText(iconClass)}" style="margin-right: 0;"></i>
                                </button>`;
                });
                actionHtml += '</div>';
            }
        }
        return `
                    <div class="announcement-row" id="ann-row-${ann.id}">
                        <div class="announcement-card swipeable-announcement" style="--card-accent: ${cssColorVar};">
                            <div class="announcement-icon-wrapper">
                                ${infoHtml}
                            </div>
                            <div class="announcement-content-wrapper">
                                <div class="announcement-header-row">
                                    <div class="announcement-header-info">
                                        ${ann.title ? `<span class="announcement-title" style="color: ${cssColorVar};">${courseHtmlText(ann.title)}</span>` : ''}
                                    </div>
                                    ${timeHtml}
                                </div>
                                <div class="announcement-text">${courseRichHtml(ann.text)}</div>
                            </div>
                        </div>
                        ${actionHtml}
                    </div>
                `;
    };

    // Render highlighted announcements (SHOW) normally
    const initialAnnouncements = visibleAnnouncements.filter(ann => ann.visibility === 'SHOW');
    const collapsedAnnouncements = visibleAnnouncements.filter(ann => ann.visibility !== 'SHOW');

    if (initialAnnouncements.length === 0 && collapsedAnnouncements.length === 0) {
        banner.style.display = 'none';
        banner.innerHTML = '';
        return;
    }

    if (initialAnnouncements.length === 0 && collapsedAnnouncements.length > 0) {
        html += `
                <div style="display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 10px 15px; color: #757575; font-size: 0.9em; flex-wrap: wrap;">
                    <span style="user-select: none; -webkit-user-select: none;"><i class="fa-solid fa-bullhorn"></i> There are no new announcements...</span>
                    <button id="announcements-toggle-btn" class="show-more-announcements" onclick="toggleAnnouncements()" style="margin: 0 0 0 auto !important; font-size: 1em;">
                        <i class="fa-solid fa-chevron-down"></i> Show older
                    </button>
                </div>`;
    } else {
        html += `<div id="announcements-active-view" class="announcement-row-group">`;
        initialAnnouncements.forEach(ann => {
            html += renderCardHtml(ann);
        });
        html += `</div>`;
    }

    // Render the rest in a collapsible container if they exist
    if (collapsedAnnouncements.length > 0) {
        html += `<div id="announcements-collapsed-view" class="announcements-collapsed announcement-row-group" style="max-height: 0px; opacity: 0; display: none;">`;
        collapsedAnnouncements.forEach(ann => {
            html += renderCardHtml(ann);
        });
        html += `</div>`;

        if (initialAnnouncements.length > 0) {
            html += `<button id="announcements-toggle-btn" class="show-more-announcements" onclick="toggleAnnouncements()"><i class="fa-solid fa-chevron-down"></i> Show older</button>`;
        }
    }

    // Preserve expanded state before re-rendering
    const existingCollapsedDiv = document.getElementById('announcements-collapsed-view');
    const wasExpanded = existingCollapsedDiv && existingCollapsedDiv.dataset.expanded === 'true';

    banner.innerHTML = html;
    banner.style.display = 'flex';

    updateAnnouncementCorners();

    // Restore expanded state instantly if it was open before dismissal
    if (wasExpanded) {
        const newCollapsedDiv = document.getElementById('announcements-collapsed-view');
        const newToggleBtn = document.getElementById('announcements-toggle-btn');
        if (newCollapsedDiv && newToggleBtn) {
            newCollapsedDiv.style.display = 'flex';
            newCollapsedDiv.style.maxHeight = 'none';
            newCollapsedDiv.style.opacity = '1';
            newCollapsedDiv.dataset.expanded = 'true';
            newToggleBtn.innerHTML = '<i class="fa-solid fa-chevron-up"></i> Hide older';

            // Small delay then calculate absolute height bounds so future toggles work correctly
            setTimeout(() => {
                if (newCollapsedDiv.dataset.expanded === 'true') {
                    newCollapsedDiv.style.maxHeight = newCollapsedDiv.scrollHeight + 'px';
                }
            }, 50);
        }
    }

    // Swipe left to dismiss, by touch or mouse.
    const swipeables = banner.querySelectorAll('.swipeable-announcement');
    swipeables.forEach(card => {
        let startX = 0;
        let currentX = 0;
        let startY = 0;
        let isDragging = false;
        let hasMoved = false;
        let intentLocked = false;   // true once we decide horizontal or vertical
        let isHorizontal = false;   // true = horizontal swipe intent, false = vertical scroll
        const row = card.closest('.announcement-row');
        const annId = row.id.replace('ann-row-', '');

        const getSiblings = () => {
            const group = row.closest('.announcement-row-group');
            if (!group) return [];
            const siblings = [];
            if (row.previousElementSibling && row.previousElementSibling.classList.contains('announcement-row')) {
                siblings.push(row.previousElementSibling.querySelector('.announcement-card'));
            }
            if (row.nextElementSibling && row.nextElementSibling.classList.contains('announcement-row')) {
                siblings.push(row.nextElementSibling.querySelector('.announcement-card'));
            }
            return siblings.filter(s => s); // remove nulls attached to elements without cards
        };

        const handleStart = (clientX, clientY) => {
            startX = clientX;
            startY = clientY;
            isDragging = true;
            hasMoved = false;
            intentLocked = false;
            isHorizontal = false;
            card.style.transition = 'none';

            getSiblings().forEach(sibling => {
                sibling.style.transition = 'none';
            });
        };

        const handleMove = (clientX, clientY, e) => {
            if (!isDragging) return;
            currentX = clientX;
            const diffX = currentX - startX;
            const diffY = clientY - startY;

            // On first significant move, determine gesture intent
            if (!intentLocked && (Math.abs(diffX) > 4 || Math.abs(diffY) > 4)) {
                intentLocked = true;
                isHorizontal = Math.abs(diffX) >= Math.abs(diffY);
            }

            // If intent is vertical (scroll), release control immediately
            if (intentLocked && !isHorizontal) {
                isDragging = false;
                card.style.transition = 'transform 0.3s cubic-bezier(0.4, 0, 0.2, 1), opacity 0.3s ease, border-radius 0.3s ease';
                card.style.transform = '';
                card.style.opacity = '';

                getSiblings().forEach(sibling => {
                    sibling.style.transition = 'transform 0.3s cubic-bezier(0.4, 0, 0.2, 1), opacity 0.3s ease, border-radius 0.3s ease';
                    sibling.style.transform = '';
                });
                return;
            }

            // Require at least 5px of horizontal movement before considering it a drag vs a click
            if (Math.abs(diffX) > 5) {
                hasMoved = true;
                card.classList.add('is-dragging');
                if (e && e.cancelable) e.preventDefault(); // Prevent scroll while dragging horizontally
            }

            if (!hasMoved) return;

            // Swipe left to dismiss (negative diffX)
            // Swipe right bounces back (positive diffX)
            let targetX = diffX;
            if (diffX < 0) {
                const triggerThreshold = Math.min(250, window.innerWidth * 0.4);
                card.style.transform = `translateX(${diffX}px)`;
                card.style.opacity = Math.max(0, 1 - (Math.abs(diffX) / triggerThreshold));
            } else if (diffX > 0) {
                const elasticStretch = (1 - Math.exp(-diffX / 150)) * 100;
                targetX = elasticStretch;
                card.style.transform = `translateX(${elasticStretch}px)`;
            }

            getSiblings().forEach(sibling => {
                sibling.style.transform = `translateX(${targetX * 0.04}px)`;
            });
        };

        const handleEnd = () => {
            if (!isDragging) return;
            isDragging = false;
            card.classList.remove('is-dragging');

            if (!hasMoved) {
                // Just a click: restore the transitions.
                card.style.transition = 'transform 0.3s cubic-bezier(0.4, 0, 0.2, 1), opacity 0.3s ease, border-radius 0.3s ease';
                getSiblings().forEach(sibling => {
                    sibling.style.transition = 'transform 0.3s cubic-bezier(0.4, 0, 0.2, 1), opacity 0.3s ease, border-radius 0.3s ease';
                });
                return;
            }

            const diffX = currentX - startX;

            card.style.transition = 'transform 0.3s cubic-bezier(0.4, 0, 0.2, 1), opacity 0.3s ease, border-radius 0.3s ease';
            getSiblings().forEach(sibling => {
                sibling.style.transition = 'transform 0.3s cubic-bezier(0.4, 0, 0.2, 1), opacity 0.3s ease, border-radius 0.3s ease';
                sibling.style.transform = ''; // swap sibling back immediately
            });

            const triggerThreshold = Math.min(250, window.innerWidth * 0.4);

            if (diffX < -triggerThreshold) { // Swipe left threshold to dismiss
                dismissAnnouncement(annId, row);
            } else { // Snap back
                card.style.transform = '';
                card.style.opacity = '';
            }
            hasMoved = false;
        };

        card.addEventListener('touchstart', (e) => handleStart(e.touches[0].clientX, e.touches[0].clientY), { passive: true });
        card.addEventListener('touchmove', (e) => handleMove(e.touches[0].clientX, e.touches[0].clientY, e), { passive: false });
        card.addEventListener('touchend', handleEnd);
        card.addEventListener('touchcancel', handleEnd);

        const onMouseMove = (e) => handleMove(e.clientX, e.clientY, e);
        const onMouseUp = () => {
            handleEnd();
            window.removeEventListener('mousemove', onMouseMove);
            window.removeEventListener('mouseup', onMouseUp);
        };

        card.addEventListener('mousedown', (e) => {
            if (e.target.closest('button') || e.target.closest('a')) return;
            handleStart(e.clientX, e.clientY);
            window.addEventListener('mousemove', onMouseMove);
            window.addEventListener('mouseup', onMouseUp);
        });
    });
}

function updateCourseMetadata(metadata, lecturers = null) {
    document.getElementById('course-code').textContent = metadata.code ? formatCourseCode(metadata.code) : 'Course Code';

    // Lecturers assigned in Settings (display name and photo); courses nobody is assigned
    // to use the lecturer entries stored with the course.
    const profContainer = document.getElementById('professors-container');
    if (profContainer) {
        profContainer.innerHTML = '';
        let people = Array.isArray(lecturers) && lecturers.length ? lecturers.map(l => ({ name: l.name, photo: safeCourseUrl(l.photo, true) })) : [];
        if (!people.length) {
            people = Object.keys(metadata).filter(key => /^professor\d+$/.test(key) && metadata[key])
                .map(key => ({ name: metadata[key], photo: safeCourseUrl(metadata[`${key}_photo`], true) }));
        }
        // By title (Prof., Assoc. Prof., Dr., …), then name.
        people.sort((a, b) => TeachingSites.compareLecturers(a.name, b.name));
        for (const person of people) {
            const item = document.createElement('span');
            item.className = 'info-item professor-item';
            item.innerHTML = (person.photo
                ? `<img src="${courseHtmlText(person.photo)}" alt="" class="professor-photo" referrerpolicy="no-referrer"><i class="fa-solid fa-user-circle" style="display:none;"></i>`
                : '<i class="fa-solid fa-user-circle"></i>') + ` ${courseHtmlText(person.name)}`;
            const photo = item.querySelector('img');
            photo?.addEventListener('error', () => {
                photo.style.display = 'none';
                photo.nextElementSibling.style.display = 'inline-block';
            });
            profContainer.appendChild(item);
        }
        if (!people.length) {
            const item = document.createElement('span');
            item.className = 'info-item';
            item.innerHTML = '<i class="fa-solid fa-user-circle"></i> Instructor';
            profContainer.appendChild(item);
        }
    }

    document.getElementById('course-title').textContent = metadata.title || 'Course Title';
    // Archived courses add their academic year ("Fall Semester 2023–2024").
    const semesterText = metadata.semester || 'Unknown Semester';
    document.getElementById('course-semester').textContent = (isArchiveMode && metadata.year) ? `${semesterText} ${metadata.year}` : semesterText;
    // The course's programmes (BA CE…), one chip each, once the programme list is in.
    const programmesEl = document.getElementById('course-programmes');
    if (programmesEl) {
        programmesEl.replaceChildren();
        const sheet = currentCourse;
        TeachingSites.programmes().then(list => {
            if (sheet !== currentCourse || !list) return;
            programmesEl.innerHTML = TeachingSites.courseProgrammes(metadata.programmes, list).map(p =>
                `<span class="info-item programme-chip-item" title="${courseHtmlText(TeachingSites.programmeLabel(p))}"><i class="fa-solid fa-graduation-cap"></i> ${courseHtmlText(p.code)}</span>`).join('');
            updateInfoItemRows();
        });
    }
    const creditsContainer = document.getElementById('course-credits-container');
    if (metadata.credits) {
        document.getElementById('course-credits').textContent = metadata.credits + ' ECTS';
        if (creditsContainer) creditsContainer.style.display = '';
    } else if (creditsContainer) {
        creditsContainer.style.display = 'none';
    }

    const courseType = metadata.type || 'Compulsory';
    document.getElementById('course-type').textContent = courseType;
    const typeContainer = document.getElementById('course-type-container');
    if (typeContainer) {
        typeContainer.innerHTML = courseType.toLowerCase() === 'elective' ? '<i class="fa-regular fa-circle"></i> <span id="course-type">Elective</span>' : '<i class="fa-solid fa-exclamation-circle"></i> <span id="course-type">Compulsory</span>';
    }
    // Archived courses are finished: no week counter or term progress.
    const weekInfoItem = document.getElementById('week-info-item');
    const progressBarContainer = document.getElementById('progress-bar-container');
    if (isArchiveMode) {
        if (weekInfoItem) weekInfoItem.style.display = 'none';
        if (progressBarContainer) progressBarContainer.style.display = 'none';
    } else {
        if (weekInfoItem) weekInfoItem.style.display = '';
        if (progressBarContainer) progressBarContainer.style.display = '';
        const hStart = metadata.holiday_startdate || metadata.holiday_start_date || metadata.holidaystartdate || metadata.holiday_start;
        updateWeekProgress(metadata.startdate, metadata.enddate, metadata.holidayweeks, hStart);
    }

    const evaluationDisplay = document.getElementById('evaluation-display');
    if (hasEvaluationData(metadata)) {
        evaluationDisplay.style.display = 'block';
        generateGradeDistribution(metadata);
    } else {
        evaluationDisplay.style.display = 'none';
    }

    // After layout, so the rows can be measured.
    requestAnimationFrame(() => updateInfoItemRows());

    // Reinstall a ResizeObserver on course-info so rows re-compute if the chip set reflows
    const courseInfoEl = document.getElementById('course-info');
    if (courseInfoEl && !courseInfoEl._infoRowObserver) {
        courseInfoEl._infoRowObserver = new ResizeObserver(() => updateInfoItemRows());
        courseInfoEl._infoRowObserver.observe(courseInfoEl);
    }
}

// Each module's name in the address, whichever way the modules are sorted now.
function slugsOf(modules) {
    const byOrder = [...modules].sort((a, b) => a.order - b.order);
    const slugs = TeachingSites.moduleSlugs(byOrder.map(module => module.title));
    return new Map(byOrder.map((module, i) => [module, slugs[i]]));
}
const moduleHref = slug => `#${encodeURIComponent(currentCourse)}/${encodeURIComponent(slug)}`;

function generateCourseContentHtml(modules) {
    const sideNav = document.getElementById('side-nav-container');
    const sideNavToggle = document.getElementById('side-nav-toggle');
    const mobileFab = document.getElementById('mobile-fab');
    const mobileMenu = document.getElementById('mobile-fab-menu');
    const sortButton = document.getElementById('sort-button');
    const searchBar = document.getElementById('search-bar');
    const searchContainer = searchBar ? searchBar.parentElement : null;

    // With one module or none there is nothing to navigate, search or sort.
    const moduleCount = modules ? modules.length : 0;

    if (moduleCount <= 1) {
        if (sideNav) sideNav.style.display = 'none';
        if (sideNavToggle) sideNavToggle.style.display = 'none';
        if (mobileFab) { mobileFab.classList.remove('fab-visible'); mobileFab.classList.add('nav-hidden'); }

        if (sortButton) {
            sortButton.disabled = true;
            sortButton.classList.add('disabled-look');
        }
        if (searchBar) searchBar.disabled = true;
        if (searchContainer) searchContainer.classList.add('disabled-look');

    } else {
        // The CSS media queries decide whether the navigation shows.
        if (sideNav) sideNav.style.display = '';
        if (sideNavToggle) sideNavToggle.style.display = '';
        if (mobileFab) { mobileFab.classList.remove('nav-hidden'); }

        if (sortButton) {
            sortButton.disabled = false;
            sortButton.classList.remove('disabled-look');
        }
        if (searchBar) searchBar.disabled = false;
        if (searchContainer) searchContainer.classList.remove('disabled-look');
    }

    sideNav.querySelectorAll('.side-nav-item').forEach(item => item.remove());
    if (mobileMenu) mobileMenu.innerHTML = '';

    if (!modules || modules.length === 0) {
        return '<div class="empty-content"><i class="fa-solid fa-box-open"></i><br>No modules have been added to this course yet.</div>';
    }

    const slugs = slugsOf(modules);
    let html = '';
    modules.forEach(module => {
        const slug = slugs.get(module);

        const navItem = document.createElement('a');
        navItem.setAttribute('class', 'side-nav-item');
        navItem.href = moduleHref(slug);
        navItem.dataset.module = slug;
        navItem.innerHTML = `<i class="${courseHtmlText(module.icon)}"></i> <span>${courseHtmlText(module.title)}</span>`;
        sideNav.appendChild(navItem);

        if (mobileMenu) {
            const mobileNavItem = document.createElement('a');
            mobileNavItem.setAttribute('class', 'mobile-fab-menu-item');
            mobileNavItem.href = moduleHref(slug);
            mobileNavItem.dataset.module = slug;
            mobileNavItem.innerHTML = `${courseHtmlText(module.title)} <i class="${courseHtmlText(module.icon)}"></i>`;
            mobileMenu.appendChild(mobileNavItem);
        }

        if (module.type === 'project') {
            html += generateProjectModuleHtml(module, slug);
        } else {
            const materialCount = module.materials.filter(m => !m.isDescription).length;
            let gridClass = 'materials-grid';
            if (materialCount === 1) gridClass += ' materials-1';
            else if (materialCount === 2) gridClass += ' materials-2';

            html += `
            <div class="module" id="module-${courseHtmlText(module.id)}" data-slug="${courseHtmlText(slug)}" data-initially-collapsed="${module.isInitiallyCollapsed === true}">
                ${moduleBarHtml(module)}
                <div class="module-content">`;

            let inGrid = false;
            module.materials.forEach(material => {
                if (material.isDescription) {
                    if (inGrid) { html += `</div>`; inGrid = false; }
                    html += `<div class="project-module-description">${courseRichHtml(material.text)}</div>`;
                } else if (material.kind) {
                    if (!inGrid) { html += `<div class="${gridClass}">`; inGrid = true; }
                    html += SUBMISSION_CARDS[material.kind](material);
                } else {
                    if (!inGrid) { html += `<div class="${gridClass}">`; inGrid = true; }
                    html += `
                    <div class="material-card ${courseHtmlText(material.fileTypeClass || '')}">
                        <div class="material-card-header">
                            <i class="${courseHtmlText(material.icon)} material-icon"></i>
                            <div class="material-info">
                                <div class="material-title">${courseHtmlText(material.title)}</div>
                                <div class="material-description">${courseRichHtml(material.description)}</div>
                            </div>
                        </div>
                        <div class="material-card-actions">
                            ${materialActionsHtml(material)}
                        </div>
                    </div>`;
                }
            });
            if (inGrid) { html += `</div>`; }
            module.funFacts.forEach(funFact => {
                html += `<div class="fun-fact"><i class="fa-solid fa-lightbulb fun-fact-icon"></i><span class="fun-fact-text">${courseRichHtml(funFact.text)}</span></div>`;
            });
            html += `</div></div>`;
        }
    });
    return html;
}

function updateActiveNavLink() {
    if (isProgrammaticScroll) return;

    let activeModule = null;
    const modules = document.querySelectorAll('.module');
    const navLinks = document.querySelectorAll('.side-nav-item');
    const offset = window.innerHeight / 2;
    modules.forEach(module => {
        const rect = module.getBoundingClientRect();
        if (rect.top <= offset && rect.bottom >= offset) activeModule = module.dataset.slug;
    });
    navLinks.forEach(link => {
        link.classList.toggle('active', link.dataset.module === activeModule);
    });
}

function calculateWeek(startDate, endDate, holidayWeeks = 0, holidayStart = null) {
    const start = new Date(startDate);
    const end = new Date(endDate);
    const today = new Date();
    const oneWeek = 7 * 24 * 60 * 60 * 1000;

    const totalWeeks = Math.ceil((end - start) / oneWeek) - (parseInt(holidayWeeks || 0));
    const rawWeek = Math.ceil((today - start) / oneWeek);

    if (rawWeek < 1) return 1;

    let adjustedWeek = rawWeek;

    if (holidayStart && holidayWeeks > 0) {
        const hStart = new Date(holidayStart);
        const holidayStartWeek = Math.ceil((hStart - start) / oneWeek);

        if (rawWeek >= holidayStartWeek) {
            if (rawWeek < holidayStartWeek + parseInt(holidayWeeks)) {
                // In holiday period: return last active week
                return Math.max(1, holidayStartWeek - 1);
            } else {
                // Past holiday: subtract duration
                adjustedWeek = rawWeek - parseInt(holidayWeeks);
            }
        }
    } else {
        if (parseInt(holidayWeeks || 0) > 0) {
            adjustedWeek = rawWeek - parseInt(holidayWeeks || 0);
        }
    }

    return Math.min(Math.max(adjustedWeek, 1), totalWeeks);
}

function updateWeekProgress(startDate = "2025-02-24", endDate = "2025-06-14", holidayWeeks = 0, holidayStart = null) {
    const weekCounter = document.getElementById('week-counter');
    weekCounter.textContent = `Week ${calculateWeek(startDate, endDate, holidayWeeks, holidayStart)}`;
    const start = new Date(startDate);
    const end = new Date(endDate);
    const today = new Date();
    const totalDuration = end - start;
    const elapsedDuration = today - start;
    let progressPercentage = Math.min(Math.max((elapsedDuration / totalDuration) * 100, 0), 100);
    document.getElementById('progress-bar').style.width = progressPercentage + '%';
}

// Grading categories, in default display order. Mirrors GRADING_CATEGORIES in js/course-editor.js.
// `legacyKey` still reads older single, un-numbered keys.
const GRADING_CATEGORIES = [
    { id: 'hw', singular: 'Homework', plural: 'Homeworks' },
    { id: 'project', singular: 'Project', plural: 'Projects', legacyKey: 'term_project_percentage' },
    { id: 'casestudy', singular: 'Case Study', plural: 'Case Studies' },
    { id: 'lab', singular: 'Laboratory', plural: 'Laboratories' },
    { id: 'quiz', singular: 'Quiz', plural: 'Quizzes' },
    { id: 'midterm', singular: 'Midterm', plural: 'Midterms', legacyKey: 'midterm_percentage' },
    { id: 'final', singular: 'Final', plural: 'Final', fixed: true, key: 'final_percentage' },
    { id: 'attendance', singular: 'Attendance', plural: 'Attendance', fixed: true, key: 'attendance_percentage' },
    { id: 'other', singular: 'Other', plural: 'Other' },
];

// The categories in the order dragged in the Weights tab (grading_order: "final,midterm,…");
// any it does not list, or all of them without it, follow in the default order above.
function orderedGradingCategories(order) {
    const listed = String(order || '').split(',').map(id => GRADING_CATEGORIES.find(c => c.id === id.trim())).filter(Boolean);
    return [...new Set([...listed, ...GRADING_CATEGORIES])];
}

// Existing numbered + legacy entries for a category, e.g. quiz1_percentage, quiz2_percentage.
function gradingItemsFor(cat, metadata) {
    if (cat.fixed) return [{ key: cat.key }];
    const re = new RegExp(`^${cat.id}(\\d+)_percentage$`);
    const nums = [];
    for (const k of Object.keys(metadata)) {
        const m = k.match(re);
        if (m) nums.push(parseInt(m[1], 10));
    }
    nums.sort((a, b) => a - b);
    const items = nums.map(n => ({ key: `${cat.id}${n}_percentage` }));
    if (cat.legacyKey && metadata[cat.legacyKey]) items.push({ key: cat.legacyKey });
    return items;
}

function hasEvaluationData(metadata) {
    return GRADING_CATEGORIES.some(cat =>
        gradingItemsFor(cat, metadata).some(item => parseFloat(metadata[item.key]) > 0)
    );
}


function generateGradeDistribution(metadata) {
    const bar = document.getElementById('distribution-bar');
    const legend = document.getElementById('distribution-legend');
    bar.innerHTML = '';
    legend.innerHTML = '';

    const colorSets = {
        hw: ['rgba(255,255,255,0.22)', 'rgba(255,255,255,0.19)', 'rgba(255,255,255,0.16)', 'rgba(255,255,255,0.13)'],
        project: ['rgba(255,255,255,0.38)', 'rgba(255,255,255,0.35)', 'rgba(255,255,255,0.32)'],
        casestudy: ['rgba(255,255,255,0.44)', 'rgba(255,255,255,0.41)'],
        lab: ['rgba(255,255,255,0.50)', 'rgba(255,255,255,0.47)'],
        quiz: ['rgba(255,255,255,0.30)', 'rgba(255,255,255,0.27)', 'rgba(255,255,255,0.24)', 'rgba(255,255,255,0.21)'],
        midterm: ['rgba(255,255,255,0.42)', 'rgba(255,255,255,0.39)'],
        final: ['rgba(255,255,255,0.48)'],
        attendance: ['rgba(255,255,255,0.15)'],
        other: ['rgba(255,255,255,0.20)', 'rgba(255,255,255,0.17)'],
    };
    const legendColors = {
        hw: 'rgba(255,255,255,0.6)', project: 'rgba(255,255,255,0.7)', casestudy: 'rgba(255,255,255,0.66)',
        lab: 'rgba(255,255,255,0.72)', quiz: 'rgba(255,255,255,0.65)', midterm: 'rgba(255,255,255,0.75)',
        final: 'rgba(255,255,255,0.8)', attendance: 'rgba(255,255,255,0.55)', other: 'rgba(255,255,255,0.58)',
    };

    orderedGradingCategories(metadata.grading_order).forEach(cat => {
        const colors = colorSets[cat.id] || ['rgba(255,255,255,0.3)'];
        let totalPercentage = 0;
        let nonZeroCount = 0;
        let colorIndex = 0;
        gradingItemsFor(cat, metadata).forEach(item => {
            const percentage = parseFloat(metadata[item.key]) || 0;
            if (percentage > 0) {
                const segment = document.createElement('div');
                segment.setAttribute('class', 'distribution-segment');
                segment.style.width = `${percentage}%`;

                const statusKey = item.key + '_status';
                const isDone = (metadata[statusKey] || '').trim().toUpperCase() === 'DONE';
                segment.style.backgroundColor = isDone ? 'var(--success-color)' : colors[colorIndex % colors.length];

                const display = percentage % 1 === 0 ? percentage.toFixed(0) : percentage + '';
                segment.innerHTML = `<div class="segment-percentage">${display}%</div>`;
                segment.dataset.category = cat.id;
                segment.title = `${cat.singular}: ${display}%`;
                bar.appendChild(segment);
                totalPercentage += percentage;
                nonZeroCount++;
                colorIndex++;
            }
        });

        if (totalPercentage > 0) {
            const legendItem = document.createElement('div');
            legendItem.setAttribute('class', 'legend-item');
            const name = nonZeroCount > 1 ? cat.plural : cat.singular;
            legendItem.textContent = name;
            legendItem.dataset.full = name;
            legendItem.dataset.short = GRADING_SHORT_LABELS[cat.id] || name;
            legendItem.dataset.share = String(Math.round(totalPercentage * 100) / 100);
            legendItem.dataset.category = cat.id;
            legendItem.style.color = legendColors[cat.id] || colors[0];
            legend.appendChild(legendItem);
        }
    });
    layoutGradeLegend();
    document.fonts?.ready.then(() => layoutGradeLegend()); // label widths change once the font is in
    if (!legend._layoutObserver) {
        legend._layoutObserver = new ResizeObserver(() => layoutGradeLegend());
        legend._layoutObserver.observe(legend);
    }
}

// Short names for when the full ones don't fit under the bar (a phone, a thin share).
const GRADING_SHORT_LABELS = {
    hw: 'HW', project: 'Proj.', casestudy: 'Case', lab: 'Lab', quiz: 'Quiz',
    midterm: 'Mid.', final: 'Final', attendance: 'Att.', other: 'Other'
};

// Each label sits under its share of the bar, centred where it can be. A label near an
// edge slides inward instead of running past the header, and neighbours push apart rather
// than overlap. When the full names can't fit like that, all labels use their short names,
// then every other label drops to a second line. Only if even that is too crowded are the
// thinnest shares' labels left out (their segments' tooltips name them). A percentage too
// wide for its thin segment moves into its label.
function layoutGradeLegend() {
    const bar = document.getElementById('distribution-bar');
    const legend = document.getElementById('distribution-legend');
    const items = [...(legend?.children || [])];
    const width = legend?.clientWidth || 0;
    if (!items.length || !width) return;

    // Percentages first: hidden where the segment is too thin, then shown with the label.
    const tooThin = new Set();
    for (const segment of bar.children) {
        const text = segment.querySelector('.segment-percentage');
        if (!text) continue;
        text.hidden = false;
        if (text.scrollWidth > segment.clientWidth - 4) { text.hidden = true; tooThin.add(segment.dataset.category); }
    }

    const gap = 10;
    let start = 0;
    const spans = items.map(item => {
        const share = parseFloat(item.dataset.share) || 0;
        const span = { item, from: start / 100 * width, to: (start + share) / 100 * width };
        start += share;
        return span;
    });
    // Lays out one line of labels; true when it fits.
    const place = (line, mode) => {
        line.forEach(span => {
            const name = mode === 'full' ? span.item.dataset.full : span.item.dataset.short;
            const percent = tooThin.has(span.item.dataset.category) ? ` ${span.item.dataset.share}%` : '';
            span.item.textContent = name + percent;
            span.item.hidden = false;
            span.w = span.item.offsetWidth;
            span.x = Math.min(Math.max((span.from + span.to) / 2 - span.w / 2, 0), width - span.w);
        });
        for (let i = 1; i < line.length; i++) line[i].x = Math.max(line[i].x, line[i - 1].x + line[i - 1].w + gap);
        for (let i = line.length - 1; i >= 0; i--) {
            const limit = i === line.length - 1 ? width : line[i + 1].x - gap;
            line[i].x = Math.min(line[i].x, limit - line[i].w);
        }
        // Fits when nothing runs off the left and every label still touches its share.
        return line.every(span => span.x >= 0 && span.x < span.to && span.x + span.w > span.from);
    };
    let lines = [spans];
    if (!place(spans, 'full') && !place(spans, 'short')) {
        lines = [spans.filter((_, i) => i % 2 === 0), spans.filter((_, i) => i % 2 === 1)];
        if (!lines.every(line => place(line, 'full') || place(line, 'short'))) {
            // Still crowded: one line, leaving out the thinnest shares' labels until the rest fit.
            lines = [spans.slice()];
            const order = [...spans].sort((a, b) => (a.to - a.from) - (b.to - b.from));
            for (const span of order) {
                span.item.hidden = true;
                lines[0] = lines[0].filter(s => s !== span);
                if (!lines[0].length || place(lines[0], 'short')) break;
            }
        }
    }
    const lineHeight = Math.max(...items.map(item => item.offsetHeight)) + 3;
    lines.forEach((line, row) => line.forEach(span => {
        span.item.style.left = `${Math.round(span.x)}px`;
        span.item.style.top = `${row * lineHeight}px`;
    }));
    legend.style.height = `${lines.length * lineHeight}px`;
}

function updateYear() {
    const yearEl = document.getElementById('currentYear');
    if (yearEl) yearEl.textContent = new Date().getFullYear();
}

// Fills the footer's owner-specific bits from config.js so the
// markup itself stays identical across deployments (only config.js differs).
function applyOwnerBranding() {
    const owner = (window.TEACHING_CONFIG && window.TEACHING_CONFIG.owner) || {};
    const name = document.getElementById('footer-owner');
    if (name && owner.name) name.textContent = owner.name;
    const startYear = document.getElementById('footer-start-year');
    if (startYear && owner.startYear) startYear.textContent = owner.startYear;
    const home = document.getElementById('footer-home');
    if (home && owner.homeUrl) home.href = owner.homeUrl;
}

// Applies the default colour palette from config.js as CSS custom properties.
// Runs before any per-course theming, so a course's own colours still override.
function applyThemeDefaults() {
    const t = (window.TEACHING_CONFIG && window.TEACHING_CONFIG.theme) || {};
    const root = document.documentElement.style;
    const map = {
        '--primary-color': t.primary,
        '--primary-dark': t.primaryDark,
        '--secondary-color': t.secondary,
        '--tertiary-color': t.tertiary,
        '--accent-color': t.accent,
        '--success-color': t.success,
    };
    Object.entries(map).forEach(([prop, val]) => { if (val) root.setProperty(prop, val); });
}

function showImprovedNotification(type, title, message, duration) {
    if (type === 'success' && title === 'Course Loaded') return;
    if (isInitializing || criticalErrorsOnly) {
        if (!(type === 'error' && (title.includes('Critical') || message.includes('Permission denied')))) {
            pendingNotifications.push({ type, title, message, duration });
            return;
        }
    }
    Notify.show(type, title, message, duration);
}

function processPendingNotifications() {
    if (pendingNotifications.length > 0) {
        const unique = {};
        for (const n of pendingNotifications) {
            unique[n.type + n.title] = n;
        }
        Object.values(unique).forEach(n => showImprovedNotification(n.type, n.title, n.message, n.duration));
        pendingNotifications = [];
    }
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
else init();
