// Course editor: the files students hand in to an upload box (js/course-editor.js has the boxes
// and their rules, /upload/ is the students' page).
// - Uploads, on a box's card: everyone on the class list with their files, to open, download
//   (one, the chosen, or all in a ZIP) and delete, and what each file came with: who, when, from
//   which network and device, and what the file says about itself. Files that are the same,
//   made by another student or sent from another student's device are pointed out.
// - On each card, how many of the class handed in; on the Assignments tab, files left behind by
//   a deleted box.
// Everything goes through the upload_* database functions (supabase/uploads/student-uploads.sql),
// which check permissions themselves; until that file has been run, the editor does not offer
// upload boxes. Load after js/course-exams.js, whose lists and dialogs (window.ExamTools) this
// uses.
(function () {
  'use strict';

  const BUCKET = 'assignment-uploads';
  const STORAGE_BYTES = 1024 ** 3, STORAGE_TEXT = '1 GB'; // Supabase's free plan: all files together
  const NUMBER = new Intl.NumberFormat();
  const T = () => window.ExamTools;
  const files = n => `${NUMBER.format(n)} ${n === 1 ? 'file' : 'files'}`;
  const mayManage = () => ['global_admin', 'admin', 'lecturer'].includes(S.access?.role);

  async function rpc(fn, args) {
    const { data, error } = await sb.rpc(fn, args);
    if (error) throw Object.assign(new Error(offline(error) ? 'The connection failed. Try again.' : error.message || 'Something went wrong. Try again.'), { offline: offline(error) });
    return data;
  }
  const offline = error => !navigator.onLine || /failed to fetch|networkerror|load failed|fetch failed/i.test(error?.message || '');

  // ── Whether the database part is there: asked once somebody who teaches is signed in ──
  // Only "no such function" means it is not; a request that failed is asked again next time.
  let ready = null, asking = null;
  function check() {
    if (ready !== null) return Promise.resolve(ready);
    asking = asking || (async () => {
      try {
        const { error } = await sb.rpc('uploads_ready');
        if (error && error.code !== 'PGRST202' && !/could not find the function/i.test(error.message || '')) throw new Error('The connection failed. Try again.');
        ready = !error;
        document.documentElement.toggleAttribute('data-uploads', ready); // shows Upload among the + buttons (css/editor.css)
        return ready;
      } finally { asking = null; }
    })();
    return asking;
  }
  const baseControls = window.renderAccessControls;
  window.renderAccessControls = function (...args) {
    const out = baseControls?.apply(this, args);
    if (S.access) check().catch(() => { });
    return out;
  };
  // Signed in before this script had loaded (a slow connection): asked now.
  if (S.access) check().catch(() => { });

  // ── On the rows: how many handed in ──
  let counted = null; // the last answer, for a row that is drawn again
  async function showUploadCounts() {
    const course = S.course, isArchive = S.isArchive, section = S.section;
    counted = null;
    // A deleted box's files show on the Assignments tab, also when the course has no other box.
    if (section !== 'projects' && !document.querySelector('#section-body [data-upload-box]')) return;
    let data;
    try {
      if (!(await check())) return;
      data = await rpc('upload_counts', { p_sheet: course, p_archive: isArchive });
    } catch { return; } // the button still opens the list, which says what is wrong
    if (S.course !== course || S.isArchive !== isArchive || S.section !== section) return;
    counted = data;
    drawUploadCounts();
    showLeft(section === 'projects' && mayManage() ? data.left : {});
  }
  function drawUploadCounts() {
    const data = counted;
    if (!data) return;
    document.querySelectorAll('#section-body [data-upload-box]').forEach(row => {
      const n = data.boxes[row.dataset.uploadBox] || { files: 0, bytes: 0, students: 0 };
      const count = row.querySelector('.upload-count');
      if (!count) return;
      count.textContent = data.listed ? `${n.students}/${data.listed}` : n.students;
      count.closest('button').title = [`${n.students}${data.listed ? ` of ${data.listed}` : ''} uploaded`, n.files && `${files(n.files)}, ${size(n.bytes)}`].filter(Boolean).join('. ');
      row.querySelector('.upload-nobody')?.remove();
      if (!data.able && !S.isArchive) {
        row.querySelector('.item-main').insertAdjacentHTML('beforeend',
          '<div class="item-sub upload-nobody"><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i> Nobody can upload yet: add the class list, with emails, on the Students tab.</div>');
      }
    });
  }
  const size = bytes => T()?.formatBytes(bytes) || `${Math.round(bytes / 1048576)} MB`;

  // Files whose box is no longer in the course: to look through, or delete.
  function showLeft(left) {
    document.getElementById('uploads-left')?.remove();
    const boxes = Object.entries(left);
    if (!boxes.length) return;
    const n = boxes.reduce((sum, [, b]) => sum + b.files, 0), bytes = boxes.reduce((sum, [, b]) => sum + b.bytes, 0);
    document.querySelector('#section-body > .section-topbar')?.insertAdjacentHTML('afterend', `<div class="exam-edit-warning uploads-left" id="uploads-left" data-no-dirty>
      <span>${boxes.length === 1 ? 'A deleted upload box' : `${boxes.length} deleted upload boxes`} left ${files(n)} behind (${size(bytes)}).</span>
      ${boxes.map(([box], i) => `<button type="button" class="btn-sm btn-secondary" data-left-show="${x(box)}"><i class="fa-solid fa-table-list" aria-hidden="true"></i>Show${boxes.length > 1 ? ` ${i + 1}` : ''}</button>`).join('')}
      <button type="button" class="btn-sm btn-red" data-left-delete><i class="fa-solid fa-trash" aria-hidden="true"></i>Delete</button></div>`);
    document.getElementById('uploads-left').onclick = async e => {
      const show = e.target.closest('[data-left-show]'), del = e.target.closest('[data-left-delete]');
      if (show) return showUploads(show, show.dataset.leftShow);
      if (!del || !(await confirmDialog(`Delete ${n === 1 ? 'this file' : `these ${files(n)}`} for good (${size(bytes)})?`, { title: 'Delete Files', okLabel: 'Delete', danger: true, okIcon: 'fa-trash-can' }))) return;
      del.disabled = true;
      try { await deleteUploads(S.course, S.isArchive, boxes.map(([box]) => box)); toast(`${files(n)} deleted`, 'ok'); }
      catch (error) { toast(error.message, 'err'); }
      showUploadCounts();
    };
  }

  // ── Deleting ──
  // Through Storage, 100 at a time; the database notices that a file is gone and keeps its record.
  async function removePaths(paths) {
    for (let i = 0; i < paths.length; i += 100) {
      const { error } = await sb.storage.from(BUCKET).remove(paths.slice(i, i + 100));
      if (error) throw new Error(offline(error) ? 'The connection failed. Try again.' : error.message);
    }
  }
  // Every file of some boxes (null: of the whole course), with its records.
  async function deleteUploads(sheet, isArchive, boxes = null) {
    if (!(await check())) return;
    const course = { p_sheet: sheet, p_archive: isArchive, p_boxes: boxes };
    await removePaths(await rpc('upload_paths', course));
    const left = await rpc('upload_forget', course);
    if (left) throw new Error(`${files(left)} could not be deleted. Try again.`);
  }
  // What some boxes have in Storage: for the confirmation before they are deleted.
  async function uploadsIn(boxes) {
    if (!(await check())) return { files: 0, size: '' };
    const data = await rpc('upload_counts', { p_sheet: S.course, p_archive: S.isArchive });
    const own = boxes.map(box => data.boxes[box]).filter(Boolean);
    return { files: own.reduce((sum, b) => sum + b.files, 0), size: size(own.reduce((sum, b) => sum + b.bytes, 0)) };
  }

  // ── The list ──
  // A file's name, breaking after its _ - and . where it is long.
  const nameHtml = name => { // .pdf stays with the word before it
    const end = /\.[^.\s]{1,8}$/.exec(name)?.index ?? name.length;
    return x(name.slice(0, end)).replace(/[_.-]+(?=[^_.-])/g, '$&<wbr>') + x(name.slice(end));
  };
  const U = { box: '', data: null, rows: [], filter: 'all', query: '', sort: null, picked: new Set(), anchor: null, busy: false };

  async function openUploads(box) {
    const ov = T().overlay('uploads', { wide: true });
    if (U.box !== box) {
      Object.assign(U, { box, data: null, rows: [], filter: 'all', query: '', sort: null, picked: new Set(), anchor: null });
      lists().clear();
    }
    if (!U.data) {
      ov.title('Uploads');
      ov.body.innerHTML = '<div class="bin-loading" role="status"><i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i>Loading…</div>';
      ov.foot.innerHTML = '';
    }
    ov.el.onclick = onClick;
    ov.el.oninput = e => { if (e.target.id === 'up-search') { U.query = e.target.value; drawRows(); } };
    ov.open();
    await load();
  }

  async function load() {
    const box = U.box, ov = T().overlay('uploads', { wide: true });
    try {
      const data = await rpc('upload_list', { p_box: box });
      if (U.box !== box) return;
      U.data = data;
      clearReplaced();
      U.rows = rowsOf(data);
      draw();
    } catch (error) {
      if (U.box !== box) return;
      if (U.data) return toast(`Could not refresh: ${error.message}`, 'err'); // the list stays as it was
      ov.body.innerHTML = `<div class="empty-content load-error"><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i>
        <p>${error.offline ? 'Could not load. Check your connection.' : x(error.message)}</p>
        <button type="button" class="btn-sm btn-secondary" data-up="refresh"><i class="fa-solid fa-rotate-right" aria-hidden="true"></i>Try again</button></div>`;
      ov.foot.innerHTML = '';
    }
  }
  const manages = () => U.data?.access === 'manage';

  // Versions replaced since that the box's rules no longer keep: the upload page deletes them as
  // it replaces a file; any it could not go here.
  function clearReplaced() {
    const keep = U.data.box?.rules.keep;
    const old = keep && manages() ? U.data.files.filter(f => f.path && f.newer >= keep) : [];
    if (!old.length) return;
    const paths = old.map(f => f.path);
    old.forEach(f => { U.data.storage.box -= f.size; f.path = null; f.deleted_at = U.data.now; f.deleted_by = ''; });
    removePaths(paths).catch(() => { }); // tried again the next time
  }

  // A row for each file (its newest version), or one for a student without any; then those no
  // longer on the class list, and what lecturers tried themselves.
  function rowsOf(data) {
    const people = new Map(data.students.map((s, i) => [s.id, { ...s, id: s.id, n: i + 1, listed: true, slots: new Map(), tries: [] }]));
    for (const f of data.files) {
      if (!people.has(f.person)) people.set(f.person, { id: f.person, student_no: f.student_no, name: f.student_name || f.email, email: f.email, group: '', listed: false, test: f.test, slots: new Map(), tries: [] });
      const p = people.get(f.person);
      if (f.at) p.slots.set(f.slot, [...(p.slots.get(f.slot) || []), f]); else p.tries.push(f);
    }
    const rows = [];
    for (const p of [...people.values()].sort((a, b) => (a.n || 1e6 + (a.test ? 1 : 0)) - (b.n || 1e6 + (b.test ? 1 : 0)))) {
      const slots = [...p.slots.entries()].sort((a, b) => a[0] - b[0]);
      if (!slots.length) rows.push({ key: p.id, p, file: null, versions: [], notes: [] });
      for (const [slot, list] of slots) {
        const versions = list.sort((a, b) => b.version - a.version);
        rows.push({ key: `${p.id}/${slot}`, p, slot, file: versions[0], versions, notes: [] });
      }
    }
    noteAlike(rows, data);
    return rows;
  }

  // What two students' files have in common: the same content (Storage's checksum), the author
  // the file names, the browser it was sent from.
  function noteAlike(rows, data) {
    const nameKey = name => foldText(name).split(/[^\p{L}\p{N}]+/u).filter(Boolean).sort().join(' ');
    const byName = new Map(), contents = new Map(), devices = new Map(), nameOf = new Map(rows.map(r => [r.p.id, r.p.name]));
    const keysOf = p => [nameKey(p.name), nameKey(p.email.split('@')[0])].filter(Boolean);
    data.students.forEach(s => keysOf(s).forEach(k => byName.set(k, s.id)));
    const add = (map, key, f) => map.set(key, [...(map.get(key) || []), f]);
    data.files.filter(f => f.at && !f.test).forEach(f => {
      if (f.etag) add(contents, `${f.etag}/${f.size}`, f);
      if (f.device) add(devices, f.device, f);
    });
    const others = (map, key, p) => [...new Set((map.get(key) || []).map(f => f.person))].filter(id => id !== p.id);
    const named = ids => `${nameOf.get(ids[0])}${ids.length > 1 ? ` and ${ids.length - 1} more` : ''}`;
    for (const r of rows) {
      const f = r.file;
      if (!f || f.test) continue;
      const same = f.etag ? others(contents, `${f.etag}/${f.size}`, r.p) : [];
      if (same.length) r.notes.push({ kind: 'Same file', text: `Same file as ${named(same)}`, ids: same, title: 'Identical content, whatever its name' });
      const own = keysOf(r.p); // also a namesake's
      const makers = [['author', 'Made by'], ['last_by', 'Last saved by']].map(([key, verb]) => ({ verb, name: f.facts[key], key: nameKey(f.facts[key]) }))
        .map(m => ({ ...m, id: own.includes(m.key) ? null : byName.get(m.key) })).filter((m, i, all) => m.id && all.findIndex(o => o.id === m.id) === i);
      makers.forEach(m => r.notes.push({ kind: 'Made by another student', text: `${m.verb} ${nameOf.get(m.id)}`, ids: [m.id], name: m.name, title: 'The author named inside the file' }));
      const shared = f.device ? others(devices, f.device, r.p) : [];
      if (shared.length) r.notes.push({ kind: 'Same device', text: `Same device as ${named(shared)}`, ids: shared, title: 'Sent from the same browser on the same computer' });
    }
  }

  // ── What shows ──
  const FILTERS = [
    ['all', 'All', () => true],
    ['in', 'Uploaded', r => !!r.file],
    ['none', 'Not uploaded', r => !r.file],
    ['late', 'Late', r => !!r.file?.late],
    ['check', 'To check', r => r.notes.length > 0],
  ];
  const SORTS = {
    name: r => r.p.name.toLowerCase(), group: r => (r.p.group ? T().groupLabel(r.p.group) : null), file: r => r.file?.name.toLowerCase() ?? null, size: r => r.file?.size ?? null,
    at: r => (r.file ? Date.parse(r.file.at) : null), notes: r => r.notes.length || null,
  };
  const typeOf = name => (/\.([a-z0-9]{1,10})$/i.exec(name || '')?.[1] || '').toUpperCase();
  const LISTS = {
    group: [{ id: 'group', label: 'Group', blank: 'No group' }],
    file: [{ id: 'type', label: 'File type', blank: 'No file' }],
    at: [{ id: 'state', label: 'Uploaded', order: ['On time', 'Late', 'Test', 'Did not finish', 'Not uploaded'] }],
    notes: [{ id: 'note', label: 'To check', blank: 'Nothing noted' }, { id: 'system', label: 'Device', blank: 'No file' }],
  };
  const VALUES = {
    group: r => (r.p.group ? T().groupLabel(r.p.group) : ''),
    type: r => typeOf(r.file?.name),
    state: r => (r.file ? (r.file.test ? 'Test' : r.file.late ? 'Late' : 'On time') : r.p.tries.length ? 'Did not finish' : 'Not uploaded'),
    note: r => r.notes.map(n => n.kind),
    system: r => (r.file ? deviceText(r.file) : ''),
  };
  // The filters in the table's heads (js/course-exams.js, headFilters).
  function lists() {
    const tools = T();
    return tools.FILTERED.uploads ||= tools.headFilters({ lists: col => LISTS[col] || [], values: (id, r) => VALUES[id](r), rows: () => listed(), redraw: () => drawRows() });
  }
  const textOf = r => [r.p.name, r.p.student_no, r.p.email, r.p.group && T().groupLabel(r.p.group), r.file?.name, r.file?.original].filter(Boolean).join(' ');
  const listed = () => U.rows.filter(r => FILTERS.find(f => f[0] === U.filter)[2](r) && T().searchFinds(textOf(r), U.query));
  const shown = () => T().sortRows(listed().filter(r => lists().test(r)), U.sort, SORTS);
  const stored = r => r.file?.path;
  const everyone = () => U.rows.filter(r => stored(r) && !r.p.test); // for Download all

  // What the file says about itself, in a few words: who made it and who last saved it (unless a
  // warning beside it names them), or when it last changed.
  const insideText = r => {
    const { author, last_by, modified } = r.file.facts || {}, told = r.notes.map(n => n.name);
    const maker = told.includes(author) ? '' : author, saver = last_by === author || told.includes(last_by) ? '' : last_by;
    return [maker && `Author ${maker}`, saver && `${maker ? 's' : 'S'}aved by ${saver}`].filter(Boolean).join(', ') || (!author && !last_by && modified ? `Changed ${T().formatShortWhen(modified)}` : '');
  };
  const deviceText = f => {
    const text = T().describeAgent(f.agent);
    // "Windows 11" where the browser told, for the "Windows" every browser says.
    return f.facts?.platform ? text.replace(/, [^,(]+(?= \(|$)/, `, ${f.facts.platform}`) : text;
  };

  function draw() {
    const ov = T().overlay('uploads', { wide: true }), { box, access } = U.data;
    ov.title(`Uploads: ${box?.title || 'a deleted box'}`);
    const facts = [box?.parent, box?.rules.due ? `${Date.parse(box.rules.due) < Date.now() ? 'Was due' : 'Due'} ${T().formatShortWhen(box.rules.due)}` : box && 'No deadline'].filter(Boolean);
    const scrolls = () => [ov.body, ov.body.querySelector('.roster-wrap')], at = scrolls().map(el => el?.scrollTop || 0);
    const filters = FILTERS.map(([id, label, test]) => [id, label, U.rows.filter(test).length]).filter(([id, , n]) => n || ['all', 'in', 'none'].includes(id));
    if (!filters.some(f => f[0] === U.filter)) U.filter = 'all';
    ov.body.innerHTML = `<div class="exam-sub-facts">${facts.map(f => `<span>${x(f)}</span>`).join('')}</div>
      <div class="roster-tools" data-no-dirty>
        <div class="roster-filters" role="group" aria-label="Show">${filters.map(([id, label, n]) => `<button type="button" data-up-filter="${id}" aria-pressed="${U.filter === id}"${n || id === 'all' ? '' : ' disabled'}>${label}<span>${n}</span></button>`).join('')}</div>
        <div class="roster-bulk" id="up-bulk" role="group" aria-label="The selected" hidden>
          <button type="button" class="roster-bulk-clear" data-up-bulk="clear" title="Clear the selection (Esc)" aria-label="Clear the selection"><i class="fa-solid fa-xmark"></i></button>
          <span class="roster-bulk-count" id="up-count" aria-live="polite"></span>
          <button type="button" class="btn-sm btn-secondary" data-up-bulk="download"><i class="fa-solid fa-download" aria-hidden="true"></i>Download</button>
          <button type="button" class="btn-sm btn-secondary" data-up-bulk="emails" title="To write to them"><i class="fa-regular fa-envelope" aria-hidden="true"></i>Copy emails</button>
          ${access === 'manage' ? '<button type="button" class="btn-sm btn-red" data-up-bulk="delete"><i class="fa-solid fa-trash" aria-hidden="true"></i>Delete files</button>' : ''}
        </div>
        <input type="search" class="classlist-search" id="up-search" placeholder="Search" aria-label="Search" value="${x(U.query)}">
      </div>
      <div class="data-table-container roster-wrap" data-no-dirty>
        <table class="data-table roster-table up-table"><thead id="up-head"></thead><tbody id="up-rows"></tbody></table>
      </div>`;
    drawHeads();
    drawRows();
    drawFoot(ov);
    // As tall as with everyone in it, so it does not jump as a search leaves fewer.
    if (U.filter === 'all' && !U.query && !lists().on()) ov.el.style.setProperty('--up-height', `${ov.body.closest('.modal').offsetHeight}px`);
    scrolls().forEach((el, i) => { el.scrollTop = at[i]; }); // where it was
  }

  function drawFoot(ov = T().overlay('uploads', { wide: true })) {
    const { storage, box } = U.data, all = everyone();
    const old = U.rows.flatMap(r => r.versions.slice(1)).filter(f => f.path), every = U.rows.flatMap(r => r.versions).filter(f => f.path);
    const share = storage.all == null ? '' : `, ${T().formatBytes(storage.all)} of ${STORAGE_TEXT} used in all`;
    const menu = [
      { label: 'Refresh', icon: 'fa-solid fa-rotate', attrs: 'data-up="refresh"' },
      ...(box ? [{ label: 'Open the upload page', icon: 'fa-solid fa-arrow-up-right-from-square', attrs: 'data-up="page"' }, { label: 'Copy its link', icon: 'fa-solid fa-link', attrs: 'data-up="link"' }] : []),
      ...(old.length ? [{ separator: true }, { label: 'Download all versions', icon: 'fa-regular fa-file-zipper', attrs: 'data-up="download-versions"', title: `${files(every.length)}, replaced ones too` }] : []),
      ...(manages() && every.length ? [{ separator: true },
        ...(old.length ? [{ label: 'Delete older versions', icon: 'fa-solid fa-broom', danger: true, attrs: 'data-up="delete-old"', title: `${files(old.length)}, ${T().formatBytes(sum(old))}: the newest of each stays` }] : []),
        { label: 'Delete all files', icon: 'fa-solid fa-trash', danger: true, attrs: 'data-up="delete-all"', title: `${files(every.length)}, ${T().formatBytes(sum(every))}` }] : []),
    ];
    ov.foot.innerHTML = `<span class="foot-start up-storage${storage.all > STORAGE_BYTES * 0.8 ? ' is-full' : ''}">${T().formatBytes(storage.box)} here${share}</span>
      ${rowMenuHtml(menu, { label: 'More actions' })}
      <button type="button" class="btn-sm" id="up-all" data-up="download-all"${all.length && !U.busy ? '' : ' disabled'} title="${all.length ? `${files(all.length)} in a ZIP, the newest version of each` : 'Nothing uploaded'}"><i class="fa-solid fa-download" aria-hidden="true" style="margin-right:6px"></i><span>Download all</span></button>`;
  }
  const sum = list => list.reduce((n, f) => n + f.size, 0);

  const grouped = () => U.rows.some(r => r.p.group);
  const several = () => (U.data.box?.rules.files || 1) > 1 || U.rows.some(r => r.slot > 1);

  // The heads as the list opens and after a sort; not after a filter, whose funnel stays open.
  function drawHeads() {
    const tools = T();
    const th = (key, label, filter, extra = '') => `<th${tools.ariaSort(U.sort, key)}>${tools.sortHeadHtml('data-up-sort', key, label, U.sort)}${filter ? tools.filterHeadHtml('uploads', key, filter) : ''}${extra}</th>`;
    document.getElementById('up-head').innerHTML = `<tr><th class="select-cell"><input type="checkbox" id="up-check-all" aria-label="Select everyone shown"></th>
      <th class="roster-n">${tools.sortHeadHtml('data-up-sort', '', '#', null)}</th>
      ${th('name', 'Student', '', '<span class="th-count" id="up-shown" aria-live="polite"></span>')}
      ${grouped() ? th('group', 'Group', 'group') : ''}${th('file', 'File', 'file type')}${th('size', 'Size')}${th('at', 'Uploaded', 'when it was uploaded')}${th('notes', 'Details', 'details')}
      <th><span class="sr-only">Actions</span></th></tr>`;
  }
  function drawRows() {
    const tools = T(), body = document.getElementById('up-rows');
    if (!body) return;
    const rows = shown();
    document.getElementById('up-shown').textContent = rows.length < U.rows.length ? `${rows.length} of ${U.rows.length}` : '';
    body.innerHTML = rows.length ? rows.map(rowHtml).join('') : `<tr><td colspan="${grouped() ? 9 : 8}" class="table-message">${!U.rows.length ? 'No students yet: add the class list on the Students tab.'
      : lists().on() ? tools.noMatchHtml('uploads') : 'Nobody here.'}</td></tr>`;
    drawPicked();
  }

  function rowHtml(r) {
    const tools = T(), { p, file: f } = r, badge = (text, kind, title) => `<span class="badge exam-badge-${kind}"${title ? ` title="${x(title)}"` : ''}>${x(text)}</span>`;
    const pill = p.test ? badge('Test', 'note', 'A lecturer or assistant trying the page') : p.listed ? '' : badge('Not on the list', 'note', 'Uploaded, then removed from the class list');
    const group = p.group ? `<span class="badge exam-badge-group" style="${tools.groupStyle(p.group)}" title="${x(tools.groupLabel(p.group))}">${x(p.group)}</span>` : '';
    let file, at, details = '', action = '', menu = [];
    if (f) {
      const type = fileTypeOf(f.name, f.mime), notes = [];
      if (several()) notes.push(`File ${r.slot}`);
      if (f.version > 1) notes.push(`Version ${f.version}`);
      if (!f.path) notes.push(`Deleted ${tools.formatShortWhen(f.deleted_at)}`);
      const icon = `<i class="${type?.icon || 'fa-regular fa-file'}" aria-hidden="true"></i>`;
      file = `<span class="up-file">${f.path ? `<button type="button" class="up-name" data-up="open" title="${x((opens(f) ? 'Open' : 'Download') + (f.original !== f.name ? `. Their name for it: ${f.original}` : ''))}">${icon}<span>${nameHtml(f.name)}</span></button>`
        : `<span class="up-name is-gone">${icon}<span>${nameHtml(f.name)}</span></span>`}${notes.length ? `<span class="up-sub">${nameHtml(notes.join(', '))}</span>` : ''}</span>`;
      at = `<span title="${x(tools.formatWhen(f.at))}">${x(tools.formatShortWhen(f.at))}</span>${f.late ? badge('Late', 'late', lateBy(f)) : ''}`;
      const inside = insideText(r), device = deviceText(f);
      details = `<span class="sub-flags">${r.notes.map(n => flag(n.text, 'warn', n.title, 'fa-solid fa-triangle-exclamation')).join('')}${
        inside ? flag(inside, 'plain', 'What the file says about itself', 'fa-solid fa-file-lines') : ''}${
        device || !inside ? flag(device || 'Information', 'plain', 'Everything recorded with this file', /phone|tablet/i.test(device) ? 'fa-solid fa-mobile-screen' : 'fa-solid fa-desktop') : ''}</span>`;
      action = f.path ? `<button type="button" class="up-get" data-up="download" title="Download" aria-label="${x(`Download ${f.name}`)}"><i class="fa-solid fa-download" aria-hidden="true"></i></button>` : '';
      menu = [{ label: 'Information', icon: 'fa-solid fa-circle-info', attrs: 'data-up="info"', title: 'The file, the network and the device' }, copyItem(p),
        ...(manages() ? [{ separator: true }, ...(f.path ? [{ label: 'Delete file', icon: 'fa-solid fa-trash', danger: true, attrs: 'data-up="delete"' }] : []),
          { label: f.path ? 'Delete and start again' : 'Let them start again', icon: 'fa-solid fa-rotate-left', danger: !!f.path, attrs: 'data-up="reset"', title: 'As if never uploaded: they can upload it again' }] : [])];
    } else {
      const tried = p.tries.at(-1);
      file = '<span class="exam-muted">—</span>';
      at = tried ? `<span class="exam-muted" title="${x(`${tried.original}, ${tools.formatBytes(tried.size)}`)}">Did not finish<br><small>Tried ${x(tools.formatShortWhen(tried.started))}</small></span>`
        : p.email ? '<span class="exam-muted">Not uploaded</span>' : '<span class="exam-muted" title="Uploading needs their email: add it on the Students tab">No email on the list</span>';
      menu = [copyItem(p)];
    }
    return `<tr data-row-key="${x(r.key)}" class="roster-row${f ? '' : ' is-missing'}">
      <td class="select-cell"><input type="checkbox" class="row-check" aria-label="Select ${x(p.name)}"></td>
      <td class="roster-n">${p.n || ''}</td>
      <td class="sub-who"><span class="sub-who-line" title="${x(p.email)}"><span class="sub-name">${x(p.name || p.email)}</span>${p.student_no ? `<span class="sub-id">${x(p.student_no)}</span>` : ''}${pill ? `<span class="sub-pills">${pill}</span>` : ''}</span></td>
      ${grouped() ? `<td class="up-group">${group}</td>` : ''}<td class="up-file-cell">${file}</td><td class="up-size">${f ? tools.formatBytes(f.size) : ''}</td><td class="sub-status">${at}</td><td class="sub-checks">${details}</td>
      <td class="sub-actions">${action}${rowMenuHtml(menu, { label: 'More actions' })}</td></tr>`;
  }
  const copyItem = p => ({ label: 'Copy email', icon: 'fa-regular fa-envelope', attrs: 'data-up="email"', title: p.email, disabled: !p.email });
  const flag = (text, kind, title, icon) => `<button type="button" class="sub-flag is-${kind}" data-up="info" title="${x(title)}"><i class="${icon}" aria-hidden="true"></i><span>${x(text)}</span></button>`;
  function lateBy(f) {
    const after = (Date.parse(f.at) - Date.parse(U.data.box?.rules.due)) / 1000;
    return after > 0 ? `${T().formatSeconds(after)} after the deadline` : 'After the deadline';
  }

  // ── Selecting rows, as on an exam's Grades (a search keeps what was ticked before) ──
  function drawPicked() {
    const all = document.getElementById('up-check-all'), bulk = document.getElementById('up-bulk');
    if (!all) return;
    [...U.picked].forEach(k => { if (!U.rows.some(r => r.key === k)) U.picked.delete(k); });
    document.querySelectorAll('#up-rows tr[data-row-key]').forEach(tr => {
      const on = U.picked.has(tr.dataset.rowKey);
      tr.classList.toggle('is-selected', on);
      tr.querySelector('.row-check').checked = on;
    });
    const keys = shown().map(r => r.key), chosen = U.rows.filter(r => U.picked.has(r.key));
    all.checked = keys.length > 0 && keys.every(k => U.picked.has(k));
    all.indeterminate = !all.checked && keys.some(k => U.picked.has(k));
    all.disabled = !keys.length;
    bulk.hidden = !chosen.length;
    document.querySelector('#uploads .roster-filters').hidden = !!chosen.length;
    if (!chosen.length) return;
    const hidden = chosen.filter(r => !keys.includes(r.key)).length, withFile = chosen.filter(stored).length;
    document.getElementById('up-count').textContent = `${chosen.length} selected${hidden ? ` (${hidden} not shown)` : ''}`;
    for (const name of ['download', 'delete']) {
      const button = bulk.querySelector(`[data-up-bulk="${name}"]`);
      if (!button) continue;
      button.disabled = !withFile;
      button.title = !withFile ? 'Nobody selected has a file here' : withFile < chosen.length ? `${withFile} of the ${chosen.length} selected` : '';
    }
  }
  function pick(box, range) {
    if (box.id === 'up-check-all') shown().forEach(r => (box.checked ? U.picked.add(r.key) : U.picked.delete(r.key)));
    else {
      const key = box.closest('tr').dataset.rowKey, keys = shown().map(r => r.key);
      const [a, b] = [keys.indexOf(U.anchor), keys.indexOf(key)].sort((p, q) => p - q);
      (range && a >= 0 ? keys.slice(a, b + 1) : [key]).forEach(k => (box.checked ? U.picked.add(k) : U.picked.delete(k)));
      U.anchor = key;
    }
    drawPicked();
  }
  // Escape closes an open menu, then empties the search, then the selection, then closes the
  // list; Ctrl/Cmd+A, once something is selected, takes everyone shown.
  document.addEventListener('keydown', e => {
    if (Dialogs.top()?.id !== 'uploads' || e.target.closest?.('.col-filter')) return;
    const menu = document.querySelector('#uploads .row-menu-list:not([hidden])'), search = e.target.id === 'up-search' ? e.target : null;
    if (e.key === 'Escape' && menu) { const button = menu.previousElementSibling; closeRowMenus(); button.focus(); }
    else if (e.key === 'Escape' && search?.value) { search.value = U.query = ''; drawRows(); }
    else if (!U.picked.size) return;
    else if (e.key === 'Escape') U.picked.clear();
    else if (!search && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') shown().forEach(r => U.picked.add(r.key));
    else return;
    e.preventDefault();
    e.stopPropagation();
    drawPicked();
  }, true);

  // ── Clicks in the list ──
  function onClick(e) {
    const box = e.target.closest('.row-check, #up-check-all');
    if (box) return pick(box, e.shiftKey);
    const cell = !e.target.closest('input') && e.target.closest('.up-table .select-cell')?.querySelector('input');
    if (cell && !cell.disabled) { cell.checked = !cell.checked; return pick(cell, e.shiftKey); }
    const filter = e.target.closest('[data-up-filter]'), sort = e.target.closest('[data-up-sort]'), bulk = e.target.closest('[data-up-bulk]'), act = e.target.closest('[data-up]');
    if (filter) {
      U.filter = filter.dataset.upFilter;
      document.querySelectorAll('[data-up-filter]').forEach(b => b.setAttribute('aria-pressed', String(b === filter)));
      return drawRows();
    }
    if (sort) {
      U.sort = T().nextSort(U.sort, sort.dataset.upSort);
      if (['file', 'group'].includes(U.sort?.key) && !sort.classList.contains('is-on')) U.sort.dir = 1; // from A
      drawHeads();
      drawRows();
      return document.querySelector(`[data-up-sort="${sort.dataset.upSort}"]`)?.focus({ preventScroll: true });
    }
    if (bulk) return onBulk(bulk.dataset.upBulk);
    if (!act) return;
    const row = U.rows.find(r => r.key === act.closest('tr[data-row-key]')?.dataset.rowKey), f = row?.file;
    switch (act.dataset.up) {
      case 'refresh': return load();
      case 'page': return window.open(uploadPageUrl(U.box), '_blank', 'noopener');
      case 'link': return copyUploadLink(U.box);
      case 'download-all': return downloadZip(everyone().map(r => ({ r, f: r.file })), act);
      case 'download-versions': return downloadZip(U.rows.flatMap(r => r.versions.filter(v => v.path).map(v => ({ r, f: v }))), document.getElementById('up-all'), 'All Versions');
      case 'delete-old': return remove(U.rows.flatMap(r => r.versions.slice(1)), 'Delete the older versions', 'The newest version of each file stays.');
      case 'delete-all': return remove(U.rows.flatMap(r => r.versions), 'Delete all files');
      case 'open': return opens(f) ? openFile(f) : download(f, act);
      case 'download': return download(f, act);
      case 'info': return showUploadInfo(row);
      case 'email': return T().copyEmails([row.p]);
      case 'delete': return remove(row.versions, `Delete ${f.name}`);
      case 'reset': return reset(row);
    }
  }
  function onBulk(action) {
    const chosen = U.rows.filter(r => U.picked.has(r.key));
    if (action === 'clear') { U.picked.clear(); return drawPicked(); }
    if (action === 'emails') return T().copyEmails(chosen.map(r => r.p));
    if (action === 'download') {
      const some = chosen.filter(stored);
      return some.length === 1 ? download(some[0].file) : downloadZip(some.map(r => ({ r, f: r.file })), document.getElementById('up-all'));
    }
    return remove(chosen.flatMap(r => r.versions), 'Delete the selected files');
  }

  // ── Opening and downloading ──
  // What a browser shows by itself opens in a new tab, from Storage's own address: a page a
  // student uploaded never runs on this site.
  const opens = f => /\.(pdf|png|jpe?g|gif|webp|bmp|avif|txt|csv|md|mp4|webm|mp3|m4a|wav)$/i.test(f.name);
  async function openFile(f) {
    const tab = window.open('', '_blank');
    try { if (tab) { tab.opener = null; tab.document.title = f.name; tab.document.body.innerHTML = '<p style="margin:40vh 0 0;font:15px system-ui,sans-serif;color:#777;text-align:center">Opening…</p>'; } } catch { }
    const { data, error } = await sb.storage.from(BUCKET).createSignedUrl(f.path, 3600);
    if (error) { tab?.close(); return toast(`Could not open ${f.name}: ${offline(error) ? 'the connection failed' : error.message}`, 'err'); }
    if (tab) tab.location.replace(data.signedUrl); else toast('The browser blocked the new tab. Use Download.', 'err');
  }
  async function blobOf(f) {
    const { data, error } = await sb.storage.from(BUCKET).download(f.path);
    if (error || !data) throw new Error(offline(error) ? 'the connection failed' : error?.message || 'the file is gone');
    return data;
  }
  async function download(f, button) {
    if (button) button.disabled = true;
    try { T().saveBlob(await blobOf(f), f.name); }
    catch (error) { toast(`Could not download ${f.name}: ${error.message}`, 'err'); }
    finally { if (button) button.disabled = false; }
  }

  // Several files, in a ZIP: four at a time, each tried three times.
  async function downloadZip(items, button, what = '') {
    if (!items.length || U.busy) return;
    U.busy = true;
    const label = button.querySelector('span'), before = label.textContent, names = zipNames(items), got = [], failed = [];
    button.disabled = true;
    let next = 0, done = 0;
    const tell = text => { if (label.isConnected) label.textContent = text; };
    tell(`0 of ${items.length}`);
    const work = async () => {
      while (next < items.length) {
        const i = next++, { f } = items[i];
        for (let tries = 1; ; tries++) {
          try { got[i] = { name: names[i], blob: await blobOf(f), date: new Date(f.at) }; break; }
          catch (error) {
            if (tries === 3) { failed.push(`${f.name} (${error.message})`); break; }
            await new Promise(resolve => setTimeout(resolve, tries * 700));
          }
        }
        tell(`${++done} of ${items.length}`);
      }
    };
    try {
      await Promise.all([work(), work(), work(), work()]);
      const entries = got.filter(Boolean);
      if (entries.length) T().saveBlob(await zipOf(entries), `${zipTitle(what)}.zip`);
      if (failed.length) toast(`${entries.length ? `${files(entries.length)} downloaded, but not ` : 'Could not download '}${failed.slice(0, 3).join(', ')}${failed.length > 3 ? ` and ${failed.length - 3} more` : ''}`, 'err');
      else toast(`${files(entries.length)} downloaded`, 'ok');
    } catch (error) {
      toast(`Could not make the ZIP: ${error.message}`, 'err');
    } finally {
      U.busy = false;
      if (label.isConnected) { label.textContent = before; button.disabled = false; }
    }
  }
  // "CE 213 Homework 1 Report.zip", as the exam exports are named.
  function zipTitle(what) {
    const box = U.data.box, tools = T(), code = String(box?.course_code || S.course || '').replace(/_(Fall|Spring|Summer)(\d{4})?$/i, '').replace(/[_\s]+/g, ' ').trim().toUpperCase();
    return tools.fileSafe([code, ...[box?.parent, box?.title || 'Uploads', what].filter(Boolean).map(tools.titleCase)].join(' ').replace(/\s*[\\/:*?"<>|]+\s*/g, ' '));
  }
  // Each file's place in the ZIP: a file a student beside each other when the names already tell
  // whose they are (a format with the student in it) or once their name is put first; a folder
  // each when somebody has several.
  function zipNames(items) {
    const { fileSafe } = T(), rules = U.data.box?.rules, count = new Map(), used = new Set();
    items.forEach(({ r }) => count.set(r.p.id, (count.get(r.p.id) || 0) + 1));
    const folders = [...count.values()].some(n => n > 1);
    const telling = rules && rules.name_mode !== 'keep' && /\{(id|name)\}/i.test(rules.name);
    const same = new Map();
    U.rows.forEach(r => same.set(foldText(r.p.name), (same.get(foldText(r.p.name)) || new Set()).add(r.p.id)));
    // Two students with one name: with their ID.
    const who = p => fileSafe(same.get(foldText(p.name))?.size > 1 ? `${p.name} (${p.student_no || p.email.split('@')[0]})` : p.name || p.email) || 'Student';
    return items.map(({ r, f }) => {
      const ext = /\.[^.\s]{1,16}$/.exec(f.name)?.[0] || '', base = fileSafe(f.name.slice(0, f.name.length - ext.length)) || 'file';
      const name = items.some(o => o.r === r && o.f !== f) ? `${base} (version ${f.version})` : base;
      const place = folders ? `${who(r.p)}/${name}` : telling && !f.test ? name : `${who(r.p)}, ${name}`;
      let path = place + ext;
      for (let k = 2; used.has(path.toLowerCase()); k++) path = `${place} (${k})${ext}`;
      used.add(path.toLowerCase());
      return path;
    });
  }

  // A ZIP of files as they are, not packed again (most are already): written here, so the files
  // pass through memory one piece at a time. entries: [{ name, blob, date }].
  let CRC = null;
  async function crcOf(blob) {
    CRC ||= Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xEDB88320 ^ (n >>> 1) : n >>> 1; return n; });
    let c = 0xFFFFFFFF;
    const reader = blob.stream().getReader();
    for (let part = await reader.read(); !part.done; part = await reader.read()) {
      const bytes = part.value;
      for (let i = 0; i < bytes.length; i++) c = CRC[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
    }
    return (c ^ 0xFFFFFFFF) >>> 0;
  }
  async function zipOf(entries) {
    const parts = [], central = [];
    let offset = 0;
    // Fields of 2 or 4 bytes, low byte first.
    const record = fields => {
      const view = new DataView(new ArrayBuffer(fields.reduce((n, [bytes]) => n + bytes, 0)));
      let at = 0;
      for (const [bytes, value] of fields) { if (bytes === 2) view.setUint16(at, value, true); else view.setUint32(at, value, true); at += bytes; }
      return new Uint8Array(view.buffer);
    };
    for (const { name, blob, date } of entries) {
      const path = new TextEncoder().encode(name), d = isNaN(date) || date.getFullYear() < 1980 ? new Date() : date;
      const common = [[2, 20], [2, 0x0800], [2, 0], [2, d.getHours() << 11 | d.getMinutes() << 5 | d.getSeconds() >> 1], [2, (d.getFullYear() - 1980) << 9 | (d.getMonth() + 1) << 5 | d.getDate()],
        [4, await crcOf(blob)], [4, blob.size], [4, blob.size], [2, path.length], [2, 0]]; // 0x0800: the name is UTF-8
      const local = record([[4, 0x04034b50], ...common]);
      parts.push(local, path, blob);
      central.push(record([[4, 0x02014b50], [2, 20], ...common, [2, 0], [2, 0], [2, 0], [4, 0], [4, offset]]), path);
      offset += local.length + path.length + blob.size;
    }
    const length = central.reduce((n, part) => n + part.length, 0);
    return new Blob([...parts, ...central, record([[4, 0x06054b50], [2, 0], [2, 0], [2, entries.length], [2, entries.length], [4, length], [4, offset], [2, 0]])], { type: 'application/zip' });
  }

  // ── Deleting, from the list ──
  async function remove(versions, title, note = '') {
    const gone = versions.filter(f => f.path);
    if (!gone.length) return;
    if (!(await confirmDialog(`${gone.length === 1 ? `Delete "${gone[0].name}"` : `Delete ${files(gone.length)}`} (${T().formatBytes(sum(gone))}) for good? ${note || 'Who uploaded what, and when, stays on the list.'}\n\nDownload ${gone.length === 1 ? 'it' : 'them'} first if needed.`,
      { title: gone.length === 1 ? 'Delete File' : 'Delete Files', okLabel: 'Delete', danger: true, okIcon: 'fa-trash-can' }))) return;
    try {
      await removePaths(gone.map(f => f.path));
      U.picked.clear();
      toast(`${files(gone.length)} deleted`, 'ok');
    } catch (error) { toast(`Not all were deleted: ${error.message}`, 'err'); }
    await load();
    showUploadCounts();
  }
  // As if they had not uploaded this file: also its record, so the re-uploads count from none.
  async function reset(row) {
    const there = row.versions.filter(f => f.path);
    if (!(await confirmDialog(`${row.p.name} can upload ${several() ? `file ${row.slot}` : 'the file'} as if for the first time, while the box takes files.${there.length ? ` ${files(there.length)} (${T().formatBytes(sum(there))}) and what was recorded with ${there.length === 1 ? 'it' : 'them'} will be deleted.` : ' What was recorded will be deleted.'}`,
      { title: 'Start Again', okLabel: there.length ? 'Delete' : 'Start again', danger: true, okIcon: 'fa-rotate-left' }))) return;
    try {
      await removePaths(there.map(f => f.path));
      await rpc('upload_reset', { p_ids: row.versions.map(f => f.id) });
      toast(`${row.p.name} can upload again`, 'ok');
    } catch (error) { toast(error.message, 'err'); }
    await load();
    showUploadCounts();
  }

  // ── Everything recorded with a file ──
  const when = iso => (isNaN(Date.parse(iso)) ? String(iso || '') : new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }));
  const minutes = n => (Number(n) > 0 ? T().formatSeconds(Number(n) * 60) : 'Under a minute');
  const count = n => (Number(n) >= 0 ? NUMBER.format(Number(n)) : n);
  // What a file says about itself (upload/js/file-details.js reads it as it is uploaded), what
  // tells the most first: a photo's camera, a document's author. Each kind of file has its own.
  const FILE_FACTS = [['taken', 'Photo taken', when], ['camera', 'Camera'], ['lens', 'Lens'], ['pixels', 'Size of the picture'],
    ['author', 'Author'], ['last_by', 'Last saved by'], ['created', 'Created', when], ['saved', 'Last saved', when], ['minutes', 'Editing time', minutes], ['revision', 'Times saved'],
    ['title', 'Title'], ['program', 'Program'], ['producer', 'PDF made by'], ['format', 'Format'], ['pages', 'Pages'], ['slides', 'Slides'], ['sheets', 'Sheets'], ['words', 'Words', count], ['characters', 'Characters', count],
    ['subject', 'Subject'], ['keywords', 'Keywords'], ['company', 'Company'], ['manager', 'Manager'], ['template', 'Template'], ['printed', 'Last printed', when], ['rights', 'Rights'],
    ['saved_as', 'Saved at'], ['drawing_id', 'Drawing id'], ['locked', 'Protected'], ['modified', 'Date modified', when]];

  async function showUploadInfo(row) {
    const tools = T(), f = row.file;
    tools.showInfo(`Upload: ${row.p.name}`, '<p class="exam-muted">Loading…</p>');
    let data;
    try { data = await rpc('upload_info', { p_id: f.id }); }
    catch (error) { return tools.showInfo(`Upload: ${row.p.name}`, `<p>${x(error.message)}</p>`); }
    const own = data.info?.file || {}, device = data.info?.device || {}, due = U.data.box?.rules.due;
    const took = (Date.parse(f.at) - Date.parse(f.started)) / 1000;
    const list = facts => tools.factsHtml(facts.filter(([, v]) => v != null && v !== ''));
    const inside = FILE_FACTS.map(([key, label, show]) => [label, own[key] == null || own[key] === '' ? null : show ? show(own[key]) : own[key]]);
    const contents = Array.isArray(own.contents) ? own.contents : [];
    const warnings = row.notes.map(n => {
      const others = U.data.files.filter(o => o.at && n.ids.includes(o.person) && (n.kind !== 'Same file' || o.etag === f.etag) && (n.kind !== 'Same device' || o.device === f.device));
      const names = n.ids.map(id => U.rows.find(r => r.p.id === id)?.p.name);
      return n.kind === 'Same file' ? `The same file, byte for byte, was uploaded by ${others.map(o => `${U.rows.find(r => r.p.id === o.person)?.p.name} (${o.name}, ${tools.formatShortWhen(o.at)})`).join(', ')}.`
        : n.kind === 'Same device' ? `The same browser also uploaded for ${names.join(', ')}: one computer, unless they shared it.`
          : `The file names ${names.join(', ')} as the one who ${n.text.startsWith('Made') ? 'made' : 'last saved'} it.`;
    });
    const versions = row.versions.map(v => `<tr><td data-v="${v.version}">${v.version}</td><td>${x(v.name)}${v.original !== v.name ? `<br><span class="exam-muted">Was ${x(v.original)}</span>` : ''}</td>
      <td data-v="${v.size}">${tools.formatBytes(v.size)}</td><td data-v="${Date.parse(v.at)}">${x(when(v.at))}${v.late ? ' <span class="badge exam-badge-late">Late</span>' : ''}</td>
      <td data-f="${v.path ? 'Here' : v.deleted_by === '' ? 'Replaced' : 'Deleted'}">${v.path ? `<button type="button" class="row-act" data-version="${x(v.id)}"><i class="fa-solid fa-download" aria-hidden="true"></i><span>Download</span></button>`
        : v.deleted_by === '' ? 'Replaced and deleted' : x(`Deleted ${tools.formatShortWhen(v.deleted_at)}${v.deleted_by ? ` by ${v.deleted_by === S.access?.email ? 'you' : v.deleted_by}` : ''}`)}</td></tr>`).join('');
    tools.showInfo(`Upload: ${row.p.name}`, `
      ${warnings.map(w => `<p class="exam-edit-warning"><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i><span>${x(w)}</span></p>`).join('')}
      <div class="up-info"><section>
      <h4 class="exam-net-head">${x(fileTypeOf(f.name, f.mime)?.label || 'The file')}</h4>
      ${list(inside)}
      ${contents.length ? `<details class="exam-net-raw"${contents.length <= 12 ? ' open' : ''}><summary>Inside it: ${files(own.contents_count || contents.length)}</summary><ul class="up-contents">${contents.map(c => `<li>${x(c)}</li>`).join('')}</ul></details>` : ''}
      ${contents.length || inside.some(([label, v]) => v && label !== 'Date modified') ? '' : '<p class="exam-muted">Nothing more inside it: this kind of file has no details, or they were removed.</p>'}
      </section><section>
      <h4 class="exam-net-head">Upload</h4>
      ${list([['Name', f.name], ['Original name', f.original === f.name ? '' : f.original], ['Size', f.size < 1024 ? `${f.size} bytes` : `${tools.formatBytes(f.size)} (${NUMBER.format(f.size)} bytes)`],
        ['Uploaded', `${when(f.at)}${took >= 5 ? `, in ${tools.formatSeconds(took)}` : ''}`], ['Deadline', due && `${when(due)}${f.late ? `: ${lateBy(f)}` : ''}`],
        ['By', [row.p.name, row.p.student_no, data.student_email].filter(Boolean).join(', ')]])}
      <h4 class="exam-net-head">Network and device</h4>
      ${list([['Network (IP address)', data.ip || 'Not known'], ['Provider and place', data.ip ? 'Looking up…' : 'Not known'], ['System', device.platform], ['Model', device.model],
        ...tools.deviceFacts({ ...device, ua: device.ua || data.user_agent }, data.device), ['Processor', device.processor], ['Memory', device.memory && `About ${device.memory} GB`]])}
      </section></div>
      ${row.versions.length > 1 ? `<h4 class="exam-net-head">Versions</h4>
      <div class="data-table-container exam-net-table"><table class="data-table">${tools.ownHeadsHtml(['Version', 'Name', 'Size', 'Uploaded', { label: 'Now', filter: true }], row.versions.length)}<tbody>${versions}</tbody></table></div>` : ''}
      <p class="form-hint exam-net-note">Provider and place are approximate. What a file says about itself can be changed by whoever has it.</p>
      <details class="exam-net-raw"><summary>Everything recorded</summary>${tools.jsonListHtml({ ...own, ...device })}</details>`);
    const body = document.getElementById('exam-info-body');
    const place = [...body.querySelectorAll('.up-info dt')].find(dt => dt.textContent === 'Provider and place').nextElementSibling;
    place.className = 'exam-net-place exam-muted';
    place.dataset.ip = data.ip || '';
    tools.fillPlaces(body);
    body.onclick = e => {
      const button = e.target.closest('[data-version]');
      if (button) download(row.versions.find(v => v.id === button.dataset.version), button);
    };
  }

  Object.assign(window, { openUploads, showUploadCounts, drawUploadCounts, uploadsIn, deleteUploads });
})();
