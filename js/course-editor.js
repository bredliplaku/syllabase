// Course editor: sign-in, permissions, section forms and saves.
const SUPABASE_URL = window.TEACHING_CONFIG.supabaseUrl;
const SUPABASE_ANON_KEY = window.TEACHING_CONFIG.supabaseAnonKey;
const { createClient } = supabase;
const EMBEDDED_ADMIN_SITE = window.TEACHING_EMBEDDED_ADMIN ? window.TEACHING_SITE : null;
// Syllatest for lecturers (exam/manage/): this editor with only its Exams, Grading and Students
// tabs. Signing in goes through the exam page (exam/?manage), whose Google sign-in hands over.
const SYLLATEST = !!window.TEACHING_SYLLATEST;
const ADMIN_RETURN_URL = EMBEDDED_ADMIN_SITE ? TeachingSites.manageUrl(EMBEDDED_ADMIN_SITE) :
  window.location.origin + window.location.pathname;
// The course to reopen: each lecturer website remembers its own (every site on syllabase.al
// shares this browser's storage, so another lecturer's page would otherwise set it).
const LAST_COURSE_KEY = EMBEDDED_ADMIN_SITE ? `admin_last_course:${EMBEDDED_ADMIN_SITE.id}` : 'admin_last_course';
const AUTH_STORAGE_KEY = `sb-${new URL(SUPABASE_URL).hostname.split('.')[0]}${EMBEDDED_ADMIN_SITE ? '-teaching-' + EMBEDDED_ADMIN_SITE.id : ''}-auth-token`;
// Before createClient, drop only unusable session blobs (corrupt JSON or no refresh_token).
// An expired access_token is normal: the refresh_token renews it.
(function () {
  try {
    const d = JSON.parse(localStorage.getItem(AUTH_STORAGE_KEY));
    if (!d?.access_token || !d?.refresh_token) localStorage.removeItem(AUTH_STORAGE_KEY);
  } catch {
    try { localStorage.removeItem(AUTH_STORAGE_KEY); } catch { }
  }
})();
// A sign-in unused for an hour is gone before the client can restore it (js/session-guard.js).
SessionGuard.dropExpired(AUTH_STORAGE_KEY);
const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: {
    flowType: EMBEDDED_ADMIN_SITE ? 'pkce' : 'implicit', storageKey: AUTH_STORAGE_KEY,
    detectSessionInUrl: true, persistSession: true
  }
});

const S = { course: null, isArchive: false, section: 'info', admin: null, access: null };
const ROW_STORE = Object.create(null);
const COURSE_HEADERS = new Map();
let _sessionHandled = false;

// ── Unsaved-changes tracking ──
// True once the current tab has an unsaved change; reset when a section loads or saves.
let _sectionDirty = false;
let _sectionBaseline = null;
function markDirty() { if (canEditSection(S.section)) _sectionDirty = true; refreshSaveState(); }
// Typing in the section body counts as an edit (delegated, so it survives re-renders).
// Controls inside [data-no-dirty] (searches, switches that save at once) are not drafts.
const isDraftField = el => el.closest && el.closest('#section-body') && !el.closest('[data-no-dirty]');
document.addEventListener('input', e => { if (isDraftField(e.target)) markDirty(); });
document.addEventListener('change', e => { if (isDraftField(e.target)) markDirty(); });

// The tab's Save is greyed out while there is nothing to save, and steps away while the
// toolbar floats (css/editor.css .is-clean). Tabs render it that way; it is checked once
// a frame at most after edits and staged rows, and at once when a tab loads or saves. A
// running save keeps its own Saving… state.
let _saveStateFrame = 0;
// At most five times a second: the check reads every field of the tab (a long question pool
// has thousands), too much for every frame while typing.
function refreshSaveState(now = false) {
  if (now) { clearTimeout(_saveStateFrame); _saveStateFrame = 0; applySaveState(); return; }
  if (_saveStateFrame) return;
  _saveStateFrame = setTimeout(() => {
    _saveStateFrame = 0;
    applySaveState();
  }, 200);
}
function applySaveState() {
  const button = document.getElementById('section-save-btn');
  if (!button || _savePromise || button.querySelector('.fa-spinner')) return;
  const clean = !hasSectionChanges() && !inlinePanelDirty();
  if (_titleDirty === clean) updateDocTitle(!clean);
  if (button.classList.contains('is-clean') === clean && button.disabled === clean) return;
  button.classList.toggle('is-clean', clean);
  button.disabled = clean;
  button.title = clean ? 'Nothing to save' : '';
}

// Compare values and staged row order, not event timing: a field can fire change on blur
// after Ctrl/Cmd+S has already saved its value. Inline drafts have their own snapshot.
function sectionSnapshot() {
  const body = document.getElementById('section-body');
  if (!body || !S.course) return null;
  const fields = [...body.querySelectorAll('input, select, textarea')]
    .filter(el => !el.closest('.inline-edit-panel, [data-no-dirty]'))
    .map(el => [el.id, el.name, el.dataset.metakey || el.dataset.key || el.dataset.donekey || '',
    el.type === 'checkbox' || el.type === 'radio' ? el.checked : el.value]);
  const rows = [...body.querySelectorAll('[data-uid]')]
    .map(el => [el.dataset.uid, ROW_STORE[el.dataset.uid]]);
  return JSON.stringify([S.course, S.isArchive, S.section, fields, rows]);
}

function rememberSavedSection() {
  _sectionBaseline = sectionSnapshot();
  _sectionDirty = false;
  refreshSaveState(true);
}

function hasSectionChanges() {
  // The grading page (js/course-exams.js) takes the tab's place and keeps its own check.
  if (!S.course || !canEditSection(S.section) || !document.getElementById('section-body')) return false;
  return _sectionBaseline === null ? _sectionDirty : sectionSnapshot() !== _sectionBaseline;
}

// Start the save here so repeated clicks/shortcuts share one operation. Navigation waits
// for it, and the section cannot acquire another draft while its saved content reloads.
let _savePromise = null;
function trackSave(save) {
  if (_savePromise) return _savePromise;
  const body = document.getElementById('section-body');
  const wasInert = body?.inert;
  const busy = body?.getAttribute('aria-busy');
  const button = document.getElementById('section-save-btn');
  const buttonHtml = button?.innerHTML, buttonDisabled = button?.disabled;
  if (body) {
    if (body.contains(document.activeElement)) document.activeElement.blur();
    body.inert = true;
    body.setAttribute('aria-busy', 'true');
  }
  const promise = Promise.resolve().then(save).catch(error => {
    toast('Save failed: ' + (error.message || 'Try again.'), 'err');
    return false;
  }).finally(() => {
    if (body?.isConnected) {
      body.inert = wasInert;
      if (busy === null) body.removeAttribute('aria-busy'); else body.setAttribute('aria-busy', busy);
    }
    if (button?.isConnected) { button.innerHTML = buttonHtml; button.disabled = buttonDisabled; }
    if (_savePromise === promise) _savePromise = null;
    refreshSaveState();
  });
  _savePromise = promise;
  return promise;
}
// Anything not saved yet: the tab, its inline editor, Settings, or a dialog (an exam's,
// or one with fields typed in).
function hasUnsavedWork() {
  return hasSectionChanges() || inlinePanelDirty() ||
    (typeof accessSettingsDirty === 'function' && accessSettingsDirty()) ||
    (typeof examDraftOpen === 'function' && examDraftOpen()) ||
    [...document.querySelectorAll('.modal-overlay.open')].some(Dialogs.hasChanges);
}
// Leaving the page can only use the browser's own prompt; in-app switches use confirmLeaveIfDirty.
window.addEventListener('beforeunload', e => {
  if (hasUnsavedWork()) { e.preventDefault(); e.returnValue = ''; }
});

// These checks drive the UI only. Every write is checked again in Supabase; removing
// disabled attributes or changing S in developer tools cannot grant database access.
function isCourseAdmin() { return ['global_admin', 'admin'].includes(S.access?.role); }
// Assignments grant Lecturers and Students access. For Admins, who can edit every
// course, they are only a personal list: the sidebar's "Mine" and the public catalog.
function isAssignedCourse(name, archive) {
  return !!S.access?.assignments?.some(a => a.sheet_name === name && a.is_archive === archive);
}
function hasCourseAccess(name = S.course, archive = S.isArchive) {
  return isCourseAdmin() || isAssignedCourse(name, archive);
}
function canEditSection(id, name = S.course, archive = S.isArchive) {
  return hasCourseAccess(name, archive) && (isCourseAdmin() || S.access?.role === 'lecturer' ||
    (S.access?.role === 'student' && ['modules', 'projects', 'announce', 'exams'].includes(id)));
}
function canArchiveCourse(name = S.course, archive = S.isArchive) {
  return isCourseAdmin() || (!archive && S.access?.role === 'lecturer' && hasCourseAccess(name, archive));
}
function ownsProfessor(key) {
  return isCourseAdmin() || (S.access?.role === 'lecturer' && hasCourseAccess() &&
    !!S.access?.professor_keys?.some(p => p.sheet_name === S.course && p.is_archive === S.isArchive && p.key === key));
}
const PROTECTED_META_KEYS = new Set(['code', 'title', 'year', 'semester', 'level', 'type', 'credits', 'programmes',
  'startdate', 'enddate', 'holidayweeks', 'holiday_startdate', 'holiday_start_date', 'holidaystartdate', 'holiday_start']);
// A metadata key as Supabase compares them: "Header Decoration" is header_decoration.
function metaKeyOf(key) { return String(key || '').trim().toLowerCase().replace(/\s+/g, '_'); }
function canEditMetadata(key) {
  if (!canEditSection('info')) return false;
  if (isCourseAdmin()) return true;
  const k = metaKeyOf(key);
  if (PROTECTED_META_KEYS.has(k)) return false;
  if (k.startsWith('professor')) return /^professor[1-9]\d*(_link|_photo)?$/.test(k) && ownsProfessor(k.replace(/_(link|photo)$/, ''));
  return true;
}
function requirePermission(allowed) {
  if (!allowed) toast('You do not have permission to make this change.', 'err');
  return allowed;
}
async function refreshTeachingAccess() {
  const { data, error } = await sb.rpc('teaching_access');
  if (error) throw error;
  S.access = data;
  S.admin = data;
  renderAccessControls();
  return data;
}
async function saveCourseRows(rows = [], deleteUids = []) {
  try {
    return await sb.rpc('teaching_save_rows', { p_upserts: Array.isArray(rows) ? rows : [rows], p_delete_uids: deleteUids });
  } catch (error) { return { error }; }
}
function lockPermissionArea(el) {
  if (!el) return;
  el.classList.add('permission-locked');
  el.setAttribute('aria-disabled', 'true');
  el.querySelectorAll('input, select, textarea, button').forEach(control => { control.disabled = true; });
  el.querySelectorAll('a, [draggable]').forEach(control => {
    control.setAttribute('tabindex', '-1');
    control.setAttribute('aria-disabled', 'true');
    control.removeAttribute('href');
    control.removeAttribute('onclick');
    control.setAttribute('draggable', 'false');
  });
}
function applySectionPermissions(body) {
  // The same section container is reused when switching tabs.
  body.classList.remove('permission-locked');
  body.removeAttribute('aria-disabled');
  if (!canEditSection(S.section)) {
    lockPermissionArea(body);
    body.insertAdjacentHTML('afterbegin', '<p class="permission-note"><i class="fa-solid fa-lock"></i> View only — your role cannot edit this tab.</p>');
    return;
  }
  if (S.section !== 'info' || isCourseAdmin()) return;
  body.querySelectorAll('.meta-field').forEach(inp => {
    if (!canEditMetadata(inp.dataset.metakey)) lockPermissionArea(inp.closest('.settings-group') || inp.closest('.form-group'));
  });
  body.querySelectorAll('[data-custom-key]').forEach(card => {
    if (!canEditMetadata(card.dataset.customKey)) lockPermissionArea(card);
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// Config
// ─────────────────────────────────────────────────────────────────────────────

// Grading categories, in default display order. `multi` ones have numbered entries (Homework 1, 2, …).
// `legacyKey` reads older un-numbered keys, renamed to `${id}${n}_percentage` on the next save.
const GRADING_CATEGORIES = [
  { id: 'hw', label: 'Homework', icon: 'fa-solid fa-book', multi: true },
  { id: 'project', label: 'Project', icon: 'fa-solid fa-diagram-project', multi: true, legacyKey: 'term_project_percentage' },
  { id: 'casestudy', label: 'Case Study', icon: 'fa-solid fa-magnifying-glass-chart', multi: true },
  { id: 'lab', label: 'Laboratory', icon: 'fa-solid fa-flask', multi: true },
  { id: 'quiz', label: 'Quiz', icon: 'fa-solid fa-question', multi: true },
  { id: 'midterm', label: 'Midterm', icon: 'fa-solid fa-pen-to-square', multi: true, legacyKey: 'midterm_percentage' },
  { id: 'final', label: 'Final', icon: 'fa-solid fa-graduation-cap', multi: false, key: 'final_percentage' },
  { id: 'attendance', label: 'Attendance', icon: 'fa-solid fa-calendar-check', multi: false, key: 'attendance_percentage' },
  { id: 'other', label: 'Other', icon: 'fa-solid fa-ellipsis', multi: true },
];
const GRADING_LEGACY_KEYS = GRADING_CATEGORIES.filter(c => c.legacyKey).map(c => c.legacyKey);
const GRADING_FIXED_KEYS = GRADING_CATEGORIES.filter(c => !c.multi).map(c => c.key);
// The Weights tab's dragged category order, as their ids ("final,midterm,…"); the course
// page shows them in it. No row means the default order above.
const GRADING_ORDER_KEY = 'grading_order';
const GRADING_DEFAULT_ORDER = GRADING_CATEGORIES.map(c => c.id).join(',');

// The categories in a saved order; any it does not list follow in the default order.
function orderedGradingCategories(order) {
  const listed = String(order || '').split(',').map(id => GRADING_CATEGORIES.find(c => c.id === id.trim())).filter(Boolean);
  return [...new Set([...listed, ...GRADING_CATEGORIES])];
}

// The five slots of the theme_colours metadata, in order, and the site-wide defaults used
// when a course sets none (must match js/course-page.js's fallback palette).
const THEME_COLOR_NAMES = ['Primary', 'Secondary', 'Tertiary', 'Accent', 'Success'];
// The colour picker's default palette, from config.js.
const _cfgTheme = (window.TEACHING_CONFIG && window.TEACHING_CONFIG.theme) || {};
const THEME_COLOR_DEFAULTS = [
  _cfgTheme.primary || '#3949ab',
  _cfgTheme.secondary || '#ffa726',
  _cfgTheme.tertiary || '#2196f3',
  _cfgTheme.accent || '#9c27b0',
  _cfgTheme.success || '#43a047',
];

const FA_SEARCH_URL = 'https://fontawesome.com/search?ic=free-collection';

// Existing numbered + legacy entries for a multi category, e.g. quiz1_percentage, quiz2_percentage.
function gradingEntriesFor(cat, metaMap) {
  const re = new RegExp(`^${cat.id}(\\d+)_percentage$`);
  const nums = [];
  for (const k of Object.keys(metaMap)) {
    const m = k.match(re);
    if (m) nums.push(parseInt(m[1], 10));
  }
  nums.sort((a, b) => a - b);
  const entries = nums.map(n => ({ n, key: `${cat.id}${n}_percentage` }));
  if (cat.legacyKey && metaMap[cat.legacyKey]) {
    entries.push({ n: entries.length ? entries[entries.length - 1].n + 1 : 1, key: cat.legacyKey });
  }
  return entries;
}

const STATIC_META_KEYS = new Set([
  'code', 'title', 'year', 'semester', 'level', 'type', 'credits', 'programmes',
  'startdate', 'enddate', 'holidayweeks', 'holiday_startdate',
  'header_decoration', 'theme_colours',
  ...GRADING_FIXED_KEYS, ...GRADING_LEGACY_KEYS, GRADING_ORDER_KEY,
]);

function isDynamicMetaKey(k) {
  return /^professor\d+(_link|_photo)?$/.test(k) ||
    /^timetable\d+_(name|id|height|hidden)$/.test(k) ||
    /^class\d+_id$/.test(k) ||
    /^(hw|project|casestudy|lab|quiz|midterm|other)\d+_percentage$/.test(k);
}
function isKnownMetaKey(k) { return STATIC_META_KEYS.has(k) || isDynamicMetaKey(k); }

const TYPE_NAMES = {
  metadata: 'Metadata', button: 'Link Button', announcement: 'Announcement',
  module: 'Module', material: 'Material', project: 'Project',
  project_file: 'Project File', project_description: 'Project Description',
  project_group: 'Project Group', group_file: 'Group File',
  funfact: 'Fun Fact',
};

// A PigeonFiles submission is a material (or project file) marked in column i, so it saves,
// copies and reorders like a file; its own fields replace the file links.
const PIGEON = 'pigeon';
const PIGEON_ICON = 'fa-solid fa-dove';
const PIGEON_URL = window.TEACHING_CONFIG.pigeonUrl || '';
const PIGEON_LINK_RE = /^https:\/\/(www\.)?pigeonfiles\.com\/u\/[\w-]+\/?$/i; // an upload page's Share link
const isPigeon = row => row?.i === PIGEON && (row.type === 'material' || row.type === 'project_file');
const fieldsFor = row => (isPigeon(row) ? FIELDS.pigeon : FIELDS[row.type]);
// Warns, without blocking, when the pasted link is not an upload page's Share link.
function checkPigeonLink(inp) {
  const warning = inp.closest('.form-group')?.querySelector('.pigeon-link-warning');
  if (warning) warning.hidden = !inp.value.trim() || PIGEON_LINK_RE.test(inp.value.trim());
}

// Every colour choice (a Links tab button, a file's own buttons, an announcement) offers
// the course's five theme colours, then the basic button colours (main.css .btn-blue…),
// and saves the name. Mirrored by js/course-page.js.
const PALETTE = [
  { val: 'primary', lbl: 'Primary', theme: 0 }, { val: 'secondary', lbl: 'Secondary', theme: 1 },
  { val: 'tertiary', lbl: 'Tertiary', theme: 2 }, { val: 'accent', lbl: 'Accent', theme: 3 },
  { val: 'success', lbl: 'Success', theme: 4 },
  { val: 'blue', lbl: 'Blue', hex: '#1e88e5' }, { val: 'red', lbl: 'Red', hex: '#e53935' },
  { val: 'green', lbl: 'Green', hex: '#43a047' }, { val: 'orange', lbl: 'Orange', hex: '#ef6c00' },
  { val: 'purple', lbl: 'Purple', hex: '#7b1fa2' },
];
// A saved colour's palette name. Older forms read too: '' (the course colour), btn-blue,
// var(--secondary-color), and the old announcement colours var(--danger-color) and
// var(--warning-color) as Red and Orange. Anything else ('' returned) is kept as it is
// until changed.
const PALETTE_ALIASES = { danger: 'red', warning: 'orange' };
function paletteKey(value) {
  const v = String(value || '').trim().toLowerCase();
  if (!v) return 'primary';
  const match = v.match(/^(?:btn-|var\(--)?([a-z]+)(?:-color\))?$/)?.[1];
  const key = PALETTE_ALIASES[match] || match;
  return PALETTE.some(c => c.val === key) ? key : '';
}
// The open course's theme colours, as its swatches show them.
function courseThemeHexes() {
  const header = COURSE_HEADERS.get(JSON.stringify([S.course, S.isArchive])) || {};
  const set = String(header.theme_colours || '').split(',').map(normalizeHexColour);
  return THEME_COLOR_DEFAULTS.map((fallback, i) => set[i] || fallback);
}
let _swatchGroups = 0; // each picker is a radio group of its own
function paletteSwatchesHtml(value, id = '') {
  const key = paletteKey(value), theme = courseThemeHexes(), name = `swatch_${++_swatchGroups}`;
  const swatch = c => `<label class="colour-swatch" title="${c.lbl}" style="background:${c.hex || theme[c.theme]}"><input type="radio"
    name="${name}" value="${c.val}" aria-label="${c.lbl}"${c.val === key ? ' checked' : ''}></label>`;
  return `<div class="colour-swatches" role="radiogroup" aria-label="Colour"${id ? ` id="${id}"` : ''}${key ? '' : ` data-keep="${x(value)}"`}>${
    PALETTE.filter(c => !c.hex).map(swatch).join('')}<span class="colour-swatches-gap" aria-hidden="true"></span>${
    PALETTE.filter(c => c.hex).map(swatch).join('')}</div>`;
}
function readPaletteSwatches(group) {
  return group.querySelector('input:checked')?.value ?? group.dataset.keep ?? '';
}

// A file's own buttons (column g): a JSON list of { label, url, color }. Older files hold
// one plain link there, their orange Open button, and keep that form while it is all
// they have. Mirrored by js/course-page.js.
function customButtonsOf(value) {
  const raw = String(value || '').trim();
  if (!raw) return [];
  if (!raw.startsWith('[')) return [{ label: '', url: raw, color: 'orange' }];
  try {
    const list = JSON.parse(raw);
    return Array.isArray(list) ? list.filter(b => b && typeof b === 'object') : [];
  } catch { return []; }
}
function customButtonsValue(list) {
  const kept = list.filter(b => b.url);
  if (!kept.length) return '';
  if (kept.length === 1 && !kept[0].label && kept[0].color === 'orange') return kept[0].url;
  return JSON.stringify(kept.map(({ label, url, color }) => ({ label, url, color })));
}

const FIELDS = {
  button: [
    { col: 'b', label: 'Button Label', fi: 'fa-solid fa-tag' },
    { col: 'c', label: 'Icon', icon: true, fi: 'fa-solid fa-icons' },
    { col: 'd', label: 'Link URL', link: true, fi: 'fa-solid fa-link' },
    { col: 'e', label: 'Button Colour', colour: true, fi: 'fa-solid fa-palette' },
  ],
  announcement: [
    { col: 'e', label: 'Title', fi: 'fa-solid fa-heading' },
    { col: 'f', label: 'Body', ta: true, hint: 'HTML allowed', fi: 'fa-solid fa-align-left' },
    { col: 'd', label: 'Date / Time', dt: true, fi: 'fa-solid fa-calendar' },
    { col: 'b', label: 'Icon', icon: true, fi: 'fa-solid fa-icons' },
    { col: 'c', label: 'Accent Colour', colour: true, fi: 'fa-solid fa-palette' },
    { col: 'g', label: 'Action Links', hint: 'comma-separated URLs', fi: 'fa-solid fa-link' },
    { col: 'h', label: 'Action Icons', faList: true, hint: 'comma-separated Font Awesome classes or <i> tags, one per link', fi: 'fa-solid fa-icons' },
    // Pinned or not (column i) is the pin at the card's right (stateButtonHtml).
  ],
  // Order (column b) comes from dragging, and the state (column f) from the icon at the
  // header's top right (stateButtonHtml).
  module: [
    { col: 'c', label: 'Module Title', fi: 'fa-solid fa-heading' },
    { col: 'd', label: 'Icon', icon: true, fi: 'fa-solid fa-icons' },
    { col: 'e', label: 'Subtitle', fi: 'fa-solid fa-align-left' },
  ],
  material: [
    { col: 'c', label: 'Title', fi: 'fa-solid fa-heading' },
    { col: 'b', label: 'Icon', icon: true, fi: 'fa-solid fa-icons', default: 'fa-regular fa-file-powerpoint' },
    // `fileType` suggests file types as you type and sets the Icon to match (js/suggest.js).
    { col: 'd', label: 'Subtitle', fileType: true, fi: 'fa-solid fa-align-left' },
    { col: 'h', label: 'Link', autofill: true, fi: 'fa-solid fa-wand-magic-sparkles' },
    // `group: 'links'` folds these under a "Links" toggle (buildInlineFieldsHtml).
    { col: 'e', label: 'View Link', link: true, group: 'links', fi: 'fa-regular fa-eye' },
    { col: 'f', label: 'Download Link', link: true, group: 'links', fi: 'fa-solid fa-download' },
    // The file's own buttons, each a label, link and colour (customButtonsOf).
    { col: 'g', label: 'Custom Buttons', buttons: true, hint: 'A button with no label shows Open.', fi: 'fa-solid fa-square-plus' },
  ],
  funfact: [
    { col: 'b', label: 'Fun Fact Text', ta: true, fi: 'fa-solid fa-lightbulb' },
  ],
  project: [
    { col: 'c', label: 'Assignment Title', fi: 'fa-solid fa-heading' },
    { col: 'd', label: 'Icon', icon: true, fi: 'fa-solid fa-icons' },
    { col: 'e', label: 'Subtitle / Deadline', fi: 'fa-regular fa-clock' },
  ],
  project_file: [
    { col: 'c', label: 'Title', fi: 'fa-solid fa-heading' },
    { col: 'b', label: 'Icon', icon: true, fi: 'fa-solid fa-icons' },
    { col: 'd', label: 'Subtitle', fileType: true, fi: 'fa-solid fa-align-left' },
    { col: 'h', label: 'Link', autofill: true, fi: 'fa-solid fa-wand-magic-sparkles' },
    { col: 'e', label: 'View Link', link: true, group: 'links', fi: 'fa-regular fa-eye' },
    { col: 'f', label: 'Download Link', link: true, group: 'links', fi: 'fa-solid fa-download' },
    { col: 'g', label: 'Custom Buttons', buttons: true, hint: 'A button with no label shows Open.', fi: 'fa-solid fa-square-plus' },
  ],
  project_description: [
    { col: 'b', label: 'Description', ta: true, fi: 'fa-solid fa-align-left' },
  ],
  project_group: 'dynamic', // handled inline via buildInlineGroupFieldsHtml/commitInlineGroupFields
  group_file: [
    { col: 'c', label: 'Title', fi: 'fa-solid fa-heading' },
    { col: 'b', label: 'Icon', icon: true, fi: 'fa-solid fa-icons' },
    { col: 'd', label: 'Subtitle', fileType: true, fi: 'fa-solid fa-align-left' },
    { col: 'e', label: 'View Link', link: true, fi: 'fa-regular fa-eye' },
    { col: 'f', label: 'Download Link', link: true, fi: 'fa-solid fa-download' },
    { col: 'g', label: 'Open Link', link: true, fi: 'fa-solid fa-arrow-up-right-from-square' },
  ],
  // A PigeonFiles submission card: a material or project file marked PIGEON in column i (see isPigeon).
  pigeon: [
    { col: 'c', label: 'Title', placeholder: 'Homework 1 submission', fi: 'fa-solid fa-heading' },
    { col: 'b', label: 'Icon', icon: true, fi: 'fa-solid fa-icons', default: PIGEON_ICON },
    { col: 'd', label: 'Subtitle', fi: 'fa-solid fa-align-left' },
    { col: 'e', label: 'PigeonFiles Share Link', link: true, pigeon: true, fi: 'fa-solid fa-link' },
    { col: 'f', label: 'File Name Format', placeholder: 'StudentID_Surname_HW1.pdf', fi: 'fa-regular fa-file' },
    { col: 'j', label: 'Accepted File Types', placeholder: 'PDF, DOCX (empty for all files)', fi: 'fa-solid fa-filter' },
    { col: 'g', label: 'Max File Size', placeholder: '10 MB', fi: 'fa-solid fa-weight-hanging' },
    { col: 'h', label: 'Deadline', dt: true, fi: 'fa-regular fa-clock' },
  ],
};

// Each assessment's weight in the final grade ('grading' in code and data). Called Weights so
// it isn't taken for grading exams, which the Exams tab does. In the editor it is a part of the
// Info tab; Syllatest, which has no Info tab, keeps it as a tab of its own.
const GRADING_SECTION = { id: 'grading', label: 'Weights', icon: 'fa-solid fa-chart-simple', types: ['metadata'] };
const SECTIONS = (SYLLATEST ? [
  { id: 'exams', label: 'Exams', icon: 'fa-solid fa-file-pen', types: [] },
  { id: 'students', label: 'Students', icon: 'fa-solid fa-users', types: [] },
  GRADING_SECTION,
] : [
  { id: 'modules', label: 'Modules', icon: 'fa-solid fa-layer-group', types: ['module', 'material', 'funfact'], hier: true },
  { id: 'announce', label: 'Announcements', icon: 'fa-solid fa-bullhorn', types: ['announcement'] },
  // Exams and Students live in the private exam tables (js/course-exams.js), not course_rows.
  { id: 'exams', label: 'Exams', icon: 'fa-solid fa-file-pen', types: [] },
  { id: 'projects', label: 'Assignments', icon: 'fa-solid fa-diagram-project', types: ['project', 'project_file', 'project_description', 'project_group', 'group_file'], proj: true },
  { id: 'students', label: 'Students', icon: 'fa-solid fa-users', types: [] },
  { id: 'links', label: 'Links', icon: 'fa-solid fa-link', types: ['button'] },
  { id: 'info', label: 'Info', icon: 'fa-solid fa-circle-info', types: ['metadata'] },
]);
// Where the weights are edited, for the texts that point there.
const WEIGHTS_PLACE = SYLLATEST ? 'the Weights tab' : 'Info';

// A row_index band per section, so the public page's row_index order never mixes two
// sections' rows. Metadata is read by key, so it needs none.
const SECTION_ROW_BASE = { modules: 100000, projects: 200000, announce: 300000, links: 400000 };

// ─────────────────────────────────────────────────────────────────────────────
// Auth
// ─────────────────────────────────────────────────────────────────────────────

// A stored session with both tokens. getSession() can still come back empty while its
// token refresh is in flight, which must not flash the login screen.
function hasStoredSession() {
  try {
    const d = JSON.parse(localStorage.getItem(AUTH_STORAGE_KEY));
    return !!(d?.access_token && d?.refresh_token);
  } catch { }
  return false;
}

// How long to wait for that refresh: a few round trips on this connection, or a flat
// default without the Network Information API (Safari, Firefox).
function estimateAuthTimeoutMs() {
  if (navigator.onLine === false) return 0; // no network at all — no point waiting
  const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
  if (conn) {
    if (typeof conn.rtt === 'number' && conn.rtt > 0) {
      return Math.min(6000, Math.max(1200, conn.rtt * 6));
    }
    const byEffectiveType = { 'slow-2g': 6000, '2g': 5000, '3g': 3000, '4g': 1500 };
    if (conn.effectiveType && byEffectiveType[conn.effectiveType] != null) {
      return byEffectiveType[conn.effectiveType];
    }
  }
  return 3000;
}

// Race getSession() against a timeout so a slow refresh never leaves a blank screen. The
// timeout only shows the login screen; the session stays, and signs in if it resolves. Once a
// session is being opened (handleSession) it is over, whichever of the two below found it.
let _authTimeout = null;
(async () => {
  let didTimeout = false;
  _authTimeout = setTimeout(() => {
    didTimeout = true;
    if (!_sessionHandled) showScreen('login');
  }, estimateAuthTimeoutMs());

  try {
    const { data: { session }, error } = await sb.auth.getSession();
    if (error) throw error;
    if (session && !_sessionHandled) {
      _sessionHandled = true;
      promoteToFullSkeleton();
      await handleSession(session);
    } else if (!session && !hasStoredSession() && !_sessionHandled && !didTimeout) {
      // Nothing to restore at all — genuinely logged out, safe to show login right away.
      clearTimeout(_authTimeout);
      showScreen('login');
    }
    // Empty despite a stored session: keep the panel's skeleton and let onAuthStateChange
    // decide, with the timeout as the fallback.
  } catch {
    if (!hasStoredSession() && !_sessionHandled) {
      clearTimeout(_authTimeout);
      showScreen('login');
    }
  }
})();

sb.auth.onAuthStateChange(async (event, session) => {
  if (event === 'SIGNED_OUT') { _sessionHandled = false; showScreen('login'); return; }
  if ((event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED') && session && !_sessionHandled) {
    _sessionHandled = true;
    promoteToFullSkeleton();
    await handleSession(session);
  }
});

async function signIn() {
  if (SYLLATEST) { location.href = new URL('../?manage', location.href).href; return; }
  const btn = document.getElementById('signin-btn');
  const origHTML = btn.innerHTML;
  btn.disabled = true; btn.innerHTML = '<span class="google-icon signin-spinner" aria-hidden="true"><i class="fa-solid fa-spinner fa-spin"></i></span>Signing in...';
  try {
    // Google always asks which account, so each website can use a different one.
    const { error } = await sb.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: ADMIN_RETURN_URL, queryParams: { prompt: 'select_account' } }
    });
    if (error) throw error;
  } catch (error) {
    toast('Sign-in failed: ' + error.message, 'err'); btn.disabled = false; btn.innerHTML = origHTML;
  }
}

async function signOut(force = false) {
  if (!force && !(await confirmLeaveIfDirty())) return;
  _sessionHandled = false;
  // Stop One Tap from silently re-selecting the same Google account the moment the
  // login screen reappears — without this, signing out becomes an instant re-login loop.
  try { google.accounts.id.disableAutoSelect(); } catch { }
  // This website only: the default ('global') would also end the same account's sign-ins on
  // other websites and devices.
  await sb.auth.signOut({ scope: 'local' });
  S.admin = null; S.access = null; S.course = null;
  _sectionDirty = false;
  closeInlineEdit(true);
  clearMain();
  renderAccessControls();
  window.history.replaceState(history.state, '', ADMIN_RETURN_URL);
}

// ─────────────────────────────────────────────────────────────────────────────
// Google One Tap: a browser prompt (FedCM) with no redirect; Supabase verifies the ID token.
// The Sign in button's redirect is the fallback when One Tap can't show.
// Nonce: Google puts its SHA-256 hash in the token; Supabase gets the raw nonce to check it.
// ─────────────────────────────────────────────────────────────────────────────

const GOOGLE_CLIENT_ID = window.TEACHING_CONFIG.googleClientId;
let _oneTapNonce = null;
let _oneTapInited = false;
let _oneTapWanted = false; // login screen showed before the GIS script finished loading

window._gsiOnLoad = () => { if (_oneTapWanted) showOneTap(); };

async function initOneTap() {
  if (EMBEDDED_ADMIN_SITE) return false;
  if (_oneTapInited) return true;
  if (!window.google?.accounts?.id || !window.crypto?.subtle) return false;

  const raw = crypto.getRandomValues(new Uint8Array(32));
  _oneTapNonce = btoa(String.fromCharCode(...raw)).replace(/[+/=]/g, '');
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(_oneTapNonce));
  const hashedNonce = Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, '0')).join('');

  google.accounts.id.initialize({
    client_id: GOOGLE_CLIENT_ID,
    callback: onOneTapCredential,
    nonce: hashedNonce,
    context: 'signin',
    auto_select: false,         // a click to sign in, so an expired sign-in stays signed out
    itp_support: true,          // Safari/ITP-friendly UX
    use_fedcm_for_prompt: true  // browser-native FedCM prompt — the non-popup path Chrome mandates
  });
  _oneTapInited = true;
  return true;
}

async function showOneTap() {
  // Lecturer websites use Supabase OAuth and its redirect allowlist. The homepage is
  // for browsing courses, so the prompt appears only on ?manage.
  if (EMBEDDED_ADMIN_SITE || !new URLSearchParams(location.search).has('manage')) return;
  _oneTapWanted = false;
  if (!(await initOneTap())) { _oneTapWanted = true; return; } // GIS not ready yet; retried from _gsiOnLoad
  google.accounts.id.prompt();
}

function cancelOneTap() {
  // Close any prompt still on screen once we leave the login screen.
  if (_oneTapInited) { try { google.accounts.id.cancel(); } catch { } }
}

async function onOneTapCredential(resp) {
  if (EMBEDDED_ADMIN_SITE) return;
  const btn = document.getElementById('signin-btn');
  const origHTML = btn.innerHTML;
  btn.disabled = true; btn.innerHTML = '<span class="google-icon signin-spinner" aria-hidden="true"><i class="fa-solid fa-spinner fa-spin"></i></span>Signing in...';
  const { error } = await sb.auth.signInWithIdToken({
    provider: 'google',
    token: resp.credential,
    nonce: _oneTapNonce
  });
  if (error) {
    toast('Sign-in failed: ' + error.message, 'err');
    btn.disabled = false; btn.innerHTML = origHTML;
  }
  // On success onAuthStateChange fires SIGNED_IN → handleSession() routes into the app.
}

// ─────────────────────────────────────────────────────────────────────────────
// Sign-out after an hour without use in any of this sign-in's tabs, never with unsaved work
// (js/session-guard.js). It runs while signed in (see showScreen).
// ─────────────────────────────────────────────────────────────────────────────

const sessionWatch = SessionGuard.watch({
  storageKey: AUTH_STORAGE_KEY,
  hasUnsavedWork,
  onExpire: async () => {
    await signOut(true); // nothing unsaved: the watch checked
  }
});

async function handleSession(session) {
  clearTimeout(_authTimeout);
  let admin;
  try {
    // Start the sidebar query now, alongside the identity lookup; they're independent.
    prefetchSidebar();
    const result = await Promise.race([
      sb.rpc('teaching_access'),
      new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 20000))
    ]);
    if (result.error) throw result.error;
    admin = result.data;
  } catch (error) {
    // A cold start or network issue: the session is still fine, so keep it and offer Try again.
    _sessionHandled = false;
    hideLoading();
    showErrorScreen(['PGRST202', '42883'].includes(error.code)
      ? 'Could not load your course access. Please try again later.'
      : 'Could not load your courses. Check your connection.', { retry: true });
    return;
  }
  if (!admin) {
    S.access = null;
    showErrorScreen(SYLLATEST
      ? `Managing exams is only for lecturers: ${session.user.email || 'this account'} has no access to it. Students take their exams on Syllatest.`
      : (session.user.email || 'Your account') + ' has not been granted teaching access.');
    return;
  }
  S.admin = admin;
  S.access = admin;
  // Use this sign-in's Google profile photo as a fallback.
  const meta = session.user.user_metadata || {};
  S.sessionPhoto = [meta.avatar_url, meta.picture].find(url => /^https:\/\//.test(url || '')) || '';
  renderTopUser();
  renderAccessControls();
  if (EMBEDDED_ADMIN_SITE || window.location.href.includes('#')) window.history.replaceState(history.state, '', ADMIN_RETURN_URL);
  showScreen('admin');
  // The skeleton stays over the panel until its course list and last course are in place.
  try {
    await loadSidebar();
    reopenLastCourse();
  } finally {
    hideLoading();
  }
}

// Opens the course that was open last time in this browser, if it still exists here.
function reopenLastCourse() {
  if (S.course || S.section === 'access') return;
  let last = null;
  try { last = JSON.parse(localStorage.getItem(LAST_COURSE_KEY) || 'null'); } catch { }
  if (!Array.isArray(last) || !COURSE_HEADERS.has(JSON.stringify([last[0], !!last[1]]))) return;
  const [name, isArchive] = [last[0], !!last[1]];
  const button = [...document.querySelectorAll('.course-btn')]
    .find(b => b.dataset.sheet === name && b.dataset.archive === String(isArchive));
  selectCourse(name, isArchive, button || null);
}

// The signed-in person's shown name (display name, else Google name) and photo.
function renderTopUser() {
  const me = S.access || {};
  const name = me.display_name || me.name || me.email || '';
  document.getElementById('top-user').innerHTML = userAvatar(name, me.photo || S.sessionPhoto) + `<span>${x(name)}</span>`;
}

// Google profile photo over the person's initials. The initials stay visible if the
// photo is missing or fails to load; no-referrer avoids Google's hotlink refusals.
function userAvatar(name, photo, className = 'user-avatar') {
  if (photo && window.TEACHING_PHOTO) photo = window.TEACHING_PHOTO(photo); // EPOKA's pictures through the proxy
  const initials = String(name || '').split(/[\s@._-]+/).filter(Boolean)
    .slice(0, 2).map(part => part[0]).join('').toLocaleUpperCase();
  return `<span class="${className}" aria-hidden="true">${x(initials)}${photo ?
    `<img src="${x(photo)}" alt="" referrerpolicy="no-referrer" loading="lazy" onerror="this.remove()">` : ''}</span>`;
}

// The loading skeletons (js/skeleton.js shows one before the first paint): #boot-skeleton
// in the sign-in page's shape, #app-loading in the panel's. Each fades out when its
// screen is ready.
function fadeSkeleton(id) {
  const el = document.getElementById(id);
  if (!el || el.classList.contains('skeleton-done')) return;
  el.classList.add('skeleton-done');
  clearTimeout(el._skeletonTimer);
  el._skeletonTimer = setTimeout(() => { el.style.display = 'none'; }, 400);
}

function hideBootSkeleton() {
  fadeSkeleton('boot-skeleton');
}

// A session after all (a sign-in has just completed): the panel's shape instead.
function promoteToFullSkeleton() {
  hideBootSkeleton();
  const el = document.getElementById('app-loading');
  clearTimeout(el._skeletonTimer);
  el.classList.remove('skeleton-done');
  el.style.display = 'flex';
}

function hideLoading() {
  fadeSkeleton('app-loading');
}

// The browser tab names the open course and its tab ("CE 213 Exams"), so several editors
// side by side can be told apart; a dot leads it while the tab has unsaved changes. With no
// course open, the page's own title.
let _titleBase = null, _titleSet = '', _titleDirty = false;
function updateDocTitle(dirty = _titleDirty) {
  _titleDirty = dirty;
  if (_titleBase === null || document.title !== _titleSet) _titleBase = document.title;
  const open = S.course && document.getElementById('admin-app').style.display === 'flex';
  const head = open && COURSE_HEADERS.get(JSON.stringify([S.course, S.isArchive]));
  const tab = open && SECTIONS.find(s => s.id === S.section);
  const name = open ? [head?.code || courseNameBase(S.course).replace(/_/g, ' '), tab?.label].filter(Boolean).join(' ') : '';
  _titleSet = name ? `${dirty ? '● ' : ''}${name}` : _titleBase;
  document.title = _titleSet;
}

// Signed in, but the panel can't open: no access (the card's own title), or it could not load.
function showErrorScreen(message, { retry = false } = {}) {
  const card = document.querySelector('#error-screen .error-card'), title = card.querySelector('h2');
  card.dataset.title ??= title.textContent;
  title.textContent = retry ? 'Could Not Load' : card.dataset.title;
  document.getElementById('error-msg').textContent = message;
  document.getElementById('error-retry').hidden = !retry;
  const student = card.querySelector('.error-student-link'); // Syllatest's (js/manage-loader.js)
  if (student) student.hidden = retry;
  showScreen('error');
}

function showScreen(w) {
  hideBootSkeleton();
  document.getElementById('login-screen').style.display = w === 'login' ? 'flex' : 'none';
  document.getElementById('error-screen').style.display = w === 'error' ? 'flex' : 'none';
  document.getElementById('admin-app').style.display = w === 'admin' ? 'flex' : 'none';
  updateDocTitle();
  // The sign-in card carries its own back link, so the footer's would be a duplicate.
  document.getElementById('footer-back').style.display = w === 'login' ? 'none' : '';
  if (w !== 'admin') { hideLoading(); applyCourseTheme(''); } // reset brand colour off any course
  if (w === 'admin' || w === 'error') sessionWatch.start(); else sessionWatch.stop();
  if (w === 'admin') applyArchiveGroupState();
  if (w === 'login') { showOneTap(); window.showCourseFinder?.(); } else cancelOneTap();
}

// ─────────────────────────────────────────────────────────────────────────────
// Sidebar
// ─────────────────────────────────────────────────────────────────────────────

// Only matters on mobile, where the sidebar is a drawer opened by the floating button.
function toggleSidebar() {
  const sidebar = document.getElementById('sidebar');
  if (window.innerWidth <= 768) {
    const open = sidebar.classList.toggle('mobile-open');
    document.getElementById('sidebar-backdrop').classList.toggle('active', open);
    document.getElementById('sidebar-fab').classList.toggle('active', open);
  } else setDesktopSidebar(sidebar.classList.contains('desktop-hidden'));
}

// The docked sidebar on desktop; the classes do nothing on phones.
function setDesktopSidebar(open) {
  document.getElementById('sidebar').classList.toggle('desktop-hidden', !open);
  document.getElementById('admin-app').classList.toggle('sidebar-desktop-hidden', !open);
}

// Archive-group expand/collapse persists across visits.
function toggleArchiveGroup() {
  const body = document.getElementById('sb-archive');
  const btn = document.getElementById('sb-archive-toggle');
  const expanded = body.classList.toggle('sb-archive-collapsed') === false;
  btn.classList.toggle('expanded', expanded);
  try { localStorage.setItem('admin_archive_expanded', expanded ? '1' : '0'); } catch { }
}

function applyArchiveGroupState() {
  let expanded = false;
  try { expanded = localStorage.getItem('admin_archive_expanded') === '1'; } catch { }
  document.getElementById('sb-archive').classList.toggle('sb-archive-collapsed', !expanded);
  document.getElementById('sb-archive-toggle').classList.toggle('expanded', expanded);
}

let _sidebarPrefetch = null;
function prefetchSidebar() {
  // Supabase queries only start when awaited; .then() starts this one now.
  _sidebarPrefetch = sb.from('course_rows')
    .select('sheet_name, is_archive, b, c')
    .eq('type', 'metadata').order('sheet_name')
    .then(r => r);
  return _sidebarPrefetch;
}

async function loadSidebar() {
  const lecturers = loadCourseLecturers().catch(() => { });
  const programmes = loadProgrammes();
  const { data, error } = await (_sidebarPrefetch || prefetchSidebar());
  await Promise.all([lecturers, programmes]);
  _sidebarPrefetch = null;
  if (error) {
    // A list already there stays; with none yet, its place says so.
    if (COURSE_HEADERS.size) toast('Could not refresh the courses: ' + error.message, 'err');
    else document.getElementById('sb-active').innerHTML = `<div class="sb-empty sb-failed">Could not load the courses.
      <button type="button" class="sb-retry" onclick="reloadSidebar(this)">Try again</button></div>`;
    return;
  }
  const map = {};
  for (const r of (data || [])) {
    const isArch = r.is_archive === true || r.is_archive === 'true' || r.is_archive === 1 || r.is_archive === '1';
    if (!hasCourseAccess(r.sheet_name, isArch)) continue;
    const k = r.sheet_name + '|' + String(isArch);
    if (!map[k]) map[k] = { sheet_name: r.sheet_name, is_archive: isArch };
    const bKey = String(r.b || '').trim().toLowerCase();
    if (!bKey || bKey === 'sheet_name' || bKey === 'is_archive') continue;
    map[k][bKey] = String(r.c || '').trim();
    if (bKey === 'header_decoration') map[k].icon = map[k][bKey];
  }
  COURSE_HEADERS.clear();
  for (const course of Object.values(map)) {
    COURSE_HEADERS.set(JSON.stringify([course.sheet_name, course.is_archive]), course);
  }
  renderSidebar();
}

async function reloadSidebar(button) {
  button.disabled = true;
  await loadSidebar();
  reopenLastCourse();
}

// Admins with their own courses choose between those and every course. Without
// any assigned, "Mine" would be empty, so the sidebar lists every course as before.
function sidebarScope() {
  if (!isCourseAdmin() || !S.access?.assignments?.length) return null;
  try { return localStorage.getItem('admin_sidebar_scope') === 'all' ? 'all' : 'mine'; } catch { return 'mine'; }
}

function setSidebarScope(scope) {
  try { localStorage.setItem('admin_sidebar_scope', scope); } catch { }
  renderSidebar();
}

// Lecturers assigned to each course, keyed like COURSE_HEADERS. Filled from the public
// teaching_lecturers list; empty when the service is unavailable.
const COURSE_LECTURERS = new Map();
async function loadCourseLecturers() {
  const { data, error } = await sb.rpc('teaching_lecturers', {});
  if (error || !Array.isArray(data)) return;
  COURSE_LECTURERS.clear();
  for (const row of data) {
    const key = JSON.stringify([row.sheet_name, !!row.is_archive]);
    if (!COURSE_LECTURERS.has(key)) COURSE_LECTURERS.set(key, []);
    COURSE_LECTURERS.get(key).push(row);
  }
  for (const list of COURSE_LECTURERS.values()) list.sort((a, b) => TeachingSites.compareLecturers(a.name, b.name));
}
const courseLecturerNames = c => (COURSE_LECTURERS.get(JSON.stringify([c.sheet_name, c.is_archive])) || []).map(l => l.name);

// ── Study programmes ──
// [{ id, code, name, archived }], A–Z by code (TeachingSites.programmes). Empty until the
// database has them (supabase/teaching/programmes.sql), which hides every programme
// control; Settings → Programmes appears once the table exists (PROGRAMMES_READY). A
// course lists its programme ids in its 'programmes' metadata ("5,12").
let PROGRAMMES = [];
let PROGRAMMES_READY = false;
async function loadProgrammes(refresh = false) {
  const list = await TeachingSites.programmes(refresh);
  PROGRAMMES_READY = Array.isArray(list);
  PROGRAMMES = list || [];
  return PROGRAMMES;
}
const programmesOf = course => TeachingSites.courseProgrammes(course?.programmes, PROGRAMMES);
const programmeTitle = p => TeachingSites.programmeLabel(p) + (p.archived ? ' (archived)' : '');

// A course's Programmes field: the chosen ones as chips (the code; the full name shows on
// hover), A–Z, each with a remove button, and beside them a list to add another. The ids
// live in a hidden input (data-metakey on the Info tab), which notices changes as any
// field does. Archived programmes are offered only while chosen. '' until programmes exist.
function programmesFieldHtml(id, value, { metaField = false, required = false } = {}) {
  if (!PROGRAMMES.length) return '';
  const chosen = TeachingSites.programmeIds(value);
  return `<div class="form-group programmes-field" data-programmes-field>
    <label class="form-label" for="${id}-add">Programmes${required ? ' <span class="nc-required" aria-hidden="true">*</span>' : ''}</label>
    <input type="hidden" id="${id}"${metaField ? ' class="meta-field" data-metakey="programmes"' : ''} value="${x(chosen.join(','))}">
    <div class="programme-chips"></div>
    <select id="${id}-add" class="programme-add" data-no-dirty data-empty="No programme matches">${programmeOptionsHtml(chosen)}</select>
  </div>`;
}
function programmeOptionsHtml(chosen) {
  return '<option value="">Search programmes to add…</option>' + PROGRAMMES.filter(p => !p.archived || chosen.includes(p.id))
    .map(p => `<option value="${p.id}" data-code="${x(p.code)}"${chosen.includes(p.id) ? ' disabled' : ''}>${x(programmeTitle(p))}</option>`).join('');
}
// Renders the chips, and makes the list beside them a search box (enhanceSearchSelect)
// the first time.
function renderProgrammeChips(field) {
  const input = field.querySelector('input[type="hidden"]');
  const chosen = TeachingSites.courseProgrammes(input.value, PROGRAMMES);
  field.querySelector('.programme-chips').innerHTML = chosen.length ? chosen.map(p =>
    `<span class="programme-chip" title="${x(programmeTitle(p))}"><strong>${x(p.code)}</strong>
      <button type="button" class="programme-chip-remove" data-programme="${p.id}" aria-label="Remove ${x(p.code)}" title="Remove ${x(p.code)}"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button></span>`).join('')
    : '<span class="programme-chips-empty">No programme yet</span>';
  const select = field.querySelector('select');
  select.innerHTML = programmeOptionsHtml(chosen.map(p => p.id));
  enhanceSearchSelect(select);
  const search = field.querySelector('.combo-input');
  if (search) search.value = '';
}

// Searchable selects, as in Stando: a search box over the list. Typing narrows it to the
// best matches (matchTier); arrows, Enter and the pointer choose. An option's data-code
// shows in bold. The <select> stays underneath and holds the value, so code reads it and
// hears its 'change' as before. The list opens over the page (a dialog too) and leaves
// the page when it closes.
let _comboCount = 0;
function enhanceSearchSelect(select) {
  if (!select || select.dataset.combo) return;
  select.dataset.combo = 'on';
  const id = select.id || `combo-${++_comboCount}`;
  const wrapper = document.createElement('div');
  wrapper.className = 'combo';
  wrapper.dataset.noDirty = ''; // searching is not an edit
  select.before(wrapper);
  wrapper.appendChild(select);
  select.classList.add('combo-native');
  select.tabIndex = -1;
  select.setAttribute('aria-hidden', 'true');

  const input = document.createElement('input');
  input.type = 'text';
  input.id = `${id}-search`;
  input.className = 'combo-input';
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.disabled = select.disabled;
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-expanded', 'false');
  input.setAttribute('aria-controls', `${id}-options`);
  input.placeholder = select.options[0]?.value === '' ? select.options[0].textContent : '';
  const label = select.id && document.querySelector(`label[for="${CSS.escape(select.id)}"]`);
  if (label) label.htmlFor = input.id;
  wrapper.prepend(input);
  wrapper.insertAdjacentHTML('beforeend', '<i class="fa-solid fa-chevron-down combo-chevron" aria-hidden="true"></i>');
  select.focus = options => input.focus(options); // a validation error focuses the search box

  const list = document.createElement('ul');
  list.className = 'combo-list';
  list.id = `${id}-options`;
  list.setAttribute('role', 'listbox');
  let matches = [], active = -1, isOpen = false;

  const choices = () => [...select.options].filter(option => option.value && !option.disabled);
  const selectedLabel = () => (select.value ? select.selectedOptions[0]?.textContent || '' : '');
  const showSelected = () => { input.value = selectedLabel(); };
  showSelected();
  const optionHtml = option => {
    const text = option.textContent, code = option.dataset.code;
    return code && text.startsWith(code) ? `<strong>${x(code)}</strong>${x(text.slice(code.length))}` : x(text);
  };

  // How well an option answers the search, 4 to 0; only the best tier shows, so "BA CE"
  // lists BA CE, not everything with "ba" and "ce" in it: 4 its code is the search;
  // 3 its label starts with it; 2 every word starts one of its words; 1 every word
  // appears anywhere.
  const fold = text => String(text || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  const wordsOf = text => fold(text).split(/[^a-z0-9]+/).filter(Boolean);
  const matchTier = (option, query, words) => {
    if (fold(option.dataset.code) === query) return 4;
    const text = fold(option.textContent);
    if (text.startsWith(query)) return 3;
    const own = wordsOf(option.textContent);
    if (words.every(word => own.some(part => part.startsWith(word)))) return 2;
    return words.every(word => text.includes(word)) ? 1 : 0;
  };

  const place = () => {
    const rect = input.getBoundingClientRect();
    const below = window.innerHeight - rect.bottom - 12, above = rect.top - 12;
    const up = below < 180 && above > below;
    list.style.left = `${rect.left}px`;
    list.style.width = `${rect.width}px`;
    list.style.maxHeight = `${Math.max(120, Math.min(280, up ? above : below))}px`;
    list.style.top = up ? '' : `${rect.bottom + 4}px`;
    list.style.bottom = up ? `${window.innerHeight - rect.top + 4}px` : '';
  };
  const items = () => list.querySelectorAll('[role="option"]');
  const setActive = (index, scroll = true) => {
    active = index;
    items().forEach((item, i) => item.classList.toggle('is-active', i === index));
    const item = items()[index];
    if (item) {
      input.setAttribute('aria-activedescendant', item.id);
      if (scroll) item.scrollIntoView({ block: 'nearest' });
    } else input.removeAttribute('aria-activedescendant');
  };
  const render = text => {
    const query = fold(text);
    const words = query.split(/[^a-z0-9]+/).filter(Boolean);
    if (!words.length) matches = choices();
    else {
      const tiers = choices().map(option => [option, matchTier(option, query, words)]);
      const best = Math.max(0, ...tiers.map(([, tier]) => tier));
      matches = best ? tiers.filter(([, tier]) => tier === best).map(([option]) => option) : [];
    }
    list.innerHTML = matches.length
      ? matches.map((option, i) => `<li role="option" id="${id}-option-${i}" data-index="${i}" class="combo-option" aria-selected="false">${optionHtml(option)}</li>`).join('')
      : `<li class="combo-empty">${x(select.dataset.empty || 'No matches')}</li>`;
    setActive(matches.length ? 0 : -1);
  };
  const open = (query = '') => {
    if (!isOpen) {
      isOpen = true;
      document.body.appendChild(list);
      input.setAttribute('aria-expanded', 'true');
      wrapper.classList.add('is-open');
      window.addEventListener('scroll', place, true);
      window.addEventListener('resize', place);
    }
    render(query);
    place();
  };
  const close = () => {
    if (!isOpen) return;
    isOpen = false;
    list.remove();
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
    wrapper.classList.remove('is-open');
    window.removeEventListener('scroll', place, true);
    window.removeEventListener('resize', place);
  };
  const choose = option => {
    const changed = select.value !== (option?.value || '');
    select.value = option?.value || '';
    showSelected();
    close();
    if (changed) select.dispatchEvent(new Event('change', { bubbles: true }));
  };

  input.addEventListener('focus', () => { input.select(); open(); });
  input.addEventListener('click', () => { if (!isOpen) open(); });
  input.addEventListener('input', () => open(input.value));
  input.addEventListener('keydown', event => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!isOpen) { open(); return; }
      if (matches.length) setActive((active + (event.key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length);
    } else if (event.key === 'Enter') {
      event.preventDefault(); // never submits the form
      event.stopPropagation();
      if (isOpen && matches[active]) choose(matches[active]);
    } else if (event.key === 'Escape' && isOpen) {
      event.preventDefault();
      event.stopPropagation(); // closes the list, not the dialog
      showSelected();
      close();
    } else if (event.key === 'Tab') close();
  });
  input.addEventListener('blur', () => setTimeout(() => {
    if (document.activeElement === input) return;
    showSelected();
    close();
  }, 120));
  list.addEventListener('pointerdown', event => event.preventDefault()); // keeps focus in the box
  list.addEventListener('pointermove', event => {
    const item = event.target.closest('[role="option"]');
    if (item && Number(item.dataset.index) !== active) setActive(Number(item.dataset.index), false);
  });
  list.addEventListener('click', event => {
    const item = event.target.closest('[role="option"]');
    if (item) choose(matches[Number(item.dataset.index)]);
  });
  wrapper.querySelector('.combo-chevron').addEventListener('pointerdown', event => {
    event.preventDefault();
    if (input.disabled) return;
    if (isOpen) close(); else input.focus();
  });
  select.addEventListener('change', showSelected);
  // A select disabled later (a locked tab) disables its search box too.
  new MutationObserver(() => { input.disabled = select.disabled; if (select.disabled) close(); })
    .observe(select, { attributes: true, attributeFilter: ['disabled'] });
}
// Adding and removing, delegated so every Programmes field on the page works.
function setProgrammeField(field, ids) {
  const input = field.querySelector('input[type="hidden"]');
  input.value = [...new Set(ids)].join(',');
  input.dispatchEvent(new Event('input', { bubbles: true }));
  renderProgrammeChips(field);
}
document.addEventListener('change', e => {
  const select = e.target.closest?.('[data-programmes-field] select.programme-add');
  if (!select || !select.value) return;
  const field = select.closest('[data-programmes-field]');
  setProgrammeField(field, [...TeachingSites.programmeIds(field.querySelector('input[type="hidden"]').value), Number(select.value)]);
});
document.addEventListener('click', e => {
  const button = e.target.closest?.('[data-programmes-field] .programme-chip-remove');
  if (!button || button.disabled) return;
  const field = button.closest('[data-programmes-field]');
  setProgrammeField(field, TeachingSites.programmeIds(field.querySelector('input[type="hidden"]').value)
    .filter(id => id !== Number(button.dataset.programme)));
});

// Every word must appear in the code, name, semester, year or a lecturer's name, as in Settings.
function courseMatchesQuery(c, query) {
  const text = [c.code, c.title, c.sheet_name, c.semester, c.year, ...courseLecturerNames(c),
    ...programmesOf(c).map(TeachingSites.programmeLabel)].filter(Boolean).join(' ').toLocaleLowerCase();
  return query.trim().toLocaleLowerCase().split(/\s+/).every(word => text.includes(word));
}

function renderSidebar() {
  const scope = sidebarScope();
  const toggle = document.getElementById('sb-scope');
  toggle.hidden = !scope;
  toggle.dataset.active = scope || ''; // Positions the sliding thumb.
  toggle.querySelectorAll('[data-scope]').forEach(button => {
    button.setAttribute('aria-pressed', String(button.dataset.scope === scope));
  });
  const query = document.getElementById('sb-search')?.value || '';
  const courses = [...COURSE_HEADERS.values()]
    .filter(c => scope !== 'mine' || isAssignedCourse(c.sheet_name, c.is_archive))
    .filter(c => !query.trim() || courseMatchesQuery(c, query));
  const archived = courses.filter(c => c.is_archive).sort(courseOrder);
  renderSidebarGroup('sb-active', courses.filter(c => !c.is_archive).sort(courseOrder), false);
  renderSidebarGroup('sb-archive', archived, true);
  // While searching, open Archived when it has matches; clearing the search restores
  // the saved open/closed state.
  if (query.trim() && archived.length) {
    document.getElementById('sb-archive').classList.remove('sb-archive-collapsed');
    document.getElementById('sb-archive-toggle').classList.add('expanded');
  } else applyArchiveGroupState();
}

// Course order (sidebar, Settings and the public page): newest academic year first, then
// Summer → Spring → Fall within a year, then course number ascending with the code's
// letters as tie-break — CE 123, ARCH 203, CE 345.
const SEMESTER_ORDER = ['Summer', 'Spring', 'Fall'];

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

// Courses with no semester/year set sort after those that have one, so a half-filled course
// never wedges itself between two real offerings.
function semesterRank(s) {
  const m = String(s || '').match(/^\s*(Fall|Spring|Summer)/);
  const i = m ? SEMESTER_ORDER.indexOf(m[1]) : -1;
  return i === -1 ? SEMESTER_ORDER.length : i;
}

// Sentinel rather than -Infinity: two unset years must subtract to 0, not NaN.
function yearStart(y) {
  const m = String(y || '').match(/(\d{4})/);
  return m ? parseInt(m[1], 10) : -1;
}

function courseOrder(a, b) {
  return (yearStart(b.year) - yearStart(a.year))
    || (semesterRank(a.semester) - semesterRank(b.semester))
    || compareCourseCodes(a.code || a.sheet_name, b.code || b.sheet_name);
}

function renderSidebarGroup(id, courses, isArchive) {
  const el = document.getElementById(id);
  if (!courses.length) {
    el.innerHTML = `<div class="sb-empty">${document.getElementById('sb-search')?.value.trim() ? 'No matches' : 'None'}</div>`;
    return;
  }
  const button = (c, programme = null) => {
    const code = c.code || c.sheet_name;
    const title = c.title && c.title !== code ? c.title : '';
    const term = [c.semester, c.year].filter(Boolean).join(' ');
    const icon = c.icon || 'fa-solid fa-graduation-cap';
    return `<button class="course-btn" data-sheet="${x(c.sheet_name)}" data-archive="${isArchive}"${programme
      ? ` data-programme="${programme.id}" data-programme-code="${x(programme.code)}"` : ''}
                onclick="selectCourse('${xjs(c.sheet_name)}',${isArchive},this)">
      <i class="${x(icon)} cb-icon"></i>
      <div class="cb-text">
        <div class="cb-code">${x(code)}</div>
        ${title ? `<div class="cb-name">${x(title)}</div>` : ''}
        ${term ? `<div class="cb-sub">${x(term)}</div>` : ''}
      </div>
    </button>`;
  };
  // Under their programmes once the list spans two or more (a shared course shows under
  // each), with courses that have none last.
  const groups = TeachingSites.groupByProgramme(courses, c => c.programmes, PROGRAMMES);
  el.innerHTML = groups ? groups.map(group => `<div class="sb-programme"${group.programme ? ` title="${x(programmeTitle(group.programme))}"` : ''}>
      <span class="sb-programme-code">${group.programme ? x(group.programme.code) : 'Other'}</span>
      <span class="sb-programme-name">${group.programme ? x(group.programme.name) : 'No programme'}</span>
    </div>${group.items.map(c => button(c, group.programme)).join('')}`).join('')
    : courses.map(c => button(c)).join('');
  markSidebarCourse();
}

// The open course's entry is pressed. A course shared by two programmes is listed under
// each: the entry chosen is pressed and the other stands back (is-duplicate), saying the
// course is already open when clicked.
function markSidebarCourse() {
  const buttons = [...document.querySelectorAll('.course-btn')];
  const open = buttons.filter(b => b.dataset.sheet === S.course && b.dataset.archive === String(S.isArchive));
  const chosen = open.find(b => (b.dataset.programme || '') === (S.courseProgramme || '')) || open[0];
  buttons.forEach(b => {
    b.classList.toggle('active', b === chosen);
    b.classList.toggle('is-duplicate', open.includes(b) && b !== chosen);
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// Course / Section
// ─────────────────────────────────────────────────────────────────────────────

// The tab last open per course, so reopening a course returns to it.
function lastSectionKey(course, isArchive) { return `admin_last_section:${course}:${isArchive}`; }
// A tab that no longer exists falls back to Modules; Class list is now Students, and the
// weights are in Info.
function getLastSection(course, isArchive) {
  let id = null;
  try { id = localStorage.getItem(lastSectionKey(course, isArchive)); } catch { }
  if (id === 'classlist') id = 'students';
  if (id === 'grading' && !SYLLATEST) id = 'info';
  return SECTIONS.some(s => s.id === id) ? id : SECTIONS[0].id;
}
function saveLastSection(course, isArchive, id) {
  try { localStorage.setItem(lastSectionKey(course, isArchive), id); } catch { }
}

// Persists whatever tab is currently open, dispatching to the right save routine. Returns
// true only if the save actually succeeded (so navigation can be aborted on failure).
async function saveCurrentSection() {
  if (S.section === 'info') return await trackSave(saveInfoSection);
  if (S.section === 'grading') return await trackSave(saveGradingSettings);
  if (S.section === 'students') return await trackSave(saveStudentsSection);
  if (S.section === 'exams') return await trackSave(saveExamsSection); // the questions editor; dialogs save themselves
  return await trackSave(() => saveSectionChanges(S.section));
}

// Returns true if it's safe to leave the current tab/course.
async function confirmLeaveIfDirty() {
  if (document.getElementById('access-settings')) return confirmLeaveAccessSettings();
  if (document.getElementById('grading-page')) return examLeaveGrading();
  // Check the saved snapshot only after any pending save and reload have finished.
  if (_savePromise) await _savePromise.catch(() => { });
  if (!hasSectionChanges() && !inlinePanelDirty()) return true;
  const choice = await confirmDialog('You have unsaved changes in this tab.',
    { title: 'Unsaved Changes', okLabel: 'Save', okIcon: 'fa-floppy-disk', altLabel: 'Discard' });
  if (choice === true) {
    const ok = await saveCurrentSection();
    if (!ok) return false; // save failed — stay put so nothing is lost
    return !hasSectionChanges() && !inlinePanelDirty();
  }
  if (choice === 'alt') { rememberSavedSection(); return true; } // discard
  return false; // cancel — stay
}

async function selectCourse(name, isArchive, el) {
  if (!requirePermission(hasCourseAccess(name, isArchive))) return;
  if (name === S.course && isArchive === S.isArchive) {
    // The course's own button on its grading page: back to the grades, as the page's arrow.
    if (document.getElementById('grading-page')) return examGradingBack();
    if (el?.classList.contains('is-duplicate')) {
      const chosen = document.querySelector('.course-btn.active');
      toast(chosen?.dataset.programmeCode ? `Already open under ${chosen.dataset.programmeCode}` : 'Already open');
    }
    return;
  }
  if (!(await confirmLeaveIfDirty())) return;
  closeInlineEdit(true); // drop any open editor without re-prompting
  S.course = name; S.isArchive = isArchive; S.section = getLastSection(name, isArchive);
  S.courseProgramme = el?.dataset.programme || '';
  try { localStorage.setItem(LAST_COURSE_KEY, JSON.stringify([name, isArchive])); } catch { }
  markSidebarCourse();
  if (window.innerWidth <= 768 && document.getElementById('sidebar').classList.contains('mobile-open')) {
    toggleSidebar();
  }
  lockHeight(document.getElementById('main-area'));
  renderCourseShell(name, isArchive);
}

function renderCourseShell(name, isArchive) {
  const key = JSON.stringify([name, isArchive]);
  const header = COURSE_HEADERS.get(key);
  applyCourseTheme(header?.theme_colours);
  // The panel's next loading skeleton opens this course in its colour (js/skeleton.js).
  if (header) window.TeachingSkeleton?.rememberColour(name, String(header.theme_colours || '').split(',')[0]);
  const main = document.getElementById('main-area');
  // Moving between courses: no entry animation, and the previous tab content is carried
  // over (dimmed, inert) instead of blanking to a skeleton.
  const switching = !!main.querySelector('.course-header.ch-course');
  const carried = [...(main.querySelector('#section-body')?.children || [])];
  // The tabs first, above the course's header, so the header sits between them and the tab's
  // own toolbar instead of the two rows of buttons crowding together.
  main.innerHTML = `
    <div class="section-tabs${switching ? ' no-enter' : ''}" id="section-tabs">
      ${SECTIONS.map(s => `<button class="section-tab${s.id === S.section ? ' active' : ''}" data-sec="${s.id}"
                  onclick="selectSection('${s.id}',this)">${s.icon ? `<i class="${s.icon} tab-icon" aria-hidden="true"></i>` : ''}<span class="tab-label" data-label="${x(s.label)}">${s.label}</span>${canEditSection(s.id) ? '' : '<i class="fa-solid fa-lock tab-lock" title="View only"></i>'}</button>`).join('')}
    </div>
    <div class="course-header ch-course${isArchive ? ' is-archive' : ''}${switching ? ' no-enter' : ''}">
      <div class="ch-actions">
        <!-- Preview (a label on wider screens, an icon on phones), then a ⋯ menu with
             whichever of Archive/Restore and Delete this account may use. Status shows
             only when archived, as a plain tag rather than a button. Preview, open to
             everyone, is a link whose address updateCoursePreview() fills in. -->
        ${isArchive ? '<span class="ch-status">Archived</span>' : ''}
        <div class="ch-action-group" role="group" aria-label="Course actions">
        <a class="btn-sm ch-action ch-action-preview" id="ch-preview" target="_blank" rel="noopener" title="Preview"
           aria-label="Preview" aria-disabled="true"><i class="fa-solid fa-eye" aria-hidden="true"></i><span class="ch-action-label">Preview</span></a>
        ${courseMenuHtml(name, isArchive)}
        </div>
      </div>
      <!-- Same structure and styles (main.css) as the public course header, minus the
           week counter and term progress bar. -->
      <div id="header-decoration" aria-hidden="true"><i class="fa-solid ${x(courseIconClass(header?.icon))}"></i></div>
      <h2 id="ch-code">${header ? x(header.code || name) : '<span class="skeleton skeleton-on-dark" style="display:inline-block;width:90px;height:0.9em"></span>'}</h2>
      <h1 id="ch-title">${header ? x(header.title || header.code || name) : '<span class="skeleton skeleton-on-dark" style="display:inline-block;width:60%;height:1em"></span>'}</h1>
      <div class="course-info" id="ch-info">${header ? courseInfoChips(header, isArchive, COURSE_LECTURERS.get(key) || [])
      : [140, 120, 110, 100].map(w => `<span class="info-item skeleton skeleton-on-dark" style="width:${w}px"></span>`).join('')}</div>
    </div>
    <div class="section-body" id="section-body"></div>
  `;
  // Tabs round the ends of each line they wrap onto; on a phone they swipe sideways,
  // fading at an edge with more tabs past it. The header's chips swipe the same way.
  const tabs = document.getElementById('section-tabs');
  RowLayout.group(tabs, ':scope > .section-tab');
  RowLayout.fade(tabs);
  RowLayout.fade(document.getElementById('ch-info'));
  revealSectionTab(tabs.querySelector('.section-tab.active'), false);
  tagInfoRows(document.getElementById('ch-info'));
  updateCoursePreview(name, isArchive);
  const body = document.getElementById('section-body');
  carried.forEach(child => { child.inert = true; body.appendChild(child); });
  setTimeout(() => {
    if (!body.isConnected || body.classList.contains('loaded')) return;
    if (body.children.length && !body.querySelector(':scope > [inert]:not(.section-topbar)')) return;
    const toolbar = body.querySelector(':scope > .section-topbar[inert]');
    body.innerHTML = sectionSkeletonHtml();
    if (toolbar) body.prepend(toolbar);
  }, 400);
  fillCourseHeader(name, isArchive);
  loadSection(S.section);
  renderAccessControls();
}

// Preview opens the course on a public course page, chosen by where you are signed in:
// this lecturer website when it lists the course, then your own page, then one of the
// course's other lecturers' pages, then the main course page (/courses/) if it lists
// the course. '' when no page shows it.
const _previewRefreshed = new Set();
const _centralSheets = {};
async function coursePreviewUrl(name, isArchive) {
  const find = directory => directory.courses.find(c => c.sheet_name === name && !!c.is_archive === isArchive);
  let directory = await TeachingSites.directory();
  // A course created or assigned since the page loaded: look again, once.
  if (!find(directory) && !_previewRefreshed.has(name)) {
    _previewRefreshed.add(name);
    directory = await TeachingSites.directory(true);
  }
  const lecturers = find(directory)?.lecturers || [];
  const link = page => TeachingSites.courseLink(page, name, isArchive);
  if (EMBEDDED_ADMIN_SITE && lecturers.includes(EMBEDDED_ADMIN_SITE.id)) return link(TeachingSites.sitePage(EMBEDDED_ADMIN_SITE));
  const handle = String(S.access?.email || '').split('@')[0];
  const pages = directory.lecturers.filter(person => person.url && lecturers.includes(person.id))
    .sort((a, b) => (b.slug === handle) - (a.slug === handle) || TeachingSites.compareLecturers(a.name, b.name));
  if (pages.length) return link(pages[0].url);
  _centralSheets[isArchive] ||= TeachingSites.centralRows(isArchive)
    .then(rows => new Set(rows.map(row => row.sheet_name)))
    .catch(() => { delete _centralSheets[isArchive]; return new Set(); });
  return (await _centralSheets[isArchive]).has(name) ? link(new URL('courses/', window.TEACHING_CONFIG.appBaseUrl).href) : '';
}

async function updateCoursePreview(name, isArchive) {
  let url = '';
  try { url = await coursePreviewUrl(name, isArchive); } catch (error) { console.error('Preview link:', error); }
  if (!document.getElementById('ch-preview') || S.course !== name || S.isArchive !== isArchive) return; // another course is open now
  // The header's link, and its copy in a floating toolbar (see toolbarPreview).
  document.querySelectorAll('#ch-preview, .topbar-preview').forEach(preview => {
    if (url) { preview.href = url; preview.removeAttribute('aria-disabled'); }
    else preview.title = 'Not on any course page yet';
  });
}

// The header's ⋯ menu: Archive (or Restore), Recently deleted (what was deleted from the course,
// js/recently-deleted.js; shown once its database part exists) and Delete, those this account
// may use.
function courseMenuHtml(name, isArchive) {
  const items = [];
  if (isArchive ? isCourseAdmin() : canArchiveCourse(name, isArchive)) items.push(isArchive
    ? { label: 'Restore', icon: 'fa-solid fa-rotate-left', action: `restoreCourse('${xjs(name)}')` }
    : { label: 'Archive', icon: 'fa-solid fa-box-archive', action: `archiveCourse('${xjs(name)}')` });
  if (isCourseAdmin() || (S.access?.role === 'lecturer' && hasCourseAccess(name, isArchive))) items.push({ label: 'Recently deleted',
    icon: 'fa-solid fa-trash-can-arrow-up', attrs: 'data-bin-item', title: 'What was deleted in the last 30 days, to put back', action: 'openRecentlyDeleted()' });
  if (isCourseAdmin()) items.push({ separator: true }, { label: 'Delete', icon: 'fa-solid fa-trash', danger: true, action: `deleteCourse('${xjs(name)}',${isArchive})` });
  return items.length ? rowMenuHtml(items, { label: 'More course actions' }) : '';
}

// Darkens a hex colour toward black (matches js/course-page.js's darkenHex) — used to
// derive --primary-dark from a course's primary colour.
function darkenHex(hex, amount = 0.25) {
  hex = String(hex || '').replace('#', '');
  if (hex.length === 3) hex = hex.split('').map(c => c + c).join('');
  const r = Math.max(0, Math.round(parseInt(hex.substring(0, 2), 16) * (1 - amount)));
  const g = Math.max(0, Math.round(parseInt(hex.substring(2, 4), 16) * (1 - amount)));
  const b = Math.max(0, Math.round(parseInt(hex.substring(4, 6), 16) * (1 - amount)));
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
}

function lightenHex(hex, amount = 0.4) {
  hex = String(hex || '').replace('#', '');
  if (hex.length === 3) hex = hex.split('').map(c => c + c).join('');
  const channel = i => { const v = parseInt(hex.substring(i, i + 2), 16); return Math.min(255, Math.round(v + (255 - v) * amount)); };
  return '#' + [0, 2, 4].map(i => channel(i).toString(16).padStart(2, '0')).join('');
}

// Recolours the admin to the course's primary colour, or the default blue when it sets none.
function applyCourseTheme(themeStr) {
  const root = document.documentElement;
  const first = String(themeStr || '').split(',')[0].trim();
  const hex = first ? (first.startsWith('#') ? first : '#' + first) : '';
  if (/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(hex)) {
    root.style.setProperty('--primary-color', hex);
    root.style.setProperty('--primary-dark', darkenHex(hex, 0.25));
    // Dark mode header colours, computed as on the public course page.
    const theme = root.dataset.theme;
    const dark = theme === 'dark' || (theme !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
    const base = dark ? lightenHex(hex, 0.1) : hex;
    root.style.setProperty('--course-header-bg1', dark ? darkenHex(base, 0.4) : base);
    root.style.setProperty('--course-header-bg2', dark ? darkenHex(base, 0.6) : darkenHex(base, 0.25));
  } else {
    ['--primary-color', '--primary-dark', '--course-header-bg1', '--course-header-bg2']
      .forEach(prop => root.style.removeProperty(prop));
  }
}

// The course's Font Awesome icon from its Info tab (read as the public page reads it).
function courseIconClass(icon) {
  const value = String(icon || '').trim().toLowerCase();
  return /^[a-z0-9 -]+$/.test(value) ? value : 'fa-square';
}

// The public header's info chips: lecturers, semester, programmes, type and credits. Lecturers are
// the accounts assigned in Settings; the lecturer entries stored with the course only fill
// in while nobody is assigned (as on the public page).
function courseInfoChips(m, isArchive, assigned = []) {
  const chips = [];
  let lecturers = assigned.map(l => ({ name: l.name, photo: l.photo }));
  if (!lecturers.length) {
    lecturers = Object.keys(m).filter(key => /^professor\d+$/.test(key) && String(m[key] || '').trim())
      .map(key => ({ name: m[key], photo: m[`${key}_photo`] }))
      .sort((a, b) => TeachingSites.compareLecturers(a.name, b.name));
  }
  for (const person of lecturers) {
    const photo = safeCourseUrl(person.photo);
    chips.push(`<span class="info-item professor-item">${photo
      ? `<img src="${x(photo)}" alt="" class="professor-photo" referrerpolicy="no-referrer"
        onerror="this.nextElementSibling.style.display='inline-block';this.remove()"><i class="fa-solid fa-user-circle" style="display:none"></i>`
      : '<i class="fa-solid fa-user-circle"></i>'} ${x(person.name)}</span>`);
  }
  if (!lecturers.length) chips.push('<span class="info-item"><i class="fa-solid fa-user-circle"></i> Instructor</span>');
  const semester = m.semester || 'Unknown Semester';
  chips.push(`<span class="info-item"><i class="fa-solid fa-calendar-check"></i> ${x(isArchive && m.year ? `${semester} ${m.year}` : semester)}</span>`);
  for (const p of programmesOf(m)) {
    chips.push(`<span class="info-item programme-chip-item" title="${x(TeachingSites.programmeLabel(p))}"><i class="fa-solid fa-graduation-cap"></i> ${x(p.code)}</span>`);
  }
  chips.push(String(m.type || '').trim().toLowerCase() === 'elective'
    ? '<span class="info-item"><i class="fa-regular fa-circle"></i> Elective</span>'
    : '<span class="info-item"><i class="fa-solid fa-exclamation-circle"></i> Compulsory</span>');
  if (m.credits) chips.push(`<span class="info-item"><i class="fa-solid fa-trophy"></i> ${x(m.credits)} ECTS</span>`);
  return chips.join('');
}

// Rounds the outer ends of each visual row of chips, as the public header does.
function tagInfoRows(container) {
  const items = [...(container?.querySelectorAll('.info-item') || [])].filter(el => el.offsetParent);
  items.forEach(el => el.classList.remove('first-in-row', 'last-in-row', 'only-in-row', 'middle-in-row'));
  const rows = [];
  for (const el of items) {
    const row = rows.find(r => Math.abs(r.top - el.offsetTop) < 5);
    if (row) row.items.push(el); else rows.push({ top: el.offsetTop, items: [el] });
  }
  rows.sort((a, b) => a.top - b.top).forEach(({ items: row }) => {
    if (row.length === 1) row[0].classList.add('only-in-row');
    else { row[0].classList.add('first-in-row'); row[row.length - 1].classList.add('last-in-row'); }
  });
}
window.addEventListener('resize', () => tagInfoRows(document.getElementById('ch-info')), { passive: true });

async function fillCourseHeader(name, isArchive) {
  const { data, error } = await sb.from('course_rows').select('b,c')
    .eq('sheet_name', name).eq('is_archive', isArchive).eq('type', 'metadata');
  if (S.course !== name || S.isArchive !== isArchive) return;
  if (error) { toast('Could not load course details: ' + error.message, 'err'); return; }
  const m = {};
  for (const r of (data || [])) m[String(r.b || '').trim().toLowerCase()] = r.c;
  m.icon = m.header_decoration || '';
  // Merge: the sidebar re-renders from these entries when its scope changes.
  const key = JSON.stringify([name, isArchive]);
  COURSE_HEADERS.set(key, { ...COURSE_HEADERS.get(key), ...m, sheet_name: name, is_archive: isArchive });
  if (name === S.course && isArchive === S.isArchive) updateDocTitle();
  applyCourseTheme(m.theme_colours);
  const codeEl = document.getElementById('ch-code');
  if (!codeEl) return;
  codeEl.textContent = m.code || name;
  document.getElementById('ch-title').textContent = m.title || m.code || name;
  document.getElementById('header-decoration').innerHTML = `<i class="fa-solid ${x(courseIconClass(m.icon))}"></i>`;
  const info = document.getElementById('ch-info');
  info.innerHTML = courseInfoChips(m, isArchive, COURSE_LECTURERS.get(key) || []);
  tagInfoRows(info);
}

// Placeholder shown while a tab or course loads: the cards of the panel's loading
// skeleton (index.html #app-loading).
function sectionSkeletonHtml() {
  const row = `<div class="skel-card-row"><div class="skeleton skel-card-icon"></div>
    <div class="skel-card-text"><div class="skeleton"></div><div class="skeleton"></div></div>
    <div class="skeleton skel-card-button"></div></div>`;
  const card = rows => `<div class="skel-outline skel-card">
    <div class="skel-card-head"><div class="skeleton"></div></div>${row.repeat(rows)}</div>`;
  return `<div class="skeleton-section" aria-hidden="true">${card(3)}${card(2)}</div>`;
}

// Holding min-height across the skeleton swap stops the scrollbar flickering.
function lockHeight(el) {
  if (el) el.style.minHeight = el.offsetHeight + 'px';
}

// The header's Preview, repeated in a course tab's toolbar; CSS shows it only while the
// toolbar floats, with the header scrolled away. It goes first among the buttons on the
// right: before the Add buttons (Add Module, New exam…), else the ⋯ menu, else a last
// button (the Students tab's Save). A toolbar with its own Preview (the exam question
// editor's) keeps just that one.
function toolbarPreview(toolbar) {
  const source = document.getElementById('ch-preview');
  if (!source || toolbar.querySelector('.topbar-preview, [data-qe="preview"]')) return;
  const link = source.cloneNode(true);
  link.removeAttribute('id');
  link.className = 'topbar-preview';
  link.querySelector('.ch-action-label')?.remove();
  const last = toolbar.lastElementChild;
  toolbar.insertBefore(link, toolbar.querySelector(':scope > .add-bar:not(.bar-nav):has(> button)') ||
    toolbar.querySelector(':scope > .row-menu') || (last?.matches('button') ? last : null));
}

// Floating the toolbar (pinned below the page header) gives its buttons a shadow. New button
// groups in the panel round the ends of each line they wrap onto (js/rows.js).
(function () {
  const main = document.getElementById('main-area');
  const groups = new WeakSet();
  let frame = 0, changed = true;
  function update() {
    frame = 0;
    // Only when the page's content changed: scrolling never checks for unsaved changes (that
    // reads every field of the tab, too much for every frame of a scroll).
    if (changed) {
      changed = false;
      refreshSaveState();
      main.querySelectorAll('.add-bar, .card-actions').forEach(group => {
        if (groups.has(group)) return;
        groups.add(group);
        RowLayout.group(group, group.matches('.add-bar') ? ':scope > button' : ':scope > button, :scope > .row-menu');
      });
    }
    const toolbar = main.querySelector('.section-topbar');
    if (!toolbar) return;
    // The exam tabs' bars (Syllatest's) never take the header's Preview: one button fewer, and
    // nothing slides in as the bar floats.
    if (!toolbar.closest('#grading-page') && !['exams', 'students'].includes(S.section)) toolbarPreview(toolbar);
    // Whether it floats is read from a marker just before it, where the bar would be in the page:
    // nothing the bar does (a button appearing, its lines wrapping) moves the marker, so it can't
    // flip back and forth. A pixel either way keeps the state it has.
    let marker = toolbar.previousElementSibling;
    if (!marker?.classList.contains('topbar-marker')) {
      marker = document.createElement('div');
      marker.className = 'topbar-marker';
      marker.setAttribute('aria-hidden', 'true');
      toolbar.before(marker);
    }
    const inset = parseFloat(getComputedStyle(toolbar).top) || 0;
    const top = marker.getBoundingClientRect().top;
    const stuck = toolbar.classList.contains('is-stuck');
    if (window.scrollY <= 0 || top > inset + 1) { if (stuck) toolbar.classList.remove('is-stuck'); }
    else if (top < inset - 1 && !stuck) toolbar.classList.add('is-stuck');
  }
  function schedule() {
    if (!frame) frame = requestAnimationFrame(update);
  }
  window.addEventListener('scroll', schedule, { passive: true });
  window.addEventListener('resize', schedule, { passive: true });
  main.addEventListener('animationend', schedule);
  new MutationObserver(() => { changed = true; schedule(); }).observe(main, { childList: true, subtree: true });
  new ResizeObserver(schedule).observe(main);
  schedule();
})();

function finishSectionLoad(body) {
  applySectionPermissions(body);
  body.style.minHeight = '';
  const main = document.getElementById('main-area');
  if (main) main.style.minHeight = '';
  body.classList.add('loaded');
  rememberSavedSection();
}

// On a phone, where the tabs swipe sideways, brings the chosen tab fully into view, clear
// of the edge fades. Only the tab row scrolls, never the page.
function revealSectionTab(tab, smooth) {
  const row = tab?.parentElement;
  if (!row || row.scrollWidth <= row.clientWidth) return;
  const room = 36;
  const left = tab.getBoundingClientRect().left - row.getBoundingClientRect().left + row.scrollLeft;
  const right = left + tab.offsetWidth;
  let target = null;
  if (left - room < row.scrollLeft) target = left - room;
  else if (right + room > row.scrollLeft + row.clientWidth) target = right + room - row.clientWidth;
  if (target === null) return;
  const motion = smooth && !matchMedia('(prefers-reduced-motion: reduce)').matches ? 'smooth' : 'auto';
  row.scrollTo({ left: Math.max(0, target), behavior: motion });
}

async function selectSection(id, el) {
  if (id === S.section) return;
  if (!(await confirmLeaveIfDirty())) return; // unsaved changes, user cancelled
  closeInlineEdit(true); // drop any open editor without re-prompting
  S.section = id;
  saveLastSection(S.course, S.isArchive, id);
  document.querySelectorAll('.section-tab').forEach(t => t.classList.remove('active'));
  if (el) el.classList.add('active');
  revealSectionTab(el, true);
  const body = document.getElementById('section-body');
  lockHeight(body);
  body.classList.remove('loaded');
  // Keep the current tab on screen, inert and dimmed (except its toolbar), until the
  // next one renders over it: blanking to a skeleton on every switch is tiring. Only a
  // slow load, still showing the old tab after 400ms, swaps in the skeleton.
  [...body.children].forEach(child => { child.inert = true; });
  setTimeout(() => {
    if (!body.isConnected || !body.querySelector(':scope > [inert]:not(.section-topbar)')) return;
    const toolbar = body.querySelector(':scope > .section-topbar[inert]');
    body.innerHTML = sectionSkeletonHtml();
    if (toolbar) body.prepend(toolbar);
  }, 400);
  loadSection(id);
}

// js/course-exams.js (the Exams and Students tabs, and the locks on weights whose grades are out)
// is by far the largest script and runs after this one, so on a slow connection a course can open
// before it is here. examsReady() resolves once it has run, and rejects if it could not load;
// asked again after that, it loads the script again.
const examsReady = (() => {
  const loaded = () => typeof window.loadExamsSection === 'function';
  let waiting = [], failedSrc = '';
  const failure = () => Object.assign(new Error('Could not load the exams. Check your connection and try again.'), { offline: true });
  const settle = method => { waiting.splice(0).forEach(w => w[method](failure())); };
  const onScript = e => {
    if (!/\/js\/course-exams\.js(\?|$)/.test(e.target?.src || '')) return;
    if (loaded()) return settle('resolve');
    failedSrc = e.target.src;
    settle('reject');
  };
  // A script's load and error events don't bubble, but can be caught on their way down.
  document.addEventListener('load', onScript, true);
  document.addEventListener('error', onScript, true);
  return () => {
    if (loaded()) return Promise.resolve();
    return new Promise((resolve, reject) => {
      waiting.push({ resolve, reject });
      if (!failedSrc) return;
      const script = document.createElement('script');
      script.src = failedSrc;
      failedSrc = '';
      document.head.append(script);
    });
  };
})();

// A tab that could not load: why, and Try again.
function showLoadError(body, error) {
  const reason = String(error?.message || '');
  const offline = error?.offline || !navigator.onLine || /failed to fetch|networkerror|load failed|fetch failed/i.test(reason);
  body.classList.remove('permission-locked');
  body.removeAttribute('aria-disabled');
  body.innerHTML = `<div class="empty-content load-error"><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i>
    <p>${offline || !reason ? 'Could not load. Check your connection.' : x(reason)}</p>
    <button type="button" class="btn-sm btn-secondary" onclick="reloadSection()"><i class="fa-solid fa-rotate-right" aria-hidden="true"></i>Try again</button></div>`;
  body.style.minHeight = '';
  document.getElementById('main-area').style.minHeight = '';
  body.classList.add('loaded');
}

function reloadSection() {
  const body = document.getElementById('section-body');
  if (!body) return;
  body.classList.remove('loaded');
  body.innerHTML = sectionSkeletonHtml();
  loadSection(S.section);
}

async function loadSection(id) {
  const course = S.course, isArchive = S.isArchive;
  try { await openSection(id); }
  catch (error) {
    console.error('Tab:', error);
    const body = document.getElementById('section-body');
    if (!body || S.course !== course || S.isArchive !== isArchive || S.section !== id) return;
    // Only where nothing was drawn: a tab already up stays.
    if (!body.children.length || body.querySelector(':scope > .skeleton-section, :scope > [inert]')) showLoadError(body, error);
  }
}

async function openSection(id) {
  const sec = SECTIONS.find(s => s.id === id);
  if (!sec) return;
  updateDocTitle(false);
  _sectionDirty = false; // fresh load — nothing staged yet
  _sectionBaseline = null;
  if (id === 'info') { await loadMetadataSettings(); return; }
  if (id === 'grading') { await loadGradingSettings(); return; }
  if (id === 'links') { await loadLinksSection(sec); return; }
  const course = S.course, isArchive = S.isArchive;
  if (id === 'exams' || id === 'students') {
    await examsReady();
    if (S.course !== course || S.isArchive !== isArchive || S.section !== id || !document.getElementById('section-body')) return; // moved on meanwhile
    await (id === 'exams' ? loadExamsSection() : loadStudentsSection());
    return;
  }
  if (sec.proj) forgetClassList(); // group suggestions reread the Students tab
  // Modules and projects share one Order. The Modules view loads project header rows to show
  // them as draggable refs alongside modules (their content stays in the Projects tab), and
  // the Projects tab loads module rows so a new project can go above everything.
  const fetchTypes = sec.hier ? [...sec.types, 'project'] : sec.proj ? [...sec.types, 'module'] : sec.types;
  const { data, error } = await sb.from('course_rows').select('*')
    .eq('sheet_name', course).eq('is_archive', isArchive)
    .in('type', fetchTypes).order('row_index');
  const body = document.getElementById('section-body');
  if (!body || S.course !== course || S.isArchive !== isArchive || S.section !== id) return;
  if (error) { showLoadError(body, error); return; }
  for (const r of (data || [])) ROW_STORE[r.row_uid] = r;
  if (sec.hier) body.innerHTML = renderHier(data || []);
  else if (sec.proj) body.innerHTML = renderProjects(data || []);
  else body.innerHTML = renderCards(data || [], sec);
  finishSectionLoad(body);
  initDnD(sec);
  // Arriving here from an Edit click on a project ref in the Modules view: open that
  // project's inline editor now that the Projects tab has rendered.
  if (sec.proj && _openProjectAfterLoad) {
    const uid = _openProjectAfterLoad; _openProjectAfterLoad = null;
    openInlineEdit(uid);
  }
}
let _openProjectAfterLoad = null;

// Links tab shows the Timetables editor above the Link Button cards; both save together
// via the one Save button (saveSectionChanges('links') also calls saveTimetablesWork()).
async function loadLinksSection(sec) {
  const course = S.course, isArchive = S.isArchive;
  const body = document.getElementById('section-body');
  const [metaRes, btnRes] = await Promise.all([
    sb.from('course_rows').select('*').eq('sheet_name', S.course).eq('is_archive', S.isArchive).eq('type', 'metadata').order('row_index'),
    sb.from('course_rows').select('*').eq('sheet_name', S.course).eq('is_archive', S.isArchive).in('type', sec.types).order('row_index'),
  ]);
  if (!body?.isConnected || S.course !== course || S.isArchive !== isArchive || S.section !== sec.id) return;
  if (metaRes.error || btnRes.error) { showLoadError(body, metaRes.error || btnRes.error); return; }

  const metaMap = {};
  for (const r of (metaRes.data || [])) { ROW_STORE[r.row_uid] = r; if (isKnownMetaKey(r.b)) metaMap[r.b] = r; }

  const ttNums = new Set();
  for (const k of Object.keys(metaMap)) {
    const m = k.match(/^timetable(\d+)_name$/);
    if (m) ttNums.add(parseInt(m[1]));
  }
  const tts = Array.from(ttNums).sort((a, b) => a - b);

  let h = `<div class="section-topbar">
    <button class="btn-sm btn-save-section is-clean" id="section-save-btn" disabled title="Nothing to save" onclick="saveCurrentSection()"><i class="fa-solid fa-floppy-disk" style="margin-right:6px"></i>Save</button>
    ${tabMenuHtml('links')}
  </div>`;

  // One row a timetable, under one head of column names.
  h += `<div class="settings-group" style="margin-bottom:14px">
    <div class="settings-head"><span style="display:flex;align-items:center;gap:6px"><i class="fa-solid fa-clock"></i>Timetables</span>
      <button class="btn-sm btn-secondary tt-add-btn" type="button" onclick="addTimetableCard()"><i class="fa-solid fa-plus" aria-hidden="true"></i>Timetable</button>
    </div>
    <div class="settings-body tt-body">
      <div class="tt-head" aria-hidden="true"><span></span><span>Name</span><span>Timetable ID</span><span>Class ID</span><span></span></div>
      <div id="timetables-list">`;
  if (tts.length) {
    for (const n of tts) h += timetableCardHtml(n, metaMap);
  } else {
    h += `<div id="no-tt-msg" class="form-hint" style="padding:4px 0">No timetables yet.</div>`;
  }
  h += `</div></div></div>`;

  for (const r of (btnRes.data || [])) ROW_STORE[r.row_uid] = r;
  h += `<div class="settings-group">
    <div class="settings-head"><span style="display:flex;align-items:center;gap:6px"><i class="fa-solid fa-link"></i>Link Buttons</span>
      <button class="btn-sm btn-secondary tt-add-btn" type="button" onclick="addFlatRow('button')"><i class="fa-solid fa-plus" aria-hidden="true"></i>Link</button>
    </div>
    <div class="settings-body" id="links-cards-body">${renderCards(btnRes.data || [], sec, { bare: true })}</div>
  </div>`;

  body.innerHTML = h;
  finishSectionLoad(body);
  initDnD(sec);
}

// Stage timetables alongside link buttons so the whole Links tab saves atomically.
// Returns { upserts, deleteUids } or { error } without writing to the database.
async function saveTimetablesWork() {
  const { data: existing, error: fetchError } = await sb.from('course_rows').select('row_uid,b,row_index')
    .eq('sheet_name', S.course).eq('is_archive', S.isArchive).eq('type', 'metadata');
  if (fetchError) return { error: fetchError };
  const existMap = {};
  let maxIdx = 0;
  for (const r of (existing || [])) { existMap[r.b] = r; if (r.row_index > maxIdx) maxIdx = r.row_index; }
  const base = { sheet_name: S.course, is_archive: S.isArchive, type: 'metadata', d: '', e: '', f: '', g: '', h: '', i: '', j: '' };

  const oldTtUids = Object.entries(existMap)
    .filter(([k]) => /^timetable\d+_(name|id|height|hidden)$/.test(k) || /^class\d+_id$/.test(k))
    .map(([, r]) => r.row_uid);

  const ttCards = document.getElementById('timetables-list') ? [...document.querySelectorAll('#timetables-list .dynamic-card')] : [];
  const newTtRows = [];
  ttCards.forEach((card, idx) => {
    const i = idx + 1;
    const name = card.querySelector('[name=tt_name]')?.value?.trim() || '';
    const tid = card.querySelector('[name=tt_id]')?.value?.trim() || '';
    const classId = card.querySelector('[name=tt_class]')?.value?.trim() || '';
    const hidden = card.querySelector('[name=tt_hidden]')?.value === '1';
    let ri = maxIdx + idx * 5;
    if (name) newTtRows.push({ ...base, row_uid: newCourseRowUid(), row_index: ri + 1, b: `timetable${i}_name`, c: name });
    if (tid) newTtRows.push({ ...base, row_uid: newCourseRowUid(), row_index: ri + 2, b: `timetable${i}_id`, c: tid });
    if (classId) newTtRows.push({ ...base, row_uid: newCourseRowUid(), row_index: ri + 3, b: `class${i}_id`, c: classId });
    if (hidden) newTtRows.push({ ...base, row_uid: newCourseRowUid(), row_index: ri + 4, b: `timetable${i}_hidden`, c: '1' });
  });
  return { upserts: newTtRows, deleteUids: oldTtUids };
}

// ─────────────────────────────────────────────────────────────────────────────
// Info / Metadata Settings
// ─────────────────────────────────────────────────────────────────────────────

async function loadGradingSettings() {
  const course = S.course, isArchive = S.isArchive;
  // Which entries exams count as: those whose exam grades are visible are Done and locked.
  const [{ data, error }, examLinks] = await Promise.all([
    sb.from('course_rows').select('*').eq('sheet_name', S.course).eq('is_archive', S.isArchive).eq('type', 'metadata').order('row_index'),
    examsReady().then(() => examGradingLinks(course, isArchive)),
  ]);
  const body = document.getElementById('section-body');
  if (!body || S.course !== course || S.isArchive !== isArchive || S.section !== 'grading') return;
  if (error) { showLoadError(body, error); return; }

  const metaMap = {};
  for (const r of (data || [])) { ROW_STORE[r.row_uid] = r; if (isKnownMetaKey(r.b)) metaMap[r.b] = r; }

  const h = `<div class="section-topbar">
    <button class="btn-sm btn-save-section is-clean" id="section-save-btn" disabled title="Nothing to save" onclick="saveCurrentSection()"><i class="fa-solid fa-floppy-disk" style="margin-right:6px"></i>Save</button>
    ${tabMenuHtml('grading')}
  </div>
  <div class="settings-panel">${weightsGroupHtml(metaMap)}</div>`;
  body.innerHTML = h;
  finishWeightsGroup(examLinks);
  finishSectionLoad(body);
}

// The Weights: each category's assessments with their weight and Done, dragged into the order
// the course page lists them, and the total. In Info (Syllatest: its own tab).
function weightsGroupHtml(metaMap) {
  const { html: gradeRows, total: gradeTotal } = renderGradingRows(metaMap);
  return `<div class="settings-group" id="weights-group">
      <div class="settings-head"><span style="display:flex;align-items:center;gap:6px"><i class="fa-solid fa-chart-simple"></i>Weights</span></div>
      <div class="settings-body">
        <table class="grade-table" id="grade-table">${gradeRows}</table>
        <div class="grade-total">Total: <strong id="grade-total" style="color:${Math.abs(gradeTotal - 100) < 0.01 ? 'var(--success-color)' : (gradeTotal > 100 ? 'var(--danger-color)' : 'var(--primary-color)')}">${gradeTotal}</strong> %</div>
      </div>
    </div>`;
}

// Entries whose exam grades are out are Done and locked; the rest drag.
function finishWeightsGroup(examLinks) {
  applyGradingLocks(examLinks);
  initDnD(GRADING_SECTION);
}

// The categories as dragged in the Weights tab, as GRADING_ORDER_KEY stores them: '' (no
// row) for the default order.
function gradingOrderFromDom() {
  const ids = [...document.querySelectorAll('#grade-table tbody.grading-cat')].map(t => t.dataset.cat);
  const order = orderedGradingCategories(ids.join(',')).map(c => c.id).join(',');
  return order === GRADING_DEFAULT_ORDER ? '' : order;
}

// quiet: part of saving Info, which says it saved once both parts have.
async function saveGradingSettings({ quiet = false } = {}) {
  if (!requirePermission(canEditSection('grading'))) return false;
  const btn = document.getElementById('section-save-btn');
  const origHtml = btn ? btn.innerHTML : '';
  const resetBtn = () => { if (btn) { btn.disabled = false; btn.innerHTML = origHtml; } };
  if (btn) { btn.disabled = true; btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin" style="margin-right:6px"></i>Saving…'; }

  const { data: existing, error: fetchError } = await sb.from('course_rows').select('row_uid,b,row_index')
    .eq('sheet_name', S.course).eq('is_archive', S.isArchive).eq('type', 'metadata');
  if (fetchError) { toast('Save failed: ' + fetchError.message, 'err'); resetBtn(); return false; }
  const existMap = {};
  let maxIdx = 0;
  for (const r of (existing || [])) { existMap[r.b] = r; if (r.row_index > maxIdx) maxIdx = r.row_index; }

  const toUpsert = [];
  const base = { sheet_name: S.course, is_archive: S.isArchive, type: 'metadata', d: '', e: '', f: '', g: '', h: '', i: '', j: '' };

  const doneMap = {};
  document.querySelectorAll('.grade-done').forEach(s => doneMap[s.dataset.donekey] = s.value);
  for (const inp of document.querySelectorAll('.grade-val')) {
    const key = inp.dataset.key;
    const val = inp.value.trim();
    const done = doneMap[key] || '';
    if (!val && !existMap[key]) continue;
    const uid = existMap[key]?.row_uid || newCourseRowUid();
    const idx = existMap[key]?.row_index || (maxIdx += 10, maxIdx);
    toUpsert.push({ ...base, row_uid: uid, row_index: idx, b: key, c: val, d: done });
  }

  const toDelete = [];

  // The category order; back in the default order, the row goes.
  const order = gradingOrderFromDom(), orderRow = existMap[GRADING_ORDER_KEY];
  if (order) {
    toUpsert.push({ ...base, row_uid: orderRow?.row_uid || newCourseRowUid(), row_index: orderRow?.row_index || (maxIdx += 10, maxIdx), b: GRADING_ORDER_KEY, c: order });
  } else if (orderRow) toDelete.push(orderRow.row_uid);

  // Multi-entry categories: delete all old + legacy keys for each category, then renumber
  // fresh from current DOM order — same pattern as professors/timetables.
  let gradeRowIdx = maxIdx + 20;
  const keyMap = {}; // old key → new key ('' when removed), for exams that count as these entries
  for (const cat of GRADING_CATEGORIES.filter(c => c.multi)) {
    const re = new RegExp(`^${cat.id}\\d+_percentage$`);
    const oldGradeUids = Object.entries(existMap)
      .filter(([k]) => re.test(k) || k === cat.legacyKey)
      .map(([, r]) => r.row_uid);
    toDelete.push(...oldGradeUids);

    const newGradeRows = [];
    const kept = new Set();
    let i = 0;
    document.querySelectorAll(`tr.grading-row[data-cat="${cat.id}"]`).forEach(tr => {
      const val = tr.querySelector('.grade-val-multi')?.value?.trim() || '';
      const done = tr.querySelector('.grade-done-multi')?.value || '';
      if (!val) return;
      const key = `${cat.id}${++i}_percentage`;
      newGradeRows.push({ ...base, row_uid: newCourseRowUid(), row_index: ++gradeRowIdx, b: key, c: val, d: done });
      const orig = tr.dataset.origKey;
      if (orig) { kept.add(orig); if (orig !== key) keyMap[orig] = key; }
    });
    // Entries removed (or emptied): exams that counted as them become Custom.
    for (const k of Object.keys(existMap)) if ((re.test(k) || k === cat.legacyKey) && !kept.has(k)) keyMap[k] = '';
    toUpsert.push(...newGradeRows);
  }

  const { error } = await saveCourseRows(toUpsert, toDelete);
  if (error) { toast('Save failed: ' + error.message, 'err'); resetBtn(); return false; }
  await followGradingKeys(S.course, S.isArchive, keyMap);

  resetBtn();
  if (quiet) return true;
  toast('Weights saved', 'ok');
  rememberSavedSection();
  return true;
}

// Info's Save: the course's fields, then its weights.
async function saveInfoSection() {
  if (!document.getElementById('grade-table') || !canEditSection('grading')) return saveSettings();
  if (!(await saveSettings({ quiet: true })) || !(await saveGradingSettings({ quiet: true }))) return false;
  toast('Info saved', 'ok');
  rememberSavedSection();
  return true;
}

async function loadMetadataSettings() {
  const course = S.course, isArchive = S.isArchive;
  // With the weights: which entries exams count as (those whose grades are out are locked).
  const [{ data, error }, examLinks] = await Promise.all([
    sb.from('course_rows').select('*').eq('sheet_name', S.course).eq('is_archive', S.isArchive).eq('type', 'metadata').order('row_index'),
    examsReady().then(() => examGradingLinks(course, isArchive)),
  ]);
  const body = document.getElementById('section-body');
  if (!body || S.course !== course || S.isArchive !== isArchive || S.section !== 'info') return;
  if (error) { showLoadError(body, error); return; }

  const metaMap = {}, extras = [];
  for (const r of (data || [])) {
    ROW_STORE[r.row_uid] = r;
    if (isKnownMetaKey(r.b)) metaMap[r.b] = r;
    else extras.push(r);
  }

  if (!metaMap['year']?.c && metaMap['startdate']?.c) {
    const parts = String(metaMap['startdate'].c).split('-');
    const yr = parseInt(parts[0]), mo = parseInt(parts[1]);
    if (!isNaN(yr) && !isNaN(mo) && yr > 2000) {
      const derived = mo >= 9 ? `${yr}–${yr + 1}` : `${yr - 1}–${yr}`;
      metaMap['year'] = { c: derived };
    }
  }

  const themeStr = metaMap['theme_colours']?.c || '';
  const themeParts = themeStr.split(',').map(s => s.trim());

  const v = k => x(metaMap[k]?.c || '');
  const vDate = k => { const s = metaMap[k]?.c || ''; if (!s) return ''; if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s; const d = new Date(s); if (!isNaN(d)) return d.toISOString().slice(0, 10); return ''; };

  // Its ⋯ copies the fields, or the weights, to another course.
  const copyItems = [
    ...(hasCopyTarget('info') ? [{ ...COPY_ITEM, label: 'Copy info to…', action: "openCopyTabDialog('info')" }] : []),
    ...(hasCopyTarget('grading') ? [{ ...COPY_ITEM, label: 'Copy weights to…', action: "openCopyTabDialog('grading')" }] : []),
  ];
  let h = `<div class="section-topbar">
    <button class="btn-sm btn-save-section is-clean" id="section-save-btn" disabled title="Nothing to save" onclick="saveCurrentSection()"><i class="fa-solid fa-floppy-disk" style="margin-right:6px"></i>Save</button>
    ${copyItems.length ? rowMenuHtml(copyItems, { label: 'More actions' }) : ''}
  </div><div class="settings-panel">`;

  // ── Course Identity ──
  h += `<div class="settings-group">
    <div class="settings-head"><span style="display:flex;align-items:center;gap:6px"><i class="fa-solid fa-id-card"></i>Course Identity</span></div>
    <div class="settings-body"><div class="sg-grid">
      <div class="form-group">
        <label class="form-label">Course Code</label>
        <input type="text" class="meta-field" data-metakey="code" value="${v('code')}">
      </div>
      <div class="form-group">
        <label class="form-label">Title</label>
        <input type="text" class="meta-field" data-metakey="title" value="${v('title')}">
      </div>
      <div class="form-group">
        <label class="form-label">Academic Year</label>
        <input type="text" class="meta-field" data-metakey="year" value="${v('year')}" oninput="onYearInput(this)" onblur="normalizeYearField(this)">
      </div>
      <div class="form-group">
        <label class="form-label">Semester</label>
        <select class="meta-field" data-metakey="semester">
          ${['', 'Fall Semester', 'Spring Semester', 'Summer Semester'].map(o => `<option value="${x(o)}"${(metaMap['semester']?.c || '') === (o) ? ` selected` : ''}>${o || '—'}</option>`).join('')}
        </select>
      </div>
      <div class="form-group">
        <label class="form-label">Type</label>
        <select class="meta-field" data-metakey="type">
          ${['', 'Compulsory', 'Elective', 'Optional'].map(o => `<option value="${x(o)}"${(metaMap['type']?.c || '') === (o) ? ` selected` : ''}>${o || '—'}</option>`).join('')}
        </select>
      </div>
      <div class="form-group">
        <label class="form-label">Credits (ECTS)</label>
        <input type="number" class="meta-field" data-metakey="credits" min="1" max="10" step="1" value="${v('credits')}">
      </div>
      ${programmesFieldHtml('info-programmes', metaMap['programmes']?.c, { metaField: true })}
    </div></div>
  </div>`;

  // ── Dates ──
  // A course without dates is offered the sets its term's other courses use (Admins).
  const presets = isCourseAdmin() && !vDate('startdate') && !vDate('enddate')
    ? termDatePresets(metaMap.year?.c, metaMap.semester?.c, { sheet_name: S.course, is_archive: S.isArchive }) : [];
  h += `<div class="settings-group">
    <div class="settings-head"><span style="display:flex;align-items:center;gap:6px"><i class="fa-solid fa-calendar-days"></i>Dates</span></div>
    <div class="settings-body">${presets.length ? `<div class="date-presets" id="info-date-presets" role="group" data-no-dirty>${datePresetsHtml(presets, '', termName(metaMap.year?.c, metaMap.semester?.c))}</div>` : ''}<div class="sg-grid">
      <div class="form-group">
        <label class="form-label">Start Date</label>
        <input type="date" class="meta-field" data-metakey="startdate" value="${vDate('startdate')}">
      </div>
      <div class="form-group">
        <label class="form-label">End Date</label>
        <input type="date" class="meta-field" data-metakey="enddate" value="${vDate('enddate')}">
      </div>
      <div class="form-group">
        <label class="form-label">Holiday Weeks</label>
        <input type="number" class="meta-field" data-metakey="holidayweeks" min="0" max="2" step="1" value="${v('holidayweeks') || '0'}">
      </div>
      <div class="form-group">
        <label class="form-label">Holiday Start Date</label>
        <input type="date" class="meta-field" data-metakey="holiday_startdate" value="${vDate('holiday_startdate')}">
      </div>
    </div></div>
  </div>`;

  // ── Weights ──
  h += weightsGroupHtml(metaMap);

  // ── Appearance ──
  const hdVal = metaMap['header_decoration']?.c || '';
  const tpTitle = metaMap['title']?.c || metaMap['code']?.c || S.course;
  const tpSub = [metaMap['code']?.c, metaMap['semester']?.c].filter(Boolean).join(', ') || 'Course page preview';
  h += `<div class="settings-group">
    <div class="settings-head"><span style="display:flex;align-items:center;gap:6px"><i class="fa-solid fa-palette"></i>Appearance</span></div>
    <div class="settings-body">
      <div class="form-group">
        <label class="form-label">Header Icon <span class="form-hint" style="display:inline;margin-left:6px">Font Awesome class or &lt;i&gt; tag</span></label>
        <div class="icon-input-wrap">
          <input type="text" class="meta-field" data-metakey="header_decoration" value="${x(hdVal)}"
                 data-fa-icon data-fa-preview="tp-icon" spellcheck="false" autocomplete="off">
          <span class="fa-preview" style="font-size:1.8em;width:32px;color:var(--primary-text)">${faIconHtml(hdVal)}</span>
          <a class="icon-find-link" href="${FA_SEARCH_URL}" target="_blank" rel="noopener noreferrer" title="Find an icon on Font Awesome"><i class="fa-solid fa-magnifying-glass"></i></a>
        </div>
      </div>
      <div class="form-group">
        <label class="form-label">Theme Colours <span class="form-hint" style="display:inline;margin-left:6px">pick a swatch or type a hex value</span></label>
        <div class="color-picker-row">
          ${THEME_COLOR_NAMES.map((name, i) => {
    const val = /^#[0-9a-f]{6}$/i.test(themeParts[i] || '') ? themeParts[i] : THEME_COLOR_DEFAULTS[i];
    return `<div class="color-picker-item">
              <input type="color" id="tc_${i}" value="${val}" oninput="onThemeSwatchInput(${i})">
              <input type="text" class="tc-hex" id="tcx_${i}" value="${val}" maxlength="7" spellcheck="false" autocomplete="off"
                     oninput="onThemeHexInput(${i})" onblur="normalizeThemeHexInput(${i})">
              <span class="color-label">${name}</span>
            </div>`;
  }).join('')}
        </div>
        <input type="hidden" class="meta-field" data-metakey="theme_colours" id="theme_colours_field" value="${x(themeStr)}">
        <div class="theme-preview" id="theme-preview">
          <div class="tp-header">
            <span id="tp-icon" class="fa-preview" data-fallback="fa-solid fa-graduation-cap" style="font-size:1.5em;width:26px">${faIconHtml(hdVal, 'fa-solid fa-graduation-cap')}</span>
            <div class="tp-head-text">
              <div class="tp-title">${x(tpTitle)}</div>
              <div class="tp-sub">${x(tpSub)}</div>
            </div>
            <span class="tp-chip"><i class="fa-regular fa-clock" style="margin-right:4px"></i>Timetable</span>
          </div>
          <div class="tp-body">
            <div class="tp-module"><i class="fa-solid fa-layer-group"></i>Module — Lecture Slides</div>
            <div class="tp-row">
              <span class="tp-pill" style="background:var(--tp-primary,#3949ab)">Primary</span>
              <span class="tp-pill" style="background:var(--tp-secondary,#ffa726)">Secondary</span>
              <span class="tp-pill" style="background:var(--tp-tertiary,#2196f3)">Tertiary</span>
              <span class="tp-pill" style="background:var(--tp-accent,#9c27b0)">Accent</span>
              <span class="tp-pill" style="background:var(--tp-success,#43a047)">Success</span>
            </div>
          </div>
        </div>
        <div class="form-hint" style="margin-top:6px">Live preview of the public course page with these colours. <button type="button" class="link-btn" onclick="resetThemeColours()">Reset to default colours</button></div>
      </div>
    </div>
  </div>`;

  // ── Lecturers: the accounts assigned to this course in Settings (read-only here) ──
  const assigned = COURSE_LECTURERS.get(JSON.stringify([S.course, S.isArchive])) || [];
  h += `<div class="settings-group">
    <div class="settings-head"><span style="display:flex;align-items:center;gap:6px"><i class="fa-solid fa-user-tie"></i>Lecturers</span>
      ${canManageLecturerAssignments() ? `<button type="button" class="btn-circle" onclick="openAccessSettings()" title="Manage in Settings" aria-label="Manage in Settings"><i class="fa-solid fa-gear" aria-hidden="true"></i></button>` : ''}
    </div>
    <div class="settings-body">
      ${assigned.length ? `<div class="info-lecturers">${assigned.map(l =>
    `<span class="info-lecturer">${userAvatar(l.name, safeCourseUrl(l.photo), 'info-lecturer-avatar')}${x(l.name)}</span>`).join('')}</div>`
      : '<div class="form-hint">No lecturers assigned yet.</div>'}
      <div class="form-hint">Lecturers are the accounts assigned to this course in Settings. Their names and photos come from their profiles.</div>
    </div>
  </div>`;

  h += `</div>`;

  if (extras.length) {
    h += `<div style="margin-top:18px;margin-bottom:8px;font-size:0.72em;font-weight:700;color:#9e9e9e;text-transform:uppercase;letter-spacing:0.07em">Custom / Other Keys</div>`;
    for (const r of extras) {
      h += `<div class="material-card" data-custom-key="${x(r.b)}">
        <div class="card-main">
          <div class="card-title">${x(r.b)}</div>
          ${r.c ? `<div class="card-detail">${x(r.c)}</div>` : ''}
        </div>
        <div class="card-actions">
          <button class="btn-secondary btn-sm" onclick="openEditCustomMeta('${xjs(r.row_uid)}')"><i class="fa-solid fa-pen" style="margin-right:5px"></i>Edit</button>
          <button class="btn-red btn-sm" onclick="deleteRow('${xjs(r.row_uid)}')"><i class="fa-solid fa-trash" style="margin-right:5px"></i>Delete</button>
        </div>
      </div>`;
    }
  }

  body.innerHTML = h;
  body.querySelectorAll('[data-programmes-field]').forEach(renderProgrammeChips);
  body.querySelector('#info-date-presets')?.addEventListener('click', e => {
    const button = e.target.closest('[data-dates]');
    if (!button) return;
    const values = button.dataset.dates.split('|');
    DATE_KEYS.forEach((key, i) => {
      const input = body.querySelector(`.meta-field[data-metakey="${key}"]`);
      if (input) input.value = values[i] || (key === 'holidayweeks' ? '0' : '');
    });
    button.parentElement.querySelectorAll('[data-dates]').forEach(b => b.setAttribute('aria-pressed', String(b === button)));
    markDirty();
  });
  finishWeightsGroup(examLinks);
  finishSectionLoad(body);
  updateThemePreview();
}

const canManageLecturerAssignments = () => isCourseAdmin();

function updateDynamicCardLabel(input, fallback) {
  const lbl = input.closest('.dynamic-card')?.querySelector('.dcl-text');
  if (lbl) lbl.textContent = input.value.trim() || fallback;
}

// A timetable is one row: its handle, the Name (which suggests the site's class timetables and
// fills in both IDs from one), the two IDs, then Preview, Duplicate, Hide and Delete. Preview and
// Hide work as in the timetable panel: Preview shows the timetable from the IDs typed here, and a
// hidden timetable stays saved but off the course page. The rows drag into the course page's order.
function timetableCardHtml(n, metaMap) {
  return timetableRowHtml({
    name: metaMap[`timetable${n}_name`]?.c || '', tid: metaMap[`timetable${n}_id`]?.c || '',
    cid: metaMap[`class${n}_id`]?.c || '', hidden: metaMap[`timetable${n}_hidden`]?.c === '1',
  });
}

function timetableRowHtml({ name = '', tid = '', cid = '', hidden = false } = {}) {
  return `<div class="dynamic-card timetable-card${hidden ? ' is-hidden' : ''}">
    <div class="tt-row">
      <span class="drag-handle tt-grip" title="Drag to reorder"><i class="fa-solid fa-grip-vertical" aria-hidden="true"></i></span>
      <span class="tt-name-cell"><input type="text" name="tt_name" value="${x(name)}" placeholder="Name" aria-label="Name" data-suggest="class-timetable" autocomplete="off"><span class="badge tt-hidden-badge">Hidden</span></span>
      <input type="text" name="tt_id" value="${x(tid)}" inputmode="numeric" placeholder="Timetable ID" aria-label="Timetable ID" onchange="refreshTimetablePreview(this)">
      <input type="text" name="tt_class" value="${x(cid)}" inputmode="numeric" placeholder="Class ID" aria-label="Class ID" onchange="refreshTimetablePreview(this)">
      <span class="dynamic-card-actions">
        ${timetablePreviewButtonHtml(false)}
        <button class="btn-action-vis" type="button" onclick="copyTimetableCard(this)" title="Duplicate" aria-label="Duplicate timetable"><i class="fa-regular fa-copy" aria-hidden="true"></i></button>
        ${timetableHideButtonHtml(hidden)}
        <button class="btn-action-del" type="button" onclick="removeTimetableCard(this)" title="Delete" aria-label="Delete timetable"><i class="fa-solid fa-trash" aria-hidden="true"></i></button>
      </span>
      <input type="hidden" name="tt_hidden" value="${hidden ? '1' : ''}">
    </div>
    <div class="table-container tt-preview"><div class="tt-inner"></div></div>
  </div>`;
}

// ── The site's class timetables (the entries of /timetable/), offered under a Name ──
let _classTimetables = null, _classTimetablesLoad = null;
function loadClassTimetables() {
  _classTimetablesLoad ||= sb.from('timetable_rows').select('section,b,c,d,e').eq('type', 'entry').order('row_index')
    .then(({ data, error }) => (error ? [] : data || []), () => [])
    .then(rows => {
      _classTimetables = rows.filter(r => r.b && /^\d+$/.test(String(r.c || '').trim()) && /^\d+$/.test(String(r.d || '').trim()) && r.e !== '1')
        .map(r => ({ label: String(r.b).trim(), group: String(r.section || '').trim(), tid: String(r.c).trim(), cid: String(r.d).trim() }));
      return _classTimetables;
    });
  return _classTimetablesLoad;
}

SUGGEST_SOURCES['class-timetable'] = {
  items(input) {
    if (!_classTimetables) { loadClassTimetables().then(() => Suggest.refresh(input)); return []; }
    const card = input.closest('.timetable-card');
    const ids = card ? [card.querySelector('[name=tt_id]').value.trim(), card.querySelector('[name=tt_class]').value.trim()] : [];
    const words = foldText(input.value).split(' ').filter(Boolean);
    const matches = _classTimetables.filter(t => {
      const text = foldText(`${t.label} ${t.group}`);
      return words.every(w => text.includes(w));
    });
    // Already this one: nothing to offer.
    if (matches.length === 1 && matches[0].tid === ids[0] && matches[0].cid === ids[1]) return [];
    return matches.slice(0, 60).map(t => ({ value: t.label, label: t.label, detail: t.group, tid: t.tid, cid: t.cid }));
  },
  // Its IDs too, and the preview follows when it is open.
  picked(input, item) {
    const card = input.closest('.timetable-card');
    if (!card) return;
    card.querySelector('[name=tt_id]').value = item.tid;
    card.querySelector('[name=tt_class]').value = item.cid;
    markDirty();
    refreshTimetablePreview(input);
  },
};

function timetablePreviewButtonHtml(open) {
  const label = open ? 'Close preview' : 'Preview timetable';
  return `<button class="btn-action-test" type="button" data-tt-preview onclick="toggleTimetablePreview(this)" title="${label}" aria-label="${label}" aria-expanded="${open}"><i class="fa-solid ${open ? 'fa-calendar-xmark' : 'fa-calendar-week'}" aria-hidden="true"></i></button>`;
}

function timetableHideButtonHtml(hidden) {
  const label = hidden ? 'Hidden from the course page — click to show' : 'Shown on the course page — click to hide';
  return `<button class="btn-action-vis" type="button" data-tt-hide onclick="toggleTimetableHidden(this)" title="${label}" aria-label="${label}" aria-pressed="${hidden}"><i class="fa-solid ${hidden ? 'fa-eye-slash' : 'fa-eye'}" aria-hidden="true"></i></button>`;
}

function toggleTimetableHidden(button) {
  const card = button.closest('.timetable-card');
  const input = card.querySelector('[name=tt_hidden]');
  const hidden = input.value !== '1';
  input.value = hidden ? '1' : '';
  card.classList.toggle('is-hidden', hidden);
  button.outerHTML = timetableHideButtonHtml(hidden);
  markDirty(); // a programmatic value change fires no input event
}

async function toggleTimetablePreview(button, refresh = false) {
  const card = button.closest('.timetable-card');
  const container = card.querySelector('.tt-preview');
  const inner = container.querySelector('.tt-inner');
  if (container.classList.contains('visible') && !refresh) {
    hideTtPopover();
    container.classList.remove('visible');
    button.outerHTML = timetablePreviewButtonHtml(false);
    return;
  }
  if (!refresh) button.outerHTML = timetablePreviewButtonHtml(true);
  container.classList.add('visible');
  const tId = card.querySelector('[name=tt_id]').value.trim();
  const cId = card.querySelector('[name=tt_class]').value.trim();
  const key = `${tId}:${cId}`;
  card.dataset.previewKey = key;
  if (!/^\d+$/.test(tId) || !/^\d+$/.test(cId)) {
    inner.innerHTML = '<div class="tt-error">Enter the Timetable ID and Class ID (numbers) to preview.</div>';
    return;
  }
  inner.innerHTML = '<div class="iframe-loader"></div>';
  // The course page's request: on a lecturer website the proxy checks that lecturer's ID.
  const url = `${SUPABASE_URL}/functions/v1/eis-timetable?tId=${encodeURIComponent(tId)}&cId=${encodeURIComponent(cId)}` +
    (EMBEDDED_ADMIN_SITE ? '&lecturer=' + encodeURIComponent(EMBEDDED_ADMIN_SITE.id) : '');
  let html = '';
  try {
    const response = await fetch(url, { headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}` } });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    html = await response.text();
  } catch {
    html = '<div class="tt-error">Could not load the timetable. Try again later.</div>';
  }
  // Closed, or other IDs typed, while this one loaded.
  if (card.dataset.previewKey !== key || !container.classList.contains('visible')) return;
  if (!html.includes('<table')) {
    inner.innerHTML = html.includes('tt-error') ? DOMPurify.sanitize(html) : '<div class="tt-error">No timetable found for these IDs.</div>';
    return;
  }
  // FORCE_BODY keeps the fragment's <style> (its colours), which DOMPurify drops otherwise.
  inner.innerHTML = DOMPurify.sanitize(html, { ADD_TAGS: ['style'], FORCE_BODY: true });
  fitTimetable(container);
}

// Changed IDs reload an open preview.
function refreshTimetablePreview(input) {
  const card = input.closest('.timetable-card');
  if (card.querySelector('.tt-preview').classList.contains('visible')) toggleTimetablePreview(card.querySelector('[data-tt-preview]'), true);
}

// The previews' cell popovers, and their fit when the window resizes.
wireTimetableTooltips(document.getElementById('main-area'));
window.addEventListener('resize', () => {
  document.querySelectorAll('.tt-preview.visible').forEach(container => {
    if (container.querySelector('table')) fitTimetable(container);
  });
}, { passive: true });

// A new row, its Name ready: typing there finds the class timetable and fills in its IDs.
function addTimetableCard() {
  const list = document.getElementById('timetables-list');
  list.querySelector('#no-tt-msg')?.remove();
  list.insertAdjacentHTML('beforeend', timetableRowHtml());
  markDirty();
  list.lastElementChild.querySelector('[name=tt_name]').focus();
}

// The same timetable again, just below: usually another group's, with another Class ID.
function copyTimetableCard(btn) {
  const card = btn.closest('.timetable-card');
  const value = name => card.querySelector(`[name=${name}]`).value;
  card.insertAdjacentHTML('afterend', timetableRowHtml({ name: value('tt_name'), tid: value('tt_id'), cid: value('tt_class'), hidden: value('tt_hidden') === '1' }));
  markDirty();
  const copy = card.nextElementSibling;
  copy.classList.add('is-new');
  setTimeout(() => copy.classList.remove('is-new'), 1600);
  const name = copy.querySelector('[name=tt_name]');
  name.focus();
  name.select();
}

function removeTimetableCard(btn) {
  btn.closest('.dynamic-card').remove();
  markDirty();
  const list = document.getElementById('timetables-list');
  if (!list.querySelector('.dynamic-card')) {
    list.insertAdjacentHTML('beforeend', `<div id="no-tt-msg" class="form-hint" style="padding:4px 0">No timetables yet.</div>`);
  }
}

// ── Date/time conversion: "DD-MM-YYYY, HH:mm" ↔ "YYYY-MM-DDTHH:mm" ──
function toIsoDatetime(str) {
  if (!str) return '';
  const m = str.match(/^(\d{1,2})-(\d{1,2})-(\d{4})[,\s]+(\d{1,2}):(\d{2})/);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}T${m[4].padStart(2, '0')}:${m[5]}`;
  return '';
}
function fromIsoDatetime(str) {
  if (!str) return '';
  const m = str.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  if (m) return `${m[3]}-${m[2]}-${m[1]}, ${m[4]}:${m[5]}`;
  return str;
}

// ── Link preview button ──
function updateLinkPreview(inp, btn) {
  refreshLinksCount(inp);
  if (typeof btn === 'string') btn = document.getElementById(btn);
  if (!btn) return;
  const url = inp.value.trim();
  btn.href = safeCourseUrl(url) || '#';
  btn.style.display = url ? 'flex' : 'none';
}
function updatePhotoPreview(inp, img) {
  if (!img) return;
  const url = inp.value.trim();
  img.src = safeCourseUrl(url) || '';
  img.style.display = url ? 'block' : 'none';
}

// ── Autofill Google Drive / OneDrive links ──
function autofillDriveLink(inp, force = false) {
  const url = inp.value.trim();
  // Leaving the field fills only a link that changed, so tabbing through it keeps View and
  // Download links set by hand. data-filled holds the link they were last filled from.
  if (!url || (!force && inp.dataset.filled === url)) return;
  let viewUrl = '', dlUrl = '';

  // Google Drive file (PDF, PPTX, etc.)
  let m = url.match(/drive\.google\.com\/file\/d\/([^\/\?&#]+)/);
  if (m) {
    const id = m[1];
    viewUrl = `https://drive.google.com/file/d/${id}/preview`;
    dlUrl = `https://drive.google.com/uc?export=download&id=${id}`;
  }
  // Docs, Sheets and Slides view in Google's full viewer (the sharing link). /preview is
  // the embed renderer: in a new tab it intermittently fails with "Google Docs encountered
  // an error" (several signed-in accounts, large decks). On phones the link may open the app.
  // Google Docs
  if (!viewUrl) {
    m = url.match(/docs\.google\.com\/document\/d\/([^\/\?&#]+)/);
    if (m) { const id = m[1]; viewUrl = `https://docs.google.com/document/d/${id}/edit?usp=sharing`; dlUrl = `https://docs.google.com/document/d/${id}/export?format=pdf`; }
  }
  // Google Sheets
  if (!viewUrl) {
    m = url.match(/docs\.google\.com\/spreadsheets\/d\/([^\/\?&#]+)/);
    if (m) { const id = m[1]; viewUrl = `https://docs.google.com/spreadsheets/d/${id}/edit?usp=sharing`; dlUrl = `https://docs.google.com/spreadsheets/d/${id}/export?format=xlsx`; }
  }
  // Google Slides
  if (!viewUrl) {
    m = url.match(/docs\.google\.com\/presentation\/d\/([^\/\?&#]+)/);
    if (m) { const id = m[1]; viewUrl = `https://docs.google.com/presentation/d/${id}/edit?usp=sharing`; dlUrl = `https://docs.google.com/presentation/d/${id}/export/pptx`; }
  }
  // Google Drive open?id=...
  if (!viewUrl) {
    m = url.match(/drive\.google\.com\/open\?id=([^&]+)/);
    if (m) { const id = m[1]; viewUrl = `https://drive.google.com/file/d/${id}/preview`; dlUrl = `https://drive.google.com/uc?export=download&id=${id}`; }
  }
  // OneDrive 1drv.ms / onedrive.live.com
  if (!viewUrl && (url.includes('1drv.ms') || url.includes('onedrive.live.com'))) {
    viewUrl = url; dlUrl = url.replace(/\?.*$/, '').replace(/embed$/, 'download');
  }
  // SharePoint / OneDrive for Business
  if (!viewUrl && url.includes('sharepoint.com')) {
    viewUrl = url.includes('?') ? url + '&web=1' : url + '?web=1'; dlUrl = url;
  }

  if (!viewUrl) {
    if (force) toast('Unrecognised link, use a Google Drive or OneDrive URL', 'err');
    return;
  }
  const viewEl = document.getElementById('mf_e');
  const dlEl = document.getElementById('mf_f');
  if (viewEl) { viewEl.value = viewUrl; updateLinkPreview(viewEl, 'lp_e'); }
  if (dlEl) { dlEl.value = dlUrl; updateLinkPreview(dlEl, 'lp_f'); }
  inp.dataset.filled = url;
  toast('View & Download links filled', 'ok');
}

// ── Google Drive Picker ──
// Browse Drive, or upload into it, instead of pasting a link. Sign-in grants no Drive scope,
// so the GIS token client asks for one (consent the first time only). drive.file reaches only
// the files picked or uploaded here, which is enough to share an upload with students. The
// file then goes through autofillDriveLink(), like a pasted link.
const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
const DRIVE_API = 'https://www.googleapis.com/drive/v3';
const DRIVE_FOLDER_TYPE = 'application/vnd.google-apps.folder';
const DRIVE_UPLOAD_ROOT = 'Syllabase';
const GOOGLE_API_KEY = window.TEACHING_CONFIG.googleApiKey || '';
const GOOGLE_APP_ID = String(GOOGLE_CLIENT_ID).split('-')[0]; // project number = numeric client-id prefix
let _driveToken = null;         // { value, expiresAt }
let _driveTokenClient = null;
let _driveTokenWaiters = null;  // calls waiting on Google's window, while it is open
let _driveFolders = {};         // "parentId/name" → folder id, for this session
let _pickerApiLoaded = false;
let _shareApiLoaded = false;
let _pickerScrollY = 0;
let _pickerScrollLocked = false;
let _googleOpener = null;       // what had focus when Drive, Upload or Sharing was clicked
let _googleFocusWatch = null;   // MutationObserver while Google's picker or sharing screen is up

// Freeze the page while the picker is up, so Google's window.scrollTo can't move it.
function lockPickerScroll() {
  if (_pickerScrollLocked) return;
  _pickerScrollY = window.scrollY || window.pageYOffset || 0;
  document.body.style.position = 'fixed';
  document.body.style.top = `-${_pickerScrollY}px`;
  document.body.style.left = '0';
  document.body.style.right = '0';
  _pickerScrollLocked = true;
}

function unlockPickerScroll() {
  if (!_pickerScrollLocked) return;
  document.body.style.position = '';
  document.body.style.top = '';
  document.body.style.left = '';
  document.body.style.right = '';
  window.scrollTo(0, _pickerScrollY);
  _pickerScrollLocked = false;
}

// Google's picker and sharing screen are iframes, and closing one leaves the keyboard in it:
// Ctrl+S opened the browser's Save Page, and Escape did nothing, until a click on the page.
// Once every iframe that appeared with the screen is gone, focus goes back to what opened it.
// A watch already up also covers the sharing screen that follows the picker.
function watchGoogleDialogFocus() {
  if (_googleFocusWatch) return;
  const before = new Set([...document.querySelectorAll('iframe')].filter(isOnScreen));
  let opened = false;
  const watch = _googleFocusWatch = new MutationObserver(() => {
    if ([...document.querySelectorAll('iframe')].some(f => !before.has(f) && isOnScreen(f))) { opened = true; return; }
    if (!opened) return;
    watch.disconnect();
    _googleFocusWatch = null;
    returnFocusFromGoogle();
  });
  watch.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['style', 'class', 'hidden'] });
}

// Shown at a usable size; Google's 1px message iframes parked off-screen don't count.
function isOnScreen(el) {
  const r = el.getBoundingClientRect();
  return r.width > 20 && r.height > 20 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth &&
    (!el.checkVisibility || el.checkVisibility({ visibilityProperty: true }));
}

// Back to the Drive / Upload button; when that is gone (Sharing's ⋯ menu has closed), to the page.
function returnFocusFromGoogle() {
  const opener = _googleOpener;
  if (opener && opener !== document.body && opener.isConnected && opener.getClientRects().length) {
    opener.focus({ preventScroll: true });
    return;
  }
  if (document.activeElement?.tagName === 'IFRAME') document.activeElement.blur();
  window.focus();
}

function loadPickerApi() {
  return new Promise((resolve, reject) => {
    if (_pickerApiLoaded) return resolve();
    if (!window.gapi) return reject(new Error('Google API not loaded yet — try again in a moment'));
    gapi.load('picker', {
      callback: () => { _pickerApiLoaded = true; resolve(); },
      onerror: () => reject(new Error('Drive picker failed to load')),
    });
  });
}

function getDriveToken() {
  return new Promise((resolve, reject) => {
    // Reuse a still-valid token (with a 60s safety margin) to avoid re-prompting.
    if (_driveToken && _driveToken.expiresAt > Date.now() + 60000) return resolve(_driveToken.value);
    if (!window.google?.accounts?.oauth2) return reject(new Error('Google sign-in not loaded yet'));
    // A click while Google's window is still open waits for the same answer.
    if (_driveTokenWaiters) return _driveTokenWaiters.push({ resolve, reject });
    _driveTokenWaiters = [{ resolve, reject }];
    if (!_driveTokenClient) {
      _driveTokenClient = google.accounts.oauth2.initTokenClient({
        client_id: GOOGLE_CLIENT_ID, scope: DRIVE_SCOPE, callback: settleDriveToken, error_callback: settleDriveToken,
      });
    }
    // Empty prompt = silent when already granted, consent only on first use. hint = the
    // signed-in admin's email so Google skips the account chooser and reuses that account.
    _driveTokenClient.requestAccessToken({ prompt: '', hint: S.admin?.email || '' });
  });
}

const DRIVE_TOKEN_ERRORS = {
  popup_failed_to_open: "The browser blocked Google's window. Allow pop-ups for this site, then try again.",
  popup_closed: "Google's window was closed before Drive access was given.",
  access_denied: 'Google Drive access was not allowed. Tick Google Drive when Google asks.',
};

// Google's answer: a token, a refusal, or (error_callback) a window that was blocked or
// closed. Without the last, a blocked pop-up left Drive, Upload and Sharing doing nothing.
function settleDriveToken(resp) {
  const waiters = _driveTokenWaiters || [];
  _driveTokenWaiters = null;
  const code = resp.type || resp.error ||
    (google.accounts.oauth2.hasGrantedAllScopes(resp, DRIVE_SCOPE) ? '' : 'access_denied'); // Drive unticked
  if (!code) _driveToken = { value: resp.access_token, expiresAt: Date.now() + (Number(resp.expires_in) * 1000) };
  const error = code && new Error(DRIVE_TOKEN_ERRORS[code] || resp.message || resp.error_description || code);
  waiters.forEach(w => (error ? w.reject(error) : w.resolve(_driveToken.value)));
}

async function openDrivePicker(inp) {
  if (!inp) return;
  _googleOpener = document.activeElement;
  try {
    const [token] = await Promise.all([getDriveToken(), loadPickerApi()]);
    // Tabs: My Drive opens at its top level with folders to open, as on drive.google.com,
    // instead of every file at once. Then Shared with me, Shared drives and Recent.
    const myDrive = new google.picker.DocsView(google.picker.ViewId.DOCS)
      .setParent('root').setIncludeFolders(true).setSelectFolderEnabled(false);
    const sharedWithMe = new google.picker.DocsView(google.picker.ViewId.DOCS)
      .setOwnedByMe(false).setIncludeFolders(true).setSelectFolderEnabled(false);
    const sharedDrives = new google.picker.DocsView(google.picker.ViewId.DOCS)
      .setEnableDrives(true).setIncludeFolders(true).setSelectFolderEnabled(false);
    showDrivePicker(token, [myDrive, sharedWithMe, sharedDrives, google.picker.ViewId.RECENTLY_PICKED],
      doc => {
        fillPickedFile(inp, doc);
        showDriveShareDialog(token, doc.id);
      });
  } catch (e) {
    unlockPickerScroll();
    toast('Could not open Google Drive: ' + e.message, 'err');
  }
}

// Uploads through Google's own upload screen into "Syllabase / <course>" in My Drive, shares
// the file so students can open it, then shows the sharing screen to check or change that.
// Google's screen is used instead of a file input because the browser won't open a file
// chooser once the Drive consent popup has run.
async function uploadToDrive(inp) {
  if (!inp) return;
  _googleOpener = document.activeElement;
  try {
    const [token] = await Promise.all([getDriveToken(), loadPickerApi()]);
    const path = [DRIVE_UPLOAD_ROOT, driveCourseFolderName()];
    const upload = new google.picker.DocsUploadView().setParent(await driveFolder(token, path));
    showDrivePicker(token, [upload], async doc => {
      fillPickedFile(inp, doc);
      await shareDriveFile(token, doc.id);
      showDriveShareDialog(token, doc.id);
    }, 'Upload to Google Drive: ' + path.join(' / '));
  } catch (e) {
    unlockPickerScroll();
    toast('Could not upload to Google Drive: ' + e.message, 'err');
  }
}

function showDrivePicker(token, views, onPicked, title) {
  if (_pickerScrollLocked) return; // one picker at a time (a double click)
  // Size the dialog to the viewport (CSS also clamps it), so it stays usable on
  // phones instead of overflowing at Google's fixed default size.
  const w = Math.min(1051, Math.max(320, Math.floor(window.innerWidth * 0.95)));
  const h = Math.min(650, Math.max(380, Math.floor(window.innerHeight * 0.9)));
  const builder = new google.picker.PickerBuilder()
    .setAppId(GOOGLE_APP_ID)
    .setOrigin(window.location.protocol + '//' + window.location.host)
    .setOAuthToken(token)
    .setSize(w, h)
    .setCallback((data) => onDrivePicked(data, onPicked));
  views.forEach(view => builder.addView(view));
  if (title) builder.setTitle(title);
  if (GOOGLE_API_KEY) builder.setDeveloperKey(GOOGLE_API_KEY);
  lockPickerScroll();          // freeze the page before the dialog appears
  watchGoogleDialogFocus();
  builder.build().setVisible(true);
}

function onDrivePicked(data, onPicked) {
  // The picker occasionally leaves the busy cursor set after LOADED fires; clear it
  // defensively on every callback so it can't get stuck once the dialog is up.
  document.body.style.cursor = '';
  if (!data) return;
  // LOADED just means the dialog rendered — keep the scroll lock in place. Any other
  // terminal action (PICKED / CANCEL) closes the dialog, so release the page then.
  if (data.action === google.picker.Action.LOADED) return;
  unlockPickerScroll();
  if (data.action !== google.picker.Action.PICKED) return;
  const doc = data.docs && data.docs[0];
  if (doc) onPicked(doc);
}

// The file's link, then View/Download through the paste path, the title and Subtitle while
// empty, and an icon for its type.
function fillPickedFile(inp, doc) {
  inp.value = doc.url || `https://drive.google.com/file/d/${doc.id}/view`;
  autofillDriveLink(inp, true);
  const title = document.getElementById('mf_c');
  if (title && !title.value.trim() && doc.name) title.value = pickedFileTitle(doc);
  applyPickedFileType(inp, doc);
  markDirty();
}

// The name without its extension. Docs, Sheets and Slides have none, so "Lecture 3.2 Notes"
// stays whole; an extension has a letter, so "Week 1.2" does too.
function pickedFileTitle(doc) {
  if (/^application\/vnd\.google-apps\./.test(doc.mimeType || '')) return doc.name;
  return doc.name.replace(/\.(?=[a-z0-9]*[a-z])[a-z0-9]{1,5}$/i, '');
}

// "CE 132 Structural Analysis (Fall 2026)": the course's upload folder.
function driveCourseFolderName() {
  const header = COURSE_HEADERS.get(JSON.stringify([S.course, S.isArchive])) || {};
  const term = [header.semester, header.year].filter(Boolean).join(' ');
  return courseLabel(header, S.course) + (term ? ` (${term})` : '');
}

// The id of a folder path in My Drive, created where missing. drive.file sees only folders
// this site created, so a hand-made folder with the same name is not reused.
async function driveFolder(token, names) {
  let parent = 'root';
  for (const name of names) {
    const key = parent + '/' + name;
    if (!_driveFolders[key]) {
      const q = `name = '${name.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}' and '${parent}' in parents` +
        ` and mimeType = '${DRIVE_FOLDER_TYPE}' and trashed = false`;
      const found = await driveRequest(token, `/files?pageSize=1&fields=files(id)&q=${encodeURIComponent(q)}`);
      _driveFolders[key] = found.files?.[0]?.id || (await driveRequest(token, '/files?fields=id',
        { method: 'POST', body: { name, mimeType: DRIVE_FOLDER_TYPE, parents: [parent] } })).id;
    }
    parent = _driveFolders[key];
  }
  return parent;
}

// Anyone with the link can view the upload, so students can open it from the course page.
async function shareDriveFile(token, id) {
  try {
    await driveRequest(token, `/files/${encodeURIComponent(id)}/permissions?supportsAllDrives=true`,
      { method: 'POST', body: { type: 'anyone', role: 'reader' } });
    toast('Uploaded. Anyone with the link can view it.', 'ok');
  } catch (e) {
    toast(`Uploaded, but not shared: ${e.message} Choose who can open it on the sharing screen.`, 'err');
  }
}

// Google's own sharing screen for a picked or uploaded file, so who can open it is set or
// checked every time. Google needs third-party cookies for it, and the browser signed in
// to the same account; without them the screen shows its own error.
async function showDriveShareDialog(token, id) {
  try {
    await loadShareApi();
    const share = new gapi.drive.share.ShareClient();
    share.setOAuthToken(token);
    share.setItemIds([id]);
    watchGoogleDialogFocus();
    share.showSettingsDialog();
  } catch (e) {
    toast(`Could not open the sharing screen: ${e.message} Check the file's sharing in Google Drive.`, 'err');
  }
}

// The file id in a Google Drive, Docs, Sheets or Slides link, or ''.
function driveFileId(url) {
  const m = String(url || '').match(/(?:drive|docs)\.google\.com\/(?:file|document|spreadsheets|presentation)\/d\/([\w-]+)/)
    || String(url || '').match(/drive\.google\.com\/(?:open|uc)\?(?:.*&)?id=([\w-]+)/);
  return m ? m[1] : '';
}

// A file card's Drive file: from its Link, View, Download or a button's link.
function rowDriveFileId(row) {
  if (!row || isPigeon(row)) return '';
  return [row.h, row.e, row.f, ...customButtonsOf(row.g).map(b => b.url)].map(driveFileId).find(Boolean) || '';
}

// Sharing sits in a file's ⋯ menu when one of its links is a Google Drive file.
function sharingMenuItems(row) {
  return rowDriveFileId(row) ? [{ label: 'Sharing', icon: 'fa-solid fa-user-plus', action: 'manageDriveSharing(this)' }] : [];
}

// The sharing screen for a file already on the page, to change who can open it without
// uploading it again. drive.file only reaches files picked or uploaded here with this Google
// account, so any other file (a pasted link, a colleague's upload) opens in Google Drive.
async function manageDriveSharing(button) {
  const id = rowDriveFileId(ROW_STORE[button.closest('[data-uid]')?.dataset.uid]);
  if (!id) return;
  _googleOpener = document.activeElement;
  try {
    const token = await getDriveToken(); // first, while the click still allows Google's popup
    const file = await driveRequest(token, `/files/${encodeURIComponent(id)}?fields=capabilities(canShare)&supportsAllDrives=true`);
    if (!file.capabilities?.canShare) {
      toast('Your Google account cannot change who can open this file. Ask its owner.', 'err');
      return;
    }
    showDriveShareDialog(token, id);
  } catch (e) {
    if (e.status !== 404) { toast('Could not open the sharing screen: ' + e.message, 'err'); return; }
    const tab = window.open(`https://drive.google.com/open?id=${encodeURIComponent(id)}`, '_blank');
    if (tab) tab.opener = null;
    if (tab) toast('This file was not picked or uploaded here with your account, so it opened in Google Drive. Use Share there.');
    else toast('This file was not picked or uploaded here with your account. Open it in Google Drive and use Share there.', 'err');
  }
}

function loadShareApi() {
  return new Promise((resolve, reject) => {
    if (_shareApiLoaded) return resolve();
    if (!window.gapi) return reject(new Error('Google API not loaded yet.'));
    gapi.load('drive-share', {
      callback: () => { _shareApiLoaded = true; resolve(); },
      onerror: () => reject(new Error('Google sharing failed to load.')),
    });
  });
}

async function driveRequest(token, path, { method = 'GET', body } = {}) {
  const res = await fetch(DRIVE_API + path, {
    method, body: body && JSON.stringify(body),
    headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }
  });
  const data = await res.json().catch(() => ({}));
  if (res.ok) return data;
  if (res.status === 401) _driveToken = null; // expired or revoked: ask Google again next time
  const message = data.error?.message || `Google Drive error ${res.status}.`;
  const error = new Error(/Drive API has not been used|is disabled/i.test(message)
    ? 'The Google Drive API is turned off in Google Cloud.' : message);
  error.status = res.status; // 404: missing, or not reachable with drive.file
  throw error;
}

function syncThemeColourField() {
  const vals = [0, 1, 2, 3, 4].map(i => {
    const el = document.getElementById('tc_' + i);
    return el ? el.value : '';
  });
  const field = document.getElementById('theme_colours_field');
  if (field) field.value = vals.join(', ');
}

// Accepts "#abc", "abc", "#aabbcc" or "aabbcc"; returns canonical "#aabbcc" or null.
function normalizeHexColour(s) {
  s = String(s || '').trim().replace(/^#?/, '#');
  if (/^#[0-9a-fA-F]{3}$/.test(s)) s = '#' + [...s.slice(1)].map(c => c + c).join('');
  return /^#[0-9a-fA-F]{6}$/.test(s) ? s.toLowerCase() : null;
}

function onThemeSwatchInput(i) {
  const sw = document.getElementById('tc_' + i);
  const tx = document.getElementById('tcx_' + i);
  if (sw && tx) { tx.value = sw.value; tx.classList.remove('invalid'); }
  syncThemeColourField();
  updateThemePreview();
}

// Hex typed → only mirror into the swatch once it parses; flag it red while it doesn't.
function onThemeHexInput(i) {
  const tx = document.getElementById('tcx_' + i);
  if (!tx) return;
  const hex = normalizeHexColour(tx.value);
  tx.classList.toggle('invalid', !hex);
  if (!hex) return;
  const sw = document.getElementById('tc_' + i);
  if (sw) sw.value = hex;
  syncThemeColourField();
  updateThemePreview();
}

// On blur, snap the hex box back to the swatch's canonical value (fixes half-typed input).
function normalizeThemeHexInput(i) {
  const tx = document.getElementById('tcx_' + i);
  const sw = document.getElementById('tc_' + i);
  if (tx && sw) { tx.value = sw.value; tx.classList.remove('invalid'); }
}

function resetThemeColours() {
  THEME_COLOR_DEFAULTS.forEach((hex, i) => {
    const sw = document.getElementById('tc_' + i);
    if (sw) sw.value = hex;
    const tx = document.getElementById('tcx_' + i);
    if (tx) { tx.value = hex; tx.classList.remove('invalid'); }
  });
  syncThemeColourField();
  updateThemePreview();
  markDirty(); // programmatic value changes don't fire the delegated input listener
}

// Repaints the mini course-page mock from the current picker values via its --tp-* props.
function updateThemePreview() {
  const prev = document.getElementById('theme-preview');
  if (!prev) return;
  const vals = [0, 1, 2, 3, 4].map(i => document.getElementById('tc_' + i)?.value || THEME_COLOR_DEFAULTS[i]);
  prev.style.setProperty('--tp-primary', vals[0]);
  prev.style.setProperty('--tp-primary-dark', darkenHex(vals[0], 0.25));
  prev.style.setProperty('--tp-secondary', vals[1]);
  prev.style.setProperty('--tp-tertiary', vals[2]);
  prev.style.setProperty('--tp-accent', vals[3]);
  prev.style.setProperty('--tp-success', vals[4]);
}

function updateGradeTotal() {
  const inputs = document.querySelectorAll('.grade-val, .grade-val-multi');
  let t = 0;
  inputs.forEach(i => t += parseFloat(i.value) || 0);
  const el = document.getElementById('grade-total');
  if (el) {
    el.textContent = t;
    el.style.color = Math.abs(t - 100) < 0.01 ? 'var(--success-color)' : (t > 100 ? 'var(--danger-color)' : 'var(--primary-color)');
  }
}

const GRADING_DRAG_HANDLE = '<td class="gt-drag"><div class="drag-handle" title="Drag to reorder"><i class="fa-solid fa-grip-vertical"></i></div></td>';

function gradingCatHeadHtml(cat, withAdd) {
  return `<tr class="grading-cat-head" data-cat="${cat.id}">
      ${GRADING_DRAG_HANDLE}
      <td colspan="4"><i class="${cat.icon}" style="margin-right:6px;opacity:0.6;width:14px;text-align:center;display:inline-block"></i>${x(cat.label)}</td>
      <td class="gt-del">${withAdd ? `<button type="button" class="btn-secondary btn-icon" onclick="addGradingRow('${cat.id}')" title="Add ${x(cat.label)}"><i class="fa-solid fa-plus"></i></button>` : ''}</td>
    </tr>`;
}

function gradingRowHtml(catId, label, key, row) {
  const val = row?.c || '';
  const done = row?.d || '';
  // data-orig-key: the saved key, so exams can follow when the entries are renumbered.
  return `<tr class="grading-row" data-cat="${x(catId)}"${row ? ` data-orig-key="${x(key)}"` : ''}>
      ${GRADING_DRAG_HANDLE}
      <td class="gt-label"><span class="gt-name">${x(label)}</span></td>
      <td class="gt-pct"><input type="number" min="0" max="100" class="grade-val-multi" data-key="${x(key)}" value="${x(val)}" oninput="updateGradeTotal()"></td>
      <td class="gt-unit">%</td>
      <td class="gt-done"><select class="grade-done-multi" data-donekey="${x(key)}">
        <option value=""${done === '' ? ' selected' : ''}>—</option>
        <option value="Done"${done === 'Done' ? ' selected' : ''}>Done</option>
      </select></td>
      <td class="gt-del"><button type="button" class="btn-red btn-icon" onclick="removeGradingRow(this)" title="Remove"><i class="fa-solid fa-xmark"></i></button></td>
    </tr>`;
}

// Fixed (non-multi) categories — e.g. Final, Attendance — get a header for visual parity
// with the multi-entry categories, but their single row has no add/remove controls.
function fixedGradingRowHtml(cat, row) {
  const val = row?.c || '';
  const done = row?.d || '';
  return `<tr>
      <td class="gt-drag"></td>
      <td class="gt-label">${x(cat.label)}</td>
      <td class="gt-pct"><input type="number" min="0" max="100" class="grade-val" data-key="${x(cat.key)}" value="${x(val)}" oninput="updateGradeTotal()"></td>
      <td class="gt-unit">%</td>
      <td class="gt-done"><select class="grade-done" data-donekey="${x(cat.key)}">
        <option value=""${done === '' ? ' selected' : ''}>—</option>
        <option value="Done"${done === 'Done' ? ' selected' : ''}>Done</option>
      </select></td>
      <td class="gt-del"></td>
    </tr>`;
}

// Each category is its own <tbody>, so it drags as a block with its entries (as a module
// with its materials), and a multi category's entries drag within it.
function renderGradingRows(metaMap) {
  let total = 0;
  let html = '';
  for (const cat of orderedGradingCategories(metaMap[GRADING_ORDER_KEY]?.c)) {
    html += `<tbody class="grading-cat" data-cat="${cat.id}">`;
    if (!cat.multi) {
      const row = metaMap[cat.key];
      total += parseFloat(row?.c || '') || 0;
      html += gradingCatHeadHtml(cat, false);
      html += fixedGradingRowHtml(cat, row);
      html += '</tbody>';
      continue;
    }
    html += gradingCatHeadHtml(cat, true);
    const entries = gradingEntriesFor(cat, metaMap);
    entries.forEach((e, i) => {
      const row = metaMap[e.key];
      total += parseFloat(row?.c || '') || 0;
      // Only number entries once there are 2+ (e.g. "Quiz" alone, but "Quiz 1"/"Quiz 2" when there are several).
      const label = entries.length > 1 ? `${cat.label} ${i + 1}` : cat.label;
      html += gradingRowHtml(cat.id, label, e.key, row);
    });
    html += '</tbody>';
  }
  return { html, total };
}

function relabelGradingCategory(catId) {
  const cat = GRADING_CATEGORIES.find(c => c.id === catId);
  if (!cat) return;
  const rows = document.querySelectorAll(`tr.grading-row[data-cat="${catId}"]`);
  rows.forEach((row, i) => {
    const name = row.querySelector('.gt-name');
    if (name) name.textContent = rows.length > 1 ? `${cat.label} ${i + 1}` : cat.label;
  });
}

function addGradingRow(catId) {
  const cat = GRADING_CATEGORIES.find(c => c.id === catId);
  if (!cat) return;
  const head = document.querySelector(`tr.grading-cat-head[data-cat="${catId}"]`);
  if (!head) return;
  const rows = document.querySelectorAll(`tr.grading-row[data-cat="${catId}"]`);
  const n = rows.length + 1;
  const html = gradingRowHtml(catId, cat.label, `${catId}${n}_percentage`, null);
  const last = rows.length ? rows[rows.length - 1] : head;
  last.insertAdjacentHTML('afterend', html);
  relabelGradingCategory(catId);
  updateGradeTotal();
}

function removeGradingRow(btn) {
  const tr = btn.closest('tr');
  const catId = tr.dataset.cat;
  tr.remove();
  relabelGradingCategory(catId);
  updateGradeTotal();
}

async function saveSettings({ quiet = false } = {}) {
  if (!requirePermission(canEditSection('info'))) return false;
  const btn = document.getElementById('section-save-btn');
  const origHtml = btn ? btn.innerHTML : '';
  const resetBtn = () => { if (btn) { btn.disabled = false; btn.innerHTML = origHtml; } };
  if (btn) { btn.disabled = true; btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin" style="margin-right:6px"></i>Saving…'; }

  const { data: existing, error: fetchError } = await sb.from('course_rows').select('*')
    .eq('sheet_name', S.course).eq('is_archive', S.isArchive).eq('type', 'metadata');
  if (fetchError) { toast('Save failed: ' + fetchError.message, 'err'); resetBtn(); return false; }
  const existMap = {};
  let maxIdx = 0;
  for (const r of (existing || [])) { existMap[r.b] = r; if (r.row_index > maxIdx) maxIdx = r.row_index; }

  const toUpsert = [];
  const base = { sheet_name: S.course, is_archive: S.isArchive, type: 'metadata', d: '', e: '', f: '', g: '', h: '', i: '', j: '' };

  const pushField = (key, val, extra = {}) => {
    if (!val && !existMap[key]) return;
    const uid = existMap[key]?.row_uid || newCourseRowUid();
    const idx = existMap[key]?.row_index || (maxIdx += 10, maxIdx);
    toUpsert.push({ ...base, row_uid: uid, row_index: idx, b: key, c: val, ...extra });
  };

  for (const inp of document.querySelectorAll('.meta-field')) {
    const key = inp.dataset.metakey;
    if (!key || !canEditMetadata(key)) continue;
    pushField(key, key === 'header_decoration' ? faIconClass(inp.value) : inp.value.trim());
  }

  const { error } = await saveCourseRows(toUpsert, []);
  if (error) { toast('Save failed: ' + error.message, 'err'); resetBtn(); return false; }

  // Timetables and the weights save separately (saveTimetablesWork/saveGradingSettings), not here.

  resetBtn();
  if (!quiet) {
    toast('Settings saved', 'ok');
    rememberSavedSection();
  }
  await loadSidebar();
  await fillCourseHeader(S.course, S.isArchive);
  return true;
}

function openEditCustomMeta(uid) {
  if (!requirePermission(canEditMetadata(ROW_STORE[uid]?.b))) return;
  const row = ROW_STORE[uid];
  if (!row) return;
  document.getElementById('modal-title').textContent = 'Edit: ' + row.b;
  document.getElementById('modal-body').innerHTML = `
    <input type="hidden" id="m_uid" value="${x(row.row_uid)}">
    <input type="hidden" id="m_sheet" value="${x(row.sheet_name)}">
    <input type="hidden" id="m_archive" value="${row.is_archive}">
    <input type="hidden" id="m_index" value="${row.row_index}">
    <input type="hidden" id="m_type" value="_custom">
    <div class="form-group"><label class="form-label">Key</label><input type="text" id="mf_b" value="${x(row.b)}" ${isCourseAdmin() ? '' : 'disabled'}></div>
    <div class="form-group"><label class="form-label">Value</label><input type="text" id="mf_c" value="${x(row.c || '')}"></div>
    <div class="form-group"><label class="form-label">Status (col D)</label><input type="text" id="mf_d" value="${x(row.d || '')}"></div>
  `;
  FIELDS['_custom'] = [{ col: 'b' }, { col: 'c' }, { col: 'd' }];
  document.getElementById('modal-foot').style.display = '';
  // The shared modal's button keeps the last dialog's label (New course, Copy) otherwise.
  document.getElementById('modal-save').innerHTML = '<i class="fa-solid fa-check" style="margin-right:5px"></i>Save';
  document.getElementById('modal-save').onclick = modalSave;
  document.getElementById('modal-overlay').classList.add('open');
}

// ─────────────────────────────────────────────────────────────────────────────
// Module hierarchy (modules + materials + funfacts)
// ─────────────────────────────────────────────────────────────────────────────

// ── Row actions ──────────────────────────────────────────────────────────
// Every row shows at most a quiet Edit, an "Add" menu when it holds items, and a ⋯ menu
// for everything else (Delete lives there, so it is never one stray tap away). Menus are
// part of the row, so their actions find the row with closest('[data-uid]'); they are
// positioned with fixed coordinates so rounded, clipped containers never cut them off.
function rowEditBtn(uid, label = 'Edit') {
  return `<button type="button" class="row-edit-btn" title="${label}" aria-label="${label}" onclick="openInlineEdit('${xjs(uid)}')"><i class="fa-solid fa-pen" aria-hidden="true"></i><span>Edit</span></button>`;
}

// A text menu also takes an icon, which stands in for the text on phones. An item without an
// action carries attributes (`attrs`) for a click handler further up instead. With `glyph`
// the button is that icon alone (stateButtonHtml); an item with `checked` is a choice.
function rowMenuHtml(items, { text = '', icon = '', label = 'More actions', glyph = '', className = '' } = {}) {
  const face = text ? `${icon ? `<i class="${icon} row-menu-icon" aria-hidden="true"></i>` : ''}<span>${text}</span><i class="fa-solid fa-chevron-down row-menu-caret" aria-hidden="true"></i>`
    : `<i class="${glyph || 'fa-solid fa-ellipsis'}" aria-hidden="true"></i>`;
  return `<div class="row-menu${className ? ` ${className}` : ''}">
    <button type="button" class="row-menu-btn${text ? ' has-text' : ''}" aria-haspopup="menu" aria-expanded="false" aria-label="${label}" title="${label}"
      onclick="toggleRowMenu(this)">${face}</button>
    <div class="row-menu-list" role="menu" hidden>${items.map(item => {
    // { separator: true }: a thin rule between groups of items.
    if (item.separator) return '<hr class="row-menu-sep" aria-hidden="true">';
    const choice = 'checked' in item;
    const cls = [item.danger && 'is-danger', choice && 'is-choice', item.checked && 'is-checked'].filter(Boolean).join(' ');
    return `<button type="button" role="${choice ? 'menuitemradio' : 'menuitem'}"${choice ? ` aria-checked="${!!item.checked}"` : ''}${cls ? ` class="${cls}"` : ''}${item.attrs ? ` ${item.attrs}` : ''}${item.title ? ` title="${x(item.title)}"` : ''}${item.disabled ? ' disabled' : ''} onclick="closeRowMenus();${item.action || ''}"><i class="${item.icon}" aria-hidden="true"></i>${item.hint
      ? `<span class="row-menu-text"><span>${item.label}</span><small>${item.hint}</small></span>` : item.label}${item.checked ? '<i class="fa-solid fa-check row-menu-check" aria-hidden="true"></i>' : ''}</button>`;
  }).join('')}</div>
  </div>`;
}

// ── How an item shows on the course page ──
// A module or project (column f) opens expanded, starts collapsed, or is hidden (empty);
// an announcement (column i) is pinned up front or folds under "Show older". Each is a
// small icon at the item's top right, with a menu of the choices.
const ROW_STATES = {
  module: {
    col: 'f', label: 'On the course page', choices: [
      { val: 'SHOW', label: 'Expanded', hint: 'Shown open', icon: 'fa-regular fa-folder-open' },
      { val: 'HIDE', label: 'Collapsed', hint: 'Shown closed, students open it', icon: 'fa-regular fa-folder' },
      { val: '', label: 'Hidden', hint: 'Not shown to students', icon: 'fa-regular fa-eye-slash' },
    ],
  },
  announcement: {
    col: 'i', label: 'On the course page', choices: [
      { val: 'SHOW', label: 'Pinned', hint: 'Shown at the top', icon: 'fa-solid fa-thumbtack' },
      { val: '', label: 'Older', hint: 'Under Show older', icon: 'fa-solid fa-box-archive' },
    ],
  },
};
ROW_STATES.project = ROW_STATES.module;

// The choice a row is on. Anything unknown counts as the last choice (Hidden / Older),
// as on the course page.
function rowState(row) {
  const states = ROW_STATES[row.type];
  const value = String(row[states.col] || '').trim().toUpperCase();
  return states.choices.find(c => c.val === value) || states.choices[states.choices.length - 1];
}

function stateButtonHtml(row) {
  const states = ROW_STATES[row.type];
  const current = rowState(row);
  return rowMenuHtml(states.choices.map(c => ({
    label: c.label, hint: c.hint, icon: c.icon, checked: c === current,
    action: `setRowState(this,'${c.val}')`,
  })), { glyph: current.icon, label: `${states.label}: ${current.label}`, className: `state-menu is-${current.label.toLowerCase()}` });
}

// A state change is staged like any edit: the item redraws and Save writes it.
function setRowState(button, value) {
  const uid = button.closest('[data-uid]')?.dataset.uid;
  const row = ROW_STORE[uid];
  if (!row || !ROW_STATES[row.type]) return;
  const col = ROW_STATES[row.type].col;
  if (rowState(row).val === value && row[col] === value) return;
  row[col] = value;
  const editing = _inlineEditUid === uid;
  rerenderAnchor(uid);
  if (editing) getEditAnchor(uid, row)?.classList.add('inline-editing-anchor');
  markDirty();
}

// Marks a header or card hidden, collapsed or older, for its look in the editor. It goes on
// the part that redraws (getEditAnchor); a module block follows its header (.module:has).
function stateClass(row) {
  return ROW_STATES[row.type] ? ` is-${rowState(row).label.toLowerCase()}` : '';
}

const DELETE_ITEM = { label: 'Delete', icon: 'fa-solid fa-trash', danger: true, action: 'stageDeleteRow(this)' };

function toggleRowMenu(button) {
  const list = button.nextElementSibling;
  const opening = list.hidden;
  closeRowMenus();
  if (!opening) return;
  list.hidden = false;
  button.setAttribute('aria-expanded', 'true');
  const r = button.getBoundingClientRect();
  const width = list.offsetWidth, height = list.offsetHeight;
  // A menu on the left of a bar (.row-menu-start) opens from its button's left edge.
  const start = button.parentElement.classList.contains('row-menu-start') ? r.left : r.right - width;
  list.style.left = `${Math.max(8, Math.min(start, innerWidth - width - 8))}px`;
  list.style.top = `${r.bottom + 6 + height > innerHeight - 8 ? r.top - 6 - height : r.bottom + 6}px`;
  // A long list (a menu of exams) opens at the item chosen.
  const chosen = list.querySelector('[aria-checked="true"]');
  if (chosen && list.scrollHeight > list.clientHeight) list.scrollTop = chosen.offsetTop - list.clientHeight / 2;
  (chosen || list.querySelector('button:not(:disabled)'))?.focus();
}

function closeRowMenus() {
  document.querySelectorAll('.row-menu-list:not([hidden])').forEach(list => {
    list.hidden = true;
    list.previousElementSibling?.setAttribute('aria-expanded', 'false');
  });
}
document.addEventListener('click', event => { if (!event.target.closest('.row-menu')) closeRowMenus(); });
document.addEventListener('keydown', event => { if (event.key === 'Escape') closeRowMenus(); });
window.addEventListener('scroll', closeRowMenus, { passive: true });
window.addEventListener('resize', closeRowMenus, { passive: true });

// A module or project header: handle, icon and title, then the state icon and the actions
// at the top right. What goes inside is added from the bar at the block's foot (addBarHtml).
function blockHeaderHtml(p, { fallbackTitle, fallbackIcon = '', drag = true, badge = '', actions }) {
  const icon = p.d || fallbackIcon;
  return `<div class="module-header${stateClass(p)}">
        ${drag ? '<div class="drag-handle" title="Drag to reorder"><i class="fa-solid fa-grip-vertical"></i></div>' : ''}
        <div class="mod-icon">${icon ? `<i class="${x(icon)}"></i>` : ''}</div>
        <div class="mod-info">
          <div class="mod-title">${badge}${x(p.c || fallbackTitle)}</div>
          ${p.e ? `<div class="mod-sub">${x(p.e)}</div>` : ''}
        </div>
        <div class="mod-tools">
          ${stateButtonHtml(p)}
          <div class="card-actions">${actions}</div>
        </div>
      </div>`;
}

function moduleHeaderHtml(p) {
  return blockHeaderHtml(p, {
    fallbackTitle: 'Untitled Module',
    actions: `${rowEditBtn(p.row_uid, 'Edit module')}${rowMenuHtml([...copyMenuItems('modules'), DELETE_ITEM], { label: 'More module actions' })}`,
  });
}

// The row of dashed "add" buttons at the foot of a module, project or group: new items go
// where they will show. Each item is [label, action].
function addBarHtml(items, label) {
  return `<div class="block-add-bar" role="group" aria-label="${x(label)}">${items.map(([text, action]) =>
    `<button type="button" class="block-add-btn" onclick="${action}"><i class="fa-solid fa-plus" aria-hidden="true"></i>${text}</button>`).join('')}</div>`;
}

function moduleAddBarHtml(moduleUid) {
  const uid = xjs(moduleUid);
  return addBarHtml([
    ['Material', `addMaterialOrFunfact('${uid}','material')`],
    ['PigeonFiles', `addMaterialOrFunfact('${uid}','${PIGEON}')`],
    ['Fun fact', `addMaterialOrFunfact('${uid}','funfact')`],
  ], 'Add to this module');
}

const EMPTY_BLOCK_HTML = '<div class="empty-content block-empty">Nothing here yet.</div>';

// New content goes before the block's add bar, which stays last.
function insertIntoBlock(contentEl, html, first = false) {
  const bar = contentEl.querySelector(':scope > .block-add-bar');
  if (first) contentEl.insertAdjacentHTML('afterbegin', html);
  else if (bar) bar.insertAdjacentHTML('beforebegin', html);
  else contentEl.insertAdjacentHTML('beforeend', html);
}

function funfactCardHtml(c) {
  return `<div class="funfact-card" data-uid="${x(c.row_uid)}">
    <div class="drag-handle" title="Drag to reorder"><i class="fa-solid fa-grip-vertical"></i></div>
    <i class="fa-solid fa-lightbulb" style="color:var(--secondary-text);font-size:1.1em;flex-shrink:0"></i>
    <div class="card-main">
      <div class="card-title">${x(plainText(c.b))}</div>
    </div>
    <div class="card-actions">${rowEditBtn(c.row_uid)}${rowMenuHtml([DELETE_ITEM])}</div>
  </div>`;
}

function moduleContentHtml(children, moduleUid) {
  const materials = children.filter(c => c.type !== 'funfact');
  const funfacts = children.filter(c => c.type === 'funfact');
  let h = `<div class="module-content">`;
  // The materials/funfacts wrapper divs always render, even when empty, so adding a material
  // or fun fact always has somewhere to insert into — only the placeholder text is conditional.
  if (!children.length) h += EMPTY_BLOCK_HTML;
  h += `<div class="module-materials">${materials.map(c => materialCardHtml(c)).join('')}</div>`;
  h += `<div class="module-funfacts">${funfacts.map(c => funfactCardHtml(c)).join('')}</div>`;
  if (moduleUid) h += moduleAddBarHtml(moduleUid);
  h += `</div>`;
  return h;
}

function renderHier(rows) {
  let h = `<div class="section-topbar">
    <button class="btn-sm btn-save-section is-clean" id="section-save-btn" disabled title="Nothing to save" onclick="saveCurrentSection()"><i class="fa-solid fa-floppy-disk" style="margin-right:6px"></i>Save</button>
    <div class="add-bar">
      <button onclick="addModule()" class="btn-sm btn-green"><i class="fa-solid fa-plus" style="margin-right:5px"></i>Add module</button>
    </div>
  </div>`;
  if (!rows.length) return h + `<div class="empty-content">No modules or assignments yet.</div>`;

  // Walk the row_index-ordered rows into top-level items. A 'module' starts a module group
  // (materials/funfacts attach to it); a 'project' is a standalone ref (its content lives in
  // the Projects tab). Everything else attaches to the current module group only.
  const items = []; let cur = null;
  for (const row of rows) {
    if (row.type === 'module') { cur = { kind: 'module', parent: row, children: [] }; items.push(cur); }
    else if (row.type === 'project') { cur = null; items.push({ kind: 'project', parent: row }); }
    else if (cur) cur.children.push(row);
    else { if (!items.length || items[items.length - 1].kind !== 'orphan') items.push({ kind: 'orphan', parent: null, children: [] }); items[items.length - 1].children.push(row); }
  }

  // Modules and projects share one Order (`b`); highest on top. Orphaned items stay pinned first.
  const orphan = items.length && items[0].kind === 'orphan' ? items.shift() : null;
  items.sort((a, b) => (parseFloat(b.parent?.b) || 0) - (parseFloat(a.parent?.b) || 0));
  if (orphan) items.unshift(orphan);

  for (const g of items) {
    if (g.kind === 'project') {
      h += projectRefCardHtml(g.parent);
    } else if (g.kind === 'module') {
      h += `<div class="module" data-uid="${x(g.parent.row_uid)}">
        ${moduleHeaderHtml(g.parent)}
        ${moduleContentHtml(g.children, g.parent.row_uid)}
      </div>`;
    } else {
      h += `<div class="module">
        <div class="module-header">
          <div class="mod-icon"></div>
          <div class="mod-info"><div class="mod-title">Orphaned items</div></div>
        </div>
        ${moduleContentHtml(g.children)}
      </div>`;
    }
  }
  return h;
}

// Compact, drag-to-reorder stand-in for a project shown inside the Modules view. It carries
// the project's data-uid so it takes part in the unified top-level ordering, but its only
// action is Edit, which jumps to the Projects tab (where its content is edited).
function projectRefCardHtml(p) {
  return `<div class="module project-ref" data-uid="${x(p.row_uid)}">${projectRefHeaderHtml(p)}</div>`;
}

function projectRefHeaderHtml(p) {
  return blockHeaderHtml(p, {
    fallbackTitle: 'Untitled Assignment', fallbackIcon: 'fa-solid fa-diagram-project',
    badge: '<span class="proj-ref-badge">Assignment</span>',
    actions: `<button type="button" class="row-edit-btn" title="Edit in Assignments" aria-label="Edit in Assignments" onclick="editProjectFromModules('${xjs(p.row_uid)}')"><i class="fa-solid fa-pen" aria-hidden="true"></i><span>Edit</span></button>`,
  });
}

// Edit a project from the Modules view → switch to the Projects tab and open its editor.
// Goes through selectSection so unsaved module-order changes still prompt to save.
async function editProjectFromModules(uid) {
  _openProjectAfterLoad = uid;
  const tab = document.querySelector('.section-tab[data-sec="projects"]');
  await selectSection('projects', tab);
  if (S.section !== 'projects') _openProjectAfterLoad = null; // switch was cancelled
}

// ─────────────────────────────────────────────────────────────────────────────
// Projects hierarchy
// ─────────────────────────────────────────────────────────────────────────────

// Projects are dragged here too: they swap the Order numbers they hold, so their places
// among the modules stay where they were (saveSectionChanges).
function projectHeaderHtml(p) {
  return blockHeaderHtml(p, {
    fallbackTitle: 'Untitled Assignment', fallbackIcon: 'fa-solid fa-diagram-project',
    actions: `${rowEditBtn(p.row_uid, 'Edit assignment')}${rowMenuHtml([...copyMenuItems('projects'), DELETE_ITEM], { label: 'More assignment actions' })}`,
  });
}

// The description is one per project, so its button only shows while there is none.
function projectAddBarHtml(projectUid, hasDescription) {
  const uid = xjs(projectUid);
  return addBarHtml([
    ['File', `addProjectFile('${uid}')`],
    ['PigeonFiles', `addProjectFile('${uid}',true)`],
    ...(hasDescription ? [] : [['Description', `addProjectDescription('${uid}')`]]),
    ['Group', `addProjectGroup('${uid}')`],
  ], 'Add to this assignment');
}

function refreshProjectAddBar(projectUid) {
  const contentEl = document.querySelector('#section-body > .module' + attrSel(projectUid) + ' > .module-content');
  const bar = contentEl?.querySelector(':scope > .block-add-bar');
  if (bar) bar.outerHTML = projectAddBarHtml(projectUid, !!contentEl.querySelector(':scope > .project-desc-card'));
}

// The description as the course page shows it (its formatting, not its tags), under a small
// label, with a bar in the course's colour down its side.
function projectDescCardHtml(d) {
  const text = String(d.b || '');
  const shown = hasRichTags(text) ? richPreview(text) : x(text.trim());
  return `<div class="material-card project-desc-card" data-uid="${x(d.row_uid)}">
    <div class="card-main">
      <div class="proj-desc-label"><i class="fa-solid fa-align-left" aria-hidden="true"></i>Description</div>
      <div class="proj-desc-text${hasRichTags(text) ? '' : ' is-plain'}">${shown || '<span class="proj-desc-empty">Empty</span>'}</div>
    </div>
    <div class="card-actions">${rowEditBtn(d.row_uid)}${rowMenuHtml([DELETE_ITEM])}</div>
  </div>`;
}

// A group's head: its name with the topic under it, Edit and ⋯; then its members, each with
// their initials, the leader starred (first, also when not among the members).
function pgbHeadHtml(g) {
  const members = [g.e, g.f, g.g, g.h, g.i].map(m => String(m || '').trim()).filter(Boolean);
  const leader = String(g.d || '').trim();
  const same = (a, b) => foldText(a) === foldText(b);
  const people = leader && !members.some(m => same(m, leader)) ? [leader, ...members] : members;
  const initials = name => name.split(/\s+/).filter(w => /^\p{L}/u.test(w)).slice(0, 2).map(w => w[0]).join('').toUpperCase();
  return `<div class="pgb-headwrap">
    <div class="pgb-head">
      <span class="pgb-badge" aria-hidden="true"><i class="fa-solid fa-users"></i></span>
      <div class="pgb-title">
        <div class="pgb-name">${x(g.b || 'Group')}</div>
        ${g.c ? `<div class="pgb-topic">${x(g.c)}</div>` : ''}
      </div>
      <div class="card-actions">
        ${rowEditBtn(g.row_uid, 'Edit group')}
        ${rowMenuHtml([DELETE_ITEM], { label: 'More group actions' })}
      </div>
    </div>
    ${people.length ? `<div class="pgb-members">${people.map(m => {
    const lead = !!leader && same(m, leader);
    return `<span class="member-chip${lead ? ' is-leader' : ''}"${lead ? ' title="Leader"' : ''}><span class="member-initials" aria-hidden="true">${x(initials(m))}</span>${x(m)}${lead ? '<i class="fa-solid fa-star member-star" aria-label="Leader"></i>' : ''}</span>`;
  }).join('')}</div>` : '<div class="pgb-members pgb-nobody">No members yet</div>'}
  </div>`;
}

// The group's own files sit in .pgb-files (always there, so a new file has a place),
// with the group's add bar below them.
function projectGroupBlockHtml(g, files) {
  return `<div class="project-group-block" data-uid="${x(g.row_uid)}">
    ${pgbHeadHtml(g)}
    <div class="pgb-files">${files.map(f => materialCardHtml(f)).join('')}</div>
    ${addBarHtml([['File', `addGroupFile('${xjs(g.row_uid)}')`]], 'Add to this group')}
  </div>`;
}

// A project's groups, side by side under their heading (hidden while there are none).
function projectGroupsHtml(groups) {
  return `<section class="proj-groups" aria-label="Groups">
    <div class="proj-groups-head"><i class="fa-solid fa-people-group" aria-hidden="true"></i>Groups</div>
    <div class="proj-groups-grid">${groups.map(grp => projectGroupBlockHtml(grp.header, grp.files)).join('')}</div>
  </section>`;
}

function renderProjects(rows) {
  let h = `<div class="section-topbar">
    <button class="btn-sm btn-save-section is-clean" id="section-save-btn" disabled title="Nothing to save" onclick="saveCurrentSection()"><i class="fa-solid fa-floppy-disk" style="margin-right:6px"></i>Save</button>
    <div class="add-bar">
      <button onclick="addProject()" class="btn-sm btn-green"><i class="fa-solid fa-plus" style="margin-right:5px"></i>Add assignment</button>
    </div>
  </div>`;
  if (!rows.some(r => r.type === 'project')) return h + `<div class="empty-content">No assignments yet.</div>`;

  const projects = []; let curProj = null; let curGrp = null;
  for (const row of rows) {
    if (row.type === 'project') {
      curProj = { header: row, desc: null, files: [], groups: [] }; curGrp = null;
      projects.push(curProj);
    } else if (curProj) {
      if (row.type === 'project_description') curProj.desc = row;
      else if (row.type === 'project_file') curProj.files.push(row);
      else if (row.type === 'project_group') { curGrp = { header: row, files: [] }; curProj.groups.push(curGrp); }
      else if (row.type === 'group_file' && curGrp) curGrp.files.push(row);
    }
  }

  // Same Order as the Modules view / public page: highest on top.
  projects.sort((a, b) => (parseFloat(b.header.b) || 0) - (parseFloat(a.header.b) || 0));

  for (const proj of projects) {
    const p = proj.header;
    h += `<div class="module" data-uid="${x(p.row_uid)}">
      ${projectHeaderHtml(p)}
      <div class="module-content proj-content">`;

    if (!proj.desc && !proj.files.length && !proj.groups.length) h += EMPTY_BLOCK_HTML;
    if (proj.desc) h += projectDescCardHtml(proj.desc);
    for (const f of proj.files) h += materialCardHtml(f);
    h += projectGroupsHtml(proj.groups);
    h += projectAddBarHtml(p.row_uid, !!proj.desc);

    h += `</div></div>`;
  }
  return h;
}

// ─────────────────────────────────────────────────────────────────────────────
// Cards (links, announcements)
// ─────────────────────────────────────────────────────────────────────────────

function flatCardHtml(row) {
  let t1 = '', t2 = '';
  if (row.type === 'button') { t1 = row.b; t2 = row.d; }
  else if (row.type === 'announcement') { t1 = row.e; t2 = row.d; }
  else { t1 = row.b || row.c || ''; }
  // A button's icon is column c (b is its label); an announcement's is b.
  const icon = row.type === 'button' ? row.c : row.type === 'announcement' ? row.b : '';
  const state = ROW_STATES[row.type];
  return `<div class="material-card${stateClass(row)}" data-uid="${x(row.row_uid)}">
      <div class="drag-handle" title="Drag to reorder"><i class="fa-solid fa-grip-vertical"></i></div>
      ${icon ? `<div class="card-icon"><i class="${x(icon)}"></i></div>` : ''}
      <div class="card-main">
        <div class="card-title">${x(t1) || '(empty)'}</div>
        ${t2 ? `<div class="card-detail">${x(t2)}</div>` : ''}
      </div>
      ${state ? stateButtonHtml(row) : ''}
      <div class="card-actions">${rowEditBtn(row.row_uid)}${rowMenuHtml([DELETE_ITEM])}</div>
    </div>`;
}

function renderCards(rows, sec, opts = {}) {
  const ADD_ICONS = { button: 'fa-solid fa-link', announcement: 'fa-solid fa-plus' };
  let h = '';
  if (!opts.bare) {
    const btns = sec.types.map(t => `<button onclick="addFlatRow('${t}')" class="btn-sm btn-green"><i class="${ADD_ICONS[t] || 'fa-solid fa-plus'}" style="margin-right:5px"></i>Add ${(TYPE_NAMES[t] || t).toLowerCase()}</button>`).join('');
    h += `<div class="section-topbar">
      <button class="btn-sm btn-save-section is-clean" id="section-save-btn" disabled title="Nothing to save" onclick="saveCurrentSection()"><i class="fa-solid fa-floppy-disk" style="margin-right:6px"></i>Save</button>
      <div class="add-bar">${btns}</div>
      ${tabMenuHtml(sec.id)}
    </div>`;
  }
  if (!rows.length) return h + `<div class="empty-content">No ${sec.label.toLowerCase()} yet.</div>`;
  for (const row of rows) h += flatCardHtml(row);
  return h;
}

function materialCardHtml(c) {
  // A PigeonFiles card shows its deadline and size limit instead of the subtitle.
  const pigeon = isPigeon(c);
  const icon = c.b || (pigeon ? PIGEON_ICON : '');
  const limits = [c.h && `due ${c.h}`, c.g && `max ${c.g}`].filter(Boolean).join(', ');
  const detail = pigeon ? (limits && limits[0].toUpperCase() + limits.slice(1)) || c.d : c.d;
  return `<div class="material-card" data-uid="${x(c.row_uid)}">
    <div class="drag-handle" title="Drag to reorder"><i class="fa-solid fa-grip-vertical"></i></div>
    ${icon ? `<div class="card-icon"><i class="${x(icon)}"></i></div>` : ''}
    <div class="card-main">
      <div class="card-title">${pigeon ? '<span class="pigeon-badge">PigeonFiles</span>' : ''}${x(c.c || (pigeon ? 'Submission' : 'Untitled'))}</div>
      ${detail ? `<div class="card-detail">${x(detail)}</div>` : ''}
    </div>
    <div class="card-actions">${rowEditBtn(c.row_uid)}${rowMenuHtml([...sharingMenuItems(c), DELETE_ITEM])}</div>
  </div>`;
}

// ─────────────────────────────────────────────────────────────────────────────
// Row CRUD
// ─────────────────────────────────────────────────────────────────────────────

// ── Inline editing (replaces the old modal for Modules/Projects/Links/Announcements) ──
// Only one row is ever being edited inline at a time; opening a new one commits + collapses
// whatever was previously open first. Nothing here touches the database — edits, adds,
// deletes, and drag reordering are all purely local until the tab's Save button is clicked.

let _inlineEditUid = null;
let _newRowSeq = 0;

function attrSel(uid) { return `[data-uid="${String(uid).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"]`; }

function addNewRow(type, defaults = {}) {
  const uid = newCourseRowUid();
  const row = { row_uid: uid, sheet_name: S.course, is_archive: S.isArchive, row_index: 0, type, b: '', c: '', d: '', e: '', f: '', g: '', h: '', i: '', j: '', ...defaults };
  ROW_STORE[uid] = row;
  markDirty(); // a new (unsaved) row now exists
  return { uid, row };
}

function currentDatetimeStr() {
  const now = new Date();
  const dd = String(now.getDate()).padStart(2, '0');
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const yyyy = now.getFullYear();
  const hh = String(now.getHours()).padStart(2, '0');
  const min = String(now.getMinutes()).padStart(2, '0');
  return `${dd}-${mm}-${yyyy}, ${hh}:${min}`;
}

// The element whose outerHTML gets replaced when an inline edit closes, and right after
// which the edit panel gets inserted. For module/project/project_group this is just the
// header portion, so re-rendering it never disturbs already-rendered children.
function getEditAnchor(uid, row) {
  const el = document.querySelector('#section-body ' + attrSel(uid));
  if (!el) return null;
  if (row.type === 'module' || row.type === 'project') return el.querySelector(':scope > .module-header') || el;
  if (row.type === 'project_group') return el.querySelector(':scope > .pgb-headwrap') || el;
  return el;
}

// JSON of the field values shown in the open panel, taken when it opens — compared against
// the current DOM on close to know whether there are unsaved edits.
let _inlineEditSnapshot = null;

function openInlineEdit(uid) {
  const row = ROW_STORE[uid];
  if (!row) { toast('Row not in cache, reload the section', 'err'); return; }
  // Clicking the same Edit toggle again is a request to close (and may prompt to save).
  if (_inlineEditUid === uid) { requestCloseInlineEdit(); return; }
  closeInlineEdit();
  // Drop any panel still mid-collapse from a previous close so we never get two at once.
  document.getElementById('inline-edit-panel')?.remove();
  const anchor = getEditAnchor(uid, row);
  if (!anchor) return;
  let inner;
  if (row.type === 'project_group') {
    inner = buildInlineGroupFieldsHtml(row);
  } else {
    const schema = fieldsFor(row);
    if (!schema || schema === 'dynamic') { toast('No schema for type: ' + row.type, 'err'); return; }
    inner = buildInlineFieldsHtml(row, schema);
  }
  _inlineEditUid = uid;
  const panel = document.createElement('div');
  panel.className = 'inline-edit-panel';
  panel.id = 'inline-edit-panel';
  // All chrome/fields live on .iep-inner so the outer grid row can collapse to zero height.
  // Every panel gets the same Save / Cancel footer (Save persists like the big section Save).
  panel.innerHTML = `<div class="iep-inner">${inner}<div class="inline-edit-foot">
        <button type="button" class="btn-secondary btn-sm" onclick="requestCloseInlineEdit()"><i class="fa-solid fa-xmark" style="margin-right:5px"></i>Cancel</button>
        <button type="button" class="btn-sm btn-save-section" onclick="inlineSave()"><i class="fa-solid fa-floppy-disk" style="margin-right:5px"></i>Save</button>
      </div></div>`;
  anchor.classList.add('inline-editing-anchor');
  anchor.insertAdjacentElement('afterend', panel);
  if (row.type === 'project_group') classListFor(S.course, S.isArchive).promise.then(refreshGroupPoolHint);
  _inlineEditSnapshot = readInlineFieldsJson(row);
  setDnDDisabled(true);
  // Force a reflow at 0fr, then flip to .open so the accordion actually animates the expand.
  void panel.offsetHeight;
  panel.classList.add('open');
  // Focus the first field once the panel has mostly opened.
  setTimeout(() => {
    if (_inlineEditUid !== uid) return; // panel already closed/switched meanwhile
    panel.querySelector('input:not([type=hidden]), textarea, select')?.focus();
  }, 180);
}

// Tears the panel down. Commits DOM → ROW_STORE first (unless discarding) — this MUST happen
// before the panel is removed, since the fields live inside it. When `animate` is set (the
// user-facing Cancel / toggle paths), the panel collapses shut first; programmatic callers
// (Save, switching rows) tear down instantly since the section re-renders anyway.
function closeInlineEdit(discard, animate) {
  if (!_inlineEditUid) return;
  const uid = _inlineEditUid;
  const row = ROW_STORE[uid];
  if (row && !discard && (inlinePanelDirty() || row.row_index === 0)) {
    if (row.type === 'project_group') commitInlineGroupFields(row);
    else {
      const schema = fieldsFor(row);
      if (schema && schema !== 'dynamic') commitInlineFieldsFromDom(row, schema);
    }
  }
  // Clear state up front so a follow-up open can't double-commit or race this teardown.
  _inlineEditUid = null;
  _inlineEditSnapshot = null;
  setDnDDisabled(false);
  const panel = document.getElementById('inline-edit-panel');
  // Remove the panel and re-render the edited card together at the end, so the card stays
  // flush-attached while the panel collapses, then swaps instantly (no fade) once it's gone.
  const finish = () => { if (panel) panel.remove(); if (row) rerenderAnchor(uid); };
  const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (panel && animate && !reduce) {
    panel.classList.remove('open'); // collapse shut, then tear down after the transition
    setTimeout(finish, 300);
  } else {
    finish();
  }
}

// User-facing close (Cancel button, or toggling the Edit button off). Prompts to save when
// there are unsaved edits so a stray click can't quietly drop them.
async function requestCloseInlineEdit() {
  if (!_inlineEditUid) return;
  if (inlinePanelDirty()) {
    const choice = await confirmDialog('You have unsaved changes to this item.',
      { title: 'Unsaved Changes', okLabel: 'Save', okIcon: 'fa-floppy-disk', altLabel: 'Discard' });
    if (choice === true) { await inlineSave(); return; }
    if (choice === 'alt') { closeInlineEdit(true, true); return; } // discard, animated
    return; // Cancel — keep editing
  }
  closeInlineEdit(false, true); // commit, animated collapse
}

// Save the open panel exactly like the big section Save (commit → persist → reload). Because
// saveSectionChanges() calls closeInlineEdit() first, the panel's edits are committed and
// written in the same pass.
async function inlineSave() {
  if (!S.section) { closeInlineEdit(); return; }
  return await saveCurrentSection();
}

function inlinePanelDirty() {
  if (!_inlineEditUid || _inlineEditSnapshot == null) return false;
  const row = ROW_STORE[_inlineEditUid];
  if (!row) return false;
  return readInlineFieldsJson(row) !== _inlineEditSnapshot;
}

// Reads the panel's live field values (without mutating ROW_STORE) as a stable JSON string.
function readInlineFieldsJson(row) {
  if (row.type === 'project_group') return JSON.stringify(readGroupFieldsFromDom());
  const schema = fieldsFor(row);
  if (!schema || schema === 'dynamic') return '';
  return JSON.stringify(readInlineFieldsFromDom(schema));
}

// Dragging is suspended for the section while an inline editor is open.
function setDnDDisabled(disabled) {
  document.querySelectorAll('#section-body, #section-body .module-materials, #section-body .module-funfacts, #section-body > .module > .module-content, #section-body .pgb-files, #links-cards-body')
    .forEach(el => { const s = window.Sortable && Sortable.get(el); if (s) s.option('disabled', disabled); });
}

// A file's View / Download / Open links fold under a "Links" toggle. It starts closed and
// remembers being opened per module (or project) of each course, in this browser.
function linksOpenKey(row) {
  const parent = document.querySelector('#section-body ' + attrSel(row.row_uid))?.closest('.module[data-uid]');
  return `admin_links_open:${S.course}:${S.isArchive}:${parent?.dataset.uid || row.type}`;
}
function rememberLinksOpen(details) {
  try {
    if (details.open) localStorage.setItem(details.dataset.linksKey, '1');
    else localStorage.removeItem(details.dataset.linksKey);
  } catch { }
}
// "View, Download" beside the closed toggle: which links are filled in.
function linksSetText(names) { return names.length ? names.join(', ') : 'None set'; }
function refreshLinksCount(inp) {
  const details = inp.closest('.iep-links');
  if (!details) return;
  details.querySelector('.iep-links-count').textContent = linksSetText(
    [...details.querySelectorAll('input[data-link-name]')].filter(i => i.value.trim()).map(i => i.dataset.linkName));
}

// ── Rich text toolbar ──
// Fun facts, descriptions and announcement bodies are HTML, which the course page sanitizes
// (courseRichHtml). The toolbar above their text puts tags round the selection, or takes
// them off again; "Shows as" under it shows the result while it has any. It looks like the
// exam question toolbar (css/course-exams.css .q-tools).
const RICH_FORMATS = {
  bold: { tag: 'strong', alt: 'b', key: 'b', icon: 'fa-bold', title: 'Bold (Ctrl+B)' },
  italic: { tag: 'em', alt: 'i', key: 'i', icon: 'fa-italic', title: 'Italic (Ctrl+I)' },
  underline: { tag: 'u', key: 'u', icon: 'fa-underline', title: 'Underline (Ctrl+U)' },
  sup: { tag: 'sup', icon: 'fa-superscript', title: 'Superscript, as in m²' },
  sub: { tag: 'sub', icon: 'fa-subscript', title: 'Subscript, as in H₂O' },
  code: { tag: 'code', icon: 'fa-code', title: 'Code, in a fixed-width font' },
  bullets: { list: 'ul', icon: 'fa-list-ul', title: 'Bulleted list, an item per line' },
  numbers: { list: 'ol', icon: 'fa-list-ol', title: 'Numbered list, an item per line' },
  link: { icon: 'fa-link', title: 'Link' },
};

function richToolbarHtml() {
  const tool = id => `<button type="button" class="btn-secondary q-tool" data-rt="${id}" title="${x(RICH_FORMATS[id].title)}" aria-label="${x(RICH_FORMATS[id].title)}"
    onclick="richFormat(this.closest('.form-group').querySelector('textarea'),'${id}')"><i class="fa-solid ${RICH_FORMATS[id].icon}" aria-hidden="true"></i></button>`;
  const group = ids => `<span class="q-tool-group">${ids.map(tool).join('')}</span>`;
  return `<span class="q-tools" role="toolbar" aria-label="Formatting">
    ${group(['bold', 'italic', 'underline'])}${group(['sup', 'sub', 'code'])}${group(['bullets', 'numbers'])}${group(['link'])}
  </span>`;
}

const hasRichTags = text => /<[a-z!/][^>]*>|&#?\w+;/i.test(String(text || ''));
function richPreview(text) {
  if (!window.DOMPurify || !hasRichTags(text)) return '';
  const box = document.createElement('div');
  box.innerHTML = DOMPurify.sanitize(text);
  box.querySelectorAll('a').forEach(a => { a.target = '_blank'; a.rel = 'noopener noreferrer'; });
  return box.innerHTML;
}
function richShowsAsHtml(text) {
  const preview = richPreview(text);
  return `<div class="q-shows-as"${preview ? '' : ' hidden'}><span class="q-shows-as-label">Shows as</span><div class="q-shows-as-text">${preview}</div></div>`;
}
document.addEventListener('input', e => {
  if (!e.target.matches?.('textarea[data-rich]')) return;
  const box = e.target.parentElement.querySelector('.q-shows-as');
  const preview = richPreview(e.target.value);
  box.hidden = !preview;
  box.querySelector('.q-shows-as-text').innerHTML = preview;
});

function richFormat(area, id) {
  const f = RICH_FORMATS[id];
  if (!area || !f) return;
  area.focus();
  if (f.list) richList(area, f.list);
  else if (id === 'link') richLink(area);
  else richTag(area, f);
  area.dispatchEvent(new Event('input', { bubbles: true }));
}

// Tags round the selection, or off again when it has them (inside it or just round it).
// With nothing selected, a word to type over.
function richTag(area, f) {
  const value = area.value, start = area.selectionStart, end = area.selectionEnd;
  const chosen = value.slice(start, end);
  for (const tag of [f.tag, f.alt].filter(Boolean)) {
    const open = new RegExp(`^<${tag}(\\s[^>]*)?>`, 'i'), close = `</${tag}>`;
    const inside = chosen.match(open);
    if (inside && chosen.toLowerCase().endsWith(close) && chosen.length >= inside[0].length + close.length) {
      area.setRangeText(chosen.slice(inside[0].length, -close.length), start, end, 'select');
      return;
    }
    const before = value.slice(0, start).match(new RegExp(`<${tag}(\\s[^>]*)?>$`, 'i'));
    if (chosen && before && value.slice(end, end + close.length).toLowerCase() === close) {
      area.setRangeText(chosen, start - before[0].length, end + close.length, 'select');
      return;
    }
  }
  const inner = chosen || 'text';
  area.setRangeText(`<${f.tag}>${inner}</${f.tag}>`, start, end, 'end');
  area.setSelectionRange(start + f.tag.length + 2, start + f.tag.length + 2 + inner.length);
}

// The selected lines become a list, one item each; in a list already, the whole list turns
// back into lines, or into the other kind of list.
function richList(area, tag) {
  const value = area.value;
  let start = area.selectionStart, end = area.selectionEnd;
  for (const m of value.matchAll(/<(ul|ol)\b[^>]*>[\s\S]*?<\/\1>/gi)) {
    if (m.index <= end && m.index + m[0].length >= start) {
      start = Math.min(start, m.index);
      end = Math.max(end, m.index + m[0].length);
    }
  }
  start = value.lastIndexOf('\n', start - 1) + 1;
  if (end > start && value[end - 1] === '\n') end--;
  const lineEnd = value.indexOf('\n', end);
  end = lineEnd < 0 ? value.length : lineEnd;
  const block = value.slice(start, end);
  const list = block.trim().match(/^<(ul|ol)\b[^>]*>([\s\S]*)<\/\1>$/i);
  const items = list
    ? [...list[2].matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/gi)].map(m => m[1].trim())
    : block.split('\n').map(l => l.trim().replace(/^<\/?(ul|ol)\b[^>]*>$/i, '').replace(/^<li\b[^>]*>([\s\S]*)<\/li>$/i, '$1')
      .replace(/^([-•*]|\d+[.)])\s+/, '')).filter(Boolean);
  if (list && list[1].toLowerCase() === tag) {
    area.setRangeText(items.join('\n'), start, end, 'select');
  } else if (items.length) {
    area.setRangeText(`<${tag}>\n${items.map(i => `  <li>${i}</li>`).join('\n')}\n</${tag}>`, start, end, 'select');
  } else {
    area.setRangeText(`<${tag}>\n  <li></li>\n</${tag}>`, start, end, 'end');
    const caret = start + `<${tag}>\n  <li>`.length;
    area.setSelectionRange(caret, caret);
  }
}

// A selected address links to itself; other selected text gets an address to paste over.
function richLink(area) {
  const value = area.value, start = area.selectionStart, end = area.selectionEnd;
  const chosen = value.slice(start, end);
  const address = /^(https?:\/\/|www\.)\S+$/i.test(chosen.trim()) ? chosen.trim() : '';
  if (address) {
    area.setRangeText(`<a href="${x(/^www\./i.test(address) ? `https://${address}` : address)}">${chosen}</a>`, start, end, 'end');
    return;
  }
  area.setRangeText(`<a href="https://">${chosen || 'link text'}</a>`, start, end, 'end');
  area.setSelectionRange(start + '<a href="'.length, start + '<a href="https://'.length);
}

// A press on the toolbar keeps the text's focus and selection; Ctrl/Cmd+B, I and U format.
document.addEventListener('mousedown', e => { if (e.target.closest?.('[data-rt]')) e.preventDefault(); });
document.addEventListener('keydown', e => {
  if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || !e.target.matches?.('textarea[data-rich]')) return;
  const id = Object.keys(RICH_FORMATS).find(k => RICH_FORMATS[k].key === e.key.toLowerCase());
  if (!id) return;
  e.preventDefault();
  richFormat(e.target, id);
});

function buildInlineFieldsHtml(row, schema) {
  let h = '';
  let group = null;
  for (const f of schema) {
    const raw = row[f.col] || '';
    const v = raw || f.default || '';
    if (f.group !== group) {
      if (group) h += `</div></details>`;
      group = f.group || null;
      if (group) {
        const key = linksOpenKey(row);
        let open = false;
        try { open = localStorage.getItem(key) === '1'; } catch { }
        const names = schema.filter(g => g.group === group && g.link && row[g.col]).map(g => g.label.replace(/ Link$/, ''));
        h += `<details class="iep-links" data-links-key="${x(key)}"${open ? ' open' : ''} ontoggle="rememberLinksOpen(this)">
          <summary><i class="fa-solid fa-chevron-right iep-links-chevron" aria-hidden="true"></i>Links
            <span class="iep-links-count">${x(linksSetText(names))}</span></summary><div class="iep-links-body">`;
      }
    }
    h += `<div class="form-group">${f.ta
      ? `<div class="q-text-head"><label class="form-label" for="mf_${f.col}">${x(f.label)}</label>${richToolbarHtml()}</div>`
      : `<label class="form-label">${x(f.label)}</label>`}`;
    if (f.ta) {
      h += `<textarea id="mf_${f.col}" data-rich>${xh(v)}</textarea>${richShowsAsHtml(v)}`;
    } else if (f.sel) {
      const opts = f.sel.map(o => {
        const oval = (typeof o === 'object') ? o.val : o;
        const olbl = (typeof o === 'object') ? o.lbl : (o || '—');
        return `<option value="${x(oval)}"${v === oval ? ' selected' : ''}>${x(olbl)}</option>`;
      }).join('');
      h += `<select id="mf_${f.col}">${opts}</select>`;
    } else if (f.dt) {
      h += `<input type="datetime-local" id="mf_${f.col}" value="${x(toIsoDatetime(v))}">`;
    } else if (f.icon) {
      h += `<div class="icon-input-wrap">
        <input type="text" id="mf_${f.col}" value="${x(v)}" data-fa-icon spellcheck="false" autocomplete="off"
               placeholder="fa-solid fa-folder or its &lt;i&gt; tag">
        <span class="fa-preview" style="font-size:1.6em;width:28px;color:var(--primary-text)">${faIconHtml(v)}</span>
        <a class="icon-find-link" href="${FA_SEARCH_URL}" target="_blank" rel="noopener noreferrer" title="Find an icon on Font Awesome"><i class="fa-solid fa-magnifying-glass"></i></a>
      </div>`;
    } else if (f.link) {
      h += `<div class="icon-input-wrap">
        <input type="text" id="mf_${f.col}" value="${x(v)}"${f.group ? ` data-link-name="${x(f.label.replace(/ Link$/, ''))}"` : ''}
               ${f.pigeon ? 'placeholder="https://pigeonfiles.com/u/…" spellcheck="false" ' : ''}oninput="updateLinkPreview(this,'lp_${f.col}')${f.pigeon ? ';checkPigeonLink(this)' : ''}">
        <a id="lp_${f.col}" href="${x(safeCourseUrl(v) || '#')}" target="_blank" rel="noopener noreferrer"
           class="btn btn-sm" style="flex-shrink:0;padding:6px 10px;background:var(--primary-color);color:white;border-radius:10px;text-decoration:none;display:${v ? 'flex' : 'none'};align-items:center;gap:4px;border:none">
          <i class="fa-solid fa-arrow-up-right-from-square" style="font-size:0.85em"></i>
        </a>
      </div>`;
      if (f.pigeon) h += `<p class="form-hint pigeon-link-warning" role="status"${!v || PIGEON_LINK_RE.test(v.trim()) ? ' hidden' : ''}>
          <i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i> This is not a PigeonFiles share link. Those look like https://pigeonfiles.com/u/…</p>
        <div class="form-hint">Students upload through this link. On PigeonFiles, create an upload page with the same file types,
          max file size and expiration date, then copy its Share link.${PIGEON_URL ? ` <a href="${x(PIGEON_URL)}" target="_blank" rel="noopener noreferrer">Open PigeonFiles
          <i class="fa-solid fa-arrow-up-right-from-square" aria-hidden="true"></i></a>` : ''}</div>`;
    } else if (f.autofill) {
      // Drive first (the usual way in), then Upload, then the link itself, smaller.
      h += `<div class="icon-input-wrap drive-link-wrap">
        <button type="button" class="btn-sm" title="Choose a file already in your Google Drive"
                onclick="openDrivePicker(document.getElementById('mf_${f.col}'))"><i class="fa-brands fa-google-drive" aria-hidden="true"></i>Drive</button>
        <button type="button" class="btn-sm btn-secondary" title="Upload a file from this device to your Google Drive"
                onclick="uploadToDrive(document.getElementById('mf_${f.col}'))"><i class="fa-solid fa-arrow-up-from-bracket" aria-hidden="true"></i>Upload</button>
        <input type="text" id="mf_${f.col}" value="${x(v)}" data-filled="${x(v)}" placeholder="or paste a link" aria-label="Link"
               onpaste="setTimeout(()=>autofillDriveLink(this,true),50)"
               onblur="autofillDriveLink(this)">
      </div>`;
    } else if (f.colour) {
      h += paletteSwatchesHtml(raw, `mf_${f.col}`);
    } else if (f.buttons) {
      h += `<div class="cb-list" id="mf_${f.col}">${customButtonsOf(raw).map(customButtonRowHtml).join('')}</div>
        <button type="button" class="btn-sm btn-secondary cb-add" onclick="addCustomButton(this)"><i class="fa-solid fa-plus" aria-hidden="true" style="margin-right:5px"></i>Add button</button>`;
    } else {
      h += `<input type="text" id="mf_${f.col}" value="${x(v)}"${f.faList ? ' data-fa-list spellcheck="false"' : ''}${f.fileType
        ? ' data-suggest="file-type" autocomplete="off" placeholder="PDF Document, Lecture Slides, Dataset…"'
        : f.placeholder ? ` placeholder="${x(f.placeholder)}"` : ''}>`;
    }
    if (f.hint && !f.sel && !f.icon && !f.dt && !f.link && !f.autofill) h += `<div class="form-hint">${x(f.hint)}</div>`;
    h += `</div>`;
  }
  if (group) h += `</div></details>`;
  return h;
}

// One of a file's own buttons in its editor: label, link, colour (PALETTE), remove.
function customButtonRowHtml(b = { label: '', url: '', color: 'orange' }) {
  return `<div class="cb-row">
    <input type="text" class="cb-label" value="${x(b.label)}" placeholder="Open" aria-label="Button label">
    <input type="text" class="cb-url" value="${x(b.url)}" placeholder="Link" aria-label="Button link" spellcheck="false">
    ${paletteSwatchesHtml(b.color)}
    <button type="button" class="btn-red btn-icon" title="Remove button" aria-label="Remove button" onclick="this.closest('.cb-row').remove()"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button>
  </div>`;
}
function addCustomButton(addButton) {
  const list = addButton.previousElementSibling;
  list.insertAdjacentHTML('beforeend', customButtonRowHtml());
  list.lastElementChild.querySelector('.cb-label').focus();
}
function readCustomButtons(list) {
  return [...list.querySelectorAll('.cb-row')].map(row => ({
    label: row.querySelector('.cb-label').value.trim(), url: row.querySelector('.cb-url').value.trim(),
    color: readPaletteSwatches(row.querySelector('.colour-swatches')),
  }));
}

function readInlineFieldsFromDom(schema) {
  const o = {};
  for (const f of schema) {
    const el = document.getElementById('mf_' + f.col);
    if (!el) continue;
    if (f.buttons) { o[f.col] = customButtonsValue(readCustomButtons(el)); continue; }
    if (f.colour) { o[f.col] = readPaletteSwatches(el); continue; }
    // Icon fields keep the class, also when a Font Awesome <i> tag was set without typing.
    o[f.col] = f.dt && el.value ? fromIsoDatetime(el.value) : f.icon ? faIconClass(el.value)
      : f.faList ? faIconList(el.value) : (el.value || '');
  }
  return o;
}

function commitInlineFieldsFromDom(row, schema) {
  Object.assign(row, readInlineFieldsFromDom(schema));
}

function buildInlineGroupFieldsHtml(row) {
  // cols e,f,g,h each store one member; col i stores member5,member6,... comma-separated
  const allMembers = ['e', 'f', 'g', 'h'].map(c => row[c] || '').filter(Boolean);
  if (row.i) allMembers.push(...row.i.split(',').map(s => s.trim()).filter(Boolean));
  allMembers.push(''); // one empty slot at end
  let membersHtml = '';
  allMembers.forEach((val, i) => { membersHtml += memberRowHtml(i + 1, val); });
  return `
    <div class="form-group"><label class="form-label">Group Name</label><input type="text" id="mf_b" value="${x(row.b || '')}"></div>
    <div class="form-group"><label class="form-label">Supervisor</label><input type="text" id="mf_c" value="${x(row.c || '')}"></div>
    <div class="form-group"><label class="form-label">Leader</label><input type="text" id="mf_d" value="${x(row.d || '')}" data-suggest="student" autocomplete="off"></div>
    <div style="margin-bottom:4px;font-size:0.77em;font-weight:700;color:#9e9e9e;text-transform:uppercase;letter-spacing:0.05em"><i class="fa-solid fa-person" style="margin-right:5px;opacity:0.6"></i>Members</div>
    <div id="members-list">${membersHtml}</div>
    <button type="button" class="btn-secondary btn-sm" onclick="addMemberSlot()" style="margin-top:4px"><i class="fa-solid fa-plus" style="margin-right:5px"></i>Add member</button>
    <p id="group-pool-hint" class="form-hint" hidden></p>
  `;
}

function readGroupFieldsFromDom() {
  const members = [...document.querySelectorAll('#members-list .member-input')].map(inp => inp.value.trim()).filter(Boolean);
  return {
    b: (document.getElementById('mf_b')?.value || '').trim(),
    c: (document.getElementById('mf_c')?.value || '').trim(),
    d: (document.getElementById('mf_d')?.value || '').trim(),
    e: members[0] || '', f: members[1] || '', g: members[2] || '', h: members[3] || '',
    i: members.slice(4).join(',')
  };
}

function commitInlineGroupFields(row) {
  Object.assign(row, readGroupFieldsFromDom());
}

function rerenderAnchor(uid) {
  const row = ROW_STORE[uid];
  if (!row) return;
  const anchor = getEditAnchor(uid, row);
  if (!anchor) return;
  let html;
  if (row.type === 'module') html = moduleHeaderHtml(row);
  else if (row.type === 'project') html = S.section === 'modules' ? projectRefHeaderHtml(row) : projectHeaderHtml(row);
  else if (row.type === 'project_group') html = pgbHeadHtml(row);
  else if (row.type === 'funfact') html = funfactCardHtml(row);
  else if (row.type === 'material' || row.type === 'project_file' || row.type === 'group_file') html = materialCardHtml(row);
  else if (row.type === 'project_description') html = projectDescCardHtml(row);
  else if (row.type === 'button' || row.type === 'announcement') html = flatCardHtml(row);
  else return;
  anchor.outerHTML = html;
}

function memberRowHtml(n, val) {
  return `<div class="form-group member-row" style="display:flex;align-items:center;gap:6px">
    <label class="form-label" style="min-width:84px;margin:0">Member ${n}</label>
    <input type="text" class="member-input" value="${x(val)}" style="flex:1" data-suggest="student" autocomplete="off">
    <button type="button" class="btn-secondary btn-icon" style="flex-shrink:0" aria-label="Remove member ${n}"
            onclick="this.closest('.member-row').remove();refreshGroupPoolHint()"><i class="fa-solid fa-xmark"></i></button>
  </div>`;
}

function addMemberSlot() {
  const list = document.getElementById('members-list');
  const count = list.querySelectorAll('.member-row').length;
  list.insertAdjacentHTML('beforeend', memberRowHtml(count + 1, ''));
}

// ── Suggestions (js/suggest.js) ──

// Subtitle: file types. Picking one, or typing one in full, also sets the Icon when it is
// empty or still a file-type icon, so an icon chosen by hand stays.
function applyFileTypeIcon(field, type) {
  const icon = field.closest('.iep-inner')?.querySelector('[data-fa-icon]');
  if (!icon || !type || (icon.value.trim() && !FILE_TYPE_ICONS.has(faIconClass(icon.value)))) return;
  if (icon.value === type.icon) return;
  icon.value = type.icon;
  icon.dispatchEvent(new Event('input', { bubbles: true })); // redraws the preview
}
SUGGEST_SOURCES['file-type'] = {
  items(input) {
    const types = matchFileTypes(input.value);
    // Nothing to offer once the field already says one exactly.
    if (types.length && foldText(types[0].label) === foldText(input.value)) return [];
    return types.map(t => ({ value: t.label, label: t.label, icon: t.icon }));
  },
  picked: (input, item) => applyFileTypeIcon(input, fileTypeNamed(item.value))
};
document.addEventListener('change', event => {
  if (event.target.matches?.('input[data-suggest="file-type"]')) applyFileTypeIcon(event.target, fileTypeExact(event.target.value));
});

// A picked or uploaded Drive file: its type fills an empty Subtitle, and the Icon as above.
function applyPickedFileType(inp, doc) {
  const type = fileTypeOf(doc.name, doc.mimeType);
  const subtitle = inp.closest('.iep-inner')?.querySelector('input[data-suggest="file-type"]');
  if (!type || !subtitle) return;
  if (!subtitle.value.trim()) subtitle.value = type.label;
  applyFileTypeIcon(subtitle, type);
}

// Group leader and members: the course's class list (Students tab), without anyone already in
// a group of this project. EIS's R / R EX status in the note goes after the name, where the
// course page shows it as a warning.
let _classList = { key: null, students: null };
function classListFor(course, isArchive) {
  const key = JSON.stringify([course, isArchive]);
  if (_classList.key !== key) {
    const entry = _classList = { key, students: null };
    // Lecturers and admins only; anyone else (or no exam functions yet) gets no suggestions.
    entry.promise = sb.rpc('exam_course', { p_sheet: course, p_archive: isArchive })
      .then(({ data, error }) => (error ? [] : data?.students || []), () => [])
      .then(students => { entry.students = students; return students; });
  }
  return _classList;
}
function forgetClassList() { _classList = { key: null, students: null }; }

const studentStatus = note => (/\bR\s+EX\b/i.test(note || '') ? 'R EX' : /\bR\b/.test(note || '') ? 'R' : '');
// A name to compare: without the R / R EX status, accents or case.
const memberKey = name => foldText(String(name || '').replace(/\s+R(\s+EX)?\s*$/i, ''));

// Names in this project's other groups, and in the open group's other fields.
function groupNamesInUse(except) {
  const used = new Set();
  const project = document.querySelector('#section-body ' + attrSel(_inlineEditUid))?.closest('.module[data-uid]');
  project?.querySelectorAll('.project-group-block[data-uid]').forEach(block => {
    const g = block.dataset.uid === _inlineEditUid ? null : ROW_STORE[block.dataset.uid];
    if (g) [g.d, g.e, g.f, g.g, g.h, ...String(g.i || '').split(',')].forEach(n => n?.trim() && used.add(memberKey(n)));
  });
  document.querySelectorAll('#inline-edit-panel #mf_d, #inline-edit-panel .member-input').forEach(el => {
    if (el !== except && el.value.trim()) used.add(memberKey(el.value));
  });
  return used;
}

function freeStudents(except) {
  const list = classListFor(S.course, S.isArchive);
  if (!list.students) return null;
  const used = groupNamesInUse(except);
  return list.students.filter(s => s.full_name && !used.has(memberKey(s.full_name)));
}

// "12 of 40 students are not in a group yet", under the members.
function refreshGroupPoolHint() {
  const hint = document.getElementById('group-pool-hint');
  const total = classListFor(S.course, S.isArchive).students?.length;
  if (!hint) return;
  hint.hidden = !total;
  if (!total) return;
  const free = freeStudents(null).length;
  hint.textContent = free ? `${free} of ${total} students on the class list are not in a group yet.`
    : 'Everyone on the class list is in a group.';
}

SUGGEST_SOURCES.student = {
  items(input) {
    const free = freeStudents(input);
    if (!free) {
      classListFor(S.course, S.isArchive).promise.then(() => { refreshGroupPoolHint(); Suggest.refresh(input); });
      return [];
    }
    // Every typed word starts a word of the name, names starting with it first.
    const q = foldText(input.value);
    const words = q.split(' ').filter(Boolean);
    const matches = free.map(s => ({ s, name: foldText(s.full_name) }))
      .filter(({ name }) => words.every(w => name.split(' ').some(part => part.startsWith(w))))
      .sort((a, b) => (b.name.startsWith(q) - a.name.startsWith(q)) || a.name.localeCompare(b.name));
    if (matches.length === 1 && memberKey(input.value) === matches[0].name) return []; // already typed in full
    return matches.slice(0, 50).map(({ s }) => {
      const status = studentStatus(s.note);
      return { value: [s.full_name, status].filter(Boolean).join(' '), label: s.full_name, badge: status, detail: s.student_no };
    });
  },
  // On to the next empty member field, adding one at the end, so names can be picked in a row.
  picked(input) {
    const list = document.getElementById('members-list');
    if (!list) return;
    let next = [...list.querySelectorAll('.member-input')].find(el => el !== input && !el.value.trim());
    if (!next) { addMemberSlot(); next = [...list.querySelectorAll('.member-input')].pop(); }
    next.focus();
  }
};
document.addEventListener('change', event => {
  if (event.target.matches?.('input[data-suggest="student"]')) refreshGroupPoolHint();
});

// ── Staged delete: just removes the DOM node (after confirming). Nothing is deleted from
// the database until the tab's Save button diffs the final DOM state against it. ──

async function stageDeleteRow(btn) {
  const el = btn.closest('[data-uid]');
  if (!el) return;
  const ok = await confirmDialog('This item will be permanently deleted.', { title: 'Delete Item', okLabel: 'Delete', danger: true });
  if (!ok) return;
  if (_inlineEditUid === el.dataset.uid) {
    _inlineEditUid = null;
    const panel = document.getElementById('inline-edit-panel');
    if (panel) panel.remove();
  }
  const moduleContent = el.closest('.module-content');
  const projectUid = el.classList.contains('project-desc-card') ? el.closest('.module[data-uid]')?.dataset.uid : null;
  el.remove();
  if (moduleContent) refreshModuleContentPlaceholder(moduleContent);
  if (projectUid) refreshProjectAddBar(projectUid); // its Description button comes back
  refreshTopLevelPlaceholder();
  markDirty(); // a row was removed but not yet persisted
}

function refreshModuleContentPlaceholder(contentEl) {
  const hasContent = !!contentEl.querySelector('[data-uid]');
  const placeholder = contentEl.querySelector(':scope > .empty-content');
  if (!hasContent && !placeholder) contentEl.insertAdjacentHTML('afterbegin', EMPTY_BLOCK_HTML);
  else if (hasContent && placeholder) placeholder.remove();
}

function refreshTopLevelPlaceholder() {
  const sec = SECTIONS.find(s => s.id === S.section);
  if (!sec) return;
  const body = document.getElementById('section-body');
  if (!body) return;
  const listEl = sec.id === 'links' ? (document.getElementById('links-cards-body') || body) : body;
  const hasItems = !!listEl.querySelector(':scope > [data-uid], :scope > .module');
  let placeholder = listEl.querySelector(':scope > .empty-content');
  if (!hasItems && !placeholder) listEl.insertAdjacentHTML('beforeend', `<div class="empty-content">No ${sec.label.toLowerCase()} yet.</div>`);
  else if (hasItems && placeholder) placeholder.remove();
}

// ── Add flows: create the row locally, insert its (empty) card into the right spot,
// then immediately open it for inline editing — no dialogue, no DB write yet. ──

function addModule() {
  closeInlineEdit();
  const body = document.getElementById('section-body');
  const emptyMsg = body.querySelector(':scope > .empty-content');
  if (emptyMsg) emptyMsg.remove();
  const uids = [...body.querySelectorAll(':scope > .module[data-uid]')].map(el => el.dataset.uid);
  const maxOrder = Math.max(0, ...uids.map(u => parseInt(ROW_STORE[u]?.b) || 0));
  // f = Default State. Empty means Hidden on the public site, so a new module starts as SHOW.
  const { uid, row } = addNewRow('module', { b: String(maxOrder + 1), d: 'fa-solid fa-folder', f: 'SHOW' });
  const html = `<div class="module" data-uid="${x(uid)}">${moduleHeaderHtml(row)}${moduleContentHtml([], uid)}</div>`;
  const topbar = body.querySelector(':scope > .section-topbar');
  if (topbar) topbar.insertAdjacentHTML('afterend', html); else body.insertAdjacentHTML('afterbegin', html);
  initDnD(SECTIONS.find(s => s.id === 'modules'));
  openInlineEdit(uid);
}

function addMaterialOrFunfact(moduleUid, type) {
  closeInlineEdit();
  const moduleEl = document.querySelector('#section-body > .module' + attrSel(moduleUid));
  if (!moduleEl) return;
  const listEl = moduleEl.querySelector(type === 'funfact' ? '.module-funfacts' : '.module-materials');
  if (!listEl) return;
  const emptyMsg = moduleEl.querySelector(':scope > .module-content > .empty-content');
  if (emptyMsg) emptyMsg.remove();
  const { uid, row } = type === PIGEON ? addNewRow('material', { i: PIGEON }) : addNewRow(type);
  listEl.insertAdjacentHTML('beforeend', type === 'funfact' ? funfactCardHtml(row) : materialCardHtml(row));
  initDnD(SECTIONS.find(s => s.id === 'modules'));
  openInlineEdit(uid);
}

function addProject() {
  closeInlineEdit();
  const body = document.getElementById('section-body');
  const emptyMsg = body.querySelector(':scope > .empty-content');
  if (emptyMsg) emptyMsg.remove();
  // Modules and projects share one Order, so a new project goes above both (this tab loads
  // the modules' rows for that).
  const maxOrder = Math.max(0, ...Object.values(ROW_STORE)
    .filter(r => (r.type === 'module' || r.type === 'project') && r.sheet_name === S.course && r.is_archive === S.isArchive)
    .map(r => parseInt(r.b) || 0));
  // See addModule: empty f = Hidden on the public site, so default a new project to SHOW.
  const { uid, row } = addNewRow('project', { b: String(maxOrder + 1), f: 'SHOW' });
  const html = `<div class="module" data-uid="${x(uid)}">${projectHeaderHtml(row)}<div class="module-content">${EMPTY_BLOCK_HTML}${projectAddBarHtml(uid, false)}</div></div>`;
  const topbar = body.querySelector(':scope > .section-topbar');
  if (topbar) topbar.insertAdjacentHTML('afterend', html); else body.insertAdjacentHTML('afterbegin', html);
  initDnD(SECTIONS.find(s => s.id === 'projects'));
  openInlineEdit(uid);
}

function addProjectFile(projectUid, pigeon = false) {
  closeInlineEdit();
  const moduleEl = document.querySelector('#section-body > .module' + attrSel(projectUid));
  if (!moduleEl) return;
  const contentEl = moduleEl.querySelector(':scope > .module-content');
  if (!contentEl) return;
  const emptyMsg = contentEl.querySelector(':scope > .empty-content');
  if (emptyMsg) emptyMsg.remove();
  const { uid, row } = addNewRow('project_file', pigeon ? { i: PIGEON } : {});
  // Files come before the groups, as they load.
  const groups = contentEl.querySelector(':scope > .proj-groups, :scope > .project-group-block');
  if (groups) groups.insertAdjacentHTML('beforebegin', materialCardHtml(row));
  else insertIntoBlock(contentEl, materialCardHtml(row));
  initDnD(SECTIONS.find(s => s.id === 'projects'));
  openInlineEdit(uid);
}

function hasProjectDescription(projectUid) {
  const moduleEl = document.querySelector('#section-body > .module' + attrSel(projectUid));
  return !!(moduleEl && moduleEl.querySelector(':scope > .module-content > .project-desc-card'));
}

function addProjectDescription(projectUid) {
  if (hasProjectDescription(projectUid)) { toast('This assignment already has a description, edit it below', 'err'); return; }
  closeInlineEdit();
  const moduleEl = document.querySelector('#section-body > .module' + attrSel(projectUid));
  if (!moduleEl) return;
  const contentEl = moduleEl.querySelector(':scope > .module-content');
  if (!contentEl) return;
  const emptyMsg = contentEl.querySelector(':scope > .empty-content');
  if (emptyMsg) emptyMsg.remove();
  const { uid, row } = addNewRow('project_description');
  contentEl.insertAdjacentHTML('afterbegin', projectDescCardHtml(row));
  refreshProjectAddBar(projectUid);
  initDnD(SECTIONS.find(s => s.id === 'projects'));
  openInlineEdit(uid);
}

function addProjectGroup(projectUid) {
  closeInlineEdit();
  const moduleEl = document.querySelector('#section-body > .module' + attrSel(projectUid));
  if (!moduleEl) return;
  const contentEl = moduleEl.querySelector(':scope > .module-content');
  if (!contentEl) return;
  const emptyMsg = contentEl.querySelector(':scope > .empty-content');
  if (emptyMsg) emptyMsg.remove();
  const { uid, row } = addNewRow('project_group');
  let grid = contentEl.querySelector(':scope > .proj-groups > .proj-groups-grid');
  if (!grid) {
    insertIntoBlock(contentEl, projectGroupsHtml([]));
    grid = contentEl.querySelector(':scope > .proj-groups > .proj-groups-grid');
  }
  grid.insertAdjacentHTML('beforeend', projectGroupBlockHtml(row, []));
  initDnD(SECTIONS.find(s => s.id === 'projects'));
  openInlineEdit(uid);
}

function addGroupFile(groupUid) {
  closeInlineEdit();
  const groupEl = document.querySelector('#section-body .project-group-block' + attrSel(groupUid));
  if (!groupEl) return;
  const { uid, row } = addNewRow('group_file');
  let filesEl = groupEl.querySelector(':scope > .pgb-files');
  if (!filesEl) {
    groupEl.querySelector(':scope > .pgb-headwrap').insertAdjacentHTML('afterend', '<div class="pgb-files"></div>');
    filesEl = groupEl.querySelector(':scope > .pgb-files');
  }
  filesEl.insertAdjacentHTML('beforeend', materialCardHtml(row));
  initDnD(SECTIONS.find(s => s.id === 'projects'));
  openInlineEdit(uid);
}

function addFlatRow(type) {
  closeInlineEdit();
  const defaults = {};
  // A new announcement is news, so it starts pinned (shown at the top of the course page).
  if (type === 'announcement') { defaults.d = currentDatetimeStr(); defaults.i = 'SHOW'; }
  const { uid, row } = addNewRow(type, defaults);
  const body = document.getElementById('section-body');
  const container = document.getElementById('links-cards-body') || body;
  const emptyMsg = container.querySelector(':scope > .empty-content');
  if (emptyMsg) emptyMsg.remove();
  container.insertAdjacentHTML('beforeend', flatCardHtml(row));
  const sec = SECTIONS.find(s => s.types.includes(type));
  initDnD(sec);
  openInlineEdit(uid);
}

// ── Save: diff the section's current DOM state against the database and reconcile ──

function collectSectionUids(sec) {
  const body = document.getElementById('section-body');
  if (sec.hier || sec.proj) {
    // allUids = rows this section actually owns (for the upsert/delete diff and row_index).
    // topUids = every top-level card in DOM order (used only to assign the shared Order).
    // In the Modules view, project refs are top-level too, but they are NOT owned here — their
    // rows stay untouched apart from the Order (`b`) written back in saveSectionChanges.
    const allUids = [];
    const topUids = [];
    body.querySelectorAll(':scope > .module').forEach(modEl => {
      const uid = modEl.dataset.uid;
      if (!uid) return;
      topUids.push(uid);
      if (modEl.classList.contains('project-ref')) return; // owned by the Projects tab
      allUids.push(uid);
      modEl.querySelectorAll('.module-content [data-uid]').forEach(el => allUids.push(el.dataset.uid));
    });
    return { allUids, topUids };
  }
  const container = document.getElementById('links-cards-body') || body;
  const allUids = [...container.querySelectorAll(':scope > [data-uid]')].map(el => el.dataset.uid);
  return { allUids, topUids: allUids };
}

async function saveSectionChanges(sectionId) {
  if (!requirePermission(canEditSection(sectionId))) return false;
  const sec = SECTIONS.find(s => s.id === sectionId);
  if (!sec) return;
  closeInlineEdit();

  const btn = document.getElementById('section-save-btn');
  const origHtml = btn ? btn.innerHTML : '';
  const resetBtn = () => { if (btn) { btn.disabled = false; btn.innerHTML = origHtml; } };
  if (btn) { btn.disabled = true; btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin" style="margin-right:6px"></i>Saving…'; }

  const timetableChanges = sectionId === 'links' ? await saveTimetablesWork() : { upserts: [], deleteUids: [] };
  if (timetableChanges.error) { toast('Save failed: ' + timetableChanges.error.message, 'err'); resetBtn(); return false; }

  const { allUids, topUids } = collectSectionUids(sec);

  // The Modules view owns the shared Order (`b`): its top-level cards (modules and project
  // refs) are renumbered from their drag order, highest on top, so numbers never clash.
  if (sec.hier && topUids.length > 1) {
    // Surface a pre-existing clash (e.g. two items hand-typed to the same number) before we
    // silently renumber, so the fix is visible rather than mysterious.
    const seen = new Set(); let clash = false;
    for (const uid of topUids) { const b = (ROW_STORE[uid]?.b || '').trim(); if (b && seen.has(b)) clash = true; seen.add(b); }
    if (clash) toast('Some Order numbers clashed. Renumbered automatically...', 'err');
    const n = topUids.length;
    topUids.forEach((uid, i) => { if (ROW_STORE[uid]) ROW_STORE[uid].b = String(n - i); });
  }

  const { data: existing, error: fetchErr } = await sb.from('course_rows').select('row_uid')
    .eq('sheet_name', S.course).eq('is_archive', S.isArchive).in('type', sec.types);
  if (fetchErr) { toast('Save failed: ' + fetchErr.message, 'err'); resetBtn(); return false; }

  // The section's own row_index band (see SECTION_ROW_BASE).
  const base = SECTION_ROW_BASE[sectionId] || 0;
  const existingUids = new Set((existing || []).map(r => r.row_uid));
  const finalSet = new Set(allUids);
  const toDelete = [...existingUids].filter(u => !finalSet.has(u));
  const toUpsert = allUids.map((uid, i) => {
    const row = ROW_STORE[uid];
    return row ? { ...row, row_index: base + (i + 1) * 10 } : null;
  }).filter(Boolean);

  toUpsert.push(...timetableChanges.upserts);
  toDelete.push(...timetableChanges.deleteUids);

  // Modules view also owns project ordering: persist the reordered project refs' Order only,
  // leaving their content and row_index (their own band) untouched.
  if (sec.hier) {
    const projRows = topUids.map(uid => ROW_STORE[uid]).filter(r => r && r.type === 'project');
    toUpsert.push(...projRows.map(r => ({ ...r })));
  }

  // Dragging projects here hands round the Order numbers they already hold, highest on top,
  // so each one's place among the modules is kept.
  if (sec.proj && topUids.length > 1) {
    const orders = topUids.map(uid => parseFloat(ROW_STORE[uid]?.b) || 0).sort((a, b) => b - a);
    topUids.forEach((uid, i) => {
      const row = ROW_STORE[uid];
      if (row && (parseFloat(row.b) || 0) !== orders[i]) row.b = String(orders[i]);
    });
    for (const row of toUpsert) if (ROW_STORE[row.row_uid]?.type === 'project') row.b = ROW_STORE[row.row_uid].b;
  }

  const { error } = await saveCourseRows(toUpsert, toDelete);
  if (error) { toast('Save failed: ' + error.message, 'err'); resetBtn(); return false; }

  toast('Saved', 'ok');
  await loadSection(sectionId);
  return true;
}

async function modalSave() {
  if (!requirePermission(canEditSection(S.section))) return;
  const btn = document.getElementById('modal-save');
  btn.disabled = true; btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin" style="margin-right:5px"></i>Saving…';
  const type = document.getElementById('m_type').value;
  const row = {
    row_uid: document.getElementById('m_uid').value,
    sheet_name: document.getElementById('m_sheet').value,
    is_archive: document.getElementById('m_archive').value === 'true',
    row_index: parseInt(document.getElementById('m_index').value),
    type: type === '_custom' ? 'metadata' : type,
    b: '', c: '', d: '', e: '', f: '', g: '', h: '', i: '', j: ''
  };
  for (const f of (FIELDS[type] || [])) {
    const el = document.getElementById('mf_' + f.col);
    if (!el) continue;
    row[f.col] = f.dt && el.value ? fromIsoDatetime(el.value) : (el.value || '');
  }
  const { error } = await saveCourseRows(row);
  btn.disabled = false; btn.innerHTML = '<i class="fa-solid fa-check" style="margin-right:5px"></i>Save';
  if (error) { toast('Save failed: ' + error.message, 'err'); return; }
  ROW_STORE[row.row_uid] = row;
  toast('Saved', 'ok'); closeModal();
  if (S.section === 'info') await loadMetadataSettings();
  else await loadSection(S.section);
}

async function deleteRow(uid) {
  if (!requirePermission(canEditSection(S.section) && (ROW_STORE[uid]?.type !== 'metadata' || canEditMetadata(ROW_STORE[uid]?.b)))) return;
  if (!await confirmDialog('This row will be permanently deleted.', { title: 'Delete Row', okLabel: 'Delete', danger: true })) return;
  const { error } = await saveCourseRows([], [uid]);
  if (error) { toast('Delete failed: ' + error.message, 'err'); return; }
  delete ROW_STORE[uid]; toast('Deleted', 'ok');
  if (S.section === 'info') await loadMetadataSettings();
  else await loadSection(S.section);
}

// ─────────────────────────────────────────────────────────────────────────────
// Copy to another course
// ─────────────────────────────────────────────────────────────────────────────

// Content can be copied into another active course, usually from an archived offering into
// the current one: a module (with its materials and fun facts) or a project (with its
// description and files) from its ⋯ menu, and from the ⋯ menu in a tab's toolbar the Info
// fields, the grading, links and timetables, or announcements. The copy is what the tab
// shows, unsaved edits included. Project groups stay behind: they list one offering's students.

const COPY_CHILD_TYPES = { module: ['material', 'funfact'], project: ['project_description', 'project_file'] };
const COPY_COLS = ['type', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'];
const COPY_BUTTON_HTML = '<i class="fa-regular fa-copy" style="margin-right:5px"></i>Copy';
const COPY_ITEM = { label: 'Copy to…', icon: 'fa-regular fa-copy' };
// Year and semester start unticked: they usually differ between offerings.
const INFO_COPY_FIELDS = [
  { key: 'code', label: 'Course Code' },
  { key: 'title', label: 'Title' },
  { key: 'year', label: 'Academic Year', offering: true },
  { key: 'semester', label: 'Semester', offering: true },
  { key: 'type', label: 'Type' },
  { key: 'credits', label: 'Credits (ECTS)' },
  { key: 'programmes', label: 'Programmes' },
  // The Dates group: copied when the course has a start or end date.
  { key: 'startdate', label: 'Start Date', dates: true },
  { key: 'enddate', label: 'End Date', dates: true },
  { key: 'holidayweeks', label: 'Holiday Weeks', dates: true },
  { key: 'holiday_startdate', label: 'Holiday Start Date', dates: true },
  { key: 'header_decoration', label: 'Header Icon' },
  { key: 'theme_colours', label: 'Theme Colours' },
];
// An announcement's content, without its date: copies are dated when copied.
const ANNOUNCEMENT_COPY_COLS = ['b', 'c', 'e', 'f', 'g', 'h', 'i'];
const GRADING_MULTI_KEY = new RegExp(`^(${GRADING_CATEGORIES.filter(c => c.multi).map(c => c.id).join('|')})\\d+_percentage$`);
let _copy = null; // the open copy dialog
let _copyLastTarget = '';

// Active courses, other than the open one, that can take this tab's content.
function copyTargets(sectionId) {
  return [...COURSE_HEADERS.values()].filter(c => !c.is_archive && !(c.sheet_name === S.course && !S.isArchive) &&
    canEditSection(sectionId, c.sheet_name, false));
}
function hasCopyTarget(sectionId) { return copyTargets(sectionId).length > 0; }
function copyMenuItems(sectionId) {
  return hasCopyTarget(sectionId) ? [{ ...COPY_ITEM, action: 'openCopyDialog(this)' }] : [];
}
// The ⋯ menu at the end of a tab's toolbar.
function tabMenuHtml(sectionId) {
  return hasCopyTarget(sectionId)
    ? rowMenuHtml([{ ...COPY_ITEM, action: `openCopyTabDialog('${sectionId}')` }], { label: 'More actions' }) : '';
}

// The same module or project: its title, icon and subtitle match exactly.
function sameCopyHead(a, b) {
  return a.type === b.type && ['c', 'd', 'e'].every(col => String(a[col] || '').trim() === String(b[col] || '').trim());
}

function copyTerm(c) {
  const semester = String(c.semester || '').match(/\b(Fall|Spring|Summer)\b/i)?.[1] || c.semester;
  return [semester, c.year].filter(Boolean).join(' ');
}

function copySourceHtml(icon, title, sub) {
  return `<div class="copy-source">
    <span class="copy-source-icon" aria-hidden="true">${faIconHtml(icon)}</span>
    <span class="copy-source-text"><span class="copy-source-title">${x(title)}</span>
      ${sub ? `<span class="copy-source-sub">${x(sub)}</span>` : ''}</span>
  </div>`;
}

const copyCols = row => Object.fromEntries(COPY_COLS.map(col => [col, row[col] ?? '']));
const copyText = value => String(value || '').trim();
const copyIcon = cls => cls ? `${faIconHtml(cls)} ` : '';
// A short line of plain text for long values, such as links and announcement bodies.
function copyExcerpt(value, length = 60) {
  const text = String(value || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  return text.length > length ? text.slice(0, length - 1) + '…' : text;
}

// The end of a tab's row_index band, so appended rows keep its order (see SECTION_ROW_BASE).
function copyBandEnd(rows, sectionId) {
  const base = SECTION_ROW_BASE[sectionId];
  return Math.max(base, ...rows.map(row => row.row_index).filter(i => i > base && i < base + 100000));
}

// From a module or project's ⋯ menu.
function openCopyDialog(button) {
  const uid = button.closest('[data-uid]')?.dataset.uid;
  closeInlineEdit(); // an open editor's changes go into the copy
  const el = uid && document.querySelector('#section-body > .module' + attrSel(uid));
  const head = ROW_STORE[uid];
  if (!el || !COPY_CHILD_TYPES[head?.type]) return;
  const children = [...el.querySelectorAll('.module-content [data-uid]')].map(child => ROW_STORE[child.dataset.uid]).filter(Boolean);
  const rows = [head, ...children.filter(row => COPY_CHILD_TYPES[head.type].includes(row.type))];
  const isModule = head.type === 'module';
  const count = (type, one, many) => {
    const n = rows.filter(row => row.type === type).length;
    return n ? `${n} ${n === 1 ? one : many}` : '';
  };
  const contents = (isModule
    ? [count('material', 'material', 'materials'), count('funfact', 'fun fact', 'fun facts')]
    : [rows.some(row => row.type === 'project_description') ? 'Description' : '', count('project_file', 'file', 'files')]
  ).filter(Boolean).join(', ');
  openCopyModal({
    kind: head.type, sectionId: isModule ? 'modules' : 'projects', rows,
    // The tab's order, to place the copy among the target's items (see placeCopy).
    order: [...document.querySelectorAll('#section-body > .module[data-uid]')].map(m => ROW_STORE[m.dataset.uid]).filter(Boolean),
    title: isModule ? 'Copy Module' : 'Copy Assignment',
    summary: copySourceHtml(head.d || (isModule ? 'fa-solid fa-folder' : 'fa-solid fa-diagram-project'),
      head.c || (isModule ? 'Untitled Module' : 'Untitled Assignment'),
      contents || (isModule ? 'No materials or fun facts' : 'No description or files')),
    note: children.some(row => row.type === 'project_group') ? 'Groups are not copied: they list this course\'s students.' : '',
  });
}

// From the ⋯ menu in the Info, Grading, Links or Announcements toolbar.
function openCopyTabDialog(sectionId) {
  closeInlineEdit(); // an open editor's changes go into the copy
  const tab = COPY_TABS[sectionId];
  const header = COURSE_HEADERS.get(JSON.stringify([S.course, S.isArchive])) || {};
  openCopyModal({
    kind: sectionId, sectionId, tab, title: tab.title, source: tab.source(), picked: new Map(), state: null,
    summary: copySourceHtml(`fa-solid ${courseIconClass(header.icon)}`, courseLabel(header, S.course),
      S.isArchive ? (copyTerm(header) ? `${copyTerm(header)} (archived)` : 'Archived') : copyTerm(header)),
  });
}

function openCopyModal(copy) {
  const targets = copyTargets(copy.sectionId).sort(courseOrder);
  // Preselect this course's active offering (usually the point of copying), else the
  // course copied to last, else the only choice.
  const codeKey = c => sheetNameFromCode(c.code || courseNameBase(c.sheet_name)).toLowerCase();
  const own = codeKey(COURSE_HEADERS.get(JSON.stringify([S.course, S.isArchive])) || { sheet_name: S.course });
  const preset = targets.find(c => own && codeKey(c) === own) || targets.find(c => c.sheet_name === _copyLastTarget) ||
    (targets.length === 1 ? targets[0] : null);
  _copy = { ...copy, targets, target: preset?.sheet_name || '' };
  const { tab } = copy;
  document.getElementById('modal-title').textContent = copy.title;
  // Choices rather than work: a click outside closes it without asking.
  document.getElementById('modal-body').innerHTML = `<div class="copy-dialog${tab ? ' is-tab' : ''}" data-no-dirty>
    ${copy.summary}
    <section class="nc-section" aria-labelledby="copy-to-title">
      <h4 class="nc-section-title" id="copy-to-title">Copy to</h4>
      ${targets.length > 6 ? `<div class="sb-search copy-search"><i class="fa-solid fa-magnifying-glass" aria-hidden="true"></i>
        <input type="search" id="copy-search" placeholder="Search courses" autocomplete="off" aria-label="Search courses by code, name, lecturer, semester or year"></div>` : ''}
      <div class="copy-courses" id="copy-courses" role="radiogroup" aria-labelledby="copy-to-title">${targets.map((c, i) => {
    const code = c.code || c.sheet_name;
    return `<label class="copy-course" data-index="${i}">
          <input type="radio" name="copy_target" value="${x(c.sheet_name)}"${c.sheet_name === _copy.target ? ' checked' : ''}>
          <strong class="copy-course-code">${x(code)}</strong>
          <span class="copy-course-title">${c.title && c.title !== code ? x(c.title) : ''}</span>
          <span class="copy-course-term">${x(copyTerm(c))}</span>
        </label>`;
  }).join('')}</div>
      <p class="form-hint" id="copy-empty" hidden>No matching courses.</p>
      ${copy.note ? `<p class="form-hint">${x(copy.note)}</p>` : ''}
    </section>
    ${tab ? `<section class="nc-section" aria-labelledby="copy-items-title">
      <h4 class="nc-section-title" id="copy-items-title">${x(tab.heading)}</h4>
      ${copy.source.length ? `<div class="copy-fields${tab.pick ? '' : ' no-pick'}" id="copy-fields"></div>` : `<p class="form-hint">${x(tab.empty)}</p>`}
      <p class="form-hint">${x(tab.hint())}</p>
    </section>` : ''}
    <p id="copy-status" class="access-form-status is-error" role="alert"></p>
  </div>`;
  document.getElementById('modal-foot').style.display = '';
  const save = document.getElementById('modal-save');
  save.disabled = false;
  save.innerHTML = COPY_BUTTON_HTML;
  save.onclick = runCopy;
  document.getElementById('modal-overlay').classList.add('open');

  const list = document.getElementById('copy-courses');
  list.addEventListener('change', event => {
    _copy.target = event.target.value;
    document.getElementById('copy-status').textContent = '';
    if (_copy.tab) loadCopyState();
  });
  const search = document.getElementById('copy-search');
  search?.addEventListener('input', () => {
    let shown = 0;
    list.querySelectorAll('.copy-course').forEach(label => {
      label.hidden = !!search.value.trim() && !courseMatchesQuery(targets[label.dataset.index], search.value);
      shown += !label.hidden;
    });
    document.getElementById('copy-empty').hidden = shown > 0;
  });
  // Enter picks the course when the search leaves exactly one.
  search?.addEventListener('keydown', event => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    const shown = [...list.querySelectorAll('.copy-course:not([hidden]) input')];
    if (shown.length !== 1) return;
    shown[0].checked = true;
    shown[0].dispatchEvent(new Event('change', { bubbles: true }));
    shown[0].focus();
  });
  // Ticks are remembered by item, so they survive loading another course's values.
  document.getElementById('copy-fields')?.addEventListener('change', event => {
    const input = event.target;
    document.getElementById('copy-status').textContent = '';
    if (input.id === 'copy-all') {
      document.querySelectorAll('#copy-fields input[data-copy-id]:not(:disabled)').forEach(box => {
        box.checked = input.checked;
        _copy.picked.set(box.dataset.copyId, input.checked);
      });
    } else if (input.dataset.copyId) _copy.picked.set(input.dataset.copyId, input.checked);
    updateCopyAll();
  });
  if (tab) { renderCopyRows(); if (_copy.target) loadCopyState(); }
  (list.querySelector('input:checked') || list.querySelector('input'))?.focus();
}

// A tab's items beside the target's: "Same", the value the copy replaces, or — for none.
function renderCopyRows() {
  const list = document.getElementById('copy-fields');
  if (!list) return;
  const { tab, state, picked } = _copy;
  const table = tab.rows(_copy.source, state);
  const tag = tab.pick ? 'label' : 'div';
  list.innerHTML = `<div class="copy-fields-head">${tab.pick ? '<span><input type="checkbox" id="copy-all" aria-label="Select all"></span>' : ''}${tab.head.map((name, i) => `<span${i ? '' : ' class="copy-head-label"'}>${name}</span>`).join('')}</div>` +
    table.map(row => {
      const off = !!row.lock || row.same;
      const on = picked.has(row.id) ? picked.get(row.id) : row.on;
      const now = !_copy.target ? '' : !state ? '…' : row.total ? row.now : row.same ? 'Same' : row.now || '—';
      return `<${tag} class="copy-field${off ? ' is-off' : ''}${row.total ? ' is-total' : ''}">
        ${tab.pick ? `<input type="checkbox" data-copy-id="${x(row.id)}"${on && !off ? ' checked' : ''}${off ? ' disabled' : ''}>` : ''}
        <span class="copy-field-label">${row.label}${row.lock ? ' <i class="fa-solid fa-lock" title="Admins only" aria-label="Admins only"></i>' : ''}</span>
        <span class="copy-field-value">${row.value}</span>
        <span class="copy-field-now">${now}</span>
      </${tag}>`;
    }).join('');
  updateCopyAll();
}

function updateCopyAll() {
  const all = document.getElementById('copy-all');
  if (!all) return;
  const boxes = [...document.querySelectorAll('#copy-fields input[data-copy-id]:not(:disabled)')];
  const ticked = boxes.filter(box => box.checked).length;
  all.disabled = !boxes.length;
  all.checked = !!boxes.length && ticked === boxes.length;
  all.indeterminate = ticked > 0 && ticked < boxes.length;
}

async function loadCopyState() {
  const copy = _copy, target = copy.target;
  copy.state = null;
  renderCopyRows();
  let state = null, error = null;
  try { state = await fetchCopyState(target); } catch (e) { error = e; }
  if (_copy !== copy || copy.target !== target) return; // another course was picked meanwhile
  if (error) { document.getElementById('copy-status').textContent = 'Could not load that course. ' + (error.message || ''); return; }
  copy.state = state;
  renderCopyRows();
}

// The target's rows that tab copies compare with and write to.
async function fetchCopyState(sheet) {
  const { data, error } = await sb.from('course_rows').select('*')
    .eq('sheet_name', sheet).eq('is_archive', false).in('type', ['metadata', 'button', 'announcement']).order('row_index');
  if (error) throw error;
  const rows = data || [];
  const meta = new Map();
  let metaEnd = 0;
  for (const row of rows.filter(r => r.type === 'metadata')) {
    if (!meta.has(metaKeyOf(row.b))) meta.set(metaKeyOf(row.b), row);
    metaEnd = Math.max(metaEnd, row.row_index || 0);
  }
  return { sheet, rows, meta, metaEnd, buttons: rows.filter(r => r.type === 'button'), announcements: rows.filter(r => r.type === 'announcement') };
}

// Sets a metadata key in the target, on its own row when it has one; empty removes it.
function setCopyMeta(state, out, key, value) {
  const row = state.meta.get(key);
  if (value) {
    out.upserts.push(row ? { ...row, c: value } : {
      sheet_name: state.sheet, is_archive: false, type: 'metadata', row_uid: newCourseRowUid(),
      row_index: state.metaEnd += 10, b: key, c: value, d: '', e: '', f: '', g: '', h: '', i: '', j: '',
    });
  } else if (row) out.deletes.push(row.row_uid);
}

function copyValueKey(key, value) {
  if (['startdate', 'enddate', 'holiday_startdate'].includes(key)) return isoDate(value);
  if (key === 'holidayweeks') return String(parseInt(value, 10) || 0);
  if (key === 'programmes') return TeachingSites.programmeIds(value).sort((a, b) => a - b).join(',');
  return key === 'theme_colours' ? String(value || '').replace(/\s+/g, '').toLowerCase() : String(value || '').trim();
}

function copyValueHtml(key, value) {
  if (['startdate', 'enddate', 'holiday_startdate'].includes(key)) return x(isoDate(value) ? shortDate(isoDate(value), true) : value);
  if (key === 'holidayweeks') { const n = parseInt(value, 10) || 0; return n ? `${n} week${n === 1 ? '' : 's'}` : 'None'; }
  if (key === 'programmes') return x(programmesOf({ programmes: value }).map(p => p.code).join(', ') || '—');
  if (key === 'theme_colours') {
    const colours = String(value).split(',').map(normalizeHexColour).filter(Boolean);
    if (colours.length) return `<span class="copy-swatches" title="${x(value)}">${colours.map(c => `<span class="copy-swatch" style="background:${c}"></span>`).join('')}</span>`;
  }
  if (key === 'header_decoration') {
    return `${faIconHtml(value)} ${x(value.replace(/\bfa-(solid|regular|brands|light|thin|duotone)\b\s*/g, '').replace(/\bfa-/g, ''))}`;
  }
  return x(value);
}

// A course's grading entries in display order (its categories' order), numbered as saving
// numbers them.
function gradingFromDom() {
  const entries = [];
  for (const cat of orderedGradingCategories(gradingOrderFromDom())) {
    const inputs = cat.multi ? [...document.querySelectorAll(`tr.grading-row[data-cat="${cat.id}"] .grade-val-multi`)]
      : [document.querySelector(`.grade-val[data-key="${cat.key}"]`)];
    inputs.map(input => input?.value.trim()).filter(Boolean).forEach((value, i) =>
      entries.push({ cat, key: cat.multi ? `${cat.id}${i + 1}_percentage` : cat.key, value }));
  }
  return entries;
}

function gradingFromMeta(meta) {
  const metaMap = Object.fromEntries(meta);
  const entries = [];
  for (const cat of orderedGradingCategories(meta.get(GRADING_ORDER_KEY)?.c)) {
    const keys = cat.multi ? gradingEntriesFor(cat, metaMap).map(e => e.key) : [cat.key];
    keys.map(key => meta.get(key)).filter(row => copyText(row?.c)).forEach(row =>
      entries.push({ cat, key: metaKeyOf(row.b), value: copyText(row.c) }));
  }
  return entries;
}

const isGradingKey = key => GRADING_FIXED_KEYS.includes(key) || GRADING_LEGACY_KEYS.includes(key) || GRADING_MULTI_KEY.test(key);

function timetablesFromMeta(meta) {
  const numbers = new Set();
  for (const key of meta.keys()) {
    const m = key.match(/^timetable(\d+)_(?:name|id|hidden)$|^class(\d+)_id$/);
    if (m) numbers.add(Number(m[1] || m[2]));
  }
  const value = key => copyText(meta.get(key)?.c);
  return [...numbers].sort((a, b) => a - b).map(n => ({
    n, name: value(`timetable${n}_name`), tid: value(`timetable${n}_id`),
    cls: value(`class${n}_id`), hidden: value(`timetable${n}_hidden`) === '1'
  }));
}
const timetableKey = t => copyText(t.name).toLowerCase() || copyText(t.tid);
const timetableSummary = t => x(`IDs ${t.tid || '—'}, ${t.cls || '—'}`) + (t.hidden ? ' (hidden)' : '');
const announcementKey = row => copyText(row.e).toLowerCase() || copyText(row.f);

// The tabs copied from their toolbar. Each reads its items from the tab (source), lays
// them beside the target's (rows: Same, the replaced value, or none) and adds the chosen
// ones' rows to out (write). Grading has no choice: it copies the whole scheme.
const COPY_TABS = {
  info: {
    title: 'Copy Course Info', heading: 'Fields', head: ['Field', 'Copy', 'Replaces'], pick: true,
    empty: 'This course has no info to copy yet.',
    hint: () => isCourseAdmin() ? 'Academic year and semester start unticked: they usually differ between offerings. Dates start ticked only for a course of the same term.'
      : 'Only Admins can copy Course Identity fields and dates.',
    source() {
      const value = key => document.querySelector(`#section-body .meta-field[data-metakey="${key}"]`)?.value || '';
      const dated = !!(value('startdate') || value('enddate'));
      return INFO_COPY_FIELDS.filter(f => !f.dates || dated)
        .map(f => ({ ...f, value: f.key === 'header_decoration' ? faIconClass(value(f.key)) : value(f.key).trim() }))
        .filter(f => f.value);
    },
    rows(source, state) {
      // Dates suit a course of the same academic year and semester.
      const field = key => document.querySelector(`#section-body .meta-field[data-metakey="${key}"]`)?.value;
      const sameTerm = !!state && !!termKey(field('year'), field('semester')) &&
        termKey(field('year'), field('semester')) === termKey(state.meta.get('year')?.c, state.meta.get('semester')?.c);
      return source.map(f => {
        const now = state?.meta.get(f.key)?.c || '';
        return {
          id: f.key, label: x(f.label), value: copyValueHtml(f.key, f.value), now: now && copyValueHtml(f.key, now),
          same: !!state && copyValueKey(f.key, now) === copyValueKey(f.key, f.value), on: f.dates ? sameTerm : !f.offering,
          lock: !isCourseAdmin() && PROTECTED_META_KEYS.has(f.key)
        };
      });
    },
    write(source, state, ids, out) { source.filter(f => ids.has(f.key)).forEach(f => setCopyMeta(state, out, f.key, f.value)); },
  },
  grading: {
    title: 'Copy Weights', heading: 'Weights', head: ['Assessment', 'Copy', 'Replaces'], pick: false,
    empty: 'This course has no weights to copy yet.',
    hint: () => 'The copy replaces all of that course\'s weights, in this order. Done marks are not copied.',
    source: gradingFromDom,
    // One row per assessment either course has, in this course's order: Quiz "10% + 15% + 5%".
    rows(source, state) {
      const target = state ? gradingFromMeta(state.meta) : [];
      const pcts = (entries, cat) => entries.filter(e => e.cat === cat).map(e => `${e.value}%`).join(' + ');
      const total = entries => `${entries.reduce((sum, e) => sum + (parseFloat(e.value) || 0), 0)}%`;
      const rows = [...new Set([...source, ...target].map(e => e.cat))].map(cat => {
        const mine = pcts(source, cat), theirs = pcts(target, cat);
        return { id: cat.id, label: x(cat.label), value: x(mine) || '—', now: x(theirs), same: !!state && mine === theirs };
      });
      rows.push({ id: 'total', total: true, label: 'Total', value: total(source), now: total(target) });
      return rows;
    },
    // Nothing to copy when that course has the same entries, in the same order.
    unchanged: (source, state) => JSON.stringify(source.map(e => [e.cat.id, e.value])) ===
      JSON.stringify(gradingFromMeta(state.meta).map(e => [e.cat.id, e.value])),
    // The whole scheme, as saving the Weights tab writes it. An entry the target already
    // has keeps its Done mark.
    write(source, state, ids, out) {
      const keep = new Set(source.map(e => e.key));
      for (const [key, row] of state.meta) if (isGradingKey(key) && !keep.has(key)) out.deletes.push(row.row_uid);
      source.forEach(e => setCopyMeta(state, out, e.key, e.value));
      setCopyMeta(state, out, GRADING_ORDER_KEY, gradingOrderFromDom());
    },
  },
  links: {
    title: 'Copy Links', heading: 'Links', head: ['Link', 'Copy', 'Replaces'], pick: true,
    empty: 'This course has no links or timetables yet.',
    hint: () => 'Timetables start unticked: their IDs usually change each semester. A link replaces the one with the same label.',
    source() {
      const field = (card, name) => card.querySelector(`[name=${name}]`)?.value.trim() || '';
      const timetables = [...document.querySelectorAll('#timetables-list .timetable-card')].map(card => ({
        kind: 'timetable',
        name: field(card, 'tt_name'), tid: field(card, 'tt_id'), cls: field(card, 'tt_class'), hidden: field(card, 'tt_hidden') === '1'
      }))
        .filter(t => t.name || t.tid);
      const buttons = [...document.querySelectorAll('#links-cards-body > [data-uid]')].map(el => ROW_STORE[el.dataset.uid])
        .filter(Boolean).map(row => ({ kind: 'button', row }));
      return [...timetables, ...buttons].map((item, i) => ({ ...item, id: String(i) }));
    },
    rows(source, state) {
      const timetables = state ? timetablesFromMeta(state.meta) : [];
      return source.map(item => {
        if (item.kind === 'timetable') {
          const match = timetables.find(t => timetableKey(t) === timetableKey(item));
          return {
            id: item.id, label: copyIcon('fa-solid fa-clock') + x(item.name || 'Timetable'), value: timetableSummary(item),
            now: match && timetableSummary(match), same: !!match && timetableSummary(match) === timetableSummary(item), on: false
          };
        }
        const { row } = item;
        const match = state?.buttons.find(b => copyText(b.b) === copyText(row.b));
        return {
          id: item.id, label: copyIcon(row.c) + x(row.b || 'Link'), value: x(copyExcerpt(row.d)), now: match && x(copyExcerpt(match.d)),
          same: !!match && ['c', 'd', 'e'].every(col => copyText(match[col]) === copyText(row[col])), on: true
        };
      });
    },
    write(source, state, ids, out) {
      const timetables = timetablesFromMeta(state.meta);
      let next = Math.max(0, ...timetables.map(t => t.n));
      let index = copyBandEnd(state.rows, 'links');
      for (const item of source.filter(item => ids.has(item.id))) {
        if (item.kind === 'timetable') {
          const n = timetables.find(t => timetableKey(t) === timetableKey(item))?.n ?? ++next;
          setCopyMeta(state, out, `timetable${n}_name`, item.name);
          setCopyMeta(state, out, `timetable${n}_id`, item.tid);
          setCopyMeta(state, out, `class${n}_id`, item.cls);
          setCopyMeta(state, out, `timetable${n}_hidden`, item.hidden ? '1' : '');
          continue;
        }
        const match = state.buttons.find(b => copyText(b.b) === copyText(item.row.b));
        out.upserts.push(match ? { ...match, c: item.row.c, d: item.row.d, e: item.row.e }
          : { ...copyCols(item.row), row_uid: newCourseRowUid(), sheet_name: state.sheet, is_archive: false, row_index: index += 10 });
      }
    },
  },
  announce: {
    title: 'Copy Announcements', heading: 'Announcements', head: ['Announcement', 'Copy', 'Replaces'], pick: true,
    empty: 'This course has no announcements yet.',
    hint: () => 'Announcements start unticked, as most are about one semester. Copies are dated now, and replace an announcement with the same title.',
    source: () => [...document.querySelectorAll('#section-body > .material-card[data-uid]')].map(el => ROW_STORE[el.dataset.uid])
      .filter(Boolean).map((row, i) => ({ id: String(i), row })),
    rows: (source, state) => source.map(({ id, row }) => {
      const match = state?.announcements.find(a => announcementKey(a) === announcementKey(row));
      return {
        id, label: copyIcon(row.b) + x(row.e || copyExcerpt(row.f, 40) || 'Announcement'), value: x(copyExcerpt(row.f)),
        now: match && x(copyExcerpt(match.f)), same: !!match && ANNOUNCEMENT_COPY_COLS.every(col => copyText(match[col]) === copyText(row[col])), on: false
      };
    }),
    write(source, state, ids, out) {
      let index = copyBandEnd(state.rows, 'announce');
      const d = currentDatetimeStr();
      for (const { id, row } of source.filter(item => ids.has(item.id))) {
        const match = state.announcements.find(a => announcementKey(a) === announcementKey(row));
        out.upserts.push({ ...(match || { row_uid: newCourseRowUid(), sheet_name: state.sheet, is_archive: false, row_index: index += 10 }), ...copyCols(row), d });
      }
    },
  },
};

async function runCopy() {
  const copy = _copy;
  const status = document.getElementById('copy-status');
  if (!copy || !status) return;
  const target = copy.targets.find(c => c.sheet_name === copy.target);
  if (!target) { status.textContent = 'Choose a course to copy to.'; return; }
  const label = courseLabel(target, target.sheet_name);
  const { tab } = copy;
  let ids = null;
  if (tab) {
    if (!copy.source.length) { status.textContent = tab.empty; return; }
    if (tab.pick) {
      ids = new Set([...document.querySelectorAll('#copy-fields input[data-copy-id]:checked:not(:disabled)')].map(input => input.dataset.copyId));
      const open = document.querySelectorAll('#copy-fields input[data-copy-id]:not(:disabled)').length;
      if (!ids.size) { status.textContent = copy.state && !open ? `Nothing to copy: ${label} already has all of these.` : 'Tick at least one item to copy.'; return; }
    } else if (copy.state && tab.unchanged(copy.source, copy.state)) {
      status.textContent = `${label} already has the same grading.`; return;
    }
  }
  status.textContent = '';
  const btn = document.getElementById('modal-save');
  btn.disabled = true; btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin" style="margin-right:5px"></i>Copying…';
  let result;
  try { result = tab ? await copyTabTo(copy, target, ids) : await copyRowsTo(copy, target); }
  catch (error) { result = { error }; }
  const open = status.isConnected; // still this dialog, not closed or replaced meanwhile
  if (open) { btn.disabled = false; btn.innerHTML = COPY_BUTTON_HTML; }
  if (result === 'cancelled') return;
  if (result.error) {
    const message = 'Could not copy. ' + (result.error.message || 'Try again.');
    if (open) status.textContent = message; else toast(message, 'err');
    return;
  }
  _copyLastTarget = target.sheet_name;
  if (open) closeModal();
  toast(result.replaced ? `Replaced in ${label}` : `Copied to ${label}`, 'ok');
  if (copy.kind === 'info') await loadSidebar(); // its code, title or icon may have changed
}

async function copyTabTo(copy, target, ids) {
  const state = await fetchCopyState(target.sheet_name);
  const out = { upserts: [], deletes: [] };
  copy.tab.write(copy.source, state, ids, out);
  // One upsert per row: two items can write the same row.
  const { error } = await saveCourseRows([...new Map(out.upserts.map(row => [row.row_uid, row])).values()], out.deletes);
  return error ? { error } : {};
}

async function copyRowsTo(copy, target) {
  const [head, ...children] = copy.rows;
  const own = group => group.children.filter(row => COPY_CHILD_TYPES[head.type].includes(row.type));
  const { data, error } = await sb.from('course_rows').select('*')
    .eq('sheet_name', target.sheet_name).eq('is_archive', false)
    .in('type', ['module', 'project', ...COPY_CHILD_TYPES.module, ...COPY_CHILD_TYPES.project, 'project_group', 'group_file'])
    .order('row_index');
  if (error) return { error };
  // Grouped as the course page reads them: a module or project row starts a group.
  const groups = [];
  for (const row of data || []) {
    if (row.type === 'module' || row.type === 'project') groups.push({ head: row, children: [] });
    else groups[groups.length - 1]?.children.push(row);
  }

  const match = groups.find(group => sameCopyHead(group.head, head));
  if (match) {
    const content = rows => JSON.stringify(rows.map(row => COPY_COLS.map(col => String(row[col] || '').trim())));
    const identical = content(own(match)) === content(children);
    const what = head.type === 'module' ? 'materials and fun facts' : 'description and files';
    const name = `“${head.c || (head.type === 'module' ? 'Untitled Module' : 'Untitled Assignment')}”`;
    const label = courseLabel(target, target.sheet_name);
    const message = (identical ? `${label} already has ${name}, with the same ${what}.` : `${label} already has ${head.type === 'module' ? 'a module' : 'an assignment'} named ${name}.`) +
      '\n\nReplace it with this copy?' + (identical ? '' : ` Its ${what} are replaced too.`) +
      (head.type === 'project' ? ' Its groups stay.' : '');
    const replace = await confirmDialog(message, {
      title: head.type === 'module' ? 'Module Already Exists' : 'Assignment Already Exists',
      okLabel: 'Replace', okIcon: 'fa-arrows-rotate', danger: true,
    });
    if (!replace) return 'cancelled';
  }

  // Appended to the end of its tab's band, so its rows stay together.
  let index = copyBandEnd(data || [], head.type === 'module' ? 'modules' : 'projects');
  const upserts = copy.rows.map(row => ({
    ...copyCols(row), row_uid: newCourseRowUid(), sheet_name: target.sheet_name, is_archive: false, row_index: index += 10,
  }));
  const deletes = [];
  if (match) {
    deletes.push(match.head.row_uid, ...own(match).map(row => row.row_uid));
    // Groups list the target's own students: they stay, moved to follow the new project.
    upserts.push(...match.children.filter(row => row.type === 'project_group' || row.type === 'group_file')
      .map(row => ({ ...row, row_index: index += 10 })));
  }
  upserts.push(...placeCopy(copy, groups.map(group => group.head), match?.head, upserts[0]));

  const { error: saveError } = await saveCourseRows(upserts, deletes);
  return saveError ? { error: saveError } : { replaced: !!match };
}

// Sets the copy's Order (`b`, shared by modules and projects, highest on top). It goes
// right below the nearest item above it in this tab that the target also has, else right
// above the nearest one below it, else on top like a new module: copying a course's modules
// one at a time, in any order, keeps their order. A replacement takes the replaced item's
// place. The target's items are renumbered as saving its Modules tab does; returns those
// whose Order changed.
function placeCopy(copy, heads, replaced, row) {
  const list = heads.slice().sort((a, b) => (parseFloat(b.b) || 0) - (parseFloat(a.b) || 0));
  let at = replaced ? list.indexOf(replaced) : -1;
  if (replaced) list.splice(at, 1);
  else {
    const i = copy.order.indexOf(copy.rows[0]);
    const find = k => list.findIndex(head => sameCopyHead(head, copy.order[k]));
    for (let k = i - 1; k >= 0 && at < 0; k--) { const j = find(k); if (j >= 0) at = j + 1; }
    for (let k = i + 1; k < copy.order.length && at < 0; k++) at = find(k);
    if (at < 0) at = 0;
  }
  list.splice(at, 0, row);
  const changed = [];
  list.forEach((head, j) => {
    const b = String(list.length - j);
    if (head === row) row.b = b;
    else if (String(head.b) !== b) changed.push({ ...head, b });
  });
  return changed;
}

// ─────────────────────────────────────────────────────────────────────────────
// Course management
// ─────────────────────────────────────────────────────────────────────────────

// A course's key (and public link) from its code: "CE 101" → CE_101, "SWE / CE 101" → SWE_CE_101.
function sheetNameFromCode(code) {
  return String(code || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
}

// One code can be taught to two programmes as two courses (CE 101 for BA CEN and for
// BA ECE). The first keeps the plain link, CE_101; another adds its programme, CE_101_ECE:
// the programme code's last word, or the whole code when that is taken too. A new course
// never renames another, so shared links keep working. Archiving stamps the term on
// (CE_101_ECE_Fall2627) and restoring takes it off, by the same rule.
function programmeKeyParts(value) {
  const programmes = TeachingSites.courseProgrammes(value, PROGRAMMES);
  return [...programmes.map(p => sheetNameFromCode(p.code.split(/\s+/).filter(Boolean).pop())), ...programmes.map(p => sheetNameFromCode(p.code))]
    .filter((part, i, all) => part && all.indexOf(part) === i);
}
// The first of base, base_<programme>… (each + suffix) not in taken; '' when all are.
function freeCourseKey(base, programmesValue, taken, suffix = '') {
  const parts = programmeKeyParts(programmesValue).filter(part => base !== part && !base.endsWith('_' + part));
  return [base, ...parts.map(part => `${base}_${part}`)].map(key => key + suffix).find(key => !taken.has(key)) || '';
}
// An active course with this code already taught to one of these programmes.
function sameCodeCourse(code, programmesValue) {
  const base = sheetNameFromCode(code), ids = TeachingSites.programmeIds(programmesValue);
  return [...COURSE_HEADERS.values()].find(c => !c.is_archive && sheetNameFromCode(c.code || c.sheet_name) === base &&
    TeachingSites.programmeIds(c.programmes).some(id => ids.includes(id))) || null;
}
// The new course's key, or the reason it has none: { key } or { error }.
function newCourseKey(code, programmesValue) {
  const base = sheetNameFromCode(code);
  if (!base) return { error: 'Use letters or numbers in the course code.' };
  const twin = sameCodeCourse(code, programmesValue);
  if (twin) {
    const shared = programmesOf(twin).filter(p => TeachingSites.programmeIds(programmesValue).includes(p.id)).map(p => p.code).join(', ');
    return { error: `${twin.code || twin.sheet_name} is already taught to ${shared} (…/#${twin.sheet_name}). Archive it first, or choose another programme.` };
  }
  const key = freeCourseKey(base, programmesValue, _newCourseTaken);
  if (key) return { key, base };
  return { error: PROGRAMMES.length ? `An active course already uses ${base}. Choose this course's programme to give it its own link.`
    : `An active course already uses ${base}. Archive it first, or change the code.` };
}

let _newCourseTaken = new Set();

// ── Term dates ──
// Courses of one academic year and semester usually share their dates, so a new course
// starts with them. A term can have several sets, such as a master's course that starts
// later: each stays on offer, the most used first. They are read from the courses' own
// Dates, so nothing is stored apart and no set ever replaces another.
const DATE_KEYS = ['startdate', 'enddate', 'holidayweeks', 'holiday_startdate'];
function termKey(year, semester) {
  const y = String(year || '').match(/(\d{4})/), s = String(semester || '').match(/\b(Fall|Spring|Summer)\b/i);
  return y && s ? `${y[1]}|${s[1].toLowerCase()}` : '';
}
function isoDate(value) {
  const s = String(value || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const d = s ? new Date(s) : null;
  return d && !isNaN(d) ? d.toISOString().slice(0, 10) : '';
}
// A course's dates as the Dates fields hold them; the holiday start only with holiday weeks.
function courseDates(c) {
  const weeks = String(parseInt(c.holidayweeks, 10) || 0);
  return {
    startdate: isoDate(c.startdate), enddate: isoDate(c.enddate), holidayweeks: weeks,
    holiday_startdate: +weeks ? isoDate(c.holiday_startdate || c.holiday_start_date || c.holidaystartdate || c.holiday_start) : ''
  };
}
const datesId = d => DATE_KEYS.map(k => d[k]).join('|');
// The term's date sets, most used first, then by start: [{ id, startdate, …, courses }].
function termDatePresets(year, semester, except = null) {
  const key = termKey(year, semester);
  const sets = new Map();
  if (!key) return [];
  for (const c of COURSE_HEADERS.values()) {
    if (termKey(c.year, c.semester) !== key || (except && c.sheet_name === except.sheet_name && c.is_archive === except.is_archive)) continue;
    const d = courseDates(c);
    if (!d.startdate && !d.enddate) continue;
    const id = datesId(d);
    if (!sets.has(id)) sets.set(id, { ...d, id, courses: [] });
    sets.get(id).courses.push(c.code || c.sheet_name);
  }
  return [...sets.values()].sort((a, b) => b.courses.length - a.courses.length || a.startdate.localeCompare(b.startdate));
}
function shortDate(iso, withYear) {
  const d = iso ? new Date(iso + 'T00:00:00') : null;
  return d && !isNaN(d) ? d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(withYear ? { year: 'numeric' } : {}) }) : '…';
}
// The term's sets as buttons that fill the Dates fields; the one they hold is pressed.
function datePresetsHtml(presets, current, term) {
  if (!presets.length) return '';
  const sameYear = p => p.startdate.slice(0, 4) === p.enddate.slice(0, 4);
  return `<span class="date-presets-label">Dates of other ${x(term)} courses</span>` + presets.map(p => {
    const holiday = +p.holidayweeks ? `${p.holidayweeks}-week holiday${p.holiday_startdate ? ` from ${shortDate(p.holiday_startdate)}` : ''}` : 'No holiday';
    const who = p.courses.length > 3 ? `${p.courses.slice(0, 2).join(', ')} and ${p.courses.length - 2} more` : p.courses.join(', ');
    return `<button type="button" class="date-preset" data-dates="${x(p.id)}" aria-pressed="${p.id === current}" title="${x(p.courses.join(', '))}">
      <span class="date-preset-range">${x(shortDate(p.startdate, !sameYear(p)))} – ${x(shortDate(p.enddate, true))}</span>
      <span class="date-preset-sub">${x(holiday)}</span>
      <span class="date-preset-sub">${x(who)}</span></button>`;
  }).join('');
}
const termName = (year, semester) => [String(semester || '').replace(/\s*Semester$/i, ''), year].filter(Boolean).join(' ');

async function openNewCourseModal() {
  if (!requirePermission(isCourseAdmin())) return;
  if (!(await confirmLeaveIfDirty())) return;
  const option = (value, selected = '') => `<option value="${x(value)}"${value === selected ? ' selected' : ''}>${x(value || '—')}</option>`;
  document.getElementById('modal-title').textContent = 'New Course';
  document.getElementById('modal-save').innerHTML = '<i class="fa-solid fa-plus" style="margin-right:5px"></i>Create course';
  document.getElementById('modal-save').onclick = createCourse;
  document.getElementById('modal-foot').style.display = '';
  document.getElementById('modal-body').innerHTML = `
    <form id="nc-form" class="nc-form" novalidate onsubmit="event.preventDefault();createCourse()">
      <section class="nc-section" aria-labelledby="nc-identity">
        <h4 class="nc-section-title" id="nc-identity">Course identity</h4>
        <div class="sg-grid">
          <div class="form-group"><label class="form-label" for="nc_code">Course code <span class="nc-required" aria-hidden="true">*</span></label>
            <input type="text" id="nc_code" required maxlength="60" placeholder="e.g. CE 101" autocomplete="off" oninput="updateNewCourseKey()"></div>
          <div class="form-group"><label class="form-label" for="nc_title">Title <span class="nc-required" aria-hidden="true">*</span></label>
            <input type="text" id="nc_title" required maxlength="200" placeholder="e.g. Engineering Mechanics" autocomplete="off"></div>
          <div class="form-group"><label class="form-label" for="nc_year">Academic year <span class="nc-required" aria-hidden="true">*</span></label>
            <input type="text" id="nc_year" required placeholder="e.g. 2026–2027" autocomplete="off" oninput="onYearInput(this);updateNewCourseDates()" onblur="normalizeYearField(this);updateNewCourseDates()"></div>
          <div class="form-group"><label class="form-label" for="nc_sem">Semester <span class="nc-required" aria-hidden="true">*</span></label>
            <select id="nc_sem" required onchange="updateNewCourseDates()">${['', 'Fall Semester', 'Spring Semester', 'Summer Semester'].map(v => option(v)).join('')}</select></div>
          <div class="form-group"><label class="form-label" for="nc_type">Type</label>
            <select id="nc_type">${['', 'Compulsory', 'Elective', 'Optional'].map(v => option(v)).join('')}</select></div>
          <div class="form-group"><label class="form-label" for="nc_credits">Credits (ECTS)</label>
            <input type="number" id="nc_credits" min="1" max="10" step="1"></div>
          ${programmesFieldHtml('nc_programmes', '', { required: true })}
        </div>
        <p class="form-hint" id="nc-key-hint" aria-live="polite">The course link is made from the code.</p>
      </section>
      <section class="nc-section" aria-labelledby="nc-dates-title">
        <h4 class="nc-section-title" id="nc-dates-title">Dates</h4>
        <div class="date-presets" id="nc-date-presets" role="group" aria-label="Dates of other courses of this term" hidden></div>
        <div class="sg-grid" id="nc-dates">
          <div class="form-group"><label class="form-label" for="nc_startdate">Start date</label>
            <input type="date" id="nc_startdate" data-date-key="startdate"></div>
          <div class="form-group"><label class="form-label" for="nc_enddate">End date</label>
            <input type="date" id="nc_enddate" data-date-key="enddate"></div>
          <div class="form-group"><label class="form-label" for="nc_holidayweeks">Holiday weeks</label>
            <input type="number" id="nc_holidayweeks" data-date-key="holidayweeks" min="0" max="2" step="1" value="0"></div>
          <div class="form-group"><label class="form-label" for="nc_holiday_startdate">Holiday start date</label>
            <input type="date" id="nc_holiday_startdate" data-date-key="holiday_startdate"></div>
        </div>
        <p class="form-hint" id="nc-dates-hint" aria-live="polite">Choose the academic year and semester to use the dates of that term's other courses.</p>
      </section>
      <section class="nc-section" aria-labelledby="nc-lecturers-title">
        <h4 class="nc-section-title" id="nc-lecturers-title">Lecturers</h4>
        <div id="nc-lecturers" class="nc-lecturers"><div class="form-hint">Loading lecturers…</div></div>
        <p class="form-hint">They see this course in their sidebar and on their teaching website, with their name on the course page. You can change this later in Settings.</p>
      </section>
      <p id="nc-status" class="access-form-status is-error" role="alert"></p>
    </form>`;
  document.querySelectorAll('#nc-form [data-programmes-field]').forEach(renderProgrammeChips);
  // The link can depend on the programmes (a code another programme already uses).
  document.getElementById('nc_programmes')?.addEventListener('input', () => {
    updateNewCourseKey();
    document.querySelector('#nc-form .programmes-field')?.classList.remove('is-invalid');
  });
  _newCourseDatesTouched = false;
  document.getElementById('nc-dates').addEventListener('input', () => { _newCourseDatesTouched = true; markNewCourseDates(); });
  document.getElementById('nc-date-presets').addEventListener('click', e => {
    const button = e.target.closest('[data-dates]');
    if (button) applyNewCourseDates(button.dataset.dates.split('|'));
  });
  document.getElementById('modal-overlay').classList.add('open');
  document.getElementById('nc_code').focus();
  // Existing active keys, to warn before creating a duplicate; and the lecturer choices.
  const [taken, accounts] = await Promise.all([takenCourseNames(false), sb.rpc('teaching_list_accounts')]);
  _newCourseTaken = taken || new Set();
  updateNewCourseKey();
  const list = document.getElementById('nc-lecturers');
  if (!list) return;
  const people = (Array.isArray(accounts.data) ? accounts.data : [])
    .filter(a => ['admin', 'global_admin', 'lecturer'].includes(a.role))
    .sort((a, b) => TeachingSites.compareLecturers(a.display_name || a.name || a.email, b.display_name || b.name || b.email));
  // You are ticked when you keep a course list, so the new course joins "My courses".
  const mine = !!S.access?.assignments?.length;
  list.innerHTML = people.length ? people.map(p => {
    const name = p.display_name || p.name || p.email;
    const checked = p.email === S.access?.email ? mine : false;
    return `<label class="nc-lecturer">
      <input type="checkbox" name="nc_lecturer" value="${x(p.email)}"${checked ? ' checked' : ''}>
      ${userAvatar(name, p.photo, 'access-avatar')}
      <span class="nc-lecturer-text"><span class="nc-lecturer-name">${x(name)}${p.email === S.access?.email ? ' <span class="nc-you">(you)</span>' : ''}</span>
        <span class="nc-lecturer-sub">${x(p.role === 'lecturer' ? 'Lecturer' : 'Admin')}</span></span>
    </label>`;
  }).join('') : '<div class="form-hint">No Lecturer accounts yet. Add them in Settings.</div>';
}

// New course dates: the term's most used set fills them in as soon as the academic year
// and semester are known, and follows a change of term, until you type a date yourself.
// Every set of the term stays one click away; a click fills the fields again.
let _newCourseDatesTouched = false;
function newCourseDateFields() { return [...document.querySelectorAll('#nc-dates [data-date-key]')]; }
function applyNewCourseDates(values) {
  newCourseDateFields().forEach((input, i) => { input.value = values[i] || (input.dataset.dateKey === 'holidayweeks' ? '0' : ''); });
  _newCourseDatesTouched = false;
  markNewCourseDates();
}
function markNewCourseDates() {
  const current = datesId(courseDates(Object.fromEntries(newCourseDateFields().map(input => [input.dataset.dateKey, input.value]))));
  document.querySelectorAll('#nc-date-presets [data-dates]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.dates === current)));
}
function updateNewCourseDates() {
  const box = document.getElementById('nc-date-presets');
  if (!box) return;
  const year = document.getElementById('nc_year').value, semester = document.getElementById('nc_sem').value;
  const presets = termDatePresets(year, semester);
  const filled = newCourseDateFields().some(input => input.value && !(input.dataset.dateKey === 'holidayweeks' && input.value === '0'));
  if (!_newCourseDatesTouched || !filled) applyNewCourseDates(presets[0] ? presets[0].id.split('|') : []);
  box.innerHTML = datePresetsHtml(presets, '', termName(year, semester));
  box.hidden = !presets.length;
  markNewCourseDates();
  document.getElementById('nc-dates-hint').textContent = !termKey(year, semester)
    ? 'Choose the academic year and semester to use the dates of that term\'s other courses.'
    : !presets.length ? `No other ${termName(year, semester)} course has dates yet: this one's will be offered to the next.`
      : _newCourseDatesTouched && filled ? 'Your dates are kept. Choose a set above to use it instead.'
        : presets.length > 1 ? 'Filled in from the dates most courses of this term use. Choose another set if this course differs.'
          : 'Filled in from the other courses of this term.';
}

function updateNewCourseKey() {
  const hint = document.getElementById('nc-key-hint');
  if (!hint) return;
  const code = document.getElementById('nc_code').value;
  const result = sheetNameFromCode(code) ? newCourseKey(code, document.getElementById('nc_programmes')?.value || '') : null;
  hint.classList.toggle('is-error', !!result?.error);
  hint.textContent = !result ? 'The course link is made from the code.' : result.error ||
    (result.key === result.base ? `Course link: …/#${result.key}` : `Course link: …/#${result.key} (…/#${result.base} is another programme's)`);
}

async function createCourse() {
  if (!requirePermission(isCourseAdmin())) return;
  const value = id => document.getElementById(id)?.value.trim() || '';
  const status = document.getElementById('nc-status');
  normalizeYearField(document.getElementById('nc_year'));
  const code = value('nc_code'), title = value('nc_title'), year = value('nc_year'), semester = value('nc_sem');
  const missing = [['nc_code', code, 'course code'], ['nc_title', title, 'title'], ['nc_year', year, 'academic year'], ['nc_sem', semester, 'semester']]
    .filter(([, v]) => !v);
  document.querySelectorAll('#nc-form [required]').forEach(el => el.setAttribute('aria-invalid', String(!el.value.trim())));
  if (missing.length) {
    status.textContent = `Add the ${missing.map(m => m[2]).join(', ')}.`;
    document.getElementById(missing[0][0]).focus();
    return;
  }
  // Every course belongs to a programme, once programmes exist.
  const programmes = value('nc_programmes');
  if (PROGRAMMES.length && !programmes) {
    status.textContent = 'Choose the course\'s programme.';
    document.querySelector('#nc-form .programmes-field')?.classList.add('is-invalid');
    document.getElementById('nc_programmes-add')?.focus();
    return;
  }
  const { key: sheet, error: keyError } = newCourseKey(code, programmes);
  if (keyError) { status.textContent = keyError; return; }
  const dates = courseDates(Object.fromEntries(newCourseDateFields().map(input => [input.dataset.dateKey, input.value])));
  if (dates.startdate && dates.enddate && dates.enddate < dates.startdate) {
    status.textContent = 'The end date comes before the start date.';
    document.getElementById('nc_enddate').focus();
    return;
  }
  status.textContent = '';
  const lecturers = [...document.querySelectorAll('input[name="nc_lecturer"]:checked')].map(input => input.value);
  const base = { sheet_name: sheet, is_archive: false, type: 'metadata', b: '', c: '', d: '', e: '', f: '', g: '', h: '', i: '', j: '' };
  const hasDates = !!(dates.startdate || dates.enddate);
  const fields = [['code', code], ['title', title], ['year', year], ['semester', semester],
  ['type', value('nc_type')], ['credits', value('nc_credits')], ['programmes', programmes],
  ...(hasDates ? DATE_KEYS.map(key => [key, dates[key]]) : [])].filter(([, v]) => v);
  const rows = fields.map(([key, c], i) => ({ ...base, row_uid: newCourseRowUid(), row_index: (i + 1) * 10, b: key, c }));
  const btn = document.getElementById('modal-save');
  btn.disabled = true; btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin" style="margin-right:5px"></i>Creating…';
  const { error } = await sb.rpc('teaching_create_course', { p_rows: rows, p_lecturers: lecturers });
  btn.disabled = false; btn.innerHTML = '<i class="fa-solid fa-plus" style="margin-right:5px"></i>Create course';
  if (error) { status.textContent = 'Could not create the course. ' + error.message; return; }
  document.getElementById('modal-save').onclick = modalSave;
  closeModal(); toast('Course created', 'ok');
  // Assignments changed: your course list, and the lecturers shown for the course.
  try { await refreshTeachingAccess(); } catch { }
  await loadSidebar();
  S.course = sheet; S.isArchive = false; S.section = getLastSection(sheet, false); S.courseProgramme = '';
  try { localStorage.setItem(LAST_COURSE_KEY, JSON.stringify([sheet, false])); } catch { }
  renderCourseShell(sheet, false);
  renderSidebar();
}


// ── Archive naming ───────────────────────────────────────────────────────
// sheet_name doubles as the public course link (courses/index.html reads #<sheet_name>), so
// teaching the same code twice would leave two courses fighting over one URL. Archiving stamps
// the offering onto the key — CE_132 + "Fall Semester" + "2024–2025" → CE_132_Fall2425 — which
// frees the bare code for the next offering; restoring strips the stamp back off.
const COURSE_SUFFIX_RE = /_(Fall|Spring|Summer)(\d{4})?$/;

function courseNameBase(name) { return String(name || '').replace(COURSE_SUFFIX_RE, ''); }

// '' when there's no semester to stamp: a bare year ("_2425") is indistinguishable from the tail
// of a course code, so courseNameBase() could not strip it off again on restore.
function courseNameSuffix(semester, year) {
  const sem = (String(semester || '').match(/^\s*(Fall|Spring|Summer)/) || [])[1];
  if (!sem) return '';
  const ym = String(year || '').match(/(\d{4})\D*(\d{4})?/);
  if (!ym) return '_' + sem;
  const start = parseInt(ym[1], 10);
  const end = ym[2] ? parseInt(ym[2], 10) : start + 1;
  const yy = v => String(v % 100).padStart(2, '0');
  return `_${sem}${yy(start)}${yy(end)}`;
}

async function courseMetaValues(name, isArchive, keys) {
  const { data, error } = await sb.from('course_rows').select('b,c')
    .eq('sheet_name', name).eq('is_archive', isArchive).eq('type', 'metadata').in('b', keys);
  if (error) return null;
  const m = {};
  for (const r of (data || [])) m[r.b] = r.c;
  return m;
}

// "CE 132 Structural Analysis" — how the course is named to the user, since the sheet name is
// an internal key. Falls back to it for a course with no code or title of its own.
function courseLabel(meta, sheetName) {
  const parts = [...new Set([meta.code, meta.title].filter(Boolean))];
  return parts.join(' ').trim() || sheetName;
}

// Names already used in the group we're moving into. sheet_name only has to be unique per
// archive flag — the public page queries one flag at a time.
async function takenCourseNames(isArchive) {
  const { data, error } = await sb.from('course_rows').select('sheet_name')
    .eq('is_archive', isArchive).eq('type', 'metadata');
  if (error) return null;
  return new Set((data || []).map(r => r.sheet_name));
}

// Move content, assignments and professor ownership in one database transaction. The
// course's exams, class list and submissions follow right after (js/course-exams.js).
async function moveCourse(oldName, newName, fromArchive) {
  // Before anything moves: without that script the exams would be left behind.
  try { await examsReady(); } catch (error) { return error; }
  const { error } = await sb.rpc('teaching_move_course', {
    p_name: oldName, p_new_name: newName, p_from_archive: fromArchive
  });
  if (!error) {
    await refreshTeachingAccess();
    await followExamMove(oldName, fromArchive, newName);
  }
  return error || null;
}

async function archiveCourse(n) {
  if (!requirePermission(canArchiveCourse(n, false)) || !(await confirmLeaveIfDirty())) return;
  const meta = await courseMetaValues(n, false, ['semester', 'year', 'code', 'title', 'programmes']);
  if (!meta) { toast('Could not read the course metadata', 'err'); return; }
  // Strip any existing stamp before re-adding one, so archiving a restored course (which kept
  // its stamp because the bare code was taken) can't append a second one. When the same code
  // of another programme was archived that term already, this one adds its programme.
  const suffix = courseNameSuffix(meta.semester, meta.year);
  let target = n;
  if (suffix) {
    const taken = await takenCourseNames(true);
    if (!taken) { toast('Could not check the archived course names', 'err'); return; }
    target = freeCourseKey(courseNameBase(n), meta.programmes, taken, suffix);
    if (!target) {
      toast(`"${courseNameBase(n) + suffix}" is already archived. Change this course's semester or year first`, 'err');
      return;
    }
  }

  // The only case worth a word: with no semester there's nothing to file the offering under.
  const tip = suffix ? '' : '\n\nTip: set a Semester on the Info tab to file it under its academic year.';
  if (!await confirmDialog(`This course will be moved to your archived courses list.${tip}`,
    { title: `Archive ${courseLabel(meta, n)}?`, okLabel: 'Archive' })) return;

  const error = await moveCourse(n, target, false);
  if (error) { toast('Failed: ' + error.message, 'err'); return; }
  toast(target === n ? 'Archived' : `Archived as ${target}`, 'ok');
  S.course = null; clearMain(); await loadSidebar();
}

async function restoreCourse(n) {
  if (!requirePermission(isCourseAdmin()) || !(await confirmLeaveIfDirty())) return;
  const meta = await courseMetaValues(n, true, ['code', 'title', 'programmes']);
  if (!meta) { toast('Could not read the course metadata', 'err'); return; }
  const base = courseNameBase(n);
  let target = n;
  if (base !== n) {
    const taken = await takenCourseNames(false);
    if (!taken) { toast('Could not check the active course names', 'err'); return; }
    // An active course already holds the bare code (another programme's, or a newer
    // offering): add this one's programme, else keep the stamp, so both keep their links.
    target = freeCourseKey(base, meta.programmes, taken) || n;
  }
  if (!await confirmDialog('This course will be moved back to your active courses list.',
    { title: `Restore ${courseLabel(meta, n)}?`, okLabel: 'Restore' })) return;

  const error = await moveCourse(n, target, true);
  if (error) { toast('Failed: ' + error.message, 'err'); return; }
  toast(target === n ? 'Restored' : `Restored as ${target}`, 'ok');
  S.course = null; clearMain(); await loadSidebar();
}
async function deleteCourse(n, a) {
  if (!requirePermission(isCourseAdmin()) || !(await confirmLeaveIfDirty())) return;
  // With Recently deleted (js/recently-deleted.js), it can come back for 30 days.
  const kept = window.Bin?.ready;
  if (!await confirmDialog(kept ? 'It can be restored from the sidebar\'s Deleted courses for 30 days, except the files students uploaded.' : 'This CANNOT be undone.',
    { title: kept ? `Delete "${n}" and all its data?` : `Permanently delete ALL data for "${n}"?`, okLabel: 'Delete Everything', danger: true })) return;
  try { await examsReady(); } catch (error) { toast('Failed: ' + error.message, 'err'); return; } // its exams go too
  const { error } = await sb.rpc('teaching_delete_course', { p_name: n, p_archive: a });
  if (error) { toast('Failed: ' + error.message, 'err'); return; }
  await followExamDelete(n, a);
  toast(`"${n}" deleted`, 'ok'); S.course = null; clearMain();
  try { await refreshTeachingAccess(); } catch { } // Its assignments were deleted too.
  await loadSidebar();
}

function clearMain() {
  updateDocTitle();
  document.getElementById('main-area').innerHTML =
    `<div class="no-course"><div><h3>No course selected</h3><p>Choose a course from the sidebar.${isCourseAdmin() ? ' You can also create a new course.' : ''}</p></div></div>`;
  renderAccessControls();
}

// ─────────────────────────────────────────────────────────────────────────────
// Theme
// ─────────────────────────────────────────────────────────────────────────────

function setupThemeToggle() {
  const KEY = 'theme-preference';
  const icons = { auto: 'fa-solid fa-adjust', light: 'fa-regular fa-sun', dark: 'fa-regular fa-moon' };
  const getSaved = () => {
    let pref = document.documentElement.dataset.theme || 'auto';
    try { pref = localStorage.getItem(KEY) || 'auto'; } catch { }
    return ['light', 'dark'].includes(pref) ? pref : 'auto';
  };
  const currentIsDark = () => {
    const forced = document.documentElement.getAttribute('data-theme');
    if (forced) return forced === 'dark';
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
  };
  const updateThemeColorMeta = () => {
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', currentIsDark() ? '#000000' : '#f4f4f4');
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
    const btn = document.getElementById('theme-toggle');
    if (btn) {
      const label = pref.charAt(0).toUpperCase() + pref.slice(1);
      btn.setAttribute('aria-label', `Theme: ${label}`);
      btn.title = `Theme: ${label}`;
    }
  };
  const applyTheme = (pref) => {
    const html = document.documentElement;
    if (pref === 'auto') html.removeAttribute('data-theme');
    else html.setAttribute('data-theme', pref);
    try { localStorage.setItem(KEY, pref); } catch { }
    updateUI(pref);
    updateThemeColorMeta();
  };
  applyTheme(getSaved());
  const btn = document.getElementById('theme-toggle');
  if (btn) {
    btn.addEventListener('click', () => {
      const cur = getSaved();
      const isSystemDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
      applyTheme(cur === 'auto' ? (isSystemDark ? 'light' : 'dark') : 'auto');
    });
  }
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    if (getSaved() === 'auto') applyTheme('auto');
  });
}

const _yr = document.getElementById('currentYear');
if (_yr) _yr.textContent = new Date().getFullYear();

// Footer branding + default colour palette from config.js, so the markup
// and CSS stay identical across deployments (only config.js differs).
(function applyConfig() {
  const cfg = window.TEACHING_CONFIG || {};
  const owner = cfg.owner || {};
  const name = document.getElementById('footer-owner');
  if (name && owner.name) name.textContent = owner.name;
  const startYear = document.getElementById('footer-start-year');
  if (startYear && owner.startYear) startYear.textContent = owner.startYear;
  const home = document.getElementById('footer-home');
  if (home && owner.homeUrl) home.href = owner.homeUrl;

  const t = cfg.theme || {};
  const root = document.documentElement.style;
  const map = {
    '--primary-color': t.primary, '--primary-dark': t.primaryDark,
    '--secondary-color': t.secondary, '--tertiary-color': t.tertiary,
    '--accent-color': t.accent, '--success-color': t.success,
  };
  Object.keys(map).forEach(k => { if (map[k]) root.setProperty(k, map[k]); });
})();

setupThemeToggle();

// ─────────────────────────────────────────────────────────────────────────────
// Drag & Drop
// ─────────────────────────────────────────────────────────────────────────────

const DND_OPTS = {
  animation: 180,
  handle: '.drag-handle',
  ghostClass: 'dnd-ghost',
  chosenClass: 'dnd-chosen',
  forceFallback: true,
  delay: 250,
  delayOnTouchOnly: true,
  touchStartThreshold: 5,
  preventOnFilter: false,
  onEnd: () => markDirty(), // a reorder is an unsaved change
};

// Drag-and-drop only reorders the DOM; Save reads the final order. Called again after
// every add, so a container never gets a second Sortable.
function ensureSortable(el, opts) {
  if (!el || Sortable.get(el)) return;
  Sortable.create(el, opts);
}

function initDnD(sec) {
  if (!canEditSection(sec.id)) return;
  if (!sec || !window.Sortable) return;
  const body = document.getElementById('section-body');
  if (!body) return;

  if (sec.hier) {
    const modules = body.querySelectorAll(':scope > .module[data-uid]');
    if (modules.length > 1) {
      ensureSortable(body, { ...DND_OPTS, filter: '.section-topbar, .empty-content' });
    }
    // Materials and fun facts are separate lists, so neither can be dragged into the other.
    body.querySelectorAll('.module-materials, .module-funfacts').forEach(listEl => {
      ensureSortable(listEl, { ...DND_OPTS, filter: '.inline-edit-panel' });
    });
  } else if (sec.proj) {
    const modules = body.querySelectorAll(':scope > .module[data-uid]');
    if (modules.length > 1) {
      ensureSortable(body, { ...DND_OPTS, filter: '.section-topbar, .empty-content' });
    }
    // A project's files among themselves, and each group's files.
    body.querySelectorAll(':scope > .module > .module-content').forEach(contentEl => {
      ensureSortable(contentEl, { ...DND_OPTS, draggable: '.material-card:not(.project-desc-card)' });
    });
    body.querySelectorAll('.pgb-files').forEach(listEl => ensureSortable(listEl, { ...DND_OPTS, filter: '.inline-edit-panel' }));
  } else if (sec.id === 'grading') {
    // Categories by their header's handle; a multi category's entries within it, renumbered
    // by their new place (exams follow them on Save, as when one is removed).
    const table = document.getElementById('grade-table');
    ensureSortable(table, { ...DND_OPTS, draggable: '.grading-cat', direction: 'vertical' });
    table?.querySelectorAll('.grading-cat').forEach(group => {
      if (!GRADING_CATEGORIES.find(c => c.id === group.dataset.cat)?.multi) return;
      ensureSortable(group, {
        ...DND_OPTS, draggable: '.grading-row', direction: 'vertical',
        onEnd: () => { relabelGradingCategory(group.dataset.cat); markDirty(); },
      });
    });
  } else {
    // The Links tab's timetables drag by their handle, into the course page's order.
    ensureSortable(document.getElementById('timetables-list'), { ...DND_OPTS, draggable: '.timetable-card' });
    // On the Links tab the cards sit inside #links-cards-body.
    const container = document.getElementById('links-cards-body') || body;
    const cards = container.querySelectorAll(':scope > .material-card[data-uid]');
    if (cards.length > 1) {
      ensureSortable(container, { ...DND_OPTS, filter: '.section-topbar, .empty-content, .inline-edit-panel' });
    }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Utilities
// ─────────────────────────────────────────────────────────────────────────────

function closeModal() {
  document.getElementById('modal-overlay').classList.remove('open');
  document.getElementById('modal-foot').style.display = '';
}
// The ×, Escape, Back and a click outside close it this way too, once js/dialogs.js has
// asked about any changes.
document.getElementById('modal-overlay')._close = closeModal;

// Styled stand-in for window.confirm(). Resolves true/false; used with await.
let _confirmResolve = null;
function _resolveConfirm(val) {
  document.getElementById('confirm-overlay').classList.remove('open');
  const resolve = _confirmResolve;
  _confirmResolve = null;
  if (resolve) resolve(val);
}
// Resolves true (OK), false (Cancel / backdrop), or 'alt' (the optional middle button,
// e.g. "Discard"). altLabel is only shown when provided.
function confirmDialog(message, opts = {}) {
  const { title = 'Please Confirm', okLabel = 'Confirm', danger = false, altLabel = '', okIcon = 'fa-check' } = opts;
  document.getElementById('confirm-title').textContent = title;
  document.getElementById('confirm-body').textContent = message;
  const okBtn = document.getElementById('confirm-ok-btn');
  okBtn.className = 'btn-sm' + (danger ? ' btn-red' : '');
  okBtn.innerHTML = `<i class="fa-solid ${okIcon}" style="margin-right:5px"></i>${x(okLabel)}`;
  const altBtn = document.getElementById('confirm-alt-btn');
  if (altLabel) {
    altBtn.style.display = '';
    altBtn.innerHTML = `<i class="fa-solid fa-trash-can" style="margin-right:5px"></i>${x(altLabel)}`;
  } else {
    altBtn.style.display = 'none';
  }
  if (_confirmResolve) _resolveConfirm(false);
  document.getElementById('confirm-overlay').classList.add('open');
  return new Promise(resolve => { _confirmResolve = resolve; });
}

// ── Keyboard shortcuts ──
// Escape dismisses whatever is topmost (a dialog, which js/dialogs.js closes → inline
// editor → mobile drawer); Ctrl/Cmd+S saves the open tab instead of triggering the
// browser's Save Page.
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    if (Dialogs.top()) return;
    if (_inlineEditUid) { requestCloseInlineEdit(); return; }
    const sidebar = document.getElementById('sidebar');
    if (sidebar && sidebar.classList.contains('mobile-open')) toggleSidebar();
    return;
  }
  // "/" jumps to the search on screen: the open dialog's, else the tab's (students, grades,
  // the question pool), else the course list's. As on the course finder.
  if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey) {
    if (document.getElementById('admin-app').style.display !== 'flex') return;
    if (e.target.closest?.('input, select, textarea, [contenteditable]')) return;
    const dialog = Dialogs.top();
    const places = dialog ? [dialog] : [document.getElementById('access-settings') || document.getElementById('main-area'), document.getElementById('sidebar')];
    for (const place of places) {
      const search = [...(place?.querySelectorAll('input[type="search"]') || [])].find(el => !el.disabled && el.getClientRects().length);
      if (search) { e.preventDefault(); search.focus(); search.select(); return; }
    }
    return;
  }
  if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === 's' || e.key === 'S')) {
    if (document.getElementById('admin-app').style.display !== 'flex') return;
    e.preventDefault(); // never fall through to the browser's Save Page dialog
    if (document.getElementById('confirm-overlay').classList.contains('open') ||
      document.getElementById('modal-overlay').classList.contains('open')) return;
    if (document.getElementById('access-settings')) { saveAccessAccount(); return; }
    if (!S.course) return;
    const saveBtn = document.getElementById('section-save-btn');
    if (saveBtn && saveBtn.disabled) return; // a save is already running
    saveCurrentSection();
  }
});

// Academic Year: a typed 4-digit start year fills in the next ("2024" → "2024–2025"); on
// blur, other shapes ("2024-2025", "2024/2025") are normalised to the same format.
function onYearInput(el) {
  const raw = el.value;
  if (/^\d{4}$/.test(raw)) {
    el.value = `${raw}–${parseInt(raw, 10) + 1}`;
    el.setSelectionRange(4, 4);
  }
}
function normalizeYearField(el) {
  const raw = el.value.trim();
  if (!raw) return;
  const m = raw.match(/(\d{4})\D*(\d{4})?/);
  if (!m) return;
  const start = parseInt(m[1], 10);
  const end = m[2] ? parseInt(m[2], 10) : start + 1;
  el.value = `${start}–${end}`;
}

function x(s) { return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'); }
// HTML escaping alone is insufficient for strings inside inline JavaScript attributes.
function xjs(s) { return x(String(s ?? '').replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\r/g, '\\r').replace(/\n/g, '\\n').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029')); }
function safeCourseUrl(value) {
  const url = String(value || '').trim();
  if (!url) return '';
  try {
    const resolved = new URL(url, EMBEDDED_ADMIN_SITE ? window.TEACHING_CONFIG.appBaseUrl : window.location.href);
    return ['https:', 'http:'].includes(resolved.protocol) ? EMBEDDED_ADMIN_SITE ? resolved.href : url : '';
  }
  catch { return ''; }
}
function newCourseRowUid() { return 'course:' + crypto.randomUUID(); }
function xh(s) { return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
// Rich text (a fun fact, a description) as one line of plain text, for its card. A parsed
// document runs no scripts and loads no images; line breaks and block ends become spaces.
function plainText(html) {
  const spaced = String(html || '').replace(/<(br|\/(p|div|li|h[1-6]|tr|td|th|blockquote|pre))\b[^>]*>/gi, ' $&');
  return new DOMParser().parseFromString(spaced, 'text/html').body.textContent.replace(/\s+/g, ' ').trim();
}

// Notifications are the site's shared ones (js/notify.js): "Save failed: reason" shows as a
// title and its message.
function toast(msg, type) {
  Notify.toast(msg, type);
}
