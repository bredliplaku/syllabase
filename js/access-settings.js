// Account settings. Database RPCs remain the authority for every permission change.
(function () {
  'use strict';

  let accounts = [], courses = [];
  let selectedEmail = null, baseline = '', pending = null, viewSequence = 0;
  let downloadPending = false, downloadError = null, websiteNeedsUpdate = false;
  let accountQuery = '', courseQuery = '', courseFilter = 'active';
  let courseFacets = {}, professorsExpanded = false;
  let selectedCourses = new Set();
  // Settings shows the accounts, or (Admins, once the database has programmes) the
  // programmes: each page's list ends with an entry opening the other. programmeId is
  // null while adding a programme.
  let view = 'accounts';
  let programmeId = null, programmeQuery = '', programmeCourseQuery = '', programmeCourseFilter = 'active';
  let programmeCourses = new Set(), programmeBaseline = '';
  // Back leaves Settings for the course open before it (returnTo); sidebarClosed is set
  // while Settings has closed the course list, to reopen it after.
  let returnTo = null, sidebarClosed = false;
  const roleLabels = { admin: 'Admin', lecturer: 'Lecturer', student: 'Student' };
  const roleGroups = [
    { label: 'Admins', roles: ['admin'], icon: 'fa-solid fa-user-gear' },
    { label: 'Lecturers', roles: ['lecturer'], icon: 'fa-solid fa-chalkboard-user' },
    { label: 'Students', roles: ['student'], icon: 'fa-solid fa-user-graduate' }
  ];

  const isAdmin = () => ['admin', 'global_admin'].includes(S.access?.role);
  const canManageAccounts = () => isAdmin() || S.access?.role === 'lecturer';
  // Everyone opens Settings for their own profile; Students see only themselves.
  const canOpenSettings = () => ['admin', 'global_admin', 'lecturer', 'student'].includes(S.access?.role);
  // Your own profile, or anyone's as an Admin. A Lecturer cannot edit a Student's profile.
  const canEditProfile = account => !!account && (isAdmin() || account.email === S.access?.email);
  const screen = () => document.getElementById('access-settings');
  const archiveFlag = value => value === true || value === 'true' || value === 1 || value === '1';
  const courseKey = course => JSON.stringify([course.sheet_name, archiveFlag(course.is_archive)]);
  const selectedAccount = () => accounts.find(account => account.email === selectedEmail) || null;
  // Role and courses: Lecturers change only Students'; Students change nothing (their
  // profile is edited separately).
  const isLocked = () => !isAdmin() && !!selectedAccount() &&
    (selectedAccount().role !== 'student' || S.access?.role === 'student');
  // The only Admin keeps the role, but still chooses their own courses.
  const isLastAdmin = () => isAdmin() && selectedAccount()?.role === 'admin' &&
    accounts.filter(item => item.role === 'admin').length === 1;
  // Lecturers and Admins can each have their own website file.
  const hasWebsite = role => ['admin', 'global_admin', 'lecturer'].includes(role);
  const canDownloadWebsite = account => canManageAccounts() && hasWebsite(account?.role) &&
    (isAdmin() || account.email === S.access?.email);
  const canRemoveAccount = () => !!selectedAccount() && !isLocked() && !isLastAdmin() &&
    (isAdmin() || selectedAccount().assignments.length > 0);
  const matchesQuery = (text, query) => query.trim().toLocaleLowerCase().split(/\s+/)
    .every(word => text.toLocaleLowerCase().includes(word));
  const accountName = account => account.display_name || account.name || account.email;
  const byName = (a, b) => TeachingSites.compareLecturers(accountName(a), accountName(b)) || a.email.localeCompare(b.email);

  window.renderAccessControls = function () {
    const create = document.getElementById('new-course-btn');
    if (create) create.disabled = !['global_admin', 'admin'].includes(S.access?.role);
    // Settings has the page to itself: the course list closes on desktop and its button
    // hides on phones (access-settings.css). Leaving reopens the list if this closed it.
    const app = document.getElementById('admin-app');
    if (app && app.classList.contains('in-settings') !== !!screen()) {
      app.classList.toggle('in-settings', !!screen());
      if (screen()) {
        sidebarClosed = !document.getElementById('sidebar').classList.contains('desktop-hidden');
        if (sidebarClosed) setDesktopSidebar(false);
      } else if (sidebarClosed) { sidebarClosed = false; setDesktopSidebar(true); }
    }
    // The profile photo and name in the top bar open Settings.
    const button = document.getElementById('top-user');
    if (!button) return;
    button.disabled = !canOpenSettings();
    button.title = canOpenSettings() ? 'Settings' : '';
    button.setAttribute('aria-pressed', String(!!screen()));
  };

  async function readCourses() {
    const map = new Map();
    for (let start = 0; ; start += 1000) {
      const { data, error } = await sb.from('course_rows').select('sheet_name,is_archive,b,c')
        .eq('type', 'metadata').order('sheet_name').order('is_archive').order('row_uid').range(start, start + 999);
      if (error) throw error;
      for (const row of data || []) {
        if (!hasCourseAccess(row.sheet_name, archiveFlag(row.is_archive))) continue;
        const key = courseKey(row);
        if (!map.has(key)) map.set(key, { sheet_name: row.sheet_name, is_archive: archiveFlag(row.is_archive) });
        const field = String(row.b || '').trim().toLowerCase();
        if (['code', 'title', 'semester', 'year', 'programmes'].includes(field)) map.get(key)[field] = String(row.c || '').trim();
        if (field === 'header_decoration') map.get(key).icon = String(row.c || '').trim();
        // Lecturer entries stored with the course: only a fallback for older data.
        if (/^professor[1-9]\d*$/.test(field) && String(row.c || '').trim()) {
          (map.get(key).storedLecturers ||= []).push(String(row.c).trim());
        }
      }
      if (!data || data.length < 1000) break;
    }
    await loadCourseLecturers().catch(() => { });
    return attachLecturers([...map.values()].sort(courseOrder));
  }

  // Lecturers per course, for search and the Lecturer filter: the accounts assigned in
  // Settings, or the course's stored entries while the assignment list is unavailable.
  function attachLecturers(list) {
    for (const course of list) {
      const names = courseLecturerNames(course);
      course.professors = COURSE_LECTURERS.size ? names
        : [...(course.storedLecturers || [])].sort(TeachingSites.compareLecturers);
    }
    return list;
  }

  async function readAccounts() {
    const { data, error } = await sb.rpc('teaching_list_accounts');
    if (error) throw error;
    if (!Array.isArray(data)) throw new Error('Could not load accounts.');
    return data.map(account => ({
      ...account, role: account.role === 'global_admin' ? 'admin' : account.role,
      assignments: Array.isArray(account.assignments) ? account.assignments : []
    })).sort(byName);
  }

  const needsDatabaseUpdate = error => ['PGRST202', '42883', '42703', '42P01'].includes(error?.code);

  async function checkWebsiteDatabase() {
    try {
      const { error } = await sb.rpc('teaching_resolve_lecturer', { p_id: '00000000-0000-0000-0000-000000000000' });
      return needsDatabaseUpdate(error);
    } catch { return false; } // A connection failure is reported when downloading.
  }

  window.openAccessSettings = async function () {
    if (!canOpenSettings()) { toast('Settings are not available for this account.', 'err'); return; }
    if (!(await confirmLeaveIfDirty())) return;
    closeInlineEdit(true);
    if (!screen()) returnTo = S.course ? { course: S.course, isArchive: S.isArchive, programme: S.courseProgramme || '' } : null;
    S.course = null; S.isArchive = false; S.section = 'access';
    applyCourseTheme('');
    markSidebarCourse(); // no course is open now
    if (window.innerWidth <= 768 && document.getElementById('sidebar')?.classList.contains('mobile-open')) toggleSidebar();
    const sequence = ++viewSequence;
    document.getElementById('main-area').innerHTML = `
      <section id="access-settings" class="access-settings" aria-labelledby="access-title">
        <div class="course-header access-header">
          <button type="button" class="btn-ghost access-back" id="access-back" title="Close Settings" aria-label="Close Settings"><i class="fa-solid fa-arrow-left" aria-hidden="true"></i></button>
          <div class="ch-title-wrap"><h2 id="access-title">Settings</h2><div class="ch-meta">${settingsSubtitle()}</div></div>
          <button type="button" class="btn-ghost btn-sm" id="access-add-account" disabled><i class="fa-solid fa-user-plus" aria-hidden="true"></i> ${isAdmin() ? 'Add account' : 'Add student'}</button>
        </div>
        <div class="settings-group access-loading"><div class="settings-body access-status" role="status">Loading accounts…</div></div>
      </section>`;
    const container = screen();
    container.querySelector('#access-back').addEventListener('click', goBack);
    baseline = ''; programmeBaseline = '';
    view = 'accounts';
    renderAccessControls();
    try {
      await refreshTeachingAccess();
      if (!canOpenSettings()) throw new Error('You no longer have access to Settings.');
      const results = await Promise.all([readAccounts(), readCourses(), checkWebsiteDatabase(), loadProgrammes()]);
      if (sequence !== viewSequence || screen() !== container || !canOpenSettings()) return;
      [accounts, courses, websiteNeedsUpdate] = results;
      if (programmeId !== null && !PROGRAMMES.some(p => p.id === programmeId)) programmeId = null;
      downloadError = null;
      selectedEmail = accounts.some(account => account.email === selectedEmail) ? selectedEmail :
        roleGroups.flatMap(group => accounts.filter(account => group.roles.includes(account.role)))[0]?.email || null;
      renderSettings();
    } catch (error) {
      if (sequence !== viewSequence || screen() !== container) return;
      const status = container.querySelector('.access-status');
      status.setAttribute('role', 'alert');
      status.textContent = 'Could not load settings. ' + (error.message || '');
      const retry = document.createElement('button');
      retry.type = 'button'; retry.className = 'btn-secondary btn-sm'; retry.textContent = 'Retry';
      retry.addEventListener('click', openAccessSettings);
      status.appendChild(retry);
    }
  };

  function settingsSubtitle() {
    if (view === 'programmes') return 'Study programmes';
    return isAdmin() ? 'Staff' : canManageAccounts() ? 'My account and assigning courses' : 'My profile';
  }

  // Back: from Programmes to Staff; otherwise out of Settings, to the course open before
  // it while it is still there, or to the empty page.
  async function goBack() {
    if (pending) return;
    if (view === 'programmes') { switchView('accounts'); return; }
    const back = returnTo && COURSE_HEADERS.has(JSON.stringify([returnTo.course, returnTo.isArchive])) &&
      hasCourseAccess(returnTo.course, returnTo.isArchive) ? returnTo : null;
    if (back) {
      const buttons = [...document.querySelectorAll('.course-btn')]
        .filter(b => b.dataset.sheet === back.course && b.dataset.archive === String(back.isArchive));
      await selectCourse(back.course, back.isArchive, buttons.find(b => (b.dataset.programme || '') === back.programme) || buttons[0] || null);
      return;
    }
    if (!(await confirmLeaveAccessSettings())) return;
    S.section = 'info';
    clearMain();
  }

  // Programmes appear for Admins once the database has them.
  const hasProgrammeSettings = () => isAdmin() && PROGRAMMES_READY;

  async function switchView(next) {
    if (next === view || pending || !(await confirmLeaveAccessSettings())) return;
    view = next;
    programmeBaseline = '';
    renderSettings();
    window.scrollTo({ top: 0 });
  }

  function renderSettings() {
    const container = screen();
    if (!container) return;
    if (!hasProgrammeSettings()) view = 'accounts';
    const programmes = view === 'programmes';
    if (programmes) {
      if (programmeId !== null && !programmeById(programmeId)) programmeId = null;
      if (programmeId === null && !programmeBaseline) programmeId = PROGRAMMES.find(p => !p.archived)?.id ?? PROGRAMMES[0]?.id ?? null;
    }
    container.querySelector('.ch-meta').textContent = settingsSubtitle();
    const back = container.querySelector('#access-back');
    back.title = programmes ? 'Back to Staff' : 'Close Settings';
    back.setAttribute('aria-label', back.title);
    container.querySelector('.access-loading, .access-layout')?.remove();
    container.insertAdjacentHTML('beforeend', `
      <div class="access-layout">
        <aside class="settings-group access-directory" aria-labelledby="access-accounts-title">
          <div class="settings-head"><span id="access-accounts-title">${programmes ? 'Programmes' : isAdmin() ? 'Staff' : 'Accounts'}</span><span class="badge category-count-badge">${programmes ? PROGRAMMES.length : accounts.length}</span></div>
          <div class="settings-body access-directory-body">
            <div class="access-search"><i class="fa-solid fa-magnifying-glass" aria-hidden="true"></i>
              <input type="search" id="access-account-search" aria-label="${programmes ? 'Search programmes' : 'Search accounts'}" placeholder="${programmes ? 'Search programmes' : 'Search accounts'}" value="${x(programmes ? programmeQuery : accountQuery)}" autocomplete="off"></div>
            <div id="access-accounts"></div>
            <div id="access-no-matches" class="empty-content" hidden>${programmes ? 'No matching programmes.' : 'No matching accounts.'}</div>
          </div>
        </aside>
        <div id="access-editor" class="settings-panel"></div>
      </div>`);
    const add = container.querySelector('#access-add-account');
    add.innerHTML = programmes ? '<i class="fa-solid fa-plus" aria-hidden="true"></i> Add programme'
      : `<i class="fa-solid fa-user-plus" aria-hidden="true"></i> ${isAdmin() ? 'Add account' : 'Add student'}`;
    add.disabled = !!pending;
    add.hidden = !programmes && !canManageAccounts();
    add.onclick = () => (programmes ? chooseProgramme(null) : chooseAccount(null));
    container.querySelector('#access-accounts').addEventListener('click', event => {
      const entry = event.target.closest('[data-view]');
      if (entry) { switchView(entry.dataset.view); return; }
      const programme = event.target.closest('[data-programme-id]');
      if (programme) { chooseProgramme(Number(programme.dataset.programmeId)); return; }
      const button = event.target.closest('[data-account-index]');
      if (button) chooseAccount(accounts[Number(button.dataset.accountIndex)].email);
    });
    container.querySelector('#access-account-search').addEventListener('input', event => {
      if (view === 'programmes') programmeQuery = event.target.value; else accountQuery = event.target.value;
      renderAccountList();
    });
    renderAccountList();
    if (programmes) renderProgrammeEditor(); else renderEditor();
  }

  // The entry for the other page, styled as its people: Programmes below the staff,
  // Staff above the programmes.
  function viewEntryHtml(target) {
    const programmes = target === 'programmes';
    const inUse = PROGRAMMES.filter(p => programmeCourseKeys(p.id).size).length;
    const icon = programmes ? 'fa-graduation-cap' : 'fa-users';
    return `<div class="access-role-group access-view-group">
      <h3 class="sidebar-label access-group-title"><i class="fa-solid ${icon}" aria-hidden="true"></i>${programmes ? 'Programmes' : 'Staff'}</h3>
      <button type="button" class="access-account access-view-entry" data-view="${target}">
        <span class="access-avatar" aria-hidden="true"><i class="fa-solid ${icon}"></i></span>
        <span class="access-account-text"><span class="access-account-name">${programmes ? 'Study programmes' : 'Staff'}</span>
          <span class="access-account-email">${programmes ? `${PROGRAMMES.length} programme${PROGRAMMES.length === 1 ? '' : 's'}, ${inUse} with courses`
        : `${accounts.length} account${accounts.length === 1 ? '' : 's'}`}</span></span>
        <i class="fa-solid fa-chevron-right access-owner-mark" aria-hidden="true"></i>
      </button>
    </div>`;
  }

  function renderAccountList() {
    const list = document.getElementById('access-accounts');
    if (!list) return;
    if (view === 'programmes') { renderProgrammeList(list); return; }
    let count = 0;
    list.innerHTML = roleGroups.map(group => {
      const members = accounts.filter(account => group.roles.includes(account.role) &&
        matchesQuery(`${accountName(account)} ${account.name || ''} ${account.email}`, accountQuery)).sort(byName);
      if (!members.length) return '';
      count += members.length;
      return `<div class="access-role-group">
        <h3 class="sidebar-label access-group-title"><i class="${group.icon}" aria-hidden="true"></i>${!isAdmin() && group.roles.includes(S.access?.role) ? 'My account' : group.label}<span>${members.length}</span></h3>
        ${members.map(account => `<button type="button" class="access-account${account.email === selectedEmail ? ' is-selected' : ''}"
          data-account-index="${accounts.indexOf(account)}" aria-pressed="${account.email === selectedEmail}">
          ${userAvatar(accountName(account), account.photo, 'access-avatar')}
          <span class="access-account-text"><span class="access-account-name">${x(accountName(account))}</span>
            <span class="access-account-email">${x(account.name ? account.email : 'Not signed in yet')}</span></span>
          ${account.role === 'admin' ? '<i class="fa-solid fa-shield-halved access-owner-mark" title="Admin" aria-label="Admin"></i>' : ''}
        </button>`).join('')}
      </div>`;
    }).join('') + (hasProgrammeSettings() ? viewEntryHtml('programmes') : '');
    document.getElementById('access-no-matches').hidden = count > 0;
  }

  function renderProgrammeList(list) {
    const shown = PROGRAMMES.filter(p => matchesQuery(`${p.code} ${p.name}`, programmeQuery));
    const counts = new Map(PROGRAMMES.map(p => [p.id, programmeCourseKeys(p.id).size]));
    const item = p => `<button type="button" class="access-account programme-item${p.id === programmeId ? ' is-selected' : ''}"
        data-programme-id="${p.id}" aria-pressed="${p.id === programmeId}">
        <span class="access-account-text"><span class="access-account-name">${x(p.code)}</span>
          <span class="access-account-email">${x(p.name || 'No full name')}</span></span>
        <span class="programme-item-count" title="${counts.get(p.id)} course${counts.get(p.id) === 1 ? '' : 's'}">${counts.get(p.id)}</span>
      </button>`;
    const group = (title, icon, items) => items.length ? `<div class="access-role-group">
        <h3 class="sidebar-label access-group-title"><i class="${icon}" aria-hidden="true"></i>${title}<span>${items.length}</span></h3>
        ${items.map(item).join('')}</div>` : '';
    list.innerHTML = viewEntryHtml('accounts') + group('Programmes', 'fa-solid fa-graduation-cap', shown.filter(p => !p.archived)) +
      group('Archived', 'fa-solid fa-box-archive', shown.filter(p => p.archived));
    document.getElementById('access-no-matches').hidden = shown.length > 0;
  }

  async function chooseAccount(email) {
    if (pending || email === selectedEmail) return;
    if (!(await confirmLeaveAccessSettings())) return;
    selectedEmail = email;
    courseQuery = ''; courseFilter = 'active'; courseFacets = {}; professorsExpanded = false;
    renderAccountList();
    renderEditor();
    document.getElementById(email ? 'access-role' : 'access-email')?.focus({ preventScroll: true });
    showEditor();
  }
  // On a phone the form is below the list: to its top.
  function showEditor() {
    const editor = document.getElementById('access-editor'), list = document.querySelector('.access-directory');
    if (editor && list && editor.getBoundingClientRect().top >= list.getBoundingClientRect().bottom) bringIntoView(editor);
  }

  // Name and photo shown on course pages. The Google name and photo are used unless the
  // person (or an Admin) sets a display name or a photo address.
  function profileHtml(account) {
    const editable = canEditProfile(account);
    const shown = accountName(account);
    return `<div class="access-profile">${userAvatar(shown, account.photo, 'access-avatar access-avatar-lg')}
        <div class="access-profile-text"><strong>${x(shown)}</strong>
          <span>${account.name ? `Google name: ${x(account.name)}` : 'Not signed in yet'}</span></div></div>
      <fieldset id="access-profile-fields" class="access-profile-fields"${editable ? '' : ' disabled'}>
        <div class="sg-grid">
          <div class="form-group"><label class="form-label" for="access-custom-name">Display name</label>
            <input id="access-custom-name" type="text" maxlength="120" autocomplete="off"
              placeholder="${x(account.name || '')}" value="${x(account.custom_name || '')}"></div>
          <div class="form-group"><label class="form-label" for="access-custom-photo">Photo address</label>
            <input id="access-custom-photo" type="url" inputmode="url" maxlength="1000" autocomplete="off" pattern="https://.+"
              placeholder="${account.google_photo ? 'Google photo' : ''}" value="${x(account.custom_photo || '')}"></div>
        </div>
        ${editable ? '' : '<div class="form-hint">Only they or an Admin can change these.</div>'}
      </fieldset>`;
  }

  function renderEditor() {
    const editor = document.getElementById('access-editor');
    if (!editor) return;
    const account = selectedAccount(), locked = isLocked(), lastAdmin = isLastAdmin();
    const roles = isAdmin() ? ['admin', 'lecturer', 'student'] : [account?.role || 'student'];
    const defaultRole = account?.role || (isAdmin() ? 'lecturer' : 'student');
    selectedCourses = new Set((account?.assignments || []).map(courseKey));
    editor.innerHTML = `<form id="access-account-form" class="access-form settings-panel">
      ${locked && !canEditProfile(account) ? '' : `<div class="section-topbar">
        <button type="submit" class="btn-sm btn-save-section" id="access-save"><i class="fa-solid fa-floppy-disk" aria-hidden="true"></i> ${account ? 'Save' : isAdmin() ? 'Add account' : 'Add student'}</button>
        <span id="access-unsaved" class="unsaved-note" hidden>Unsaved changes</span>
        <div class="add-bar">
          ${account && !lastAdmin && !locked ? '<button type="button" id="access-remove" class="btn-red btn-sm"><i class="fa-solid fa-user-minus" aria-hidden="true"></i> Remove access</button>' : ''}
        </div>
        <p id="access-form-status" class="access-form-status" role="status" aria-live="polite"></p>
      </div>`}
      <div class="settings-group">
        <div class="settings-head"><span>${account ? account.email === S.access?.email ? 'My account' : 'Account' : isAdmin() ? 'New account' : 'New student'}</span>
          ${locked ? '<span>Managed by an Admin</span>' : lastAdmin ? '<span>Keep at least one Admin</span>' : ''}</div>
        <div class="settings-body">
          ${account ? profileHtml(account) : ''}
          <fieldset id="access-account-fields"${locked ? ' disabled' : ''}>
            <div class="sg-grid">
              <div class="form-group"><label class="form-label" for="access-email">Email</label>
                <input id="access-email" name="email" type="email" required autocomplete="off" maxlength="320"
                  value="${x(account?.email || '')}"${account ? ' readonly' : ''}></div>
              <div class="form-group"><label class="form-label" for="access-role">Role</label>
                <select id="access-role" name="role"${!isAdmin() || lastAdmin ? ' disabled' : ''}>${roles.map(role => `<option value="${role}"${defaultRole === role ? ' selected' : ''}>${roleLabels[role]}</option>`).join('')}
                </select></div>
            </div>
          </fieldset>
          ${!account ? '<div class="form-hint">Name and photo are added at their first sign-in.</div>' : ''}
        </div>
      </div>
      <div class="settings-group" id="access-website-group">
        <div class="settings-head"><span>Teaching website</span></div>
        <div class="settings-body">
          <div class="access-website-actions">
            <button type="button" class="btn-secondary btn-sm" id="access-download-loader" title="The assigned courses, as a page for a personal website"><i class="fa-solid fa-download" aria-hidden="true"></i> Download index.html</button>
            ${typeof account?.holidays === 'boolean' ? `<label class="access-holidays" title="On the course page and in the editor">
              <input type="checkbox" id="access-holidays"${account.holidays ? ' checked' : ''}${canEditProfile(account) ? '' : ' disabled'}>Holiday decorations</label>` : ''}
          </div>
          <p id="access-download-status" class="form-hint" role="status" aria-live="polite"></p>
        </div>
      </div>
      <div class="settings-group access-course-group">
        <div class="settings-head"><span>Assigned courses</span><span id="access-assigned-count" class="badge category-count-badge"></span></div>
        <div class="settings-body">
          <div id="access-all-courses" class="form-hint" hidden>${account?.central_owner ?
            'Shown under My courses and on the main course page.' : 'Shown under My courses.'}</div>
          <fieldset id="access-course-fields">
            <div class="access-course-tools">
              <div class="access-search"><i class="fa-solid fa-magnifying-glass" aria-hidden="true"></i>
                <input type="search" id="access-course-search" aria-label="Search courses by code, name, lecturer, semester or year" placeholder="Search courses" value="${x(courseQuery)}" autocomplete="off"></div>
              <div class="access-course-filters" role="group" aria-label="Filter courses">
                ${[['active', 'Active'], ['archived', 'Archived'], ['all', 'All'], ['assigned', 'Assigned']].map(([filter, label]) =>
      `<button type="button" class="btn-secondary btn-sm" data-course-filter="${filter}" aria-pressed="${filter === courseFilter}">${label}<span data-filter-count="${filter}"></span></button>`).join('')}
              </div>
              <div id="access-course-facets" class="access-course-facets" hidden></div>
            </div>
            <div class="access-selection-tools"><span id="access-course-result-count" class="form-hint" role="status"></span>
              <div><button type="button" class="btn-secondary btn-sm" id="access-select-shown">Select shown</button>
                <button type="button" class="btn-secondary btn-sm" id="access-clear-shown">Clear shown</button></div></div>
            <div id="access-course-choices"></div>
            <div id="access-course-empty" class="empty-content" hidden>No matching courses.</div>
          </fieldset>
        </div>
      </div>
    </form>`;
    const form = editor.querySelector('#access-account-form');
    form.addEventListener('submit', event => { event.preventDefault(); saveAccessAccount(); });
    editor.querySelector('#access-role').addEventListener('change', updateRoleFields);
    editor.querySelector('#access-email').addEventListener('input', updateDirtyIndicator);
    editor.querySelector('#access-profile-fields')?.addEventListener('input', updateDirtyIndicator);
    editor.querySelector('#access-holidays')?.addEventListener('change', updateDirtyIndicator);
    editor.querySelector('#access-download-loader')?.addEventListener('click', downloadLoader);
    editor.querySelector('#access-remove')?.addEventListener('click', removeAccount);
    editor.querySelector('#access-course-search').addEventListener('input', event => { courseQuery = event.target.value; renderCourses(); });
    editor.querySelector('#access-course-search').addEventListener('keydown', event => {
      if (event.key === 'Enter') event.preventDefault();
    });
    editor.querySelectorAll('[data-course-filter]').forEach(button => button.addEventListener('click', () => {
      courseFilter = button.dataset.courseFilter; renderCourses();
    }));
    editor.querySelector('#access-course-facets').addEventListener('click', event => {
      if (event.target.closest('[data-facet-more]')) { professorsExpanded = true; renderFacets(); return; }
      const pill = event.target.closest('[data-facet]');
      if (!pill) return;
      const { facet, value } = pill.dataset;
      courseFacets[facet] = courseFacets[facet] === value ? null : value;
      renderCourses();
    });
    editor.querySelector('#access-select-shown').addEventListener('click', () => selectShown(true));
    editor.querySelector('#access-clear-shown').addEventListener('click', () => selectShown(false));
    editor.querySelector('#access-course-choices').addEventListener('change', event => {
      const input = event.target.closest('[data-course-index]');
      if (!input) return;
      const key = courseKey(courses[Number(input.dataset.courseIndex)]);
      if (input.checked) selectedCourses.add(key); else selectedCourses.delete(key);
      input.closest('.access-course-option').classList.toggle('is-selected', input.checked);
      if (courseFilter === 'assigned') renderCourses(); else updateCourseCounts();
      updateDirtyIndicator();
    });
    baseline = formFingerprint();
    updateRoleFields();
  }

  // Semester, academic year and professor pills. Keys are normalised so that
  // "Fall Semester" and "Fall", "2024-2025" and "2024–2025", or "Prof. Dr. A B"
  // and "A B" group together.
  const FACETS = [
    { id: 'programme', label: 'Programme' },
    { id: 'semester', label: 'Semester' },
    { id: 'year', label: 'Academic year' },
    { id: 'professor', label: 'Lecturer' }
  ];
  const PROFESSOR_PILLS = 6;
  const SEMESTER_ORDER = ['Summer', 'Spring', 'Fall'];
  const courseTerm = course => [semesterName(course), yearName(course)].filter(Boolean).join(' ');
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
  function facetValues(course, facet) {
    if (facet === 'programme') {
      const found = programmesOf(course);
      return found.length ? found.map(p => ({ key: String(p.id), label: p.code, full: p.name }))
        : PROGRAMMES.length ? [{ key: 'none', label: 'No programme' }] : [];
    }
    if (facet === 'semester') return semesterName(course) ? [{ key: semesterName(course), label: semesterName(course) }] : [];
    if (facet === 'year') return yearName(course) ? [{ key: yearName(course), label: yearName(course) }] : [];
    return (course.professors || []).map(name => {
      const label = stripTitles(name).replace(/\s+/g, ' ');
      return { key: label.toLocaleLowerCase(), label, full: name };
    }).filter(value => value.key);
  }

  // `except` leaves one pill group out, so its own counts show what choosing
  // another of its values would give.
  function visibleCourses(except = null) {
    return courses.filter(course => {
      if (courseFilter === 'active' && course.is_archive) return false;
      if (courseFilter === 'archived' && !course.is_archive) return false;
      if (courseFilter === 'assigned' && !selectedCourses.has(courseKey(course))) return false;
      if (FACETS.some(({ id }) => id !== except && courseFacets[id] &&
        !facetValues(course, id).some(value => value.key === courseFacets[id]))) return false;
      return matchesQuery([course.code, course.title, course.sheet_name, course.semester, course.year,
      ...(course.professors || []), ...programmesOf(course).map(TeachingSites.programmeLabel)].filter(Boolean).join(' '), courseQuery);
    });
  }

  // A group appears only when it can narrow the list (two or more values), or
  // while one of its pills is chosen so it can be cleared.
  function renderFacets() {
    const container = document.getElementById('access-course-facets');
    if (!container) return;
    container.innerHTML = FACETS.map(({ id, label }) => {
      const counts = new Map();
      for (const course of visibleCourses(id)) {
        for (const value of new Map(facetValues(course, id).map(v => [v.key, v])).values()) {
          const entry = counts.get(value.key) || { ...value, count: 0 };
          entry.count++; counts.set(value.key, entry);
        }
      }
      if (courseFacets[id] && !counts.has(courseFacets[id])) {
        counts.set(courseFacets[id], { key: courseFacets[id], label: courseFacets[id], count: 0 });
      }
      if (counts.size < 2 && !courseFacets[id]) return '';
      // Same order as the course list: newest year, Summer → Spring → Fall;
      // lecturers A–Z by name without titles.
      let values = [...counts.values()].sort(id === 'programme' ? (a, b) => (a.key === 'none') - (b.key === 'none') ||
        TeachingSites.compareProgrammes({ code: a.label, name: a.full }, { code: b.label, name: b.full }) :
        id === 'year' ? (a, b) => yearStart(b.key) - yearStart(a.key) || a.key.localeCompare(b.key) :
        id === 'semester' ? (a, b) => (SEMESTER_ORDER.indexOf(a.key) + 1 || 9) - (SEMESTER_ORDER.indexOf(b.key) + 1 || 9) || a.key.localeCompare(b.key) :
          (a, b) => TeachingSites.compareLecturers(a.full || a.label, b.full || b.label));
      let more = '';
      if (id === 'professor' && !professorsExpanded && values.length > PROFESSOR_PILLS + 1) {
        const hidden = values.length - PROFESSOR_PILLS;
        values = values.filter((value, index) => index < PROFESSOR_PILLS || value.key === courseFacets[id]);
        more = `<button type="button" class="access-facet-more" data-facet-more>+${hidden} more</button>`;
      }
      return `<div class="access-facet" role="group" aria-label="${label}"><span class="access-facet-label">${label}</span>
        ${values.map(value => `<button type="button" data-facet="${id}" data-value="${x(value.key)}"${id === 'programme' && value.full ? ` title="${x(value.full)}"` : ''}
          aria-pressed="${value.key === courseFacets[id]}">${x(value.label)}<span>${value.count}</span></button>`).join('')}${more}</div>`;
    }).join('');
    container.hidden = !container.innerHTML.trim();
  }

  function renderCourses() {
    const list = document.getElementById('access-course-choices');
    if (!list) return;
    const visible = visibleCourses();
    list.innerHTML = visible.map(course => {
      const code = course.code || course.sheet_name;
      const title = course.title && course.title !== code ? course.title : '';
      const term = courseTerm(course);
      const professors = (course.professors || []).join(', ');
      const selected = selectedCourses.has(courseKey(course));
      // Code and name on one line; the term, which tells offerings apart, as a bold tag.
      return `<label class="access-course-option${selected ? ' is-selected' : ''}">
        <input type="checkbox" name="course" data-course-index="${courses.indexOf(course)}"${selected ? ' checked' : ''}${pending || isLocked() ? ' disabled' : ''}>
        <span class="access-course-text"><span class="access-course-title"><strong>${x(code)}</strong>${title ? ` ${x(title)}` : ''}</span>
          ${professors ? `<span class="access-course-professors">${x(professors)}</span>` : ''}</span>
        <span class="access-course-meta">${programmeCodesHtml(course)}${term ? `<span class="access-course-term">${x(term)}</span>` : ''}
          ${course.is_archive ? '<span class="access-course-state">Archived</span>' : ''}</span>
      </label>`;
    }).join('');
    document.getElementById('access-course-empty').hidden = visible.length > 0;
    document.getElementById('access-course-empty').textContent = !courses.length ? 'No courses yet.' :
      courseFilter === 'assigned' && !selectedCourses.size ? 'No courses assigned.' : 'No matching courses.';
    document.getElementById('access-course-result-count').textContent = `${visible.length} shown`;
    screen().querySelectorAll('[data-course-filter]').forEach(button => {
      const active = button.dataset.courseFilter === courseFilter;
      button.setAttribute('aria-pressed', String(active)); button.classList.toggle('active', active);
    });
    renderFacets();
    updateCourseCounts();
  }

  function updateCourseCounts() {
    document.getElementById('access-assigned-count').textContent = String(selectedCourses.size);
    const counts = {
      active: courses.filter(course => !course.is_archive).length,
      archived: courses.filter(course => course.is_archive).length, all: courses.length, assigned: selectedCourses.size
    };
    screen().querySelectorAll('[data-filter-count]').forEach(label => { label.textContent = String(counts[label.dataset.filterCount]); });
    const visible = visibleCourses();
    document.getElementById('access-select-shown').parentElement.hidden = isLocked();
    document.getElementById('access-select-shown').disabled = !!pending || isLocked() || !visible.some(course => !selectedCourses.has(courseKey(course)));
    document.getElementById('access-clear-shown').disabled = !!pending || isLocked() || !visible.some(course => selectedCourses.has(courseKey(course)));
  }

  function selectShown(selected) {
    if (pending || isLocked()) return;
    for (const course of visibleCourses()) {
      if (selected) selectedCourses.add(courseKey(course)); else selectedCourses.delete(courseKey(course));
    }
    renderCourses(); updateDirtyIndicator();
  }

  function updateRoleFields() {
    const role = document.getElementById('access-role')?.value;
    if (!role) return;
    document.getElementById('access-course-fields').disabled = !!pending;
    document.getElementById('access-all-courses').hidden = !['admin', 'global_admin'].includes(role);
    document.getElementById('access-website-group').hidden = !hasWebsite(role);
    renderCourses(); updateDirtyIndicator();
  }

  function formValues() {
    const form = document.getElementById('access-account-form');
    if (!form) return null;
    const role = form.querySelector('#access-role').value;
    return {
      email: form.querySelector('#access-email').value.trim().toLowerCase(), role,
      custom_name: form.querySelector('#access-custom-name')?.value.trim() ?? null,
      custom_photo: form.querySelector('#access-custom-photo')?.value.trim() ?? null,
      // null: the database has no such choice yet (supabase/teaching/holidays.sql).
      holidays: form.querySelector('#access-holidays')?.checked ?? null,
      // For Admins these are their own list of courses, not an access limit.
      assignments: [...selectedCourses].sort().map(key => {
        const [sheet_name, is_archive] = JSON.parse(key); return { sheet_name, is_archive };
      })
    };
  }

  function formFingerprint() { return JSON.stringify(formValues()); }
  window.accessSettingsDirty = () => !!screen() && (view === 'programmes' ? programmeDirty() :
    !!document.getElementById('access-account-form') && !!baseline &&
    (!isLocked() || canEditProfile(selectedAccount())) && baseline !== formFingerprint());
  function updateDirtyIndicator() {
    const dirty = accessSettingsDirty();
    const indicator = document.getElementById('access-unsaved');
    if (indicator) indicator.hidden = !dirty;
    const save = document.getElementById('access-save');
    if (save) {
      // Greyed out (and hidden while the toolbar floats) when there is nothing to save.
      const clean = !pending && !!selectedAccount() && !dirty;
      save.disabled = !!pending || clean;
      save.classList.toggle('is-clean', clean);
    }
    const remove = document.getElementById('access-remove');
    if (remove) remove.disabled = !!pending || !canRemoveAccount();
    updateWebsiteDownload();
  }

  function updateWebsiteDownload() {
    const button = document.getElementById('access-download-loader');
    if (!button) return;
    const savedWithWebsite = hasWebsite(selectedAccount()?.role);
    const roleHasWebsite = hasWebsite(document.getElementById('access-role')?.value);
    button.disabled = !!pending || downloadPending || !canDownloadWebsite(selectedAccount()) || !roleHasWebsite;
    button.innerHTML = downloadPending ? '<i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i> Preparing file…' :
      '<i class="fa-solid fa-download" aria-hidden="true"></i> Download index.html';
    const error = downloadError?.email === selectedEmail ? downloadError.message : '';
    const status = document.getElementById('access-download-status');
    status.textContent = websiteNeedsUpdate ? 'Downloads are not available now.' :
      !savedWithWebsite ? 'Save this account first.' : downloadPending ? 'Preparing this website file…' :
        error || '';
    status.classList.toggle('is-error', websiteNeedsUpdate || !!error);
    status.setAttribute('role', websiteNeedsUpdate || error ? 'alert' : 'status');
  }

  // ── Programmes ──
  // Admins keep the study programmes here: a code (BA CE) and a full name. A course can
  // belong to several, ticked here or set on its Info tab. Archiving keeps a programme on
  // its courses but stops offering it for others; deleting takes it off them.
  const programmeById = id => PROGRAMMES.find(p => p.id === id) || null;
  const programmeCourseKeys = id => new Set(courses.filter(course => TeachingSites.programmeIds(course.programmes).includes(id)).map(courseKey));

  function programmeCodesHtml(course) {
    const found = programmesOf(course);
    return found.length ? `<span class="access-course-programme-tags">${found.map(p =>
      `<span class="access-course-programmes" title="${x(TeachingSites.programmeLabel(p))}">${x(p.code)}</span>`).join('')}</span>` : '';
  }

  async function chooseProgramme(id) {
    if (pending || (id === programmeId && id !== null)) return;
    if (!(await confirmLeaveAccessSettings())) return;
    programmeId = id;
    programmeBaseline = '';
    programmeCourseQuery = ''; programmeCourseFilter = 'active';
    renderAccountList();
    renderProgrammeEditor();
    if (id === null) document.getElementById('programme-code')?.focus({ preventScroll: true });
    showEditor();
  }

  function renderProgrammeEditor() {
    const editor = document.getElementById('access-editor');
    if (!editor) return;
    const programme = programmeById(programmeId);
    programmeCourses = programme ? programmeCourseKeys(programme.id) : new Set();
    editor.innerHTML = `<form id="programme-form" class="access-form settings-panel" novalidate>
      <div class="section-topbar">
        <button type="submit" class="btn-sm btn-save-section" id="programme-save"><i class="fa-solid fa-floppy-disk" aria-hidden="true"></i> ${programme ? 'Save' : 'Add programme'}</button>
        <span id="programme-unsaved" class="unsaved-note" hidden>Unsaved changes</span>
        <div class="add-bar">
          ${programme ? '<button type="button" class="btn-red btn-sm" id="programme-delete"><i class="fa-solid fa-trash" aria-hidden="true"></i> Delete</button>' : ''}
        </div>
        <p id="programme-status" class="access-form-status" role="status" aria-live="polite"></p>
      </div>
      <div class="settings-group">
        <div class="settings-head"><span>${programme ? 'Programme' : 'New programme'}</span></div>
        <div class="settings-body">
          <div class="sg-grid">
            <div class="form-group"><label class="form-label" for="programme-code">Code</label>
              <input id="programme-code" type="text" maxlength="30" required autocomplete="off" value="${x(programme?.code || '')}"></div>
            <div class="form-group"><label class="form-label" for="programme-name">Full name</label>
              <input id="programme-name" type="text" maxlength="150" autocomplete="off" value="${x(programme?.name || '')}"></div>
          </div>
          ${programme ? `<label class="programme-archived">
            <input type="checkbox" id="programme-archived"${programme.archived ? ' checked' : ''}>
            <span><strong>Archived</strong><span class="form-hint">Cannot be added to more courses.</span></span>
          </label>` : ''}
        </div>
      </div>
      <div class="settings-group access-course-group">
        <div class="settings-head"><span>Courses</span><span id="programme-course-count" class="badge category-count-badge"></span></div>
        <div class="settings-body">
          <div class="form-hint">A course can be in several programmes.</div>
          <div class="access-course-tools">
            <div class="access-search"><i class="fa-solid fa-magnifying-glass" aria-hidden="true"></i>
              <input type="search" id="programme-course-search" aria-label="Search courses by code, name, lecturer, semester, year or programme" placeholder="Search courses" value="${x(programmeCourseQuery)}" autocomplete="off"></div>
            <div class="access-course-filters" role="group" aria-label="Filter courses">
              ${[['active', 'Active'], ['archived', 'Archived'], ['all', 'All'], ['in', 'In programme']].map(([filter, label]) =>
        `<button type="button" class="btn-secondary btn-sm" data-programme-filter="${filter}" aria-pressed="${filter === programmeCourseFilter}">${label}<span data-programme-count="${filter}"></span></button>`).join('')}
            </div>
          </div>
          <div class="access-selection-tools"><span id="programme-course-result" class="form-hint" role="status"></span>
            <div><button type="button" class="btn-secondary btn-sm" id="programme-select-shown">Select shown</button>
              <button type="button" class="btn-secondary btn-sm" id="programme-clear-shown">Clear shown</button></div></div>
          <div id="programme-course-choices"></div>
          <div id="programme-course-empty" class="empty-content" hidden>No matching courses.</div>
        </div>
      </div>
    </form>`;
    const form = editor.querySelector('#programme-form');
    form.addEventListener('submit', event => { event.preventDefault(); saveProgramme(); });
    form.querySelectorAll('#programme-code, #programme-name, #programme-archived').forEach(input => input.addEventListener('input', updateProgrammeDirty));
    form.querySelector('#programme-delete')?.addEventListener('click', deleteProgramme);
    form.querySelector('#programme-course-search').addEventListener('input', event => { programmeCourseQuery = event.target.value; renderProgrammeCourses(); });
    form.querySelector('#programme-course-search').addEventListener('keydown', event => { if (event.key === 'Enter') event.preventDefault(); });
    form.querySelectorAll('[data-programme-filter]').forEach(button => button.addEventListener('click', () => {
      programmeCourseFilter = button.dataset.programmeFilter; renderProgrammeCourses();
    }));
    form.querySelector('#programme-select-shown').addEventListener('click', () => tickShownCourses(true));
    form.querySelector('#programme-clear-shown').addEventListener('click', () => tickShownCourses(false));
    form.querySelector('#programme-course-choices').addEventListener('change', event => {
      const input = event.target.closest('[data-course-index]');
      if (!input) return;
      const key = courseKey(courses[Number(input.dataset.courseIndex)]);
      if (input.checked) programmeCourses.add(key); else programmeCourses.delete(key);
      input.closest('.access-course-option').classList.toggle('is-selected', input.checked);
      if (programmeCourseFilter === 'in') renderProgrammeCourses(); else updateProgrammeCounts();
      updateProgrammeDirty();
    });
    programmeBaseline = programmeFingerprint();
    renderProgrammeCourses();
    updateProgrammeDirty();
  }

  function visibleProgrammeCourses() {
    return courses.filter(course => {
      if (programmeCourseFilter === 'active' && course.is_archive) return false;
      if (programmeCourseFilter === 'archived' && !course.is_archive) return false;
      if (programmeCourseFilter === 'in' && !programmeCourses.has(courseKey(course))) return false;
      return matchesQuery([course.code, course.title, course.sheet_name, course.semester, course.year, ...(course.professors || []),
        ...programmesOf(course).map(TeachingSites.programmeLabel)].filter(Boolean).join(' '), programmeCourseQuery);
    });
  }

  function renderProgrammeCourses() {
    const list = document.getElementById('programme-course-choices');
    if (!list) return;
    const visible = visibleProgrammeCourses();
    list.innerHTML = visible.map(course => {
      const code = course.code || course.sheet_name;
      const title = course.title && course.title !== code ? course.title : '';
      const term = courseTerm(course);
      const selected = programmeCourses.has(courseKey(course));
      return `<label class="access-course-option${selected ? ' is-selected' : ''}">
        <input type="checkbox" name="programme-course" data-course-index="${courses.indexOf(course)}"${selected ? ' checked' : ''}${pending ? ' disabled' : ''}>
        <span class="access-course-text"><span class="access-course-title"><strong>${x(code)}</strong>${title ? ` ${x(title)}` : ''}</span>
          ${(course.professors || []).length ? `<span class="access-course-professors">${x(course.professors.join(', '))}</span>` : ''}</span>
        <span class="access-course-meta">${programmeCodesHtml(course)}${term ? `<span class="access-course-term">${x(term)}</span>` : ''}
          ${course.is_archive ? '<span class="access-course-state">Archived</span>' : ''}</span>
      </label>`;
    }).join('');
    const empty = document.getElementById('programme-course-empty');
    empty.hidden = visible.length > 0;
    empty.textContent = !courses.length ? 'No courses yet.' : programmeCourseFilter === 'in' && !programmeCourses.size ? 'No courses in this programme yet.' : 'No matching courses.';
    document.getElementById('programme-course-result').textContent = `${visible.length} shown`;
    screen().querySelectorAll('[data-programme-filter]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.programmeFilter === programmeCourseFilter)));
    updateProgrammeCounts();
  }

  function updateProgrammeCounts() {
    document.getElementById('programme-course-count').textContent = String(programmeCourses.size);
    const counts = { active: courses.filter(c => !c.is_archive).length, archived: courses.filter(c => c.is_archive).length, all: courses.length, in: programmeCourses.size };
    screen().querySelectorAll('[data-programme-count]').forEach(label => { label.textContent = String(counts[label.dataset.programmeCount]); });
    const visible = visibleProgrammeCourses();
    document.getElementById('programme-select-shown').disabled = !!pending || !visible.some(course => !programmeCourses.has(courseKey(course)));
    document.getElementById('programme-clear-shown').disabled = !!pending || !visible.some(course => programmeCourses.has(courseKey(course)));
  }

  function tickShownCourses(selected) {
    if (pending) return;
    for (const course of visibleProgrammeCourses()) {
      if (selected) programmeCourses.add(courseKey(course)); else programmeCourses.delete(courseKey(course));
    }
    renderProgrammeCourses(); updateProgrammeDirty();
  }

  function programmeValues() {
    const form = document.getElementById('programme-form');
    if (!form) return null;
    return {
      code: form.querySelector('#programme-code').value.replace(/\s+/g, ' ').trim(),
      name: form.querySelector('#programme-name').value.replace(/\s+/g, ' ').trim(),
      archived: !!form.querySelector('#programme-archived')?.checked,
      courses: [...programmeCourses].sort()
    };
  }
  const programmeFingerprint = () => JSON.stringify(programmeValues());
  const programmeDirty = () => view === 'programmes' && !!document.getElementById('programme-form') && !!programmeBaseline &&
    (programmeById(programmeId) ? programmeBaseline !== programmeFingerprint() : !!programmeValues().code || programmeCourses.size > 0);

  function updateProgrammeDirty() {
    const dirty = programmeDirty();
    const isNew = !programmeById(programmeId);
    const save = document.getElementById('programme-save');
    if (!save) return;
    // Greyed out (and hidden while the toolbar floats) when there is nothing to save.
    const clean = !pending && !dirty;
    save.disabled = !!pending || clean;
    save.classList.toggle('is-clean', clean);
    document.getElementById('programme-unsaved').hidden = !dirty || isNew;
    const remove = document.getElementById('programme-delete');
    if (remove) remove.disabled = !!pending;
  }

  function programmeStatus(message, error) {
    const status = document.getElementById('programme-status');
    if (!status) return;
    status.textContent = message;
    status.classList.toggle('is-error', !!error);
    status.setAttribute('role', error ? 'alert' : 'status');
  }

  function setProgrammePending(value) {
    if (!screen()) return;
    screen().setAttribute('aria-busy', String(value));
    screen().querySelectorAll('button, #programme-form input').forEach(control => { control.disabled = value; });
    const save = document.getElementById('programme-save');
    if (save) save.innerHTML = value ? '<i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i> Saving…' :
      `<i class="fa-solid fa-floppy-disk" aria-hidden="true"></i> ${programmeById(programmeId) ? 'Save' : 'Add programme'}`;
    if (!value) { updateProgrammeCounts(); updateProgrammeDirty(); }
  }

  // After a change: the programme list, every course's programmes and the sidebar's groups.
  async function refreshProgrammes() {
    await loadProgrammes(true);
    try { courses = await readCourses(); } catch { /* Shown after the next load. */ }
    programmeBaseline = '';
    if (screen()) renderSettings();
    loadSidebar().catch(() => { });
  }

  async function saveProgramme() {
    if (pending) return await pending;
    const values = programmeValues();
    if (!values || !hasProgrammeSettings()) return false;
    if (!values.code) {
      programmeStatus('Enter the programme code.', true);
      document.getElementById('programme-code').focus();
      return false;
    }
    const taken = PROGRAMMES.find(p => p.id !== programmeId && p.code.toLowerCase() === values.code.toLowerCase());
    if (taken) {
      programmeStatus(`There is already a programme called ${taken.code}.`, true);
      document.getElementById('programme-code').focus();
      return false;
    }
    const previous = programmeById(programmeId);
    const before = previous ? [...programmeCourseKeys(previous.id)].sort() : [];
    programmeStatus('', false);
    pending = (async () => {
      try {
        let id = previous?.id ?? null;
        if (!previous || previous.code !== values.code || previous.name !== values.name || previous.archived !== values.archived) {
          const { data, error } = await sb.rpc('teaching_save_programme', { p_id: id, p_code: values.code, p_name: values.name, p_archived: values.archived });
          if (error) throw error;
          id = data?.id ?? id;
        }
        if (id !== null && JSON.stringify(values.courses) !== JSON.stringify(before)) {
          const { error } = await sb.rpc('teaching_set_programme_courses', {
            p_id: id, p_courses: values.courses.map(key => { const [sheet_name, is_archive] = JSON.parse(key); return { sheet_name, is_archive }; })
          });
          if (error) throw error;
        }
        programmeId = id;
        toast(previous ? `${values.code} saved` : `${values.code} added`, 'ok');
        return true;
      } catch (error) {
        programmeStatus('Could not save. ' + (error.message || 'Try again.'), true);
        return false;
      }
    })();
    setProgrammePending(true);
    let saved = false;
    try { saved = await pending; } finally { pending = null; setProgrammePending(false); }
    if (saved) await refreshProgrammes();
    return saved;
  }

  async function deleteProgramme() {
    const programme = programmeById(programmeId);
    if (!programme || pending) return;
    const count = programmeCourseKeys(programme.id).size;
    const approved = await confirmDialog(count
      ? `${count} course${count === 1 ? '' : 's'} will no longer list ${programme.code}; their other programmes stay. To keep it on them but stop offering it, archive it instead.`
      : `No course lists ${programme.code}.`, { title: `Delete ${programme.code}?`, okLabel: 'Delete', danger: true, okIcon: 'fa-trash' });
    if (!approved || pending) return;
    pending = (async () => {
      try {
        const { error } = await sb.rpc('teaching_delete_programme', { p_id: programme.id });
        if (error) throw error;
        // The next programme takes its place in the editor.
        programmeId = PROGRAMMES.find(p => p.id !== programme.id && !p.archived)?.id ?? null;
        toast(`${programme.code} deleted`, 'ok');
        return true;
      } catch (error) {
        programmeStatus('Could not delete. ' + (error.message || 'Try again.'), true);
        return false;
      }
    })();
    setProgrammePending(true);
    let deleted = false;
    try { deleted = await pending; } finally { pending = null; setProgrammePending(false); }
    if (deleted) await refreshProgrammes();
  }

  window.confirmLeaveAccessSettings = async function () {
    if (pending) await pending;
    if (!accessSettingsDirty()) return true;
    const programmes = view === 'programmes';
    const choice = await confirmDialog(programmes ? 'Save your programme changes?' : 'Save your account changes?',
      { title: 'Unsaved Changes', okLabel: 'Save', okIcon: 'fa-floppy-disk', altLabel: 'Discard' });
    if (choice === true) return await (programmes ? saveProgramme() : saveAccessAccount());
    if (choice === 'alt') { if (programmes) { programmeBaseline = ''; renderProgrammeEditor(); } else renderEditor(); return true; }
    return false;
  };

  function setPending(value) {
    if (!screen()) return;
    screen().setAttribute('aria-busy', String(value));
    screen().querySelectorAll('button').forEach(button => { button.disabled = value; });
    document.getElementById('access-account-search').disabled = value;
    document.getElementById('access-account-fields').disabled = value || isLocked();
    const profile = document.getElementById('access-profile-fields');
    if (profile) profile.disabled = value || !canEditProfile(selectedAccount());
    const holidays = document.getElementById('access-holidays');
    if (holidays) holidays.disabled = value || !canEditProfile(selectedAccount());
    const save = document.getElementById('access-save');
    if (save) save.innerHTML = value ? '<i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i> Saving…' :
      '<i class="fa-solid fa-floppy-disk" aria-hidden="true"></i> ' + (selectedAccount() ? 'Save' : isAdmin() ? 'Add account' : 'Add student');
    updateRoleFields();
  }

  function formStatus(message, error) {
    const status = document.getElementById('access-form-status');
    if (!status) return;
    status.textContent = message;
    status.classList.toggle('is-error', !!error);
    status.setAttribute('role', error ? 'alert' : 'status');
  }

  window.saveAccessAccount = async function () {
    if (view === 'programmes') return saveProgramme();
    if (pending) return await pending;
    const profileOnly = isLocked();
    if (profileOnly ? !canEditProfile(selectedAccount()) : !canManageAccounts()) return false;
    const form = document.getElementById('access-account-form');
    if (!form || !form.reportValidity()) return false;
    const values = formValues();
    if (!['admin', 'lecturer', 'student'].includes(values.role)) return false;
    if (!profileOnly && !isAdmin() && values.role !== 'student') return false; // your own profile: any role
    if (!selectedEmail && accounts.some(account => account.email.toLowerCase() === values.email)) {
      formStatus('This account already exists. Select it from the list.', true); return false;
    }
    const previous = selectedAccount();
    const profileChanged = !!previous && canEditProfile(previous) && values.custom_name !== null &&
      (values.custom_name !== (previous.custom_name || '') ||
        (values.custom_photo !== null && values.custom_photo !== (previous.custom_photo || '')));
    const holidaysChanged = !!previous && canEditProfile(previous) && values.holidays !== null &&
      values.holidays !== previous.holidays;
    if (!isAdmin() && !previous && !values.assignments.length) {
      formStatus('Select at least one of your courses.', true); return false;
    }
    formStatus('', false);
    pending = (async () => {
      try {
        if (!profileOnly) {
          const { error } = await sb.rpc('teaching_set_account', {
            p_email: values.email, p_role: values.role, p_assignments: values.assignments,
            p_name: ''
          });
          if (error) throw error;
        }
        if (profileChanged) {
          const { error } = await sb.rpc('teaching_set_profile', {
            p_email: values.email, p_custom_name: values.custom_name,
            p_custom_photo: values.custom_photo ?? previous.custom_photo ?? ''
          });
          if (error) throw error;
        }
        if (holidaysChanged) {
          const { error } = await sb.rpc('teaching_set_holidays', { p_email: values.email, p_on: values.holidays });
          if (error) throw error;
        }
        baseline = formFingerprint(); selectedEmail = values.email;
        if (values.email === S.access?.email && values.role !== (isAdmin() ? 'admin' : S.access?.role)) {
          baseline = ''; window.location.reload(); return true;
        }
        // Your own course list drives "My courses"; your profile, the top bar.
        if (values.email === S.access?.email) {
          try { await refreshTeachingAccess(); renderTopUser(); } catch { /* Shown after reload. */ }
        }
        // Names and course assignments feed the lecturer lists everywhere.
        try {
          await loadCourseLecturers(); attachLecturers(courses); renderSidebar();
          if (S.course) fillCourseHeader(S.course, S.isArchive);
        } catch { /* Refreshed on the next load. */ }
        accounts = accounts.filter(account => account.email !== values.email);
        const site = values.role === 'lecturer' ? previous?.site :
          previous?.site ? { ...previous.site, hostname: null, base_path: null } : null;
        accounts.push({ ...previous, ...values, site, name: previous?.name || '', central_owner: !!previous?.central_owner, photo: previous?.photo,
          custom_name: values.custom_name ?? previous?.custom_name ?? '', custom_photo: values.custom_photo ?? previous?.custom_photo ?? '',
          holidays: values.holidays ?? previous?.holidays });
        accounts.sort(byName);
        // Reload Google names and the database-filtered student list.
        try { accounts = await readAccounts(); } catch { /* Keep the successful save visible. */ }
        if (!accounts.some(account => account.email === selectedEmail)) selectedEmail = accounts[0]?.email || null;
        if (screen()) renderSettings();
        toast('Account saved', 'ok'); return true;
      } catch (error) {
        formStatus('Could not save. ' + (error.message || 'Try again.'), true); return false;
      }
    })();
    setPending(true);
    try { return await pending; }
    finally { pending = null; setPending(false); }
  };

  async function downloadLoader() {
    const account = selectedAccount();
    if (pending || downloadPending || !canDownloadWebsite(account) ||
      !hasWebsite(document.getElementById('access-role')?.value)) return;
    downloadPending = true; downloadError = null; updateWebsiteDownload();
    try {
      // Ask the database for the stable ID; never rely on a possibly stale list response.
      const { data, error } = await sb.rpc('teaching_prepare_website', { p_email: account.email });
      if (error) throw error;
      if (!data?.id) throw new Error('Could not prepare the website file. Please try again.');
      websiteNeedsUpdate = false;
      const savedAccount = accounts.find(item => item.email === account.email);
      if (savedAccount) savedAccount.site = { ...savedAccount.site, id: data.id };
      const url = URL.createObjectURL(new Blob([TeachingSites.loaderHtml(data.id)], { type: 'text/html;charset=utf-8' }));
      const link = document.createElement('a'); link.href = url; link.download = 'index.html';
      document.body.appendChild(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      if (needsDatabaseUpdate(error)) websiteNeedsUpdate = true;
      downloadError = { email: account.email, message: 'Could not download the website file. Please try again later.' };
    } finally {
      downloadPending = false; updateWebsiteDownload();
    }
  }

  async function removeAccount() {
    const account = selectedAccount();
    if (pending || !canManageAccounts() || !canRemoveAccount()) return;
    const approved = await confirmDialog(isAdmin() ? `Remove access for ${account.name || account.email}?` :
      `Remove ${account.name || account.email} from your courses? Their other course access stays unchanged.`,
      { title: isAdmin() ? 'Remove account' : 'Remove student access', okLabel: 'Remove access', danger: true });
    if (!approved || pending || !canManageAccounts() || !canRemoveAccount() || selectedAccount()?.email !== account.email) return;
    pending = (async () => {
      try {
        const { error } = await sb.rpc('teaching_remove_account', { p_email: account.email });
        if (error) throw error;
        if (account.email === S.access?.email) { baseline = ''; window.location.reload(); return true; }
        if (isAdmin()) {
          accounts = accounts.filter(item => item.email !== account.email);
          selectedEmail = roleGroups.flatMap(group => accounts.filter(item => group.roles.includes(item.role)))[0]?.email || null;
        } else {
          account.assignments = [];
        }
        baseline = ''; courseQuery = ''; courseFilter = 'active'; courseFacets = {}; professorsExpanded = false;
        if (screen()) renderSettings();
        toast('Access removed', 'ok'); return true;
      } catch (error) {
        formStatus('Could not remove access. ' + (error.message || 'Try again.'), true); return false;
      }
    })();
    setPending(true);
    try { await pending; }
    finally { pending = null; setPending(false); }
  }
})();
